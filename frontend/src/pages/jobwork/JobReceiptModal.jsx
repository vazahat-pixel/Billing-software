import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ErpTopLayer from '../../components/erp/ErpTopLayer';
import { ERPSelect } from '../../components/forms/FormElements';
import { ERPCombobox } from '../../components/erp';
import ErpWindowedModal from '../../components/erp/ErpWindowedModal';
import useStore from '../../store/useStore';
import { toast } from '../../store/useToastStore';
import { erpConfirmDeleteLine } from '../../utils/confirm';
import { ErpBusyOverlay, SaveButtonLabel } from '../../components/ui/loaders';
import { handleFormEnterKeyDown, handleFormArrowKeyDown, focusNextField } from '../../utils/formEnterNavigation';
import AccountMasterModal from '../masters/AccountMasterModal';
import { isJobWorkEntry } from '../../utils/jobWorkKind';
import { isJobWorkParty } from '../../utils/partyFilter';
import JobWorkPrint from '../../components/print/JobWorkPrint';
import { Plus, Trash2 } from 'lucide-react';
import {
  blankLine,
  calcJobReceipt,
  jobToLine,
  PQK_OPTIONS,
  RCM_OPTIONS,
  TYPE_OPTIONS,
  lineJobAmt,
  lineShortagePct,
} from './jobReceiptCalc';
import JobLotLookupModal from './JobLotLookupModal';
import { buildReceiptBills, pqkOf, storedBillTotals, billYmd } from './receiptBills';

const today = () => new Date().toISOString().split('T')[0];

const weekday = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-IN', { weekday: 'short' });
  } catch {
    return '';
  }
};

const emptyHeader = (book) => ({
  serialNo: '1',
  date: today(),
  reverseCharge: 'No',
  billChNo: '',
  broker: '',
  hsnCd: '',
  type: 'INVOICE IN STATE',
  partyId: '',
  gstin: '',
  book: book || 'JOB WORK RECEIVE BOOK',
});

const emptyFooter = () => ({
  addAmt: '',
  addLabel: '',
  lessAmt: '',
  lessLabel: '',
  otherLess1Amt: '',
  otherLess1Label: '',
  otherLess2Amt: '',
  otherLess2Label: '',
  tdsOnAmount: '',
  tdsPercent: '',
  dueDays: '',
  dueDate: '',
  remark: '',
  taxRate: '5',
  roundOff: '',
  rcmCharge: '',
});

