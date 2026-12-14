'use strict';

/**
 * JSM Bank / Cash Book Extra Reports:
 *   - Rpt_CB1_Reconsilation          (Reconciliation & Recon.Test — Read-Only Statement)
 *   - A_CashBankLedgerSingleSide     (Bank OD Intrest)
 *   - A_Bank_Receipt_Bill_Os_Details (Bank Voucher Print — Receipt Against Bill Details)
 */
const { orderRows, inList, inDateRange, round, MONTHS } = require('../jcEngine');
const ledgerEngine = require('../../ledgerEngineService');

function diffDays(a, b) {
  if (!a || !b) return 0;
  const da = new Date(a);
  const db = new Date(b);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return 0;
  return Math.max(0, Math.round((Date.UTC(db.getUTCFullYear(), db.getUTCMonth(), db.getUTCDate())
    - Date.UTC(da.getUTCFullYear(), da.getUTCMonth(), da.getUTCDate())) / 86400000));
}

const bankReconciliation = {
  async run(companyId, p = {}, deps = {}) {
    const mode = String(p.txType || 'Both');
    const tickStatus = String(p.status || 'All');
    const sortMode = String(p.sortBy || 'By Date');

    let rows = deps.rows;
    let bookBalance = Number(deps.bookBalance || 0);
    if (!rows) {
      const PaymentVoucher = require('../../../models/PaymentVoucher');
      const BankInstrument = require('../../../models/BankInstrument');
      const LedgerMaster = require('../../../models/LedgerMaster');

      const ledger = p.bankName
        ? await LedgerMaster.findOne({ companyId, name: p.bankName }).lean()
        : await LedgerMaster.findOne({ companyId, $or: [{ accountType: 'Bank' }, { group: 'Bank Accounts' }] }).lean();
      if (ledger) {
        // by id: by name the engine first looks for a party of that name (a bank is often also a
        // party) and tried to make a second "KOTAK BANK" ledger — the report failed with E11000
        const stmt = await ledgerEngine.getStatement(companyId, String(ledger._id), { from: p.from, to: p.to });
        bookBalance = Number(stmt.closingBalance || 0) * (stmt.closingBalanceType === 'Cr' ? -1 : 1);
      }

      const vFilter = { companyId, status: 'Posted' };
      if (ledger) vFilter.bankLedgerId = ledger._id;
      const [vouchers, instruments] = await Promise.all([
        PaymentVoucher.find(vFilter).lean(),
        BankInstrument.find({ companyId, ...(ledger ? { bankLedgerId: ledger._id } : {}) }).lean(),
      ]);
      const instByNo = new Map(instruments.map((i) => [String(i.instrumentNo || '').trim(), i]));
      // JSM import keeps the clear date on the bank line of the posting (T_TRANDATA.CLEAR_DATE)
      const postedClear = new Map();
      if (ledger && vouchers.length) {
        const AccountingEntry = require('../../../models/AccountingEntry');
        const entries = await AccountingEntry.find({ companyId, refId: { $in: vouchers.map((v) => v._id) }, 'lines.clearDate': { $exists: true } })
          .select('refId lines.ledgerId lines.clearDate').lean();
        for (const e of entries) {
          const line = (e.lines || []).find((l) => l.clearDate && String(l.ledgerId) === String(ledger._id));
          if (line) postedClear.set(String(e.refId), line.clearDate);
        }
      }
      rows = vouchers.map((v) => {
        const inst = instByNo.get(String(v.chequeNo || '').trim());
        // a date set on the Reconciliation screen (or set back to blank = null) wins over the imported one
        const clearDate = Object.prototype.hasOwnProperty.call(v, 'clearDate')
          ? (v.clearDate || null)
          : (postedClear.get(String(v._id)) || inst?.clearedDate || null);
        return {
          _id: String(v._id),
          ENT_NO: v.voucherNo || String(v._id),
          ENT_DATE: v.date,
          CHQ_DD_NO: v.chequeNo || '',
          BOOK: v.partyName || '',
          DEPOSITS: v.voucherType === 'Receipt' ? round(v.amount) : 0,
          WITHDRAWAL: v.voucherType === 'Payment' ? round(v.amount) : 0,
          CLEAR_DATE: clearDate,
          REMARK_1: v.narration || '',
          REMARK_2: v.remark2 || '',
        };
      });
      // JSM lists every posting on the bank account (VW_T_TRANDATA), not only bank-book vouchers:
      // cash deposited from the Cash Book, bank charges by JV, ... Those come from the journal; their
      // clear date is kept on the bank line itself (id "ae:<entry>:<line>").
      if (ledger) {
        const AccountingEntry = require('../../../models/AccountingEntry');
        const own = new Set(vouchers.map((v) => String(v._id)));
        const others = await AccountingEntry.find({
          companyId, status: 'Posted', isReversed: { $ne: true },
          refType: { $nin: ['Opening', 'Reversal'] }, 'lines.ledgerId': ledger._id,
        }).select('entryDate entryNo refId refType narration lines').lean();
        const nameIds = new Set();
        for (const e of others) for (const l of e.lines || []) if (l.ledgerId) nameIds.add(String(l.ledgerId));
        const names = new Map((await LedgerMaster.find({ _id: { $in: [...nameIds] } }).select('name').lean()).map((l) => [String(l._id), l.name]));
        for (const e of others) {
          if (e.refId && own.has(String(e.refId))) continue;
          (e.lines || []).forEach((l, idx) => {
            if (String(l.ledgerId) !== String(ledger._id)) return;
            const other = (e.lines || []).find((x) => String(x.ledgerId) !== String(ledger._id) && x.type !== l.type);
            rows.push({
              _id: `ae:${e._id}:${idx}`,
              ENT_NO: e.entryNo || String(e._id),
              ENT_DATE: e.entryDate,
              CHQ_DD_NO: '',
              BOOK: l.contraName || (other && names.get(String(other.ledgerId))) || e.narration || '',
              DEPOSITS: l.type === 'Dr' ? round(l.amount) : 0,
              WITHDRAWAL: l.type === 'Cr' ? round(l.amount) : 0,
              CLEAR_DATE: l.clearDate || null,
              REMARK_1: l.narration || e.narration || '',
              REMARK_2: '',
            });
          });
        }
      }
    }

    // The rows of JSM's Rpt_CB1_Reconsilation_DataGrid (its Load query, read from Jsm_Winsoft.exe):
    //   A  entries dated From..To                         (Record Status "Pending": only those with no clear date)
    //   B  entries before From with no clear date
    //   C  entries before From cleared after To
    //   D  entries outside From..To cleared within From..To
    // all of this year's company (CO_PATH); "Include LastYear" adds last year's. Type: 2-Receipt = deposits,
    // 3-Payment = withdrawals. "Clear" filters nothing in JSM's grid (only Pending is in its query).
    const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
    const F = p.from ? String(p.from).slice(0, 10) : '';
    const T = p.to ? String(p.to).slice(0, 10) : '';
    const fyOf = (ymd) => {
      const [y, m] = ymd.split('-').map(Number);
      return m >= 4 ? y : y - 1;
    };
    const fyBase = F ? fyOf(F) : (T ? fyOf(T) : null);
    const yearFrom = fyBase == null ? '' : `${fyBase - (String(p.includeLastYear || '').toUpperCase() === 'Y' || p.includeLastYear === true ? 1 : 0)}-04-01`;
    const yearTo = fyBase == null ? '' : `${fyBase + 1}-03-31`;
    const pendingOnly = tickStatus === 'Pending' && !(String(p.includeLastYear || '').toUpperCase() === 'Y' || p.includeLastYear === true);
    rows = rows.filter((r) => {
      const e = day(r.ENT_DATE);
      const c = day(r.CLEAR_DATE);
      if (yearFrom && (e < yearFrom || e > yearTo)) return false;
      if (mode === 'Receipt' && !(Number(r.DEPOSITS || 0) !== 0)) return false;
      if (mode === 'Payment' && !(Number(r.WITHDRAWAL || 0) !== 0)) return false;
      const inPeriod = (!F || e >= F) && (!T || e <= T);
      if (inPeriod) return pendingOnly ? !c : true;
      if (F && e < F && (!c || (T && c > T))) return true;
      return Boolean(c) && (!F || c >= F) && (!T || c <= T);
    });
    // JSM's Get_ClosingBalance: Deposit / Withdrawal = the listed entries not cleared by the To date
    // (no clear date, or one after To); Bank Statement = Ledger balance + Withdrawal - Deposit
    const clearedBy = (r) => Boolean(r.CLEAR_DATE) && (!T || day(r.CLEAR_DATE) <= T);
    let depNotClear = 0;
    let issNotClear = 0;
    for (const r of rows) {
      if (clearedBy(r)) continue;
      depNotClear = round(depNotClear + round(r.DEPOSITS || 0));
      issNotClear = round(issNotClear + round(r.WITHDRAWAL || 0));
    }

    const orderSpec = sortMode === 'By ClearDate'
      ? ['CLEAR_DATE', 'ENT_DATE']
      : (sortMode === 'By ChqNo' ? ['CHQ_DD_NO', 'ENT_DATE'] : ['ENT_DATE', 'CHQ_DD_NO']);
    const ordered = orderRows(rows, orderSpec);

    let runBal = 0;
    const out = ordered.map((r) => {
      runBal = round(runBal + round(r.DEPOSITS || 0) - round(r.WITHDRAWAL || 0));
      return { ...r, BAL_AMT: runBal };
    });

    const bankStmtBal = round(bookBalance - depNotClear + issNotClear);
    return {
      rows: out,
      summary: { bookBalance: round(bookBalance), depNotClear, issNotClear, bankStmtBal },
      grid: {
        layout: 'RUNTIME_BANK_RECON',
        variant: 1,
        groupColumns: [],
        groupDisplays: [],
        captions: {},
        title: `Bank Reconcilation Statment${p.bankName ? ` - ${p.bankName}` : ''}`,
        period: `FROM : ${p.fromText || p.from || ''}  To  ${p.toText || p.to || ''}`,
        notice: `Accounts Bal: ${bookBalance.toFixed(2)} | Cheq Deposited Not Clear: ${depNotClear.toFixed(2)} | Cheq Issued Not Clear: ${issNotClear.toFixed(2)} | Bank Statement Bal: ${bankStmtBal.toFixed(2)} (Read-only view)`,
        pageWise: false,
      },
    };
  },

  async options(companyId) {
    const LedgerMaster = require('../../../models/LedgerMaster');
    const ledgers = await LedgerMaster.find({ companyId, $or: [{ accountType: 'Bank' }, { group: { $in: ['Bank Accounts', 'Bank OD A/c', 'Cash-in-Hand'] } }] })
      .select('name')
      .lean();
    return { banks: ledgers.map((l) => l.name).filter(Boolean).sort() };
  },
};

