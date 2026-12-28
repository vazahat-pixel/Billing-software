import React, { useState, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import useStore from '../../store/useStore';
import { accountingApi, subMastersApi } from '../../api';
import { ERPCombobox, ErpKeyboardHintBar, FORM_KEYBOARD_HINTS } from '../../components/erp';
import ErpWindowedModal from '../../components/erp/ErpWindowedModal';
import { notifySuccess, notifyWarning, notifyError } from '../../utils/notify';
import { erpConfirm, erpConfirmDeleteLine } from '../../utils/confirm';
import { Plus } from 'lucide-react';
import { ErpBusyOverlay, SaveButtonLabel } from '../../components/ui/loaders';
import BillNoLookupModal from './BillNoLookupModal';
import AccountMasterModal from '../masters/AccountMasterModal';
import NoteModal from '../transactions/NoteModal';
import LedgerModal from '../LedgerModal';
import { peekBillNo } from '../../utils/nextBillNo';
import useErpBookKeys from '../../hooks/useErpBookKeys';
import ErpFindOverlay from '../../components/erp/ErpFindOverlay';
import { focusNextField } from '../../utils/formEnterNavigation';
import { useGlobalMasters, globalNames } from '../../utils/globalMasters';

const todayISO = () => new Date().toISOString().split('T')[0];

const round2 = (n) => Number(Number(n || 0).toFixed(2));

/** Mirrors toPaise() in accountingController — keeps the two rules from disagreeing. */
const toPaise = (n) => Math.round(Number(n || 0) * 100);

/** Formats amount cleanly: whole numbers without decimal point (.00), fractions with 2 decimals */
const fmtAmt = (val) => {
  if (val == null || val === '') return '0';
  const n = Number(val);
  if (Number.isNaN(n)) return '0';
  if (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 0.001) {
    return String(Math.round(n));
  }
  return n.toFixed(2);
};

const newIdempotencyKey = () =>
  `cbb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const dayLabel = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { weekday: 'short' });
};

/** Keep only the bills that were picked. A blank picker row exists only when nothing is selected yet. */
const withPickerRow = (rows) => {
  const list = Array.isArray(rows) ? rows : [];
  const filled = list.filter((r) => String(r.billNo || '').trim() || r.invoiceId);
  if (!filled.length) return [emptyBillRow()];
  return filled;
};

const emptyBillRow = () => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  invoiceId: '',
  billNo: '',
  nSlash: '',
  billDt: '',
  billAmt: 0,
  partRc: 0,
  rg: 0,
  tds: 0,
  osDy: 0,
  billType: '',
  osAmt: 0,
  adjust: 0,
  jvDis: 0,
  pq: '',
  disPer: 0,
  discount: 0,
  bc: '',
  netOs: 0,
  claim: 0,
  rd: 0,
  interest: 0,
  oth1: 0,
  oth2: 0,
});

/**
 * Classic Cash & Bank Book entry — Sale Bill style chrome, WinForms field layout.
 * bookKind: 'cash' | 'bank'
 * initialType: 'Receipt' | 'Payment'
 */
// JSM keeps one company per year: a voucher book lists the current financial year (April-March) when it has
// entries in it. Imported older years carry "12/1105/SCC26" numbers: the serial is the part before the first "/".
const fyStartNow = () => { const d = new Date(); return new Date(Date.UTC(d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1, 3, 1)); };
const voucherSerial = (v) => { const n = parseInt(String(v?.jsmSralNo || v?.voucherNo || '').split('/')[0].replace(/\D/g, ''), 10); return Number.isNaN(n) ? null : n; };
const currentYearOnly = (list) => { const fy = fyStartNow(); return list.some((v) => v.date && new Date(v.date) >= fy) ? list.filter((v) => !v.date || new Date(v.date) >= fy) : list; };
const bySerialThenDate = (a, b) => { const na = voucherSerial(a); const nb = voucherSerial(b); if (na !== null && nb !== null && na !== nb) return na - nb; return new Date(a.date || 0) - new Date(b.date || 0); };

const CashBankBookModal = ({
  isOpen,
  onClose,
  bookKind = 'cash',
  initialType = 'Receipt',
  selectedBook = null,
  readOnly = false,
  initialVoucherId = null,
}) => {
  const {
    parties,
    ledgers,
    sales,
    purchases,
    vouchers,
    jobWorkEntries,
    fetchParties,
    fetchLedgers,
    fetchSales,
    fetchPurchases,
    fetchVouchers,
    fetchJobs,
    addPayment,
    addReceipt,
    updateVoucher,
    reverseVoucher,
    updateParty,
  } = useStore();

  const [mode, setMode] = useState('Add');
  const [voucherType, setVoucherType] = useState(initialType);
  const [findQuery, setFindQuery] = useState('');
  const [selectedVoucherId, setSelectedVoucherId] = useState('');
  const [saving, setSaving] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const [error, setError] = useState('');
  const [billLookupOpen, setBillLookupOpen] = useState(false);
  const [billLookupTargetIdx, setBillLookupTargetIdx] = useState(null);
  const [bankMasterOpen, setBankMasterOpen] = useState(false);
  const [bankLedgerOpen, setBankLedgerOpen] = useState(false);
  const [partyBankSubMasters, setPartyBankSubMasters] = useState([]);

  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    subMastersApi.list({ type: 'PartyBank' })
      .then((res) => {
        const list = Array.isArray(res) ? res : (res?.data || []);
        if (live && Array.isArray(list)) setPartyBankSubMasters(list);
      })
      .catch((e) => console.warn('Could not load PartyBank submasters:', e));
    return () => { live = false; };
  }, [isOpen]);
  // Credit Note modal — opened directly after a discounted receipt/payment save
  const [creditNoteModal, setCreditNoteModal] = useState({ open: false, noteId: null, type: 'Credit', side: 'Sales' });
  const [showFindModal, setShowFindModal] = useState(false);
  const [findSearch, setFindSearch] = useState('');
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const findInputRef = useRef(null);
  const openedRef = useRef(false);
  /** BillNo cells, indexed by row — drives the Enter → select → next-line loop. */
  const billNoRefs = useRef([]);
  const adjustRefs = useRef([]);
  /** Row to focus once the grid has re-rendered; a ref so it costs no extra render. */
  const pendingFocusRowRef = useRef(null);
  const pendingFocusAdjustRef = useRef(null);
  /** Esc from the bill list must not immediately reopen it on the same cell. */
  const suppressLookupRef = useRef(false);
  const advanceLookupRef = useRef(false);
  const recentBootRef = useRef(false);
  const partyFieldRef = useRef(null);
  const voucherNoRef = useRef(null);
  const idempotencyKeyRef = useRef(newIdempotencyKey());

  const [header, setHeader] = useState({
    voucherNo: '',
    intBillFlag: 'N',
    intBillNo: '',
    slipNo: '',
    date: todayISO(),
    chequeNo: '',
    chequeDate: todayISO(),
    clearDate: todayISO(),
    partyBank: '',
    partyId: '',
    amount: 0,
    accBill: 'B',
    bankLedgerId: '',
    scCode: 'SC27',
    chequePayee: '',
  });

  const [billRows, setBillRows] = useState(() => [emptyBillRow()]);
  const [footer, setFooter] = useState({
    remark1: '',
    remark2: '',
    financeFlag: false,
    finance: 0,
  });

  const locked = readOnly || mode === 'View';
  const bookTitle = selectedBook?.name || (bookKind === 'bank' ? 'BANK BOOK' : 'CASH BOOK');
  const windowTitle = `Cash & Bank Book [ ${bookTitle} ] [ ${voucherType} ]`;
  // Cash book never shows P.Bank / Cheq / Slip — even if a cash-named book was picked from bank list
  const isBank = bookKind === 'bank' && !/cash/i.test(selectedBook?.name || bookTitle || '');
  const settlementKind = isBank ? 'bank' : 'cash';
  // Slip No (pay-in slip) and P.Bank (which of the party's banks the cheque is drawn on)
  // are only meaningful when depositing money IN — a Payment issues your own cheque instead.
  const isBankReceipt = isBank && voucherType === 'Receipt';
  // Acc/Bill "A" = on-account: money lands straight on the party, no bill picked.
  const isOnAccount = String(header.accBill || 'B').toUpperCase() === 'A';

  const selectedParty = useMemo(
    () => parties.find((p) => String(p._id || p.id) === String(header.partyId)),
    [parties, header.partyId]
  );

  const cleanBank = (s) => (/^[0\s.]*$/.test(String(s ?? '')) ? '' : String(s).trim());
  const globalMasterList = useGlobalMasters();
  const partyBankOptions = useMemo(() => {
    const names = new Map();
    // 1. Selected party's own configured banks (highest priority)
    (selectedParty?.banks || []).forEach((b) => {
      const name = cleanBank(b.name || b.bankName);
      if (!name) return;
      names.set(name.toUpperCase(), {
        value: name,
        label: name,
        meta: b.accountNo ? `A/c: ${b.accountNo}` : 'Party Bank',
        isPartyOwn: true,
      });
    });
    // 2. Party Bank SubMasters (all banks imported from JSM MST_DRAW_BANK or entered in Party Bank Master)
    (partyBankSubMasters || []).forEach((sm) => {
      const name = String(sm.name || '').trim();
      if (!name) return;
      const upper = name.toUpperCase();
      if (!names.has(upper)) {
        names.set(upper, {
          value: name,
          label: name,
          meta: sm.extraFields?.code ? `Code: ${sm.extraFields.code}` : '',
        });
      }
    });
    // 2b. Bank names the admin keeps for every company (Admin › Global Masters › Bank Name)
    globalNames(globalMasterList, 'bankName').forEach((name) => {
      const upper = name.toUpperCase();
      if (!names.has(upper)) names.set(upper, { value: name, label: name, meta: 'Global' });
    });
    // 3. Banks from all parties across the company
    (parties || []).forEach((p) => {
      (p.banks || []).forEach((b) => {
        const name = String(b.name || b.bankName || '').trim();
        if (!name) return;
        const upper = name.toUpperCase();
        if (!names.has(upper)) {
          names.set(upper, {
            value: name,
            label: name,
            meta: b.accountNo ? `A/c: ${b.accountNo}` : '',
          });
        }
      });
    });
    // 4. Banks from previous PaymentVouchers across the company
    (vouchers || []).forEach((v) => {
      const name = cleanBank(v.partyBank);
      if (!name) return;
      const upper = name.toUpperCase();
      if (!names.has(upper)) {
        names.set(upper, { value: name, label: name });
      }
    });
    // 5. Current typed/selected partyBank
    if (header.partyBank && !names.has(String(header.partyBank).toUpperCase())) {
      names.set(String(header.partyBank).toUpperCase(), {
        value: header.partyBank,
        label: header.partyBank,
      });
    }
    return Array.from(names.values()).sort((a, b) => {
      if (a.isPartyOwn && !b.isPartyOwn) return -1;
      if (!a.isPartyOwn && b.isPartyOwn) return 1;
      return a.label.localeCompare(b.label);
    });
  }, [selectedParty, partyBankSubMasters, parties, vouchers, header.partyBank, globalMasterList]);

  /**
   * Only genuine Cash/Bank ledgers may be picked. cashBook()/bankBook() select purely on
   * accountType, so money posted anywhere else would never show up in its book — the old
   * name-substring match with an all-ledgers fallback made exactly that possible.
   */
  const bankCashLedgers = useMemo(() => {
    const want = isBank ? 'Bank' : 'Cash';
    return ledgers.filter((l) => l.accountType === want && l.isActive !== false);
  }, [ledgers, isBank]);

  const selectedBankLedger = useMemo(() => {
    return bankCashLedgers.find((l) => String(l._id || l.id) === String(header.bankLedgerId));
  }, [bankCashLedgers, header.bankLedgerId]);

  // Ledger balances (Dr +, Cr -) from the trial balance, refreshed on open and after each save.
  const [ledgerBalances, setLedgerBalances] = useState(null);
  useEffect(() => {
    if (!isOpen) return undefined;
    let live = true;
    accountingApi.trialBalance()
      .then((rows) => {
        if (!live) return;
        const map = new Map();
        for (const r of (Array.isArray(rows) ? rows : rows?.lines || [])) {
          const id = String(r.ledgerId || r.ledger?._id || r._id || '');
          if (!id) continue;
          const signed = r.debit != null || r.credit != null
            ? Number(r.debit || 0) - Number(r.credit || 0)
            : (r.type === 'Cr' ? -1 : 1) * Number(r.balance || 0);
          map.set(id, signed);
        }
        setLedgerBalances(map);
      })
      .catch(() => { });
    return () => { live = false; };
  }, [isOpen, vouchers?.length]);

  const bankLedgerBal = useMemo(() => {
    if (!selectedBankLedger) return null;
    const id = String(selectedBankLedger._id || selectedBankLedger.id);
    if (ledgerBalances?.has(id)) return ledgerBalances.get(id);
    return Number(selectedBankLedger.closingBalance ?? selectedBankLedger.balance ?? 0);
  }, [selectedBankLedger, ledgerBalances]);

  const noBookLedger = !bootLoading && bankCashLedgers.length === 0;

  const partyOptions = useMemo(
    () => {
      // JSM lets a bank / cash voucher go to any account (salary, expense, loan...): those ledgers have no
      // party behind them and are listed by their ledger id, which is what the voucher stores — without them
      // a recalled voucher showed the raw id in the Party box.
      const own = new Set(bankCashLedgers.map((l) => String(l._id || l.id)));
      const accounts = (ledgers || [])
        .filter((l) => !l.linkedPartyId && l.isActive !== false && !own.has(String(l._id || l.id)))
        .map((l) => ({ value: String(l._id || l.id), label: l.name }));
      const seen = new Set(parties.map((p) => String(p.name || '').trim().toUpperCase()));
      return [
        ...parties.map((p) => ({ value: p._id || p.id, label: p.name })),
        ...accounts.filter((a) => !seen.has(String(a.label || '').trim().toUpperCase())),
      ];
    },
    [parties, ledgers, bankCashLedgers]
  );

  /** Every bill of the selected party, open or not — the party-ownership check needs all of them. */
  const partyBillIds = useMemo(() => {
    const docs =
      voucherType === 'Receipt'
        ? sales.filter((s) => String(s.customerId?._id || s.customerId) === String(header.partyId))
        : purchases.filter((p) => String(p.supplierId?._id || p.supplierId) === String(header.partyId));
    const jobDocs = (jobWorkEntries || []).filter(
      (j) => String(j.workerId?._id || j.workerId || '') === String(header.partyId)
    );
    return new Set([...docs.map((d) => String(d._id)), ...jobDocs.map((j) => String(j._id))]);
  }, [header.partyId, voucherType, sales, purchases, jobWorkEntries]);

  const partyInvoices = useMemo(() => {
    if (!header.partyId) return [];
    const docs = (voucherType === 'Receipt' ? sales : purchases) || [];
    const regularBills = docs
      .filter((doc) => {
        const pid = doc.customerId?._id || doc.customerId || doc.supplierId?._id || doc.supplierId;
        return String(pid || '') === String(header.partyId) && doc.status !== 'cancelled';
      })
      .map((doc) => {
        const rawTotal = Number(doc.netAmount || doc.totalAmount || 0);
        const total = round2(rawTotal);
        const paid = round2(Number(doc.paidAmount || 0));
        const rawOs = Math.max(0, total - paid);
        const outstanding = rawOs < 0.01 ? 0 : round2(rawOs);
        const billDt = doc.date ? new Date(doc.date).toISOString().split('T')[0] : '';
        const osDy = billDt
          ? Math.max(0, Math.floor((Date.now() - new Date(billDt).getTime()) / 86400000))
          : 0;
        return {
          _id: doc._id,
          invoiceNo: doc.invoiceNo || doc.billNo || '',
          billDt,
          billAmt: total,
          paidAmt: paid,
          osAmt: outstanding,
          osDy,
          billType: doc.invoiceType || (voucherType === 'Receipt' ? 'SL' : 'PU'),
        };
      })
      .filter((inv) => inv.osAmt >= 0.01);

    // Job Workers don't have Sales/Purchase invoices — what they're owed is the Job Work
    // Charges posted on Job Receive (job.processCharges + processGstAmount + roundOff). Fold those in
    // as bills too, or a Job Worker's party would never show anything to settle against.
    const jobBills = (jobWorkEntries || [])
      .filter((j) => String(j.workerId?._id || j.workerId || '') === String(header.partyId))
      .filter((j) => (j.status === 'Received' || j.status === 'Partial') && (Number(j.processCharges || 0) + Number(j.processGstAmount || 0)) > 0)
      .map((j) => {
        const rawBillAmt = Number(j.processCharges || 0) + Number(j.processGstAmount || 0) + Number(j.roundOff || 0);
        const billAmt = round2(rawBillAmt);
        const paid = round2(Number(j.chargesPaidAmount || 0));
        const rawOs = Math.max(0, billAmt - paid);
        const outstanding = rawOs < 0.01 ? 0 : round2(rawOs);
        const billOn = j.processBillDate || j.receiveDate;
        const billDt = billOn ? new Date(billOn).toISOString().split('T')[0] : '';
        const osDy = billDt
          ? Math.max(0, Math.floor((Date.now() - new Date(billDt).getTime()) / 86400000))
          : 0;
        return {
          _id: j._id,
          // the mill's / worker's own bill number when there is one
          invoiceNo: j.processBillNo || j.billGpNo || j.jobCardNo || j.challanNo || '',
          billDt,
          billAmt,
          paidAmt: paid,
          osAmt: outstanding,
          osDy,
          billType: 'JWC',
        };
      })
      .filter((inv) => inv.osAmt >= 0.01);

    // Oldest bill first, as in JSM.
    const when = (r) => new Date(r.billDt || r.billDate || r.date || 0).getTime() || 0;
    return [...regularBills, ...jobBills].sort((a, b) => when(a) - when(b));
  }, [header.partyId, voucherType, sales, purchases, jobWorkEntries]);

  /** Outstanding across the listed bills — feeds Cl.Bal, not the UnPaid box. */
  const billsOutstandingTotal = useMemo(
    () => billRows.reduce((s, r) => s + (Number(r.osAmt) || 0), 0),
    [billRows]
  );
  /** Paid = SUM(Adjust). Discount/TDS/RG/etc. are separate adjustments, not allocation. */
  const paidTotal = useMemo(
    () => billRows.reduce((s, r) => s + (Number(r.adjust) || 0), 0),
    [billRows]
  );
  const avgDays = useMemo(() => {
    const withDays = billRows.filter((r) => Number(r.osDy) > 0);
    if (!withDays.length) return 0;
    return withDays.reduce((s, r) => s + Number(r.osDy || 0), 0) / withDays.length;
  }, [billRows]);
  /** Rows actually carrying an allocation — pq is a text flag ('P'), never a count. */
  const allocatedBillCount = useMemo(
    () => billRows.filter((r) => r.invoiceId && Number(r.adjust) > 0).length,
    [billRows]
  );

  const receivedAmount = useMemo(() => round2(header.amount), [header.amount]);
  /** UnPaid = Amount − Paid. Zero on a correctly allocated bill-against voucher. */
  const unpaidTotal = useMemo(
    () => round2(receivedAmount - paidTotal),
    [receivedAmount, paidTotal]
  );
  /**
   * The backend's rule, surfaced before the operator hits Save: a bill-against voucher
   * must tie out exactly — ₹3 short is rejected just as firmly as ₹5 over. Vouchers with
   * no bill rows are on-account and have nothing to tie out.
   */
  const hasBillAllocation = billRows.some((r) => r.invoiceId && Number(r.adjust) > 0);
  const amountMismatch =
    hasBillAllocation && toPaise(paidTotal) !== toPaise(receivedAmount);

  /** Live per-column totals shown in the "(B.AMT-x)(TDS-x)..." breakdown bar. */
  const breakdownTotals = useMemo(() => {
    const sum = (key) => billRows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
    return {
      billAmt: sum('billAmt'),
      tds: sum('tds'),
      rg: sum('rg'),
      claim: sum('claim'),
      rd: sum('rd'),
      discount: sum('discount'),
      interest: sum('interest'),
      oth1: sum('oth1'),
      oth2: sum('oth2'),
    };
  }, [billRows]);

  /** The party's ledger balance (Dr +, Cr -), shown as soon as the party is picked, as in JSM. */
  const partyLedgerBal = useMemo(() => {
    if (!header.partyId || !ledgerBalances) return null;
    const l = (ledgers || []).find((x) => String(x.linkedPartyId?._id || x.linkedPartyId || x.partyId || '') === String(header.partyId))
      || (ledgers || []).find((x) => selectedParty && String(x.name || '').trim().toUpperCase() === String(selectedParty.name || '').trim().toUpperCase());
    if (!l) return null;
    const id = String(l._id || l.id);
    return ledgerBalances.has(id) ? ledgerBalances.get(id) : 0;
  }, [header.partyId, ledgers, ledgerBalances, selectedParty]);

  const closingBal = useMemo(() => {
    if (selectedParty) {
      const recv = Number(selectedParty.outstandingReceivable || 0);
      const pay = Number(selectedParty.outstandingPayable || 0);
      const raw = voucherType === 'Receipt' ? (recv || billsOutstandingTotal) : (pay || billsOutstandingTotal);
      return round2(raw);
    }
    return round2(billsOutstandingTotal);
  }, [selectedParty, billsOutstandingTotal, voucherType]);

  const viewList = useMemo(() => {
    const kind = isBank ? 'bank' : 'cash';
    return currentYearOnly((vouchers || [])
      .filter((v) => v.voucherType === voucherType)
      .filter((v) => v.status !== 'Reversed' && !v.isReversed)
      .filter((v) => {
        if (!v.bookKind) return true;
        return v.bookKind === kind;
      }))
      .sort(bySerialThenDate);
  }, [vouchers, voucherType, isBank]);

  const filteredVouchers = useMemo(() => {
    const q = findSearch.trim().toLowerCase();
    if (!q) return viewList;
    return viewList.filter((v) => {
      const no = String(v.voucherNo || '').toLowerCase();
      const num = no.replace(/\D/g, '');
      const party = String(v.partyName || v.partyId?.name || '').toLowerCase();
      return no.includes(q) || num.includes(q) || party.includes(q);
    });
  }, [viewList, findSearch]);

  // JSM numbers each cash/bank book per financial year (SRAL_NO): a new entry is this book's last serial + 1
  // in the year of its date. The server gives the saved voucher the same serial.
  const nextBookSerial = useMemo(() => {
    const ledgerId = String(header.bankLedgerId || '');
    const name = String(header.bookName || selectedBook?.name || '').trim().toUpperCase();
    if (!ledgerId && !name) return '';
    const d = header.date ? new Date(header.date) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const y = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
    const from = Date.UTC(y, 3, 1);
    const to = Date.UTC(y + 1, 3, 1);
    let max = 0;
    for (const v of vouchers || []) {
      if (v.voucherType !== voucherType || !v.date) continue;
      const t = new Date(v.date).getTime();
      if (t < from || t >= to) continue;
      const vLedger = String(v.bankLedgerId?._id || v.bankLedgerId || '');
      const sameBook = (ledgerId && vLedger === ledgerId) || (name && String(v.bookName || '').trim().toUpperCase() === name);
      if (sameBook) max = Math.max(max, voucherSerial(v) || 0);
    }
    return String(max + 1);
  }, [vouchers, voucherType, header.bankLedgerId, header.bookName, header.date, selectedBook]);

  const resetNew = () => {
    const series = voucherType === 'Payment' ? 'payment' : 'receipt';
    peekBillNo(series).then((voucherNo) => {
      setHeader((h) => (h.voucherNo === 'AUTO' || h.voucherNo === '' ? { ...h, voucherNo } : h));
    });
    setHeader({
      voucherNo: '',
      intBillFlag: 'N',
      intBillNo: '',
      slipNo: '',
      date: todayISO(),
      chequeNo: '',
      chequeDate: todayISO(),
      clearDate: todayISO(),
      partyBank: '',
      partyId: '',
      amount: 0,
      accBill: 'B',
      bankLedgerId: bankCashLedgers[0]?._id || bankCashLedgers[0]?.id || '',
      scCode: 'SC27',
      chequePayee: '',
    });
    setBillRows([emptyBillRow()]);
    setFooter({ remark1: '', remark2: '', financeFlag: false, finance: 0 });
    setSelectedVoucherId('');
    setError('');
    // A fresh form is a fresh submission — a retry of the *previous* save must not
    // be mistaken for this one.
    idempotencyKeyRef.current = newIdempotencyKey();
    setMode(readOnly ? 'View' : 'Add');
  };

  useEffect(() => {
    if (!isOpen) {
      openedRef.current = false;
      recentBootRef.current = false;
      setBootLoading(false);
      return;
    }

    setVoucherType(initialType);
    if (!openedRef.current) {
      openedRef.current = true;
    }

    let cancelled = false;
    const state = useStore.getState();
    const needLedgers = !(state.ledgers && state.ledgers.length);
    const blocking = [fetchParties()];
    if (needLedgers) blocking.push(fetchLedgers());

    if (blocking.length) {
      setBootLoading(true);
      Promise.all(blocking)
        .catch(() => { })
        .finally(() => {
          if (!cancelled) setBootLoading(false);
        });
    } else {
      setBootLoading(false);
    }

    // Outstanding / voucher pickers — warm in background
    Promise.all([
      state.sales?.length ? Promise.resolve() : fetchSales(),
      state.purchases?.length ? Promise.resolve() : fetchPurchases(),
      state.vouchers?.length ? Promise.resolve() : fetchVouchers(),
      state.jobWorkEntries?.length ? Promise.resolve() : fetchJobs(),
    ]).catch(() => { });

    return () => {
      cancelled = true;
    };
  }, [isOpen, initialType, bookKind, initialVoucherId, fetchParties, fetchLedgers, fetchSales, fetchPurchases, fetchVouchers, fetchJobs]);

  useEffect(() => {
    if (!isOpen || initialVoucherId || recentBootRef.current) return undefined;
    const kind = bookKind === 'bank' && !/cash/i.test(selectedBook?.name || bookTitle || '') ? 'bank' : 'cash';
    const pickLatest = (list) => currentYearOnly((list || [])
      .filter((v) => v.voucherType === (initialType || 'Receipt'))
      .filter((v) => v.status !== 'Reversed' && !v.isReversed)
      .filter((v) => !v.bookKind || v.bookKind === kind))
      .sort(bySerialThenDate);
    const apply = (list) => {
      if (recentBootRef.current) return;
      recentBootRef.current = true;
      const latest = pickLatest(list);
      if (latest.length) loadVoucher(latest[latest.length - 1]);
      else resetNew();
    };
    const cached = useStore.getState().vouchers;
    if (Array.isArray(cached) && cached.length) {
      apply(cached);
      return undefined;
    }
    let cancelled = false;
    fetchVouchers()
      .then(() => {
        if (!cancelled) apply(useStore.getState().vouchers || []);
      })
      .catch(() => {
        if (!cancelled) apply([]);
      });
    return () => { cancelled = true; };
  }, [isOpen, initialVoucherId, initialType, bookKind]);

  useEffect(() => {
    if (!isOpen || !initialVoucherId) return;
    const target = (vouchers || []).find(
      (v) => String(v._id || v.id) === String(initialVoucherId) ||
        String(v.voucherNo || '').trim() === String(initialVoucherId).trim() ||
        String(v.billNo || '').trim() === String(initialVoucherId).trim()
    );
    if (target) {
      if (target.voucherType) setVoucherType(target.voucherType);
      loadVoucher(target);
    }
  }, [isOpen, initialVoucherId, vouchers]);

  useEffect(() => {
    if (!isOpen || locked) return;
    if (selectedBook) {
      const bookName = (selectedBook.name || '').trim().toLowerCase();
      const matched = bankCashLedgers.find(
        (l) =>
          (l.name || '').trim().toLowerCase() === bookName ||
          (selectedBook.ledgerId && String(l._id || l.id) === String(selectedBook.ledgerId))
      );
      if (matched) {
        setHeader((h) => ({
          ...h,
          bankLedgerId: matched._id || matched.id,
          bookName: selectedBook.name,
          bookId: selectedBook._id,
        }));
        return;
      }
    }
    if (header.bankLedgerId) return;
    const first = bankCashLedgers[0];
    if (first) {
      setHeader((h) => ({ ...h, bankLedgerId: first._id || first.id }));
    }
  }, [bankCashLedgers, isOpen, locked, selectedBook, header.bankLedgerId]);

  // Enter chain starts on Voucher No, then walks forward through the header.
  useEffect(() => {
    if (!isOpen || locked || bootLoading) return;
    // the ledgers finished loading while the user was already typing: leave the cursor where it is
    const active = document.activeElement;
    // (also inside the bill picker, which sits outside this window)
    if (active && active !== voucherNoRef.current && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) return;
    voucherNoRef.current?.focus();
    voucherNoRef.current?.select?.();
  }, [isOpen, locked, bootLoading]);

  // Party change hone par sirf blank row reset karo — bills Enter dabane par
  // BillLookupModal se manually select ki jaayengi.
  useEffect(() => {
    if (!isOpen || mode === 'View') return;
    setBillRows([emptyBillRow()]);
  }, [header.partyId, header.accBill]);

  const handlePartyChange = (val) => {
    // P.Bank stays blank: the user picks one from its list only when wanted (client, 17/12/2026)
    setHeader((h) => ({ ...h, partyId: val, partyBank: String(h.partyId) === String(val) ? h.partyBank : '' }));
  };

  /** What of the Amount is still free for row `idx` (everything the other rows have not adjusted). */
  const unallocatedFor = (idx) => Math.max(0, round2(
    (Number(header.amount) || 0) - billRows.reduce((s, r, i) => (i === idx ? s : s + (Number(r.adjust) || 0)), 0)
  ));
  const focusFooter = () => document.querySelector('.cash-bank-footer-grid input')?.focus();

  /** BillNo Entry — click, Enter, Space, or F4 on a row's BillNo cell opens the bill picker. */
  const openBillLookup = (idx) => {
    if (locked) return;
    if (!header.partyId) {
      notifyWarning('Select Party first');
      return;
    }
    if (String(header.accBill || 'B').toUpperCase() === 'A') {
      notifyWarning('Acc/Bill is "A" (on-account) — no bill selection needed. Switch to "B" to pick a bill.');
      return;
    }
    if (Number(header.amount) > 0 && unallocatedFor(idx) <= 0) {
      notifyWarning('The full Amount is already adjusted against the bills above.');
      focusFooter();
      return;
    }
    setBillLookupTargetIdx(idx);
    setBillLookupOpen(true);
  };

  const billLookupInvoices = useMemo(() => {
    const usedElsewhere = new Set(
      billRows
        .filter((_, i) => i !== billLookupTargetIdx)
        .map((r) => r.invoiceId)
        .filter(Boolean)
    );
    return partyInvoices.filter((inv) => !usedElsewhere.has(inv._id));
  }, [partyInvoices, billRows, billLookupTargetIdx]);

  /**
   * Fill the target row from the picked bill, auto-allocate whatever of the receipt is
   * still unspent (capped at the bill's own outstanding), open a fresh line if this was
   * the last one, and hand focus to that next line so the operator can keep going on
   * Enter alone — the loop described in the spec's §4.
   */
  const handleBillSelect = (inv) => {
    if (!inv) return;
    setBillRows((rows) => {
      const next = [...rows];
      const emptyIdx = next.findIndex((r) => !r.billNo && !r.invoiceId);
      const targetIdx = billLookupTargetIdx != null ? billLookupTargetIdx : (emptyIdx >= 0 ? emptyIdx : next.length);
      const spentElsewhere = next.reduce(
        (s, r, i) => (i === targetIdx ? s : s + (Number(r.adjust) || 0)),
        0
      );
      const received = Number(header.amount) || 0;
      const stillUnallocated = received > 0
        ? Math.max(0, round2(received - spentElsewhere))
        : inv.osAmt;
      const autoAdjust = round2(Math.min(stillUnallocated, inv.osAmt));
      const newRow = {
        ...(next[targetIdx] || emptyBillRow()),
        invoiceId: inv._id,
        billNo: inv.invoiceNo,
        billDt: inv.billDt,
        billAmt: inv.billAmt,
        partRc: inv.paidAmt || 0,
        osAmt: inv.osAmt,
        osDy: inv.osDy,
        billType: inv.billType || '',
        adjust: autoAdjust,
        netOs: round2(inv.osAmt - autoAdjust),
      };
      if (targetIdx < next.length) {
        next[targetIdx] = newRow;
      } else {
        next.push(newRow);
      }
      pendingFocusAdjustRef.current = targetIdx;
      return next;
    });
  };

  /**
   * Multi-bill allocation: applies multiple selected bills and their individual
   * allocation amounts in a single operation.
   */
  const handleMultiBillSelect = (allocations) => {
    if (!allocations || !allocations.length) return;
    const newRows = allocations.map((item) => {
      const inv = item.invoice;
      const adjust = round2(item.allocatedAmt);
      return {
        ...emptyBillRow(),
        id: inv._id,
        invoiceId: inv._id,
        billNo: inv.invoiceNo,
        billDt: inv.billDt,
        billAmt: inv.billAmt,
        partRc: inv.paidAmt || 0,
        osAmt: inv.osAmt,
        osDy: inv.osDy,
        billType: inv.billType || '',
        adjust,
        netOs: round2(Math.max(0, inv.osAmt - adjust)),
      };
    });
    // one line per bill, even if the same bill came twice; bills already in the grid stay, the line the picker was
    // opened on is replaced
    const picked = newRows.filter((r, i) => newRows.findIndex((x) => String(x.invoiceId) === String(r.invoiceId)) === i);
    setBillRows((prev) => {
      const at = billLookupTargetIdx != null ? billLookupTargetIdx : prev.length;
      const keep = (r) => (r.invoiceId || r.billNo) && !picked.some((x) => String(x.invoiceId) === String(r.invoiceId));
      const before = prev.slice(0, at).filter(keep);
      pendingFocusAdjustRef.current = before.length + picked.length - 1; // the last bill brought in
      return [...before, ...picked, ...prev.slice(at + 1).filter(keep)];
    });

    const totalAllocated = round2(allocations.reduce((sum, item) => sum + (Number(item.allocatedAmt) || 0), 0));
    const currentAmt = Number(header.amount) || 0;
    if (currentAmt <= 0 && totalAllocated > 0) {
      setHeader((h) => ({ ...h, amount: String(totalAllocated) }));
    }
    setBillLookupOpen(false);
  };

  const advanceToNextBillRow = (currentIdx) => {
    const nextIdx = currentIdx + 1;
    // the whole Amount is adjusted and no bill is left below: on to the boxes under the grid
    if (Number(header.amount) > 0 && unallocatedFor(-1) <= 0 && !billRows.slice(nextIdx).some((r) => r.billNo || r.invoiceId)) {
      focusFooter();
      return;
    }
    if (nextIdx < billRows.length) {
      // The next bill is already on screen (bills loaded): go to it now. (Returning the same rows
      // from setBillRows does not re-render, so the focus effect never ran and Enter fell back to
      // the header.) A row with a bill goes to its Adjust, an empty one to its Bill No.
      const hasBill = String(billRows[nextIdx]?.billNo || '').length > 0;
      const el = hasBill ? adjustRefs.current[nextIdx] : billNoRefs.current[nextIdx];
      if (el) {
        el.focus();
        el.select?.();
        return;
      }
    }
    setBillRows((prev) => (nextIdx < prev.length ? [...prev] : [...prev, emptyBillRow()]));
    pendingFocusRowRef.current = nextIdx;
  };

  const closeBillLookup = () => {
    setBillLookupOpen(false);
    // the cursor goes back to the bill box it came from (Enter there then moves on), never lost on the page
    const back = billLookupTargetIdx;
    setTimeout(() => {
      const a = document.activeElement;
      if (a && a !== document.body && a.isConnected) return;
      const el = billNoRefs.current[back];
      if (el) { el.focus(); el.select?.(); }
    }, 120);
    if (advanceLookupRef.current) {
      advanceLookupRef.current = false;
      return;
    }
    suppressLookupRef.current = true;
  };

  // Focus is applied once the new row exists in the DOM.
  useEffect(() => {
    const target = pendingFocusRowRef.current;
    if (target == null) return;
    pendingFocusRowRef.current = null;
    const el = billNoRefs.current[target];
    if (el) {
      el.focus();
      el.select?.();
    }
  }, [billRows]);

  useEffect(() => {
    if (pendingFocusAdjustRef.current != null) {
      const target = pendingFocusAdjustRef.current;
      pendingFocusAdjustRef.current = null;
      setTimeout(() => {
        const el = adjustRefs.current[target];
        if (el) {
          el.focus();
          el.select?.();
        }
      }, 50);
    }
  }, [billRows]);

  const removeBillRow = async (idx) => {
    if (locked) return;
    const ok = await erpConfirmDeleteLine();
    if (!ok) return;
    setBillRows((rows) => withPickerRow(rows.filter((_, i) => i !== idx)));
  };

  const setH = (key) => (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setHeader((h) => {
      const next = { ...h, [key]: val };
      if (key === 'date') {
        if (!h.chequeDate || h.chequeDate === h.date) next.chequeDate = val;
        if (!h.clearDate || h.clearDate === h.date) next.clearDate = val;
      }
      return next;
    });
  };

  /** Party Bank add/select handler. If a name is typed, saves to PartyBank submaster & party
   *  master immediately. If empty, opens AccountMasterModal on Bank Details for full entry. */
  const handleAddPartyBank = async (rawName = '') => {
    const bankName = String(rawName || header.partyBank || '').trim().toUpperCase();
    if (!bankName) {
      if (header.partyId) {
        setBankMasterOpen(true);
        return;
      }
      notifyWarning('Type bank name or select Party first');
      return;
    }
    setHeader((h) => ({ ...h, partyBank: bankName }));

    // 1. Create in SubMaster (PartyBank) if not already present
    const inSub = (partyBankSubMasters || []).some(
      (s) => String(s.name || '').trim().toUpperCase() === bankName
    );
    if (!inSub) {
      try {
        const created = await subMastersApi.create({ type: 'PartyBank', name: bankName });
        if (created) {
          const rec = created?.data || created;
          setPartyBankSubMasters((prev) => [...prev, rec]);
        }
      } catch (err) {
        console.warn('Could not save PartyBank submaster:', err);
      }
    }

    // 2. Add to party's banks if party is selected and not already on party
    if (header.partyId && selectedParty) {
      const existing = selectedParty?.banks || [];
      if (!existing.some((b) => String(b.name || b.bankName || '').toUpperCase() === bankName)) {
        try {
          await updateParty(header.partyId, {
            banks: [...existing, { name: bankName, accountNo: '', ifsc: '' }],
          });
          await fetchParties();
        } catch (err) {
          console.warn('Could not update party banks:', err);
        }
      }
    }
    notifySuccess(`P.Bank "${bankName}" selected`);
  };

  const updateRow = (idx, key, value) => {
    setBillRows((rows) => {
      const next = [...rows];
      const row = { ...next[idx], [key]: value };
      if (['disPer', 'osAmt', 'adjust', 'tds', 'discount', 'jvDis', 'rg', 'partRc', 'claim', 'rd', 'interest', 'oth1', 'oth2'].includes(key)) {
        const os = Number(row.osAmt) || 0;
        const disPer = Number(row.disPer) || 0;
        if (key === 'disPer') {
          row.discount = Number(((os * disPer) / 100).toFixed(2));
        }
        const discount = Number(row.discount) || 0;
        const tds = Number(row.tds) || 0;
        const adjust = Number(row.adjust) || 0;
        const jvDis = Number(row.jvDis) || 0;
        const rg = Number(row.rg) || 0;
        const claim = Number(row.claim) || 0;
        const rd = Number(row.rd) || 0;
        const interest = Number(row.interest) || 0;
        const oth1 = Number(row.oth1) || 0;
        const oth2 = Number(row.oth2) || 0;
        const rawNet = Number((os - adjust - discount - tds - jvDis - rg - claim - rd - interest - oth1 - oth2).toFixed(2));
        // Indian round-off: agar saare adjustments ke baad sirf paise (< ₹1) bachta hai
        // to use 0 mano — itna round-off normal business practice mein acceptable hai.
        row.netOs = rawNet > 0 && rawNet < 1 ? 0 : rawNet;
      }
      next[idx] = row;
      return next;
    });
  };

  const loadVoucher = (v) => {
    setSelectedVoucherId(v._id || v.id);
    setVoucherType(v.voucherType || voucherType);
    // The voucher stores a LedgerMaster id, but the Party combobox is keyed on Party ids —
    // resolve through the ledger's linkedPartyId or the party renders blank on recall.
    const storedLedgerId = String(v.partyLedgerId?._id || v.partyLedgerId || '');
    const partyLedger = ledgers.find((l) => String(l._id || l.id) === storedLedgerId);
    const resolvedPartyId = partyLedger?.linkedPartyId
      ? String(partyLedger.linkedPartyId)
      : storedLedgerId;
    setHeader({
      voucherNo: v.voucherNo || '',
      jsmSralNo: v.jsmSralNo || '',
      intBillFlag: v.intBillFlag || 'N',
      intBillNo: v.intBillNo || '',
      slipNo: v.slipNo || '',
      date: v.date ? new Date(v.date).toISOString().split('T')[0] : todayISO(),
      chequeNo: v.chequeNo || '',
      chequeDate: v.chequeDate ? new Date(v.chequeDate).toISOString().split('T')[0] : (v.date ? new Date(v.date).toISOString().split('T')[0] : todayISO()),
      clearDate: v.clearDate ? new Date(v.clearDate).toISOString().split('T')[0] : (v.date ? new Date(v.date).toISOString().split('T')[0] : todayISO()),
      // JSM stores "0" for no party bank: show it empty
      partyBank: cleanBank(v.partyBank),
      partyId: resolvedPartyId,
      amount: v.amount || 0,
      accBill: v.accBill || 'B',
      bankLedgerId: v.bankLedgerId?._id || v.bankLedgerId || '',
      scCode: 'SC27',
      chequePayee: v.chequePayee || v.chqPayName || '',
    });
    const rows = (v.againstInvoices || []).map((a, i) => ({
      ...emptyBillRow(),
      id: a.invoiceId || `r-${i}`,
      invoiceId: a.invoiceId || '',
      billNo: a.invoiceNo || '',
      nSlash: a.nSlash || '',
      billDt: a.billDate ? new Date(a.billDate).toISOString().split('T')[0] : '',
      billAmt: a.billAmt || 0,
      partRc: a.partRc || 0,
      rg: a.rg || 0,
      tds: a.tds || 0,
      osDy: a.osDy || 0,
      billType: a.billType || '',
      osAmt: a.osAmt || 0,
      adjust: a.amount || 0,
      jvDis: a.jvDis || 0,
      pq: a.pq || '',
      disPer: a.disPer || 0,
      discount: a.discount || 0,
      bc: a.bc || '',
      netOs: a.netOs || 0,
      claim: a.claim || 0,
      rd: a.rd || 0,
      interest: a.interest || 0,
      oth1: a.oth1 || 0,
      oth2: a.oth2 || 0,
    }));
    setBillRows(rows);
    setFooter({
      remark1: v.narration || '',
      remark2: v.remark2 || '',
      financeFlag: !!v.financeFlag,
      finance: v.finance || 0,
    });
    setMode('View');
  };

  const handleNew = () => {
    recentBootRef.current = true; // the last voucher, if still loading, must not come over this new entry
    resetNew();
    setTimeout(() => {
      voucherNoRef.current?.focus();
      voucherNoRef.current?.select?.();
    }, 40);
  };

  /**
   * Unlock the loaded voucher for correction. Saving from here reverses the original
   * accounting and re-posts the corrected figures in one transaction, keeping the
   * voucher number — it does not stack a second voucher on top of the first.
   */
  const handleEdit = () => {
    if (!selectedVoucherId) return notifyWarning('Find / select a voucher first');
    const v = viewList.find((x) => (x._id || x.id) === selectedVoucherId);
    if (v && (v.status === 'Reversed' || v.isReversed)) {
      return notifyWarning('A reversed voucher cannot be edited');
    }
    setMode('Edit');
    setBillRows((rows) => withPickerRow(rows));
    setError('');
    notifyWarning('Edit mode — saving re-posts this voucher and rebuilds its bill allocation');
  };

  const handleFind = () => {
    handleOpenFindModal();
  };

  const handleOpenFindModal = () => {
    setFindSearch('');
    const currentIdx = viewList.findIndex((v) => String(v._id || v.id) === String(selectedVoucherId));
    setFindActiveIdx(currentIdx >= 0 ? currentIdx : Math.max(0, viewList.length - 1));
    setShowFindModal(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      try { findInputRef.current?.select(); } catch { /* ignore */ }
    }, 40);
  };

  const navigateToAdjacentVoucher = (dir) => {
    if (!viewList.length) return;
    const currentIdx = viewList.findIndex((v) => String(v._id || v.id) === String(selectedVoucherId));
    let nextIdx = currentIdx + dir;
    if (currentIdx === -1) nextIdx = dir > 0 ? 0 : viewList.length - 1;
    if (nextIdx >= 0 && nextIdx < viewList.length) {
      const next = viewList[nextIdx];
      loadVoucher(next);
      notifySuccess(`${voucherType} #${next.voucherNo} (${nextIdx + 1}/${viewList.length})`);
    }
  };

  const handleFindKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setShowFindModal(false);
      return;
    }
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.min(prev + 1, filteredVouchers.length - 1));
      return;
    }
    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.max(prev - 1, 0));
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.min(prev + 1, filteredVouchers.length - 1));
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.max(prev - 1, 0));
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = filteredVouchers[findActiveIdx];
      if (v) {
        loadVoucher(v);
        setShowFindModal(false);
        notifySuccess(`${voucherType} #${v.voucherNo}`);
      }
    }
  };

  useErpBookKeys({
    isOpen,
    mode,
    readOnly,
    showFind: showFindModal || billLookupOpen,
    onFind: handleOpenFindModal,
    onNew: handleNew,
    onPrev: () => navigateToAdjacentVoucher(-1),
    onNext: () => navigateToAdjacentVoucher(1),
  });

  const handleCancel = () => {
    if (selectedVoucherId) {
      const v = viewList.find((x) => (x._id || x.id) === selectedVoucherId);
      if (v) loadVoucher(v);
      else setMode('View');
    } else {
      resetNew();
      setMode('View');
    }
  };

  const handleDelete = async () => {
    if (!selectedVoucherId) return notifyWarning('Select a voucher first (Find)');
    if (mode !== 'View') return notifyWarning('Cancel edit first, then Delete to reverse');
    const ok = await erpConfirm({
      title: `Reverse ${voucherType}?`,
      message:
        `This will reverse voucher ledger entries and undo bill adjustments.\n\n` +
        `Voucher stays in history as Reversed (not hard-deleted).\n\nContinue?`,
      confirmLabel: 'Reverse',
      danger: true,
    });
    if (!ok) return;
    setSaving(true);
    setError('');
    try {
      await reverseVoucher(selectedVoucherId, `Reversed from ${isBank ? 'Bank' : 'Cash'} Book`);
      notifySuccess(`${voucherType} reversed — ledger & bill OS updated`);
      await fetchVouchers();
      resetNew();
      setMode('View');
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Failed to reverse voucher');
      notifyError(err, 'Failed to reverse voucher');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    setError('');
    const moneyWord = voucherType === 'Payment' ? 'Payment' : 'Receipt';

    if (!header.partyId) {
      setError('Please select a Party.');
      return;
    }
    if (!header.bankLedgerId) {
      setError(`Please select a valid ${isBank ? 'Bank' : 'Cash'} account.`);
      return;
    }
    if (receivedAmount <= 0) {
      setError(`Please enter a valid ${moneyWord} Amount.`);
      return;
    }

    if (isOnAccount && billRows.some((r) => Number(r.adjust) > 0)) {
      setError('Acc/Bill is "A" (on-account) — clear the Adjust amounts or switch Acc/Bill to "B"');
      return;
    }
    // Acc/Bill = B means bill-against: the money has to land on real bills.
    if (!isOnAccount && !hasBillAllocation) {
      setError('Please select at least one Bill.');
      return;
    }
    // Same rule the backend enforces; catching it here saves a round trip.
    if (!isOnAccount && amountMismatch) {
      setError(
        `Check Amount: Total Bill Adjust must exactly equal ${moneyWord} Amount ` +
        `(adjust ₹${paidTotal.toFixed(2)} vs amount ₹${receivedAmount.toFixed(2)})`
      );
      return;
    }
    const duplicateBill = (() => {
      const seen = new Set();
      for (const r of billRows) {
        if (!r.invoiceId || Number(r.adjust) <= 0) continue;
        const key = String(r.invoiceId);
        if (seen.has(key)) return r.billNo || key;
        seen.add(key);
      }
      return null;
    })();
    if (duplicateBill) {
      setError(`This Bill is already selected: ${duplicateBill}`);
      return;
    }
    // The picker only offers this party's bills, but a stale row could survive a party
    // change. Checked against every bill of the party, not just the ones still open —
    // an edit legitimately touches bills this voucher had already settled to zero.
    const foreignBill = billRows.find(
      (r) => r.invoiceId && Number(r.adjust) > 0 && !partyBillIds.has(String(r.invoiceId))
    );
    if (foreignBill) {
      setError(`Selected Bill does not belong to the selected Party: ${foreignBill.billNo || ''}`);
      return;
    }

    const againstInvoices = billRows
      .map((r) => {
        const amt = Number(r.adjust) || 0;
        if (amt <= 0) return null;
        return {
          invoiceId: r.invoiceId || undefined,
          invoiceNo: r.billNo,
          billDate: r.billDt || undefined,
          billAmt: Number(r.billAmt) || 0,
          partRc: Number(r.partRc) || 0,
          rg: Number(r.rg) || 0,
          tds: Number(r.tds) || 0,
          osDy: Number(r.osDy) || 0,
          billType: r.billType || '',
          osAmt: Number(r.osAmt) || 0,
          amount: amt,
          jvDis: Number(r.jvDis) || 0,
          pq: r.pq || '',
          disPer: Number(r.disPer) || 0,
          discount: Number(r.discount) || 0,
          bc: r.bc || '',
          netOs: Number(r.netOs) || 0,
          nSlash: r.nSlash || '',
          claim: Number(r.claim) || 0,
          rd: Number(r.rd) || 0,
          interest: Number(r.interest) || 0,
          oth1: Number(r.oth1) || 0,
          oth2: Number(r.oth2) || 0,
        };
      })
      .filter(Boolean);

    const numericAmount = Number(header.amount) || 0;
    if (numericAmount <= 0) {
      setError(`Please enter a valid ${moneyWord} Amount.`);
      return;
    }

    if (isBank && header.chequeNo && !header.chequeDate) {
      setError('Cheque Date is required when Cheq No is entered');
      return;
    }

    setSaving(true);
    try {
      if (isBank && header.partyBank && header.partyId) {
        const existing = selectedParty?.banks || [];
        const upper = String(header.partyBank).toUpperCase();
        if (!existing.some((b) => String(b.name || b.bankName || '').toUpperCase() === upper)) {
          try {
            await updateParty(header.partyId, {
              banks: [...existing, { name: upper, accountNo: '', ifsc: '' }],
            });
            await fetchParties();
          } catch (bankErr) {
            // Non-blocking — the voucher still saves even if the party master couldn't be updated.
            notifyWarning(`Voucher will save, but "${header.partyBank}" could not be added to the party's bank list: ${bankErr?.message || bankErr}`);
          }
        }
      }

      const payload = {
        date: header.date,
        partyLedgerId: header.partyId,
        amount: numericAmount,
        bankLedgerId: header.bankLedgerId,
        paymentMode: !isBank ? 'Cash' : header.chequeNo ? 'Cheque' : 'NEFT',
        chequeNo: isBank ? header.chequeNo || undefined : undefined,
        chequeDate: isBank && header.chequeNo ? header.chequeDate : undefined,
        clearDate: isBank ? header.clearDate || undefined : undefined,
        slipNo: isBank ? (header.slipNo || '') : '',
        intBillNo: header.intBillNo || '',
        intBillFlag: header.intBillFlag || 'N',
        partyBank: isBank ? (header.partyBank || '') : '',
        chequePayee: isBank ? (header.chequePayee || undefined) : undefined,
        chqPayName: isBank ? (header.chequePayee || undefined) : undefined,
        accBill: header.accBill || 'B',
        finance: Number(footer.finance) || 0,
        financeFlag: !!footer.financeFlag,
        remark2: footer.remark2 || '',
        bookId: selectedBook?._id || selectedBook?.id || undefined,
        bookName: bookTitle,
        bookKind: isBank ? 'bank' : 'cash',
        narration: footer.remark1 || `${voucherType} — ${selectedParty?.name || ''}`,
        againstInvoices: isOnAccount ? [] : againstInvoices,
        idempotencyKey: idempotencyKeyRef.current,
        status: 'Posted',
      };

      /** Helper: directly open NoteModal for each auto-generated note after save */
      const openCreditNoteDirectly = (discountNotes, type) => {
        if (!discountNotes || !discountNotes.length) return;
        // Open the first note directly (most common case: one discount note per voucher)
        const cn = discountNotes[0];
        const noteId = String(cn._id || cn.id || '');
        const noteSide = cn.noteSide || (type === 'Receipt' ? 'Sales' : 'Purchase');
        const noteType = cn.noteType || 'Credit';
        setCreditNoteModal({ open: true, noteId, type: noteType, side: noteSide });
        // If multiple notes, notify for the rest
        discountNotes.slice(1).forEach((extra) => {
          const extraNo = extra.noteNo || extra.vNo || '';
          const extraAmt = extra.amount ? `₹${Number(extra.amount).toFixed(2)}` : '';
          notifySuccess(`${extra.noteType || 'Credit'} Note auto-created${extraNo ? ` #${extraNo}` : ''}${extraAmt ? ` — ${extraAmt}` : ''}`);
        });
      };

      if (mode === 'Edit' && selectedVoucherId) {
        // Backend reverses the original posting and re-posts these figures atomically,
        // keeping the voucher number. The idempotency key is dropped — this is a
        // deliberate rewrite of an existing voucher, not a replay of a new one.
        const editPayload = { ...payload };
        delete editPayload.idempotencyKey;
        const result = await updateVoucher(selectedVoucherId, editPayload);
        notifySuccess(`${voucherType} updated — ledger & bill outstanding re-posted`);
        openCreditNoteDirectly(result?.discountNotes, voucherType);
      } else if (voucherType === 'Receipt') {
        const result = await addReceipt(payload);
        notifySuccess(`${voucherType} saved successfully`);
        openCreditNoteDirectly(result?.discountNotes, voucherType);
      } else {
        const result = await addPayment(payload);
        notifySuccess(`${voucherType} saved successfully`);
        openCreditNoteDirectly(result?.discountNotes, voucherType);
      }

      await fetchVouchers();
      resetNew();
      setMode('View');
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.message || err.message || 'Failed to save voucher');
      notifyError(err, 'Failed to save voucher');
    } finally {
      setSaving(false);
    }
  };

  const handlePrint = () => window.print();

  if (!isOpen) return null;

  return (
    <>
      <ErpWindowedModal isOpen={isOpen} onClose={onClose} title={windowTitle} windowId={`cashbank-${bookKind}-${initialType || 'Receipt'}`} defaultMode="normal" className="cash-bank-window" bare>
        {({ WindowControls }) => (
          <div className="classic-erp-window erp-density flex flex-col h-full min-h-0 !max-h-none" data-enter-skip={mode === 'View' ? 'true' : undefined} data-erp-bill data-erp-mode={mode}>
            <ErpBusyOverlay show={bootLoading} message="Loading cash/bank book…" />
            <ErpBusyOverlay show={!bootLoading && saving} message="Saving voucher…" />
            <div className="classic-erp-header shrink-0">
              <span className="erp-window-title truncate">{windowTitle}</span>
              <WindowControls />
            </div>

            <div className="classic-erp-body cash-bank-form flex-1 overflow-y-auto flex flex-col">
              <div className="classic-erp-frame cash-bank-header">
                <div className="cash-bank-row cash-bank-row--pack">
                  <div className="classic-erp-field cb-f-voucher">
                    <span className="classic-erp-label">Voucher No:</span>
                    <div className="classic-erp-control">
                      <input ref={voucherNoRef} type="text" data-enter-include className="classic-erp-input text-center" value={mode === 'Add' && !selectedVoucherId ? (nextBookSerial || header.voucherNo) : (voucherSerial({ voucherNo: header.voucherNo, jsmSralNo: header.jsmSralNo }) ?? header.voucherNo)} readOnly />
                      <button type="button" className="classic-erp-btn" style={{ padding: '0 8px', minWidth: 28 }} title="Browse" onClick={handleFind} disabled={readOnly}>…</button>
                    </div>
                  </div>
                  <div className="classic-erp-field cb-f-int">
                    <span className="classic-erp-label">Int.B.No:</span>
                    <div className="classic-erp-control">
                      <select className="classic-erp-select" value={header.intBillFlag} onChange={setH('intBillFlag')} disabled={locked}>
                        <option value="N">N</option>
                        <option value="Y">Y</option>
                      </select>
                      <input
                        type="text"
                        className="classic-erp-input"
                        value={header.intBillNo}
                        onChange={setH('intBillNo')}
                        disabled={locked || header.intBillFlag !== 'Y'}
                        data-enter-skip={header.intBillFlag !== 'Y' ? 'true' : undefined}
                      />
                    </div>
                  </div>
                  {isBankReceipt && (
                    <div className="classic-erp-field cb-f-slip">
                      <span className="classic-erp-label">Slip No:</span>
                      <input type="text" className="classic-erp-input" value={header.slipNo} onChange={setH('slipNo')} disabled={locked} />
                    </div>
                  )}
                  <div className="classic-erp-field cb-f-date">
                    <span className="classic-erp-label">Date:</span>
                    <div className="classic-erp-control">
                      <input type="date" className="classic-erp-input" value={header.date} onChange={setH('date')} disabled={locked} />
                      <span className="cash-bank-day">{dayLabel(header.date)}</span>
                    </div>
                  </div>
                  {isBank && (
                    <>
                      <div className="classic-erp-field cb-f-cheq">
                        <span className="classic-erp-label">Cheq No:</span>
                        <input type="text" className="classic-erp-input" value={header.chequeNo} onChange={setH('chequeNo')} disabled={locked} />
                      </div>
                      <div className="classic-erp-field cb-f-cdate">
                        <span className="classic-erp-label">Date:</span>
                        <input type="date" className="classic-erp-input" value={header.chequeDate} onChange={setH('chequeDate')} disabled={locked} />
                      </div>
                      {/* Clear Dt is not asked here (client: not in JSM's entry screen); the bank reconciliation sets it. */}
                      {voucherType === 'Payment' && (
                        <div className="classic-erp-field cb-f-payee" title="Cheque Payee / In Favour Of (_txt_chqPayName)">
                          <span className="classic-erp-label">In Favour:</span>
                          <input
                            type="text"
                            className="classic-erp-input"
                            placeholder="Payee name on cheque"
                            value={header.chequePayee || ''}
                            onChange={setH('chequePayee')}
                            disabled={locked}
                          />
                        </div>
                      )}
                    </>
                  )}
                  <div className="cash-bank-meta-right">
                    <span>{fmtAmt(closingBal)}</span>
                    <span>{header.scCode || 'SC27'}</span>
                  </div>
                </div>

                {/* Field order here IS the Enter-key order: Party → P.Bank → Bank/Cash → Amount → Acc/Bill → BillNo. */}
                <div className="cash-bank-row cash-bank-row--pack">
                  <div className="classic-erp-field cb-f-party" ref={partyFieldRef}>
                    <span className="classic-erp-label">Party:</span>
                    <ERPCombobox
                      value={header.partyId}
                      onChange={handlePartyChange}
                      options={partyOptions}
                      placeholder="Search party…"
                      disabled={locked}
                      recentKey="cash-bank-party"
                    />
                  </div>

                  {isBank && (
                    <div className="classic-erp-field cb-f-pbank">
                      <span className="classic-erp-label">P.Bank:</span>
                      <div className="classic-erp-control">
                        <ERPCombobox
                          value={header.partyBank}
                          onChange={(val) => setHeader((h) => ({ ...h, partyBank: val }))}
                          options={partyBankOptions}
                          placeholder={
                            partyBankOptions.length
                              ? 'Select party bank (optional)…'
                              : 'Type bank name & Add'
                          }
                          disabled={locked}
                          recentKey="cash-bank-pbank"
                          onCreateNew={!locked ? handleAddPartyBank : undefined}
                          createLabel="P.Bank"
                          emptyMessage="Type bank name & press Enter to add"
                          allowClear
                          optional
                        />
                        {!locked && (
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            title={header.partyBank ? 'Add P.Bank to master' : (header.partyId ? 'Add P.Bank to party' : 'Type bank name or select Party')}
                            onClick={() => handleAddPartyBank(header.partyBank)}
                            style={{
                              flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2,
                              padding: '3px 8px', fontSize: 11, fontWeight: 700, color: '#fff',
                              background: '#16a34a',
                              border: 'none', borderRadius: 4,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            <Plus size={11} /> Add
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="cash-bank-clbal">
                    <span className="classic-erp-label">Cl.Bal</span>
                    <span className="font-mono" title="Party ledger balance">
                      {partyLedgerBal != null ? `${fmtAmt(Math.abs(partyLedgerBal))} ${partyLedgerBal < 0 ? 'Cr' : 'Dr'}` : fmtAmt(closingBal)}
                    </span>
                  </div>
                  <div className="classic-erp-field cb-f-bank">
                    <span className="classic-erp-label">{isBank ? 'Bank:' : 'Cash:'}</span>
                    <div className="classic-erp-control">
                      {selectedBook && selectedBankLedger ? (
                        <span className="font-semibold" style={{ padding: '0 4px', whiteSpace: 'nowrap' }}>{selectedBankLedger.name}</span>
                      ) : (
                        <ERPCombobox
                          value={header.bankLedgerId}
                          onChange={(val) => setHeader((h) => ({ ...h, bankLedgerId: val }))}
                          options={bankCashLedgers.map((l) => ({ value: l._id || l.id, label: l.name }))}
                          placeholder={noBookLedger ? `No ${isBank ? 'Bank' : 'Cash'} ledger` : `Select ${isBank ? 'Bank' : 'Cash'}…`}
                          disabled={locked}
                          recentKey={`cash-bank-ledger-${settlementKind}`}
                          emptyMessage={`No ledger with account type "${isBank ? 'Bank' : 'Cash'}"`}
                        />
                      )}
                      {bankLedgerBal !== null && !isNaN(bankLedgerBal) && (
                        <span
                          className="cash-bank-book-bal"
                          title="Bank/Cash Book Closing Balance (_lbl_clbal_Book)"
                          style={{ fontSize: 11, fontWeight: 600, color: '#0369a1', padding: '0 4px', whiteSpace: 'nowrap' }}
                        >
                          Bal: ₹{fmtAmt(bankLedgerBal)}
                        </span>
                      )}
                      {header.bankLedgerId && (
                        <button
                          type="button"
                          className="classic-erp-btn"
                          onClick={() => setBankLedgerOpen(true)}
                          title="Open this bank or cash ledger"
                        >
                          Ledger
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Amount, Acc/Bill and Paid / UnPaid on their own line under the party (client asked: Amount was too far along the party line). */}
                <div className="cash-bank-row cash-bank-row--pack">
                  <div className="classic-erp-field cb-f-amt">
                    <span className="classic-erp-label">Amount:</span>
                    <input
                      type="number"
                      className="classic-erp-input text-right font-bold"
                      value={header.amount}
                      onChange={setH('amount')}
                      disabled={locked}
                      required
                      // Amount is compulsory: Enter does not move on while it is blank or 0 (client, 16/12/2026)
                      data-enter-required="positive"
                      data-enter-required-message={`Please enter the ${voucherType === 'Payment' ? 'Payment' : 'Receipt'} Amount`}
                    />
                  </div>
                  <div className="classic-erp-field cb-f-acc">
                    <span className="classic-erp-label">Acc/Bill:</span>
                    <select className="classic-erp-select text-center" value={header.accBill} onChange={setH('accBill')} disabled={locked}>
                      <option value="B">B</option>
                      <option value="A">A</option>
                    </select>
                  </div>
                  {/* Receipt / Payment comes from the book chosen (shown in the title bar), as in JSM: no Type box. */}
                  {!isOnAccount && (
                    <div
                      className="cash-bank-paid-indicator"
                      title="Paid = sum of Adjust across bill rows · UnPaid = Amount not yet allocated to a bill"
                    >
                      <div className={`cash-bank-paid-chip ${amountMismatch ? 'is-mismatch' : 'is-ok'}`}>
                        <span>Paid</span>
                        <b>{fmtAmt(paidTotal)}</b>
                      </div>
                      <div className={`cash-bank-paid-chip ${amountMismatch ? 'is-mismatch' : ''}`}>
                        <span>UnPaid</span>
                        <b>{fmtAmt(unpaidTotal)}</b>
                      </div>
                    </div>
                  )}
                </div>

                {!isOnAccount && amountMismatch && (
                  <p className="cash-bank-mismatch-hint">
                    ⚠ Save is locked —{' '}
                    {unpaidTotal > 0
                      ? `₹${unpaidTotal.toFixed(2)} of the Amount is not yet adjusted against a bill. Raise Adjust on a row (or add another Bill Row).`
                      : `Adjust exceeds the Amount by ₹${Math.abs(unpaidTotal).toFixed(2)}. Lower Adjust on a row or raise the Amount.`}
                    {' '}Total Adjust must equal Amount exactly.
                  </p>
                )}

                {noBookLedger && (
                  <p className="text-red-700 font-bold text-[11px] px-1">
                    No ledger with account type “{isBank ? 'Bank' : 'Cash'}” exists. Create one in the
                    Chart of Accounts — otherwise this voucher cannot reach the {isBank ? 'Bank' : 'Cash'} Book.
                  </p>
                )}
              </div>

              {isOnAccount ? (
                <div className="cash-bank-onaccount-note">
                  <b>On-Account (Acc/Bill: A)</b> — the amount lands directly on {selectedParty?.name || 'the party'}&apos;s
                  balance. No bill selection needed. Switch Acc/Bill to <b>B</b> to settle against specific bills.
                </div>
              ) : (
                <div className="classic-erp-table-container cash-bank-lines flex-1 min-h-0">
                  <table className="classic-erp-table cash-bank-bill-grid">
                    <thead>
                      <tr>
                        <th className="w-6" />
                        <th className="w-24">BillNo</th>
                        <th className="w-8">N/</th>
                        <th className="w-24">BillDt</th>
                        <th className="w-16 text-right">BillAmt</th>
                        <th className="w-14 text-right">PartRc</th>
                        <th className="w-12 text-right">Rg</th>
                        <th className="w-12 text-right">Tds</th>
                        <th className="w-12 text-right">Claim</th>
                        <th className="w-12 text-right">RD</th>
                        <th className="w-10 text-center">OsDy</th>
                        <th className="w-12">Type</th>
                        <th className="w-16 text-right">OsAmt</th>
                        <th className="w-16 text-right">Adjust</th>
                        <th className="w-12 text-right">JvDis</th>
                        <th className="w-8">PQ</th>
                        <th className="w-12 text-right">Dis%</th>
                        <th className="w-16 text-right">Discount</th>
                        <th className="w-12 text-right">Int</th>
                        <th className="w-12 text-right">Oth1</th>
                        <th className="w-12 text-right">Oth2</th>
                        <th className="w-8">Bc</th>
                        <th className="w-16 text-right">NetOs</th>
                      </tr>
                    </thead>
                    <tbody>
                      {billRows.map((row, idx) => (
                        <tr
                          key={row.id || idx}
                          onKeyDown={(e) => {
                            if (locked) return;
                            if (e.shiftKey && e.key === 'Enter') {
                              e.preventDefault();
                              e.stopPropagation();
                              const footerInput = document.querySelector('.cash-bank-footer-grid input:not([disabled]):not([readonly])');
                              footerInput?.focus();
                              footerInput?.select?.();
                              return;
                            }
                            const isPlainDelete = e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
                            const isShortcutDelete =
                              (e.shiftKey && e.key === 'Delete') ||
                              (e.ctrlKey && e.key === 'Delete') ||
                              (e.altKey && (e.key === 'd' || e.key === 'D'));

                            if (isShortcutDelete) {
                              e.preventDefault();
                              e.stopPropagation();
                              removeBillRow(idx);
                              return;
                            }

                            if (isPlainDelete) {
                              const el = e.target;
                              const isInputOrTextarea = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
                              if (!isInputOrTextarea || !el.value?.trim()) {
                                e.preventDefault();
                                e.stopPropagation();
                                removeBillRow(idx);
                              }
                            }
                          }}
                        >
                          <td
                            className="text-center text-blue-800 font-bold select-none cursor-pointer"
                            tabIndex={locked ? -1 : 0}
                            title="Click / focus to select line, press Delete to delete"
                            onKeyDown={(e) => {
                              if (e.key === 'Delete') {
                                e.preventDefault();
                                removeBillRow(idx);
                              }
                            }}
                          >
                            {locked ? (
                              idx === 0 ? '►' : ''
                            ) : (
                              <button
                                type="button"
                                tabIndex={-1}
                                title="Remove this line (Delete)"
                                onClick={() => removeBillRow(idx)}
                                style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#b91c1c', fontWeight: 700, lineHeight: 1 }}
                              >
                                ✕
                              </button>
                            )}
                          </td>
                          <td>
                            <input
                              ref={(el) => { billNoRefs.current[idx] = el; }}
                              type="text"
                              className="classic-erp-input w-full border-0 bg-transparent"
                              value={row.billNo}
                              data-enter-action="true"
                              onChange={(e) => updateRow(idx, 'billNo', e.target.value)}
                              onFocus={() => {
                                if (suppressLookupRef.current) {
                                  suppressLookupRef.current = false;
                                }
                              }}
                              onClick={() => {
                                // Only steal the click on an empty cell — clicking to position the
                                // cursor inside an already-picked bill number must not reopen the picker.
                                if (!String(row.billNo || '').length) openBillLookup(idx);
                              }}
                              onKeyDown={(e) => {
                                const cellEmpty = !String(row.billNo || '').length;
                                if (e.key === 'F4' || (e.key === ' ' && cellEmpty)) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openBillLookup(idx);
                                } else if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (cellEmpty) {
                                    openBillLookup(idx);
                                  } else {
                                    adjustRefs.current[idx]?.focus();
                                    adjustRefs.current[idx]?.select?.();
                                  }
                                } else if (e.key === 'Delete' && (e.ctrlKey || e.shiftKey || cellEmpty)) {
                                  e.preventDefault();
                                  pendingFocusRowRef.current = Math.max(0, idx - 1);
                                  removeBillRow(idx);
                                } else if (e.key === 'ArrowDown' && cellEmpty && idx === billRows.length - 1) {
                                  e.preventDefault();
                                  document.querySelector('.cash-bank-footer-grid input')?.focus();
                                }
                              }}
                              placeholder="Pick bill"
                              disabled={locked}
                            />
                          </td>
                          <td><input type="text" className="classic-erp-input w-full border-0 bg-transparent text-center" value={row.nSlash} onChange={(e) => updateRow(idx, 'nSlash', e.target.value)} disabled={locked} /></td>
                          <td><input type="date" className="classic-erp-input w-full border-0 bg-transparent" value={row.billDt || ''} onChange={(e) => updateRow(idx, 'billDt', e.target.value)} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.billAmt || ''} onChange={(e) => updateRow(idx, 'billAmt', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.partRc || ''} onChange={(e) => updateRow(idx, 'partRc', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.rg || ''} onChange={(e) => updateRow(idx, 'rg', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.tds || ''} onChange={(e) => updateRow(idx, 'tds', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.claim || ''} onChange={(e) => updateRow(idx, 'claim', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.rd || ''} onChange={(e) => updateRow(idx, 'rd', Number(e.target.value))} disabled={locked} /></td>
                          <td className="text-center font-mono">{row.osDy || 0}</td>
                          <td><input type="text" className="classic-erp-input w-full border-0 bg-transparent" value={row.billType} onChange={(e) => updateRow(idx, 'billType', e.target.value)} disabled={locked} /></td>
                          <td className="text-right font-mono pr-1">{fmtAmt(row.osAmt)}</td>
                          <td>
                            <input
                              ref={(el) => { adjustRefs.current[idx] = el; }}
                              data-enter-action="true"
                              type="number"
                              className="classic-erp-input w-full border-0 bg-transparent text-right font-bold text-blue-900"
                              value={row.adjust || ''}
                              onChange={(e) => updateRow(idx, 'adjust', Number(e.target.value))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  advanceToNextBillRow(idx);
                                }
                              }}
                              disabled={locked}
                            />
                          </td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.jvDis || ''} onChange={(e) => updateRow(idx, 'jvDis', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="text" className="classic-erp-input w-full border-0 bg-transparent text-center" value={row.pq} onChange={(e) => updateRow(idx, 'pq', e.target.value)} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.disPer || ''} onChange={(e) => updateRow(idx, 'disPer', Number(e.target.value))} disabled={locked} /></td>
                          <td>
                            <input
                              type="number"
                              className="classic-erp-input w-full border-0 bg-transparent text-right"
                              data-enter-action="true"
                              value={row.discount || ''}
                              onChange={(e) => updateRow(idx, 'discount', Number(e.target.value))}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  advanceToNextBillRow(idx);
                                }
                              }}
                              disabled={locked}
                            />
                          </td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.interest || ''} onChange={(e) => updateRow(idx, 'interest', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.oth1 || ''} onChange={(e) => updateRow(idx, 'oth1', Number(e.target.value))} disabled={locked} /></td>
                          <td><input type="number" className="classic-erp-input w-full border-0 bg-transparent text-right" value={row.oth2 || ''} onChange={(e) => updateRow(idx, 'oth2', Number(e.target.value))} disabled={locked} /></td>
                          <td>
                            <input
                              type="text"
                              className="classic-erp-input w-full border-0 bg-transparent text-center"
                              data-enter-action="true"
                              value={row.bc}
                              onChange={(e) => updateRow(idx, 'bc', e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  advanceToNextBillRow(idx);
                                }
                              }}
                              disabled={locked}
                            />
                          </td>
                          <td className="text-right font-mono font-bold pr-1">{fmtAmt(row.netOs)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {!locked && !isOnAccount && (
                <div className="cash-bank-toolbar">
                  <button type="button" className="classic-erp-btn" onClick={() => setBillRows((r) => [...r, emptyBillRow()])}>+ Add Bill Row</button>
                  <button
                    type="button"
                    className="classic-erp-btn font-semibold text-blue-900 bg-blue-50 border-blue-300 hover:bg-blue-100"
                    disabled={!header.partyId}
                    onClick={() => {
                      if (!header.partyId) {
                        notifyWarning('Select Party first');
                        return;
                      }
                      if (header.accBill !== 'B') {
                        notifyWarning('Acc/Bill is "A" (on-account). Switch to "B" to allocate against bills.');
                        return;
                      }
                      if (!partyInvoices.length) {
                        notifyWarning('No outstanding bills found for this party.');
                        return;
                      }
                      setBillLookupTargetIdx(null);
                      setBillLookupOpen(true);
                    }}
                  >
                    Load Outstanding Bills {partyInvoices.length ? `(${partyInvoices.length})` : ''}
                  </button>
                  <span className="text-[10px] text-slate-500 self-center ml-2">
                    Enter / SpaceBar / F4 ⇒ Open O/S Bill · Enter on Adjust ⇒ Next Line · Shift+Enter ⇒ Jump to Footer/Save · Del ⇒ Delete Row
                  </span>
                </div>
              )}

              <div className="cash-bank-footer-grid">
                <div className="classic-erp-frame">
                  <div className="classic-erp-field classic-erp-field--lg" style={{ alignItems: 'start' }}>
                    <span className="classic-erp-label" style={{ paddingTop: 4 }}>Remark:</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
                      <input type="text" className="classic-erp-input w-full" value={footer.remark1} onChange={(e) => setFooter((f) => ({ ...f, remark1: e.target.value }))} disabled={locked} />
                      <input type="text" className="classic-erp-input w-full" value={footer.remark2} onChange={(e) => setFooter((f) => ({ ...f, remark2: e.target.value }))} disabled={locked} />
                    </div>
                  </div>
                  <div className="cash-bank-flags">
                    <label className="classic-erp-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" checked={footer.financeFlag} onChange={(e) => setFooter((f) => ({ ...f, financeFlag: e.target.checked }))} disabled={locked} />
                      Finance
                    </label>
                    <input type="number" className="classic-erp-input text-right" style={{ width: 80 }} value={footer.finance} onChange={(e) => setFooter((f) => ({ ...f, finance: Number(e.target.value) }))} disabled={locked || !footer.financeFlag} />
                    <div className="classic-erp-field classic-erp-field--xs">
                      <span className="classic-erp-label">UnPaid:</span>
                      <input
                        type="text"
                        className="classic-erp-input text-right font-mono"
                        style={amountMismatch ? { color: '#b91c1c', fontWeight: 700 } : undefined}
                        value={fmtAmt(unpaidTotal)}
                        readOnly
                      />
                    </div>
                    <div className="classic-erp-field classic-erp-field--xs">
                      <span className="classic-erp-label">Paid:</span>
                      <input type="text" className="classic-erp-input text-right font-mono font-bold" value={fmtAmt(paidTotal)} readOnly />
                    </div>
                  </div>
                </div>
                <div className="classic-erp-frame" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ flex: 1, minHeight: 40, borderRadius: 4, border: '1px solid #f59e0b', background: '#fff59d', padding: '4px 6px', fontSize: 11, fontFamily: 'monospace', display: 'flex', flexWrap: 'wrap', gap: '2px 6px', alignContent: 'flex-start' }}>
                    <span>( B.AMT- {fmtAmt(breakdownTotals.billAmt)} )</span>
                    <span>( TDS- {fmtAmt(breakdownTotals.tds)} )</span>
                    <span>( RG- {fmtAmt(breakdownTotals.rg)} )</span>
                    <span>( CLAIM- {fmtAmt(breakdownTotals.claim)} )</span>
                    <span>( RD- {fmtAmt(breakdownTotals.rd)} )</span>
                    <span>( DISC- {fmtAmt(breakdownTotals.discount)} )</span>
                    <span>( INT- {fmtAmt(breakdownTotals.interest)} )</span>
                    <span>( OTH1- {fmtAmt(breakdownTotals.oth1)} )</span>
                    <span>( OTH2- {fmtAmt(breakdownTotals.oth2)} )</span>
                  </div>
                  {/* Receipt vs allocation, recomputed on every keystroke (spec §6). */}
                  <div
                    style={{
                      border: `1px solid ${amountMismatch ? '#dc2626' : '#cbd5e1'}`,
                      background: amountMismatch ? '#fee2e2' : '#f8fafc',
                      borderRadius: 4,
                      padding: '3px 6px',
                      fontSize: 11,
                      display: 'grid',
                      gridTemplateColumns: 'auto auto',
                      gap: '1px 8px',
                    }}
                  >
                    <span className="text-slate-600">Received</span>
                    <span className="text-right font-mono font-bold">{fmtAmt(receivedAmount)}</span>
                    <span className="text-slate-600">Allocated ({allocatedBillCount} bill{allocatedBillCount === 1 ? '' : 's'})</span>
                    <span className="text-right font-mono font-bold">{fmtAmt(paidTotal)}</span>
                    <span className={amountMismatch ? 'text-red-700 font-bold' : 'text-slate-600'}>
                      {amountMismatch ? 'Check Amount' : 'Difference'}
                    </span>
                    <span className={`text-right font-mono font-bold ${amountMismatch ? 'text-red-700' : 'text-green-700'}`}>
                      {fmtAmt(unpaidTotal)}
                    </span>
                  </div>
                  <div className="text-center text-xs text-slate-500">AVG DAYS: {avgDays.toFixed(2)}</div>
                  <div className="bg-red-700 text-white text-center text-xs font-bold py-1 rounded">Chq. Return Status</div>
                  <button
                    type="button"
                    className="text-blue-700 text-xs underline self-center"
                    onClick={() => notifyWarning(
                      `Enter moves to the next field: Party → ${isBank ? 'Bank' : 'Cash'} → Amount → Acc/Bill → BillNo. ` +
                      'Enter on BillNo opens the bill lookup; picking a bill allocates it and jumps to the next line. ' +
                      'Ctrl+Del clears a line. Acc/Bill=A posts on-account with no bill rows.'
                    )}
                  >
                    Help
                  </button>
                </div>
              </div>

              {error && <p className="text-red-600 font-bold text-xs uppercase px-1">{error}</p>}

              <div className="classic-erp-field" style={{ maxWidth: 360, gridTemplateColumns: '48px 1fr auto', gap: 8 }}>
                <span className="classic-erp-label">Find:</span>
                <input type="text" className="classic-erp-input" placeholder="Voucher No / Party / Slip" value={findQuery} onChange={(e) => setFindQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleFind()} />
                <span className="text-xs text-slate-500 whitespace-nowrap">{viewList.length} voucher(s)</span>
              </div>
            </div>

            <div className="classic-erp-form-footer flex-wrap">
              <ErpKeyboardHintBar
                items={[
                  ...FORM_KEYBOARD_HINTS,
                  { keys: 'F3', label: 'Find' },
                  { keys: '+/−', label: 'Next/Prev' },
                  { keys: 'F4', label: 'Bill' },
                  { keys: 'Space', label: 'O/S' },
                ]}
                dense
                className="w-full basis-full mb-0.5"
              />
              <button className="classic-erp-btn" type="button" onClick={handleNew} disabled={readOnly || mode === 'Add' || mode === 'Edit'}>New</button>
              <button className="classic-erp-btn" type="button" onClick={handleEdit} disabled={readOnly || mode !== 'View' || !selectedVoucherId}>Edit</button>
              <button
                className="classic-erp-btn btn-blue"
                type="button"
                data-enter-save
                onClick={handleSave}
                disabled={locked || saving || bootLoading || noBookLedger}
                title={
                  receivedAmount <= 0
                    ? `Please enter a valid ${voucherType === 'Payment' ? 'Payment' : 'Receipt'} Amount`
                    : amountMismatch
                      ? 'Check Amount: total Adjust must exactly equal the Amount'
                      : undefined
                }
              >
                <SaveButtonLabel saving={saving} />
              </button>
              <button className="classic-erp-btn" type="button" onClick={handleCancel} disabled={locked}>Cancel</button>
              <button className="classic-erp-btn font-bold bg-amber-100 border-amber-400 text-amber-900" type="button" onClick={handleOpenFindModal} title="Quick Find (F3)">Find (F3)</button>
              <button className="classic-erp-btn btn-red" type="button" onClick={handleDelete} disabled={readOnly || !selectedVoucherId || mode !== 'View'} title="Reverses posted voucher — ledger entries and bill outstanding are undone, not hard-deleted">Delete</button>
              <button className="classic-erp-btn" type="button" onClick={onClose}>Exit</button>
              <button className="classic-erp-btn font-bold text-blue-800" type="button" onClick={() => setBankLedgerOpen(true)} disabled={!header.bankLedgerId} title="Open Bank/Cash Ledger (Zoom Ledger)">Zoom Ledger</button>
              {isBank && <button className="classic-erp-btn" type="button" onClick={() => notifyWarning('Cheque return — use Bank Reconciliation.')}>Cheq Rt</button>}
              <button className="classic-erp-btn" type="button" onClick={() => { setFindQuery(''); handleFind(); }}>Sp.Find</button>
              {isBankReceipt && <button className="classic-erp-btn" type="button" onClick={handlePrint}>Slip.Print</button>}
              {isBank && !isBankReceipt && <button className="classic-erp-btn" type="button" onClick={handlePrint}>Chq.Print</button>}
              <button className="classic-erp-btn" type="button" onClick={handlePrint}>{isBank ? 'Vou.Print' : 'Print'}</button>
              <button className="classic-erp-btn" type="button" title="Keyboard">K</button>
              <button className="classic-erp-btn" type="button" title="Head">{selectedBook?.head1 || 'Head'}</button>
            </div>
          </div>
        )}
      </ErpWindowedModal>

      <BillNoLookupModal
        isOpen={billLookupOpen}
        onClose={closeBillLookup}
        invoices={billLookupInvoices}
        partyName={selectedParty?.name || ''}
        receiptAmount={unallocatedFor(billLookupTargetIdx)}
        onSelect={handleBillSelect}
        onSelectMulti={handleMultiBillSelect}
      />

      <AccountMasterModal
        isOpen={bankMasterOpen}
        onClose={() => setBankMasterOpen(false)}
        initialData={selectedParty}
        initialTab="Bank Details"
        prefillBankName={header.partyBank}
        onSuccess={async () => {
          await fetchParties();
          setBankMasterOpen(false);
          notifySuccess(`P.Bank "${header.partyBank}" saved to party master`);
        }}
      />
      {/* Credit Note / Debit Note viewer — opened from the post-save discount toast */}
      <NoteModal
        isOpen={creditNoteModal.open}
        onClose={() => setCreditNoteModal((s) => ({ ...s, open: false }))}
        initialType={creditNoteModal.type}
        initialSide={creditNoteModal.side}
        initialNoteId={creditNoteModal.noteId}
      />

      {showFindModal && (
        <ErpFindOverlay
          title="FIND VOUCHER"
          search={findSearch}
          onSearch={(val) => { setFindSearch(val); setFindActiveIdx(0); }}
          inputRef={findInputRef}
          onKeyDown={handleFindKeyDown}
          countLabel="vouchers"
          rows={filteredVouchers.map((v) => ({
            id: v._id || v.id,
            no: v.voucherNo || '',
            party: v.partyName || v.partyId?.name || '—',
            meta: v.date ? new Date(v.date).toLocaleDateString('en-IN') : '—',
            amount: `₹${Number(v.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
            raw: v,
          }))}
          activeIdx={findActiveIdx}
          onSelect={(row) => {
            const v = row.raw || filteredVouchers.find((x) => String(x._id || x.id) === String(row.id));
            if (v) loadVoucher(v);
            setShowFindModal(false);
          }}
          onClose={() => setShowFindModal(false)}
        />
      )}

      {bankLedgerOpen && (
        <LedgerModal
          isOpen={bankLedgerOpen}
          onClose={() => setBankLedgerOpen(false)}
          initialLedgerId={header.bankLedgerId}
          autoRun={true}
        />
      )}
    </>
  );
};

export default CashBankBookModal;