const JobReceiptModal = ({ isOpen, onClose, selectedBook = null, onOpenPayment = null, initialJobId = null }) => {
  const { jobWorkEntries, parties, items: storeItems, fetchJobs, fetchParties, receiveFromMill } = useStore();

  const [mode, setMode] = useState('Add');
  const [findOpen, setFindOpen] = useState(false);
  const [findSearch, setFindSearch] = useState('');
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const findInputRef = useRef(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [selectedReceiptId, setSelectedReceiptId] = useState('');
  // the bill on screen when it is a JSM bill (one Serial = one bill, its lines may be on several challans)
  const [viewBill, setViewBill] = useState(null);
  const [header, setHeader] = useState(emptyHeader(selectedBook));
  const [footer, setFooter] = useState(emptyFooter());
  const [lines, setLines] = useState([blankLine()]);
  const [saving, setSaving] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const [lotLookupOpen, setLotLookupOpen] = useState(false);
  const [lotLookupTargetIdx, setLotLookupTargetIdx] = useState(null);
  const [lotEntryValue, setLotEntryValue] = useState('');
  const [accountModal, setAccountModal] = useState(null);

  const locked = mode === 'View';
  const titleBook = selectedBook || header.book || 'JOBWORK BOOK';

  // Job Receive only handles Job Work challans — never Mill/Process challans
  const jobOnlyEntries = useMemo(
    () => (jobWorkEntries || []).filter(isJobWorkEntry),
    [jobWorkEntries]
  );

  const sortedReceipts = useMemo(() => {
    const list = jobOnlyEntries.filter((j) => j.status === 'Received' || j.status === 'Partial');
    return list.sort((a, b) => {
      const numA = parseInt(String(a.billChNo || a.challanNo || a.jobCardNo || '').replace(/\D/g, ''), 10);
      const numB = parseInt(String(b.billChNo || b.challanNo || b.jobCardNo || '').replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return new Date(a.receiveDate || a.issueDate || a.createdAt || 0) - new Date(b.receiveDate || b.issueDate || b.createdAt || 0);
    });
  }, [jobOnlyEntries]);

  // what +/- and the opening record walk through: bill by bill, as JSM
  const receiptBills = useMemo(() => buildReceiptBills(jobOnlyEntries), [jobOnlyEntries]);

  const filteredReceipts = useMemo(() => {
    const q = findSearch.trim().toLowerCase();
    if (!q) return sortedReceipts;
    return sortedReceipts.filter((j) => {
      const billNo = String(j.billChNo || j.challanNo || j.jobCardNo || '').toLowerCase();
      const numOnly = billNo.replace(/\D/g, '');
      const mill = String(j.workerId?.name || '').toLowerCase();
      const item = String(j.lotId?.itemName || '').toLowerCase();
      return billNo.includes(q) || numOnly.includes(q) || mill.includes(q) || item.includes(q);
    });
  }, [sortedReceipts, findSearch]);

  const handleOpenFindModal = () => {
    setFindSearch('');
    const currentIdx = sortedReceipts.findIndex((j) => String(j._id || j.id) === String(selectedReceiptId));
    setFindActiveIdx(currentIdx >= 0 ? currentIdx : Math.max(0, sortedReceipts.length - 1));
    setFindOpen(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      try { findInputRef.current?.select(); } catch { }
    }, 50);
  };

  const handleFindKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setFindOpen(false);
      return;
    }

    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.min(prev + 1, filteredReceipts.length - 1));
      return;
    }

    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.min(prev + 1, filteredReceipts.length - 1));
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const job = filteredReceipts[findActiveIdx];
      if (job) {
        loadReceipt(job._id || job.id, 'Edit');
        setFindOpen(false);
        toast.success(`Receipt #${job.billChNo || job.challanNo || job.jobCardNo} loaded in Edit mode`);
      }
    }
  };

  const newBtnRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;

    const onKeyDown = (e) => {
      if (accountModal || lotLookupOpen || findOpen) return;
      if (e.target?.closest?.('[data-find-modal], [data-book-selection-modal], [data-command-palette], .erp-combobox-dropdown, [data-account-master-modal]')) return;

      if (e.key === 'F3' || (e.altKey && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        e.stopPropagation();
        handleOpenFindModal();
        return;
      }

      const prevKey = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus';
      const nextKey = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'Equal';
      if ((prevKey || nextKey) && !e.ctrlKey && !e.altKey && mode === 'View') {
        e.preventDefault();
        e.stopPropagation();
        const list = receiptBills || [];
        if (!list.length) return;
        const currentIdx = viewBill
          ? list.findIndex((b) => b.key === viewBill.key)
          : list.findIndex((b) => b.fromJob && String(b.jobId) === String(selectedReceiptId));
        let nextIdx = currentIdx + (prevKey ? -1 : 1);
        if (currentIdx === -1) nextIdx = prevKey ? list.length - 1 : 0;
        if (nextIdx >= 0 && nextIdx < list.length) loadBill(list[nextIdx]);
        return;
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && mode === 'View') {
        e.preventDefault();
        e.stopPropagation();
        handleNew();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        e.stopPropagation();
        handleNew();
        return;
      }

      if ((e.altKey && e.key.toLowerCase() === 'e') || e.key === 'F2') {
        if (selectedReceiptId && mode === 'View') {
          e.preventDefault();
          e.stopPropagation();
          if (viewBill) { toast.info('This bill came from JSM: it is shown as saved there (view only)'); return; }
          setMode('Edit');
          toast.info('Switched to Edit mode');
        }
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, selectedReceiptId, mode, findOpen, lotLookupOpen, accountModal, sortedReceipts, receiptBills, viewBill]);

  useEffect(() => {
    if (isOpen && mode === 'View') {
      const t = setTimeout(() => {
        if (newBtnRef.current && !newBtnRef.current.disabled) {
          newBtnRef.current.focus();
        }
      }, 60);
      return () => clearTimeout(t);
    }
  }, [isOpen, mode]);

  useEffect(() => {
    if (!isOpen) {
      setBootLoading(false);
      return;
    }
    let cancelled = false;
    const state = useStore.getState();
    const hasMasters = (state.parties || []).length > 0;
    if (!hasMasters) {
      setBootLoading(true);
    } else {
      setBootLoading(false);
    }

    // opened from a ledger row: the bill on that challan, otherwise the latest bill (bill by bill, as JSM)
    const showFirst = (entries) => {
      const jobs = (entries || []).filter(isJobWorkEntry);
      const bills = buildReceiptBills(jobs);
      const wanted = initialJobId ? jobs.find((j) => String(j._id || j.id) === String(initialJobId)) : null;
      const wantedBill = wanted
        ? bills.find((b) => b.bill && (wanted.processBills || []).includes(b.bill))
          || bills.find((b) => b.lines.some((l) => String(l.job._id || l.job.id) === String(initialJobId)))
        : null;
      if (wantedBill) loadBill(wantedBill);
      else if (wanted) loadReceipt(wanted._id || wanted.id, 'View');
      else if (bills.length) loadBill(bills[bills.length - 1]);
      return Boolean(wanted || bills.length);
    };
    const shown = showFirst(state.jobWorkEntries);

    const backgroundTasks = [];
    if (!hasMasters) backgroundTasks.push(fetchParties?.());
    backgroundTasks.push(fetchJobs());

    Promise.all(backgroundTasks)
      .then(() => {
        if (cancelled) return;
        // nothing was loaded yet when the window opened
        if (!shown) showFirst(useStore.getState().jobWorkEntries);
      })
      .catch(() => { })
      .finally(() => {
        if (!cancelled) setBootLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialJobId]);

  useEffect(() => {
    if (isOpen && selectedBook) {
      setHeader((h) => ({ ...h, book: selectedBook }));
    }
  }, [isOpen, selectedBook]);

  // Job Receive is against the Job Worker/mill you sent material to — Customers, plain
  // Suppliers-of-goods etc. showing up here was the exact confusion this list should avoid.
  const partyOptions = useMemo(() => {
    const list = (parties || []).filter(isJobWorkParty);
    const partyIds = new Set(list.map((p) => String(p._id || p.id)));
    jobOnlyEntries.forEach((j) => {
      if (j.workerId) {
        const id = String(typeof j.workerId === 'object' ? j.workerId._id || j.workerId.id : j.workerId);
        const name = typeof j.workerId === 'object' ? j.workerId.name : null;
        if (id && !partyIds.has(id) && name) {
          list.push({ _id: id, id, name, gstin: j.workerId.gstin || '' });
          partyIds.add(id);
        }
      }
    });
    return list.map((p) => ({
      value: p._id || p.id,
      label: p.name,
      gstin: p.gstin || '',
    }));
  }, [parties, jobOnlyEntries]);

  const selectedPartyObj = useMemo(
    () => (parties || []).find((p) => String(p._id || p.id) === String(header.partyId)),
    [parties, header.partyId]
  );

  const partyBal = useMemo(() => {
    if (!selectedPartyObj) return null;
    return Number(selectedPartyObj.closingBalance ?? selectedPartyObj.balance ?? 0);
  }, [selectedPartyObj]);

  const pendingJobs = useMemo(
    () => jobOnlyEntries.filter((j) => {
      const s = String(j.status || '').toLowerCase();
      if (s === 'received' || s === 'cancelled') return false;
      const issueQty = Number(j.issueQty) || 0;
      const issuePcs = Number(j.issuePcs) || 0;
      const recvQty = Number(j.receivedQty) || 0;
      const recvPcs = Number(j.receivedPcs) || 0;
      const remQty = issueQty - recvQty;
      const remPcs = issuePcs - recvPcs;
      return s === 'issued' || s === 'partial' || remQty > 0.01 || remPcs > 0;
    }),
    [jobOnlyEntries]
  );

  const receivedJobs = useMemo(
    () => jobOnlyEntries.filter((j) => String(j.status || '').toLowerCase() === 'received'),
    [jobOnlyEntries]
  );

  const receiptOptions = useMemo(
    () =>
      receivedJobs.map((j) => ({
        value: j._id,
        label: `${j.jobCardNo} · ${j.workerId?.name || 'Party'} · ₹${Number(j.processCharges || 0).toFixed(2)}`,
      })),
    [receivedJobs]
  );

  const partyPendingJobs = useMemo(() => {
    if (!header.partyId) return pendingJobs;
    const targetPartyObj = (parties || []).find((p) => String(p._id || p.id) === String(header.partyId));
    const targetName = (targetPartyObj?.name || '').trim().toLowerCase();
    const targetId = String(header.partyId).trim();

    return pendingJobs.filter((j) => {
      const rawWorker = j.workerId;
      const workerIdStr = String(
        (typeof rawWorker === 'object' ? rawWorker?._id || rawWorker?.id : rawWorker) ||
        (typeof j.partyId === 'object' ? j.partyId?._id || j.partyId?.id : j.partyId) ||
        ''
      ).trim();

      if (workerIdStr && workerIdStr === targetId) return true;

      const workerName = String(
        j.workerId?.name || j.workerName || j.partyName || j.partyId?.name || j.weaver || ''
      ).trim().toLowerCase();

      if (targetName && workerName && (workerName === targetName || workerName.includes(targetName) || targetName.includes(workerName))) {
        return true;
      }

      return false;
    });
  }, [pendingJobs, header.partyId, parties]);

  // JSM's Add / Less / Other Less: the first box is a %, the amount follows from the gross (it can still be typed over)
  const pctOf = (v) => (/^\s*\d+(\.\d+)?\s*%?\s*$/.test(String(v || '')) ? Number.parseFloat(v) : null);
  const setPct = (labelKey, amtKey, v) => {
    const p = pctOf(v);
    const gross = calcJobReceipt(lines, { ...footer, addAmt: 0, lessAmt: 0, otherLess1Amt: 0, otherLess2Amt: 0 }, header).gross;
    setFooter({ ...footer, [labelKey]: v, ...(p !== null ? { [amtKey]: String(Math.round(gross * p) / 100) } : {}) });
  };

  const calc = useMemo(() => {
    const c = calcJobReceipt(lines, footer, header);
    // a JSM bill on screen shows the totals JSM stored (TDS rounded, Net after round off), not a re-calculation
    const stored = viewBill && mode === 'View' ? storedBillTotals(viewBill) : null;
    if (!stored) return c;
    const amtByLine = new Map(viewBill.lines.map(({ receipt }, i) => [i, Number(receipt?.amount) || 0]));
    return { ...c, ...stored, linesWithAmt: c.linesWithAmt.map((l, i) => ({ ...l, jobAmt: amtByLine.get(i) ?? l.jobAmt })) };
  }, [lines, footer, header, viewBill, mode]);

  const gridTotals = useMemo(
    () =>
      (lines || []).reduce(
        (acc, l) => ({
          pcs: acc.pcs + (Number(l.recPcs) || 0),
          sendMts: acc.sendMts + (Number(l.issueMtsRef) || 0),
          recMts: acc.recMts + (Number(l.recMts) || 0),
        }),
        { pcs: 0, sendMts: 0, recMts: 0 }
      ),
    [lines]
  );

  const setLine = useCallback((idx, patch) => {
    setLines((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      next[idx].jobAmt = lineJobAmt(next[idx]);
      return next;
    });
  }, []);

  const getNextSerialNo = useCallback(() => {
    const list = jobOnlyEntries;
    let max = 0;
    list.forEach((j) => {
      const num = parseInt(String(j.serialNo || j.billChNo || '').replace(/\D/g, ''), 10);
      if (!isNaN(num) && num > max) max = num;
    });
    const receivedCount = list.filter((j) => j.status === 'Received' || j.status === 'Partial').length;
    return String(Math.max(max, receivedCount) + 1);
  }, [jobOnlyEntries]);

  const addLine = () => setLines((prev) => [...prev, { ...blankLine(), srNo: prev.length + 1 }]);

  const removeLine = async (idx) => {
    if (locked) return;
    const ok = await erpConfirmDeleteLine();
    if (!ok) return;
    setLines((prev) => (prev.length <= 1 ? [blankLine()] : prev.filter((_, i) => i !== idx)));
  };

  const handlePartyChange = (partyId) => {
    const party = partyOptions.find((p) => String(p.value) === String(partyId));
    setHeader((h) => ({
      ...h,
      partyId: partyId || '',
      gstin: party?.gstin || '',
    }));
  };

  const openNewParty = (search = '') => {
    if (locked) return;
    setAccountModal({ name: search || '', group: 'CREDITORS FOR JOBWORK', type: 'Job Worker' });
  };

  const handleAccountSuccess = (newAccount) => {
    const id = newAccount?._id || newAccount?.id || '';
    setHeader((h) => ({
      ...h,
      partyId: id,
      gstin: newAccount?.gstin || '',
    }));
    setAccountModal(null);
    setTimeout(() => {
      const el = document.getElementById('job-rec-party');
      if (el) focusNextField(el);
    }, 120);
  };

  const loadPendingChallans = () => {
    const list = partyPendingJobs.length > 0 ? partyPendingJobs : pendingJobs;
    if (list.length === 0) {
      toast.info('No pending issued challans found. Please issue a job first from Mill Issue / Job Issue.');
      return;
    }
    setLines(list.map(jobToLine));
    if (partyPendingJobs.length > 0) {
      toast.success(`Loaded ${partyPendingJobs.length} pending challan(s)`);
    } else {
      toast.success(`Loaded ${pendingJobs.length} pending challan(s)`);
    }
  };

  const lotLookupJobs = partyPendingJobs.length > 0 ? partyPendingJobs : pendingJobs;

  /** Classic ERP "Press ALT+L To LotNo Entry" — opens which pending bill/challan to receive against for a lot. */
  const openLotLookup = (targetIdx = null) => {
    if (locked) return;
    if (lotLookupJobs.length === 0) {
      toast.info(header.partyId ? 'No pending challans for this party' : 'No pending Mill Issue challans to receive');
      return;
    }
    setLotLookupTargetIdx(targetIdx);
    setLotLookupOpen(true);
  };

  const handleLotSelect = (job) => {
    const newLine = jobToLine(job);
    const targetIdx = lotLookupTargetIdx != null ? lotLookupTargetIdx : Math.max(0, lines.findIndex((l) => !l.jobId));
    setLines((prev) => {
      if (lotLookupTargetIdx == null) {
        const firstBlankIdx = prev.findIndex((l) => !l.jobId);
        if (firstBlankIdx === -1) return [...prev, newLine];
        const next = [...prev];
        next[firstBlankIdx] = newLine;
        return next;
      }
      const next = [...prev];
      next[lotLookupTargetIdx] = newLine;
      return next;
    });
    if (!header.partyId && job.workerId) {
      const workerId = job.workerId?._id || job.workerId;
      const party = partyOptions.find((p) => String(p.value) === String(workerId));
      setHeader((h) => ({ ...h, partyId: workerId, gstin: party?.gstin || job.workerId?.gstin || '' }));
    }
    setLotEntryValue('');
    toast.success(`Loaded Lot ${newLine.lotNo || newLine.chlnNo} for receipt`);
    setTimeout(() => {
      const row = document.querySelector(`tr[data-row-idx="${targetIdx}"]`);
      const targetInput = row?.querySelector('input[data-col-key="recPcs"]') || row?.querySelector('input');
      targetInput?.focus();
      try { targetInput?.select(); } catch {}
    }, 60);
  };

  const handleHeaderKeyDown = (e) => {
    if (e.altKey && String(e.key).toLowerCase() === 'l') {
      e.preventDefault();
      openLotLookup(null);
    }
  };

  const handleNew = () => {
    setMode('Add');
    setViewBill(null);
    setSelectedReceiptId('');
    setFindOpen(false);
    const nextSr = getNextSerialNo();
    setHeader({ ...emptyHeader(selectedBook), serialNo: nextSr || '1' });
    setFooter(emptyFooter());
    setLines([blankLine()]);
    setTimeout(() => {
      const el = document.getElementById('job-rec-serial');
      if (el && !el.disabled) {
        el.focus();
        try { el.select(); } catch { /* ignore */ }
      }
    }, 60);
  };

  const handleEdit = () => {
    if (!selectedReceiptId) return toast.warning('Find a receipt to edit');
    if (viewBill) return toast.info('This bill came from JSM: it is shown as saved there (view only)');
    setMode('Edit');
  };

  const handleCancel = () => {
    if (viewBill) { loadBill(viewBill); return; }
    if (selectedReceiptId) {
      loadReceipt(selectedReceiptId, 'View');
      setMode('View');
      requestAnimationFrame(() => {
        document.querySelector('[data-erp-job-receipt-new="true"]')?.focus();
      });
    } else {
      handleNew();
    }
  };

  /** Show one bill: a JSM bill with its own lines and stored footer, or a challan saved here as before. */
  const loadBill = (b) => {
    if (!b) return;
    if (b.fromJob) { loadReceipt(b.jobId, 'View'); return; }
    const first = b.lines[0]?.job;
    const jsm = b.bill?.jsm || {};
    setSelectedReceiptId(String(first?._id || first?.id || ''));
    setViewBill(b);
    setMode('View');
    const igst = Number(b.bill?.igst) || 0;
    setHeader({
      serialNo: b.serialNo || jsm.serialNo || '',
      date: billYmd(b.date) || today(),
      reverseCharge: String(jsm.rcm || '').toLowerCase() === 'yes' ? 'Yes' : 'No',
      billChNo: b.billNo || '',
      broker: '',
      hsnCd: jsm.hsn || '',
      type: igst > 0 ? 'INVOICE OUT STATE' : 'INVOICE IN STATE',
      partyId: b.partyId || '',
      gstin: first?.workerId?.gstin || '',
      book: selectedBook || 'JOB WORK RECEIVE BOOK',
    });
    const pct = (v) => (Number(v) ? Number(v).toFixed(2) : '');
    const amt = (v) => (Number(v) ? String(v) : '');
    const gstPer = (Number(jsm.sgstPer) || 0) + (Number(jsm.cgstPer) || 0) || Number(jsm.igstPer) || 0;
    setFooter({
      ...emptyFooter(),
      addLabel: pct(jsm.per1), addAmt: amt(jsm.amt1),
      lessLabel: pct(jsm.per2), lessAmt: amt(jsm.amt2),
      otherLess1Label: pct(jsm.per3), otherLess1Amt: amt(jsm.amt3),
      otherLess2Label: pct(jsm.per4), otherLess2Amt: amt(jsm.amt4),
      tdsOnAmount: amt(jsm.onTdsAmt), tdsPercent: Number(jsm.tdsPer) ? String(jsm.tdsPer) : '',
      dueDays: jsm.dueDays ? String(jsm.dueDays) : '', dueDate: billYmd(jsm.dueDate) && jsm.dueDays ? billYmd(jsm.dueDate) : '',
      remark: jsm.remark1 || '',
      taxRate: gstPer ? String(gstPer) : (b.bill ? '0' : '5'),
      roundOff: amt(jsm.roundOff),
      rcmCharge: amt(jsm.rcmAmt),
    });
    const itemName = (id) => (storeItems || []).find((it) => String(it._id || it.id) === String(id))?.name || '';
    setLines(b.lines.map(({ job, receipt: r }, i) => {
      const line = jobToLine(job);
      return {
        ...line,
        id: `${line.id}-${i}`,
        finishItem: itemName(r.itemId) || line.finishItem,
        issuePcsRef: r.pcs ?? '',
        issueMtsRef: r.greyQty ?? r.sndQty ?? '',
        recPcs: r.pcs ?? '',
        recMts: r.finishQty ?? r.recQty ?? '',
        jRate: Number(r.rate) ? Number(r.rate).toFixed(2) : '',
        pqk: pqkOf(r),
        jobAmt: Number(r.amount) || 0,
      };
    }));
  };

  const loadReceipt = (jobId, targetMode = 'Edit') => {
    const job = jobOnlyEntries.find((j) => String(j._id || j.id) === String(jobId));
    if (!job) return;
    setViewBill(null);
    setSelectedReceiptId(jobId);
    setMode(targetMode);
    const receiptIdx = sortedReceipts.findIndex((j) => String(j._id || j.id) === String(jobId));
    const autoSr = String(receiptIdx >= 0 ? receiptIdx + 1 : '1');
    setHeader({
      serialNo: job.serialNo || autoSr,
      date: job.receiveDate ? String(job.receiveDate).split('T')[0] : (job.issueDate ? String(job.issueDate).split('T')[0] : today()),
      reverseCharge: 'No',
      // the receipt's own bill number / type (saved since 12-22); older receipts fall back to the challan
      billChNo: job.billGpNo || job.billChNo || job.challanNo || job.jobCardNo || '',
      broker: '',
      hsnCd: '',
      type: job.billType || 'INVOICE IN STATE',
      partyId: job.workerId?._id || job.workerId || '',
      gstin: job.workerId?.gstin || '',
      book: selectedBook || 'JOB WORK RECEIVE BOOK',
    });

    let derivedTaxRate = '5';
    const gstAmt = Number(job.processGstAmount || 0);
    const charges = Number(job.processCharges || 0);
    if (gstAmt > 0 && charges > 0) {
      const pct = (gstAmt / charges) * 100;
      if (pct >= 1 && pct <= 30) {
        derivedTaxRate = pct.toFixed(2);
      }
    }

    // the bill footer as it was typed (saved with the receipt since 12-22)
    const bf = job.billFooter || null;
    const txt = (v) => (Number(v) ? String(v) : '');
    setFooter({
      ...emptyFooter(),
      taxRate: bf && bf.taxRate != null ? String(bf.taxRate) : derivedTaxRate,
      remark: (bf && bf.remark) || job.remark || '',
      ...(bf ? {
        addLabel: bf.addPer || '', addAmt: txt(bf.addAmt),
        lessLabel: bf.lessPer || '', lessAmt: txt(bf.lessAmt),
        otherLess1Label: bf.otherLess1Per || '', otherLess1Amt: txt(bf.otherLess1Amt),
        otherLess2Label: bf.otherLess2Per || '', otherLess2Amt: txt(bf.otherLess2Amt),
        tdsOnAmount: txt(bf.tdsOnAmount), tdsPercent: txt(bf.tdsPercent),
        roundOff: bf.roundOff != null ? String(bf.roundOff) : '',
        rcmCharge: txt(bf.rcmCharge), dueDays: txt(bf.dueDays),
        dueDate: bf.dueDate ? String(bf.dueDate).slice(0, 10) : '',
      } : {}),
    });
    if (bf) setHeader((h) => ({ ...h, hsnCd: bf.hsn || h.hsnCd, reverseCharge: bf.reverseCharge || h.reverseCharge, broker: bf.broker || h.broker }));
    setLines(() => {
      const line = jobToLine(job);
      line.recPcs = job.receivedPcs ?? '';
      line.recMts = job.receivedQty ?? '';
      line.jobAmt = lineJobAmt(line);
      return [line];
    });
  };

  const handleSave = async (e) => {
    e?.preventDefault?.();
    if (!header.partyId) {
      toast.warning('Select Job Party');
      return;
    }

    const receivable = calc.linesWithAmt.filter(
      (l) => l.jobId && (Number(l.recMts) > 0 || Number(l.recPcs) > 0)
    );
    if (receivable.length === 0) {
      toast.warning('Add at least one line with received qty and linked challan');
      return;
    }

    setSaving(true);
    let ok = 0;
    // JSM posts the bill: party Cr NET_TOT (taxable after Add / Less + GST + round off), TDS Dr party / Cr TDS ON
    // JOBWORK. Each challan line carries its share of the taxable and GST (the last line takes the paise left over),
    // the first line the bill's round off and TDS; every line keeps the footer as typed, to show it again.
    const recGross = receivable.reduce((sum, l) => sum + (Number(l.jobAmt) || 0), 0);
    const shareOf = (total, l, i, done) => (i === receivable.length - 1
      ? Number((total - done).toFixed(2))
      : Number(((recGross > 0 ? (Number(l.jobAmt) || 0) / recGross : 1 / receivable.length) * total).toFixed(2)));
    const billFooter = {
      addPer: footer.addLabel || '', addAmt: Number(footer.addAmt) || 0,
      lessPer: footer.lessLabel || '', lessAmt: Number(footer.lessAmt) || 0,
      otherLess1Per: footer.otherLess1Label || '', otherLess1Amt: Number(footer.otherLess1Amt) || 0,
      otherLess2Per: footer.otherLess2Label || '', otherLess2Amt: Number(footer.otherLess2Amt) || 0,
      tdsOnAmount: Number(footer.tdsOnAmount) || 0, tdsPercent: Number(footer.tdsPercent) || 0, tdsAmount: calc.tdsAmt,
      taxRate: Number(footer.taxRate) || 0, roundOff: calc.roundOff, gross: Number(calc.gross) || 0,
      taxable: calc.taxable, gst: calc.totalGst, net: calc.net, final: calc.final,
      remark: footer.remark || '', hsn: header.hsnCd || '', reverseCharge: header.reverseCharge || 'No',
      rcmCharge: Number(footer.rcmCharge) || 0, dueDays: Number(footer.dueDays) || 0, dueDate: footer.dueDate || null,
      broker: header.broker || '', lineCount: receivable.length,
    };
    let taxDone = 0;
    let gstDone = 0;
    try {
      for (const [lineIdx, line] of receivable.entries()) {
        const taxShare = shareOf(calc.taxable, line, lineIdx, taxDone);
        const gstShare = shareOf(calc.totalGst, line, lineIdx, gstDone);
        taxDone = Number((taxDone + taxShare).toFixed(2));
        gstDone = Number((gstDone + gstShare).toFixed(2));

        const recMts = Number(line.recMts) || 0;
        const recPcs = Number(line.recPcs) || 0;
        const targetJob = jobOnlyEntries.find((j) => String(j._id || j.id) === String(line.jobId));
        const prevRecvMts = Number(targetJob?.receivedQty || 0);
        const prevRecvPcs = Number(targetJob?.receivedPcs || 0);
        const totalIssueMts = Number(targetJob?.issueQty || line.issueMtsRef || 0);
        const totalIssuePcs = Number(targetJob?.issuePcs || line.issuePcsRef || 0);

        const newTotalMts = prevRecvMts + recMts;
        const newTotalPcs = prevRecvPcs + recPcs;

        // Is this receipt tranche completing the full issued quantity & pcs?
        const isFinal = (newTotalMts >= totalIssueMts - 0.01) && (newTotalPcs >= totalIssuePcs);

        await receiveFromMill({
          jobId: line.jobId,
          receivedQty: recMts,
          receivedPcs: recPcs,
          charges: taxShare,
          gstAmount: gstShare,
          // bill-level figures posted once, on the first line (JSM)
          roundOff: ok === 0 ? calc.roundOff : 0,
          postBillFooter: true,
          billFooter,
          serialNo: header.serialNo || getNextSerialNo(),
          // the bill's own number / date / type: without them the receipt reopened with none of its details
          billGpNo: String(header.billChNo || '').trim() || undefined,
          receiveDate: header.date || undefined,
          billType: header.type || undefined,
          srNo: ok + 1,
          isFinal,
          // TDS is a bill-level figure: kept on the first line, 0 on the rest (TDS reports count it once).
          tdsBase: ok === 0 ? (Number(footer.tdsOnAmount) || Number(calc.taxable) || 0) : 0,
          tdsLedgerName: 'TDS ON JOBWORK',
          tdsPercent: ok === 0 ? Number(footer.tdsPercent) || 0 : 0,
          tdsAmount: ok === 0 ? Number(calc.tdsAmt) || 0 : 0,
        });
        ok += 1;
      }
      toast.success(`Job receipt saved — ${ok} challan(s) received`);
      // JSM keeps the saved bill on screen (in View), with New focused for the next one
      const savedKey = { partyId: String(header.partyId || ''), billNo: String(header.billChNo || '').trim(), date: header.date };
      await fetchJobs();
      const bills = buildReceiptBills((useStore.getState().jobWorkEntries || []).filter(isJobWorkEntry));
      const saved = savedKey.billNo
        ? [...bills].reverse().find((b) => String(b.partyId) === savedKey.partyId && String(b.billNo || '').trim() === savedKey.billNo)
        : null;
      if (saved) loadBill(saved); else handleNew();
      setMode('View');
      requestAnimationFrame(() => {
        document.querySelector('[data-erp-job-receipt-new="true"]')?.focus();
      });
    } catch (err) {
      toast.error(err, { fallback: ok > 0 ? `Partial save: ${ok} received, then failed` : 'Failed to save job receipt' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => toast.warning('Delete from admin / reverse receive flow');
  /**
   * Build the print payload from the SAME state the form is rendering — header, the live
   * `lines`, and the already-computed `calc` totals — so the sheet can never disagree with
   * what is on screen. Nothing is re-derived or re-fetched here.
   */
  const printData = useMemo(() => {
    const rows = (calc.linesWithAmt || lines || []).filter(
      (l) => l.itemName || Number(l.recPcs) || Number(l.recMts) || Number(l.jobAmt)
    );
    return {
      book: header.book,
      partyName: partyOptions.find((p) => String(p.value) === String(header.partyId))?.label || '',
      broker: header.broker,
      serialNo: header.serialNo,
      billChNo: header.billChNo,
      date: header.date,
      lines: rows,
      totalPcs: rows.reduce((s, l) => Number(s) + (Number(l.recPcs) || 0), 0),
      totalQty: rows.reduce((s, l) => Number(s) + (Number(l.recMts) || 0), 0),
      gross: calc.gross,
      addAmt: footer.addAmt,
      lessAmt: footer.lessAmt,
      otherLess: (Number(footer.otherLess1Amt) || 0) + (Number(footer.otherLess2Amt) || 0),
      tdsPercent: footer.tdsPercent,
      tdsAmt: calc.tdsAmt,
      final: calc.final,
      remark: footer.remark,
    };
  }, [calc, lines, header, footer, partyOptions]);

  const handlePrint = () => {
    if (!printData.lines.length) return toast.warning('Nothing to print — add at least one receipt line');
    setPrintOpen(true);
  };

  const gridCols = [
    { key: 'chlnNo', label: 'ChInNo', w: 'w-[9%]', lookup: true },
    { key: 'itemName', label: 'ItemName', w: 'w-[18%]', readOnly: true },
    { key: 'finishItem', label: 'FinishItem', w: 'w-[10%]' },
    { key: 'cut', label: 'Cut', w: 'w-[5%]', align: 'right' },
    { key: 'recPcs', label: 'RecPcs', w: 'w-[5%]', align: 'right' },
    { key: 'recMts', label: 'RecMts', w: 'w-[7%]', align: 'right' },
    { key: 'chadti', label: 'Chadti', w: 'w-[6%]', align: 'right', computed: true },
    { key: 'dmgPcs', label: 'DmgPcs', w: 'w-[5%]', align: 'right' },
    { key: 'jRate', label: 'J.Rate', w: 'w-[6%]', align: 'right' },
    { key: 'pqk', label: 'PQK', w: 'w-[5%]' },
    { key: 'jobAmt', label: 'JobAmt', w: 'w-[10%]', align: 'right', readOnly: true },
    { key: 'cp', label: 'CP', w: 'w-[4%]' },
    { key: 'jobcardNo', label: 'JobcardNo', w: 'w-[8%]' },
  ];

  return (
    <>
      <ErpWindowedModal
        isOpen={isOpen}
        onClose={onClose}
        title={`Additional Job Receipt [ ${titleBook} ]`}
        windowId="jobRec"
        className="job-book-window"
        bare
      >
        {({ WindowControls }) => (
          <div className="classic-erp-window erp-density erp-job-receipt-window flex flex-col h-full min-h-0 !max-h-none" data-enter-skip={mode === 'View' ? 'true' : undefined} data-erp-bill data-erp-mode={mode}>
            <ErpBusyOverlay show={bootLoading} message="Loading job receipt…" />
            <ErpBusyOverlay show={!bootLoading && saving} message="Saving job receipt…" />

            <div className="classic-erp-header shrink-0">
              <span className="erp-window-title truncate">
                Additional Job Receipt [ {titleBook} ]
              </span>
              <WindowControls />
            </div>

            <form
              onSubmit={handleSave}
              onKeyDown={handleHeaderKeyDown}
              className="classic-erp-body erp-job-receipt-body flex-1 overflow-hidden min-h-0 flex flex-col justify-start"
            >
              {findOpen && (
                <div className="classic-erp-frame erp-job-receipt-find shrink-0">
                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label blue-label">Find</span>
                    <ERPSelect
                      className="classic-erp-select"
                      value={selectedReceiptId}
                      onChange={(e) => loadReceipt(e.target.value)}
                      options={receiptOptions}
                      placeholder="- Select Job Receipt -"
                      recentKey="job-receipt-find"
                    />
                  </div>
                </div>
              )}

              {/* Header */}
              <div className="classic-erp-frame erp-job-receipt-header shrink-0">
                <div className="erp-job-receipt-header-grid">
                  <div className="classic-erp-stack erp-job-receipt-party-col">
                    <div className="erp-job-receipt-party-row">
                      <div className="classic-erp-field classic-erp-field--lg erp-job-receipt-party-field">
                        <span className="classic-erp-label red-label">Job Party</span>
                        <div className="classic-erp-control" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <ERPCombobox
                            id="job-rec-party"
                            className="flex-1 min-w-0"
                            value={header.partyId}
                            data-enter-order="3"
                            onChange={handlePartyChange}
                            disabled={locked}
                            options={partyOptions}
                            placeholder="Select job worker / mill…"
                            recentKey="job-receipt-party"
                            allowClear
                            onCreateNew={!locked ? (q) => openNewParty(q) : undefined}
                            createLabel="Party"
                          />
                          {!locked && (
                            <button
                              type="button"
                              title="Add new party"
                              onClick={() => openNewParty('')}
                              style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2, height: 22, padding: '0 6px', fontSize: 10, fontWeight: 700, color: '#fff', background: '#16a34a', border: 'none', borderRadius: 3, cursor: 'pointer', whiteSpace: 'nowrap' }}
                            >
                              <Plus size={10} /> Add
                            </button>
                          )}
                        </div>
                      </div>
                      <span className="erp-job-receipt-gstin-badge">GSTIN:-{header.gstin || '24AAAGM0289C1ZP'}</span>
                    </div>
                    <div className="erp-job-receipt-address-box flex justify-between items-center">
                      <span className="truncate">{selectedPartyObj?.address || selectedPartyObj?.city ? `${selectedPartyObj.address || ''}${selectedPartyObj.city ? ', ' + selectedPartyObj.city : ''}` : ','}</span>
                      {partyBal !== null && !isNaN(partyBal) && (
                        <span
                          className="font-mono text-emerald-800 font-bold text-[11px] bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 shrink-0 ml-2"
                          title="Job Worker Closing Balance (_lbl_balance)"
                        >
                          Bal: ₹{partyBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="classic-erp-stack erp-job-receipt-meta-col">
                    <div className="erp-job-receipt-meta-row-1">
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Reverse Charge</span>
                        <ERPSelect
                          className={`classic-erp-select ${header.reverseCharge === 'Yes' ? 'erp-rcm-highlight' : ''}`}
                          value={header.reverseCharge}
                          onChange={(e) => setHeader({ ...header, reverseCharge: e.target.value })}
                          options={RCM_OPTIONS}
                          disabled={locked}
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label red-label">SrNo</span>
                        <input
                          id="job-rec-serial"
                          data-autofocus={mode !== 'View' ? 'true' : undefined}
                          data-enter-order="1"
                          type="text"
                          className="classic-erp-input text-center font-bold"
                          value={header.serialNo}
                          onChange={(e) => setHeader({ ...header, serialNo: e.target.value })}
                          disabled={locked}
                          title="SrNo (Auto-increments starting from 1)"
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label red-label">Date</span>
                        <div className="classic-erp-control">
                          <input
                            type="date"
                            data-enter-order="2"
                            className="classic-erp-input erp-job-receipt-date"
                            value={header.date}
                            onChange={(e) => setHeader({ ...header, date: e.target.value })}
                            disabled={locked}
                            required
                          />
                          <span className="erp-job-receipt-weekday">{weekday(header.date)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="erp-job-receipt-meta-row-2">
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Bill/Ch No</span>
                        <input
                          type="text"
                          className="classic-erp-input"
                          value={header.billChNo}
                          data-erp-start="challan"
                          data-enter-required="true"
                          data-enter-required-message="Bill/Challan No is required"
                          onChange={(e) => setHeader({ ...header, billChNo: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey && !locked && !String(header.billChNo || '').trim()) {
                              e.preventDefault();
                              e.stopPropagation();
                              toast.warning('Bill/Challan No is required');
                            }
                          }}
                          disabled={locked}
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Broker</span>
                        <input
                          type="text"
                          className="classic-erp-input"
                          value={header.broker}
                          onChange={(e) => setHeader({ ...header, broker: e.target.value })}
                          disabled={locked}
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">HSN CD</span>
                        <input
                          type="text"
                          className="classic-erp-input text-center font-mono"
                          value={header.hsnCd}
                          onChange={(e) => setHeader({ ...header, hsnCd: e.target.value })}
                          disabled={locked}
                          placeholder="9988"
                        />
                      </div>
                      <div className="classic-erp-field erp-jrec-type-field">
                        <span className="classic-erp-label red-label">TYPE</span>
                        <ERPSelect
                          className="classic-erp-select"
                          value={header.type}
                          onChange={(e) => setHeader({ ...header, type: e.target.value })}
                          options={TYPE_OPTIONS}
                          disabled={locked}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {!locked && (
                  <div className="erp-job-receipt-toolbar">
                    <button type="button" className="classic-erp-btn" onClick={loadPendingChallans}>
                      Load Pending Challans
                    </button>
                    <button type="button" className="classic-erp-btn" data-add-line onClick={addLine}>
                      <Plus size={12} className="inline mr-0.5" /> Add Line
                    </button>
                    <span className="erp-job-receipt-pending-tag">
                      {partyPendingJobs.length} Pending
                    </span>
                  </div>
                )}
              </div>

              {/* Line grid */}
              <div className="classic-erp-frame erp-job-receipt-grid-wrap flex-1 min-h-0 flex flex-col">
                <div className="classic-erp-table-container erp-job-receipt-grid flex-1 min-h-0">
                  <table
                    className="classic-erp-table erp-job-receipt-table"
                    data-line-grid
                    onKeyDown={(e) => { handleFormEnterKeyDown(e); handleFormArrowKeyDown(e); }}
                  >
                    <thead>
                      <tr>
                        <th className="w-8 font-bold">SrNo</th>
                        {gridCols.map((c) => (
                          <th key={c.key} className={`${c.w} ${c.align === 'right' ? 'text-right' : ''}`}>
                            {c.label}
                          </th>
                        ))}
                        {!locked && <th className="w-8" />}
                      </tr>
                    </thead>
                    <tbody>
                      {calc.linesWithAmt.map((line, idx) => (
                        <tr
                          key={line.id}
                          data-row-idx={idx}
                          onKeyDown={(e) => {
                            if (locked) return;
                            const isPlainDelete = e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey;
                            const isShortcutDelete =
                              (e.shiftKey && e.key === 'Delete') ||
                              (e.ctrlKey && e.key === 'Delete') ||
                              (e.altKey && (e.key === 'd' || e.key === 'D'));

                            if (isShortcutDelete) {
                              e.preventDefault();
                              e.stopPropagation();
                              removeLine(idx);
                              return;
                            }

                            if (isPlainDelete) {
                              const el = e.target;
                              const isInputOrTextarea = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
                              if (!isInputOrTextarea || !el.value?.trim()) {
                                e.preventDefault();
                                e.stopPropagation();
                                removeLine(idx);
                              }
                            }
                          }}
                        >
                          <td
                            className="text-center font-bold text-slate-700 select-none cursor-pointer"
                            tabIndex={0}
                            data-line-start
                            title="Sr No — Enter moves forward. Delete removes this line"
                            onKeyDown={(e) => {
                              if (e.key === 'Delete') {
                                e.preventDefault();
                                removeLine(idx);
                              }
                            }}
                          >
                            {idx + 1}
                          </td>
                          {gridCols.map((c) => {
                            if (c.key === 'chlnNo') {
                              return (
                                <td key={c.key}>
                                  <button
                                    type="button"
                                    data-enter-action="true"
                                    data-enter-nav="action"
                                    tabIndex={locked ? -1 : 0}
                                    className="classic-erp-input w-full text-left font-bold truncate disabled:cursor-default focus:ring-2 focus:ring-blue-400 focus:outline-none"
                                    onClick={() => openLotLookup(idx)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        openLotLookup(idx);
                                      }
                                    }}
                                    disabled={locked}
                                    title="Press Enter to pick challan (or click)"
                                  >
                                    {line.chlnNo || '— select —'}
                                  </button>
                                </td>
                              );
                            }
                            if (c.key === 'pqk') {
                              return (
                                <td key={c.key}>
                                  <select
                                    className="classic-erp-select w-full text-[11px]"
                                    value={line.pqk}
                                    onChange={(e) => setLine(idx, { pqk: e.target.value })}
                                    disabled={locked}
                                  >
                                    {PQK_OPTIONS.map((o) => (
                                      <option key={o.value} value={o.value}>
                                        {o.label}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              );
                            }
                            if (c.computed && c.key === 'shtgPct') {
                              return (
                                <td key={c.key} className="text-right font-mono">
                                  {lineShortagePct(line).toFixed(2)}
                                </td>
                              );
                            }
                            if (c.computed && c.key === 'chadti') {
                              const recM = Number(line.recMts) || 0;
                              const issM = Number(line.issueMtsRef) || 0;
                              const chadtiVal = recM > issM && issM > 0 ? (recM - issM).toFixed(2) : '0.00';
                              return (
                                <td key={c.key} className="text-right font-mono text-emerald-800 font-bold px-1" title="Process Gain / Chadti Mts (_col_chadti)">
                                  {chadtiVal}
                                </td>
                              );
                            }
                            if (c.key === 'jobAmt') {
                              return (
                                <td key={c.key} className="p-0">
                                  <span className="erp-jobamt-highlight">
                                    {Number(line.jobAmt || 0).toFixed(2)}
                                  </span>
                                </td>
                              );
                            }
                            if (c.readOnly) {
                              return (
                                <td
                                  key={c.key}
                                  className={`${c.key === 'itemName' ? 'text-left font-bold uppercase' : 'text-right font-mono'} text-slate-500 px-1`}
                                >
                                  {c.key === 'itemName'
                                    ? (line[c.key] || '')
                                    : (line[c.key] !== '' && line[c.key] != null
                                      ? Number(line[c.key]).toFixed(c.key === 'issueMtsRef' ? 2 : 0)
                                      : '')}
                                </td>
                              );
                            }
                            return (
                              <td key={c.key}>
                                <input
                                  type={['recPcs', 'recMts', 'jRate'].includes(c.key) ? 'number' : 'text'}
                                  step={c.key === 'jRate' ? '0.01' : c.key === 'recMts' ? '0.001' : '1'}
                                  data-col-key={c.key}
                                  className={`classic-erp-input w-full ${c.align === 'right' ? 'text-right' : ''} ${c.key === 'itemName' ? 'uppercase font-bold' : ''}`}
                                  value={line[c.key] ?? ''}
                                  onChange={(e) => setLine(idx, { [c.key]: e.target.value })}
                                  disabled={locked}
                                />
                              </td>
                            );
                          })}
                          {!locked && (
                            <td className="text-center">
                              <button
                                type="button"
                                className="erp-job-receipt-del"
                                data-delete-line
                                onClick={() => removeLine(idx)}
                                title="Remove line"
                              >
                                <Trash2 size={12} />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="erp-job-receipt-totalbar">
                  <span>TOTAL Pcs : {gridTotals.pcs}</span>
                  <span>/</span>
                  <span>Send.Mts : {gridTotals.sendMts.toFixed(2)}</span>
                  <span>/</span>
                  <span>Rec.Mts : {gridTotals.recMts.toFixed(2)}</span>
                </div>
              </div>

              {/* Footer — adjustments + totals */}
              <div className="erp-job-receipt-footer-grid shrink-0" data-enter-footer>
                <div className="classic-erp-frame erp-job-receipt-adjust">
                  <div className="erp-job-receipt-adj-grid">
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Add</span>
                      <div className="classic-erp-control">
                        <input
                          type="text"
                          className="classic-erp-input flex-1"
                          value={footer.addLabel}
                          onChange={(e) => setPct('addLabel', 'addAmt', e.target.value)}
                          disabled={locked}
                          placeholder="%"
                        />
                        <input
                          type="number"
                          className="classic-erp-input w-20 text-right"
                          value={footer.addAmt}
                          onChange={(e) => setFooter({ ...footer, addAmt: e.target.value })}
                          disabled={locked}
                        />
                      </div>
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Less</span>
                      <div className="classic-erp-control">
                        <input
                          type="text"
                          className="classic-erp-input flex-1"
                          value={footer.lessLabel}
                          onChange={(e) => setPct('lessLabel', 'lessAmt', e.target.value)}
                          disabled={locked}
                        />
                        <input
                          type="number"
                          className="classic-erp-input w-20 text-right"
                          value={footer.lessAmt}
                          onChange={(e) => setFooter({ ...footer, lessAmt: e.target.value })}
                          disabled={locked}
                        />
                      </div>
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Other Less</span>
                      <div className="classic-erp-control">
                        <input
                          type="text"
                          className="classic-erp-input flex-1"
                          value={footer.otherLess1Label}
                          onChange={(e) => setPct('otherLess1Label', 'otherLess1Amt', e.target.value)}
                          disabled={locked}
                        />
                        <input
                          type="number"
                          className="classic-erp-input w-20 text-right"
                          value={footer.otherLess1Amt}
                          onChange={(e) => setFooter({ ...footer, otherLess1Amt: e.target.value })}
                          disabled={locked}
                        />
                      </div>
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Other Less</span>
                      <div className="classic-erp-control">
                        <input
                          type="text"
                          className="classic-erp-input flex-1"
                          value={footer.otherLess2Label}
                          onChange={(e) => setPct('otherLess2Label', 'otherLess2Amt', e.target.value)}
                          disabled={locked}
                        />
                        <input
                          type="number"
                          className="classic-erp-input w-20 text-right"
                          value={footer.otherLess2Amt}
                          onChange={(e) => setFooter({ ...footer, otherLess2Amt: e.target.value })}
                          disabled={locked}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="erp-job-receipt-tds-row">
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">On Tds Amount</span>
                      <input
                        type="number"
                        className="classic-erp-input text-right"
                        value={footer.tdsOnAmount}
                        onChange={(e) => setFooter({ ...footer, tdsOnAmount: e.target.value })}
                        disabled={locked}
                        placeholder={calc.taxable.toFixed(2)}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">T.d.s.</span>
                      <div className="classic-erp-control">
                        <input
                          type="number"
                          className="classic-erp-input w-16 text-right"
                          value={footer.tdsPercent}
                          onChange={(e) => setFooter({ ...footer, tdsPercent: e.target.value })}
                          disabled={locked}
                          step="0.01"
                        />
                        <span className="text-[10px] font-bold">%</span>
                        <span className="font-mono text-[11px] ml-auto">₹{calc.tdsAmt.toFixed(2)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="classic-erp-field flex-1">
                      <span className="classic-erp-label">Remark</span>
                      <input
                        type="text"
                        className="classic-erp-input"
                        value={footer.remark}
                        onChange={(e) => setFooter({ ...footer, remark: e.target.value })}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field" title="Credit / Due Days (_txt_ddays)">
                      <span className="classic-erp-label text-xs">Due Days</span>
                      <input
                        type="number"
                        className="classic-erp-input w-16 text-center font-bold"
                        value={footer.dueDays || ''}
                        onChange={(e) => {
                          const days = parseInt(e.target.value, 10);
                          let dDate = '';
                          if (!isNaN(days) && days > 0) {
                            const dt = new Date(header.date || new Date());
                            dt.setDate(dt.getDate() + days);
                            dDate = dt.toISOString().split('T')[0];
                          }
                          setFooter({ ...footer, dueDays: e.target.value, dueDate: dDate });
                        }}
                        placeholder="0"
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field" title="Payment Due Date (_txt_ddate)">
                      <span className="classic-erp-label text-xs">Due Date</span>
                      <input
                        type="date"
                        className="classic-erp-input w-28 text-center text-xs"
                        value={footer.dueDate || ''}
                        onChange={(e) => setFooter({ ...footer, dueDate: e.target.value })}
                        disabled={locked}
                      />
                    </div>
                  </div>

                  <div className="erp-job-receipt-tax-panel">
                    <div className="erp-job-receipt-tax-rate">
                      <span className="classic-erp-label">Tax Rate</span>
                      <input
                        type="number"
                        className="classic-erp-input text-center font-bold"
                        value={footer.taxRate}
                        onChange={(e) => setFooter({ ...footer, taxRate: e.target.value })}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">TaxableAmt</span>
                      <input
                        type="text"
                        className="classic-erp-input text-right font-mono font-bold"
                        value={calc.taxable.toFixed(2)}
                        readOnly
                      />
                    </div>
                    <table className="erp-job-receipt-gst-table">
                      <thead>
                        <tr>
                          <th />
                          <th>SGST%</th>
                          <th>CGST%</th>
                          <th>IGST%</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="font-bold text-[10px]">Rate</td>
                          <td>
                            <input
                              type="text"
                              className="classic-erp-input text-center"
                              value={header.type === 'INVOICE IN STATE' ? (Number(footer.taxRate) / 2).toFixed(2) : '0'}
                              readOnly
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="classic-erp-input text-center"
                              value={header.type === 'INVOICE IN STATE' ? (Number(footer.taxRate) / 2).toFixed(2) : '0'}
                              readOnly
                            />
                          </td>
                          <td>
                            <input
                              type="text"
                              className="classic-erp-input text-center"
                              value={header.type !== 'INVOICE IN STATE' ? footer.taxRate : '0'}
                              readOnly
                            />
                          </td>
                        </tr>
                        <tr>
                          <td className="font-bold text-[10px]">Amt</td>
                          <td className="font-mono text-right">{calc.sgst.toFixed(2)}</td>
                          <td className="font-mono text-right">{calc.cgst.toFixed(2)}</td>
                          <td className="font-mono text-right">{calc.igst.toFixed(2)}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="classic-erp-frame erp-job-receipt-totals">
                  <div className="classic-erp-total-row">
                    <span className="classic-erp-label">Gross Amt</span>
                    <span className="font-mono font-bold text-slate-800">{calc.gross.toFixed(2)}</span>
                  </div>
                  <div className="classic-erp-total-row">
                    <span className="classic-erp-label">TOTAL GST</span>
                    <span className="font-mono font-bold text-slate-800">{calc.totalGst.toFixed(2)}</span>
                  </div>
                  <div className="classic-erp-total-row">
                    <span className="classic-erp-label erp-rcm-label">RCM CHARGE</span>
                    <input
                      type="number"
                      className="classic-erp-input w-24 text-right font-mono erp-rcm-highlight"
                      value={footer.rcmCharge}
                      onChange={(e) => setFooter({ ...footer, rcmCharge: e.target.value })}
                      disabled={locked || header.reverseCharge !== 'Yes'}
                    />
                  </div>
                  <div className="classic-erp-total-row">
                    <div className="flex items-center gap-1">
                      <span className="classic-erp-label">Round Off</span>
                      <input
                        type="number"
                        className="classic-erp-input w-16 text-right font-mono"
                        value={footer.roundOff}
                        placeholder={Number(calc.roundOff || 0).toFixed(2)}
                        title="Blank = rounded to the rupee, as JSM"
                        onChange={(e) => setFooter({ ...footer, roundOff: e.target.value })}
                        disabled={locked}
                        step="0.01"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="classic-erp-label">Net Amount</span>
                      <span className="font-mono font-bold text-slate-900">{calc.net.toFixed(2)}</span>
                    </div>
                  </div>
                  <div className="classic-erp-total-row erp-job-receipt-final-row">
                    <span className="classic-erp-label font-bold text-slate-900">Final Amount</span>
                    <span className="font-mono font-bold text-slate-900 text-base">{calc.final.toFixed(2)}</span>
                  </div>
                </div>
              </div>

              <div className="erp-job-receipt-pending-status shrink-0">
                Pending
              </div>

              <div className="classic-erp-form-footer erp-job-receipt-footer shrink-0">
                <button
                  ref={newBtnRef}
                  type="button"
                  className="classic-erp-btn"
                  data-erp-job-receipt-new="true"
                  onClick={handleNew}
                  disabled={saving}
                  data-autofocus={mode === 'View' ? 'true' : undefined}
                >
                  New
                </button>
                <button
                  type="button"
                  className="classic-erp-btn"
                  onClick={handleEdit}
                  disabled={saving || mode !== 'View' || !selectedReceiptId}
                >
                  Edit
                </button>
                <button type="submit" className="classic-erp-btn btn-blue" data-enter-save="true" disabled={saving || locked}>
                  <SaveButtonLabel saving={saving} label="Save" />
                </button>
                <button type="button" className="classic-erp-btn" onClick={handleCancel} disabled={saving}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="classic-erp-btn font-bold bg-amber-100 border-amber-400 text-amber-900"
                  onClick={handleOpenFindModal}
                  disabled={saving}
                  title="Quick Find Receipt (F3 / Alt+F)"
                >
                  Find (F3)
                </button>
                <button type="button" className="classic-erp-btn btn-red" onClick={handleDelete} disabled={saving}>
                  Delete
                </button>
                <button type="button" className="classic-erp-btn" onClick={onClose} disabled={saving}>
                  Exit
                </button>
                <button
                  type="button"
                  className="classic-erp-btn"
                  onClick={handleOpenFindModal}
                >
                  Sp.Find
                </button>
                <button type="button" className="classic-erp-btn" onClick={handlePrint}>
                  Print
                </button>
                <button
                  type="button"
                  className="classic-erp-btn btn-red-text"
                  onClick={() => {
                    if (onOpenPayment) onOpenPayment(header.partyId);
                    else toast.info('Open Bank Payment / Cash Payment from Transactions');
                  }}
                >
                  Payment Entry
                </button>
                <button
                  type="button"
                  className="classic-erp-btn btn-red-text"
                  onClick={() => toast.info('Send JobWork — integration coming soon')}
                >
                  Send JobWork
                </button>
                <button type="button" className="classic-erp-btn" onClick={onClose} disabled={saving}>
                  Close
                </button>
              </div>
            </form>
          </div>
        )}
      </ErpWindowedModal>

      {/* Quick Job Receipt Number Find Modal with + / - and Enter -> Edit */}
      {findOpen && (
        <ErpTopLayer>
        <div
          className="fixed inset-0 bg-black/60 z-[10070] flex items-center justify-center p-4"
          onClick={() => setFindOpen(false)}
        >
          <div
            className="bg-white rounded-lg shadow-2xl border-2 border-slate-700 w-full max-w-md overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-100"
            onClick={(e) => e.stopPropagation()}
            style={{ maxHeight: '82vh' }}
          >
            {/* Header */}
            <div className="bg-[#1a3353] text-white px-4 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="bg-amber-400 text-slate-900 font-black px-1.5 py-0.5 rounded text-[11px]">FIND RECEIPT</span>
                <h3 className="font-bold text-xs uppercase tracking-wider">Quick Job Receipt Selector</h3>
              </div>
              <span className="text-[10px] text-slate-300">
                <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">+</kbd> / <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">-</kbd> change · <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">Enter</kbd> Edit
              </span>
            </div>

            {/* Search / Quick Number Input */}
            <div className="p-3 bg-slate-100 border-b border-slate-300 flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700 shrink-0">Challan / Bill:</span>
              <input
                ref={findInputRef}
                type="text"
                autoFocus
                value={findSearch}
                onChange={(e) => {
                  setFindSearch(e.target.value);
                  setFindActiveIdx(0);
                }}
                onKeyDown={handleFindKeyDown}
                placeholder="Type number (1, 2, 3...) or press + / - to change..."
                className="flex-1 px-3 py-1.5 border-2 border-blue-600 rounded text-sm font-bold bg-[#fffde6] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-400 font-mono shadow-inner"
              />
              <span className="text-[11px] font-bold text-slate-600 shrink-0">{filteredReceipts.length} Records</span>
            </div>

            {/* Receipts Numbers List */}
            <div className="overflow-y-auto p-2 flex-1 space-y-1 max-h-72 bg-slate-50">
              {filteredReceipts.length === 0 ? (
                <div className="text-center py-10 text-xs text-slate-500 font-medium">
                  No receipts found matching &quot;{findSearch}&quot;
                </div>
              ) : (
                filteredReceipts.map((j, idx) => {
                  const isSelected = idx === findActiveIdx;
                  const cleanNo = String(j.billChNo || j.challanNo || j.jobCardNo || idx + 1);
                  return (
                    <div
                      key={j._id || j.id || idx}
                      onClick={() => {
                        loadReceipt(j._id || j.id, 'Edit');
                        setFindOpen(false);
                        toast.success(`Receipt #${cleanNo} loaded in Edit mode`);
                      }}
                      className={`px-3 py-2 rounded flex items-center justify-between cursor-pointer text-xs transition-all ${isSelected
                          ? 'bg-blue-600 text-white font-bold shadow-md ring-2 ring-blue-300'
                          : 'hover:bg-slate-200 text-slate-800 bg-white border border-slate-200'
                        }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className={`text-sm font-black font-mono px-2 py-0.5 rounded ${isSelected ? 'bg-amber-400 text-slate-900 shadow-sm' : 'bg-slate-200 text-slate-900'}`}>
                          #{cleanNo}
                        </span>
                        <div>
                          <div className={`font-bold ${isSelected ? 'text-white' : 'text-slate-900'}`}>
                            {j.workerId?.name || 'Job Worker / Mill'}
                          </div>
                          <div className={`text-[10px] ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                            {j.receiveDate ? new Date(j.receiveDate).toLocaleDateString('en-IN') : (j.issueDate ? new Date(j.issueDate).toLocaleDateString('en-IN') : '—')} · {j.lotId?.itemName || 'Item'} · {Number(j.receivedQty || j.issueQty || 0).toFixed(2)} mts
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono font-bold">
                        <div>{Number(j.receivedPcs || j.issuePcs || 0)} pcs</div>
                        {isSelected && (
                          <span className="text-[9px] bg-white/25 px-1.5 py-0.5 rounded text-white font-semibold uppercase tracking-wider">
                            ↵ Enter → Edit
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Navigation Bar */}
            <div className="bg-slate-200 px-3 py-2 border-t border-slate-300 flex items-center justify-between text-[11px] text-slate-700">
              <span className="flex items-center gap-1 font-medium">
                <kbd className="bg-white border px-1 rounded font-bold font-mono">+</kbd> Next · <kbd className="bg-white border px-1 rounded font-bold font-mono">-</kbd> Prev · <kbd className="bg-white border px-1 rounded font-bold font-mono">↑↓</kbd> Select
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setFindOpen(false)}
                  className="px-3 py-1 bg-white border border-slate-400 rounded text-xs hover:bg-slate-100 font-semibold"
                >
                  Cancel (Esc)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const job = filteredReceipts[findActiveIdx];
                    if (job) {
                      loadReceipt(job._id || job.id, 'Edit');
                      setFindOpen(false);
                      toast.success(`Receipt #${job.billChNo || job.challanNo || job.jobCardNo} loaded in Edit mode`);
                    }
                  }}
                  disabled={!filteredReceipts.length}
                  className="px-3 py-1 bg-blue-600 text-white font-bold rounded text-xs hover:bg-blue-700 shadow-sm"
                >
                  Open in Edit (Enter)
                </button>
              </div>
            </div>
          </div>
        </div>
        </ErpTopLayer>
      )}

      <JobLotLookupModal
        isOpen={lotLookupOpen}
        onClose={() => setLotLookupOpen(false)}
        jobs={lotLookupJobs}
        partyName={header.partyId ? partyOptions.find((p) => String(p.value) === String(header.partyId))?.label : ''}
        onSelect={handleLotSelect}
      />

      {printOpen && (
        <JobWorkPrint variant="jobReceive" data={printData} onClose={() => setPrintOpen(false)} />
      )}

      <AccountMasterModal
        isOpen={!!accountModal}
        onClose={() => setAccountModal(null)}
        initialData={accountModal}
        onSuccess={handleAccountSuccess}
      />
    </>
  );
};

export default JobReceiptModal;