const bankOdInterest = {
  async run(companyId, p = {}, deps = {}) {
    const rate = Number(p.interestRate ?? 0) || 0;
    const yearDays = Number(p.yearDays ?? 360) || 360;
    const interestMode = p.mode === 'Interest';
    const tillDate = p.to || new Date().toISOString().slice(0, 10);

    let accounts = deps.accounts;
    if (!accounts) {
      const LedgerMaster = require('../../../models/LedgerMaster');
      let bankNames = p.parties && p.parties.length ? p.parties : null;
      if (!bankNames) {
        const list = await LedgerMaster.find({ companyId, group: { $in: ['Bank Accounts', 'Bank OD A/c'] } }).select('name').lean();
        bankNames = list.map((l) => l.name).filter(Boolean);
      }
      accounts = await Promise.all(bankNames.map((n) => ledgerEngine.getStatement(companyId, n, { from: p.from, to: p.to })));
    }

    const rows = [];
    for (const stmt of accounts) {
      const lines = stmt.statement || [];
      let bal = Number(stmt.openingBalance || 0) * (stmt.openingBalanceType === 'Cr' ? -1 : 1);
      for (let i = 0; i < lines.length; i++) {
        const cur = lines[i];
        const dr = round(cur.debit || 0);
        const cr = round(cur.credit || 0);
        bal = round(bal + dr - cr);
        const nextDate = i + 1 < lines.length ? lines[i + 1].date : tillDate;
        const days = diffDays(cur.date, nextDate);
        // OD/CC interest accrues on overdrawn (negative / Cr) balance when Interest mode is active
        const odPrincipal = bal < 0 ? Math.abs(bal) : 0;
        const intAmt = interestMode && rate > 0 ? round((odPrincipal * rate / 100 / yearDays) * days) : 0;
        rows.push({
          BOOK: stmt.ledgerName || '',
          ENT_DATE: cur.date,
          PARTICULARS: cur.particulars || '',
          CHQ_NO: cur.chequeNo || '',
          DR_AMOUNT: dr,
          CR_AMOUNT: cr,
          CL_BAL: Math.abs(bal),
          DRCR: bal < 0 ? 'CR' : 'DR',
          DAYS: days,
          INT_RATE: rate,
          INT_AMT: intAmt,
        });
      }
    }

    return {
      rows,
      grid: {
        layout: 'RUNTIME_BANK_OD_INTEREST',
        variant: 1,
        groupColumns: ['BOOK'],
        groupDisplays: ['BOOK'],
        captions: {},
        title: `Bank ${interestMode ? 'OD Interest' : 'Ledger'} Report`,
        period: `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
        pageWise: p.printout === '2-PageWise',
      },
    };
  },

  async options(companyId) {
    const LedgerMaster = require('../../../models/LedgerMaster');
    const list = await LedgerMaster.find({ companyId, group: { $in: ['Bank Accounts', 'Bank OD A/c', 'Cash-in-Hand'] } })
      .select('name')
      .lean();
    return { parties: list.map((l) => l.name).filter(Boolean).sort() };
  },
};

const ORDER_MAP = {
  Bank: 'BANK',
  Party: 'PARTY',
  Register: 'BOOK',
  Month: 'MONTH',
  None: null,
};

const bankVoucherPrint = {
  async run(companyId, p = {}, deps = {}) {
    let rows = deps.rows;
    if (!rows) {
      const PaymentVoucher = require('../../../models/PaymentVoucher');
      require('../../../models/LedgerMaster');
      const vouchers = await PaymentVoucher.find({ companyId, status: 'Posted', voucherType: 'Receipt' })
        .populate('bankLedgerId', 'name')
        .lean();
      rows = [];
      for (const v of vouchers) {
        const dt = v.date ? new Date(v.date) : null;
        const month = dt ? MONTHS[dt.getUTCMonth()] : '';
        const items = (v.againstInvoices && v.againstInvoices.length)
          ? v.againstInvoices
          : [{ invoiceNo: v.intBillNo || '', billDate: v.date, billAmt: v.amount, amount: v.amount }];
        for (const a of items) {
          rows.push({
            SRAL_NO: v.voucherNo || '',
            REC_DATE: v.date,
            BANK: v.bankLedgerId?.name || '',
            BOOK: v.bookName || v.bankLedgerId?.name || '',
            PARTY: v.partyName || '',
            CHQ_NO: v.chequeNo || '',
            NCBILL_NO: a.invoiceNo || '',
            BILL_DATE: a.billDate || null,
            BILL_AMT: round(a.billAmt || 0),
            ADJUST: round(a.amount || 0),
            DISCOUNT: round(a.discount || 0),
            TDS: round(a.tds || 0),
            RG_AMT: round(a.rg || 0),
            NET_OS: round(a.netOs || 0),
            MONTH: month,
          });
        }
      }
    }

    if (p.from || p.to) rows = inDateRange(rows, 'REC_DATE', p.from, p.to);
    rows = inList(rows, 'BOOK', p.books);
    rows = inList(rows, 'PARTY', p.parties);

    const g1 = ORDER_MAP[p.orderBy1] ?? 'BANK';
    const g2 = ORDER_MAP[p.orderBy2] ?? null;
    const groupColumns = [g1, g2].filter(Boolean);
    return {
      rows: orderRows(rows, [...groupColumns, 'REC_DATE', { field: 'SRAL_NO', dir: 'asc', numeric: true }]),
      grid: {
        layout: 'RUNTIME_BANK_VOUCHER_PRINT',
        variant: 1,
        groupColumns,
        groupDisplays: groupColumns,
        captions: {},
        title: 'Bank Receipt Bill Net O/s. Report',
        period: `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
        pageWise: p.printout === '2-PageWise',
      },
    };
  },

  async options(companyId) {
    const PaymentVoucher = require('../../../models/PaymentVoucher');
    const vouchers = await PaymentVoucher.find({ companyId, status: 'Posted', voucherType: 'Receipt' })
      .populate('bankLedgerId', 'name')
      .select('bookName partyName bankLedgerId')
      .lean();
    const uniq = (vals) => [...new Set(vals.filter(Boolean))].sort();
    return {
      books: uniq(vouchers.map((v) => v.bookName || v.bankLedgerId?.name)),
      parties: uniq(vouchers.map((v) => v.partyName)),
    };
  },
};

module.exports = { bankReconciliation, bankOdInterest, bankVoucherPrint };

