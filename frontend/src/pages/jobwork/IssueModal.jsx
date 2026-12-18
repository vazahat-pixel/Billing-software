import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import ErpTopLayer from '../../components/erp/ErpTopLayer';
import { ERPSelect } from '../../components/forms/FormElements';
import { ERPCombobox } from '../../components/erp';
import ErpWindowedModal from '../../components/erp/ErpWindowedModal';
import useStore from '../../store/useStore';
import { toast } from '../../store/useToastStore';
import { Plus, Search } from 'lucide-react';
import AccountMasterModal from '../masters/AccountMasterModal';
import PuBillLookupModal from './PuBillLookupModal';
import { dispatchFromPurchase } from './puBillLookupUtils';
import { ErpBusyOverlay, SaveButtonLabel } from '../../components/ui/loaders';
import JobWorkPrint from '../../components/print/JobWorkPrint';
import { peekBillNo } from '../../utils/nextBillNo';
import { isMillWorkEntry } from '../../utils/jobWorkKind';
import { isMillParty } from '../../utils/partyFilter';

const today = () => new Date().toISOString().split('T')[0];

const weekday = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-IN', { weekday: 'short' });
  } catch {
    return '';
  }
};

const PROCESS_TYPES = [
  'Process Charge',
  'Dyeing',
  'Printing',
  'Finishing',
  'Bleaching',
  'Sizing',
  'Mercerizing',
  'Stentering',
  'Other',
];

const FINISH_OPTIONS = [
  { value: '', label: '- Select Finish -' },
  { value: 'Soft', label: 'Soft' },
  { value: 'Hard', label: 'Hard' },
  { value: 'Peach', label: 'Peach' },
  { value: 'Brush', label: 'Brush' },
  { value: 'Water Proof', label: 'Water Proof' },
  { value: 'Other', label: 'Other' },
];

const emptyForm = (book) => ({
  challanNo: '',
  date: today(),
  millId: '',
  weaver: '',
  puBillNo: '',
  itemName: '',
  issPcs: '',
  issQty: '',
  puRate: '',
  jobRate: '',
  lotId: '',
  remark1: '',
  remark2: '',
  transport: '',
  lrNo: '',
  markaNo: '',
  hsnCd: '',
  broker: '',
  issKgs: '',
  masterName: '',
  procType: 'Process Charge',
  finish: '',
  book: book || 'PROCESS ISSUE BOOK',
});

/** Lots linked to a purchase bill (for Purchase → Mill Issue flow). */
const findLotsFromPurchase = (lots, data) => {
  if (!data) return [];
  const purchaseId = data.purchaseId != null ? String(data.purchaseId) : '';
  const codes = new Set((data.lotCodes || []).map((c) => String(c)).filter(Boolean));
  return (lots || []).filter((lot) => {
    if (Number(lot.remainingMtrs || 0) <= 0 && Number(lot.remainingPcs || 0) <= 0) return false;
    if (lot.status === 'Closed') return false;
    if (lot.holdStatus && lot.holdStatus !== 'None') return false;
    const pid = lot.purchaseId?._id || lot.purchaseId;
    if (purchaseId && pid && String(pid) === purchaseId) return true;
    if (codes.size && codes.has(String(lot.lotId || ''))) return true;
    return false;
  });
};

/**
 * Mill Issue — grey stock lot se mill / job worker ko material bhejna.
 * Classic ERP layout: Challan, MillName, Weaver, Pu.BillNo, Item, Iss Pcs/Qty, rates, Lot No.
 */
const IssueModal = ({ isOpen, onClose, selectedBook = null, initialData = null }) => {
  const {
    parties,
    items,
    purchases,
    inventoryLots,
    jobWorkEntries,
    fetchParties,
    fetchItems,
    fetchPurchases,
    fetchInventory,
    fetchJobs,
    issueToMill,
    updateJobIssue,
  } = useStore();

  const [mode, setMode] = useState('Add');
  const [saving, setSaving] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const [form, setForm] = useState(emptyForm(selectedBook));
  const [selectedJobId, setSelectedJobId] = useState('');
  const [lotSort, setLotSort] = useState('asc');
  const [accountModal, setAccountModal] = useState({ open: false, initialData: null });
  const [findOpen, setFindOpen] = useState(false);
  const [findSearch, setFindSearch] = useState('');
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const findInputRef = useRef(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [fromPurchase, setFromPurchase] = useState(null);
  const [puBillLookupOpen, setPuBillLookupOpen] = useState(false);

  // Refs for Enter-key field navigation
  const challanRef = useRef(null);
  const dateRef = useRef(null);
  const puBillNoRef = useRef(null);
  const issPcsRef = useRef(null);
  const issQtyRef = useRef(null);
  const issKgsRef = useRef(null);
  const puRateRef = useRef(null);
  const jobRateRef = useRef(null);
  const transportRef = useRef(null);
  const lrNoRef = useRef(null);
  const markaNoRef = useRef(null);
  const hsnCdRef = useRef(null);
  const remark1Ref = useRef(null);
  const remark2Ref = useRef(null);
  const masterNameRef = useRef(null);

  const locked = mode === 'View';
  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  // Focus helpers for Enter navigation
  const focusRef = (r) => setTimeout(() => {
    const el = r?.current;
    if (!el) return;
    try { el.scrollIntoView({ block: 'nearest' }); } catch {}
    el.focus();
    try { el.select?.(); } catch {}
  }, 45);
  const focusIssueDate = () => setTimeout(() => { dateRef.current?.focus(); }, 40);
  const focusMill = () => setTimeout(() => {
    const el = document.querySelector('[data-erp-combobox-input][data-recentkey="mill-issue-mill"], .erp-job-issue-main [data-erp-combobox-input]');
    el?.focus();
  }, 60);
  const focusPuBillNo = () => setTimeout(() => { puBillNoRef.current?.focus(); try { puBillNoRef.current?.select(); } catch {} }, 60);
  const focusIssPcs = () => setTimeout(() => { issPcsRef.current?.focus(); try { issPcsRef.current?.select(); } catch {} }, 60);
  const focusIssQty = () => setTimeout(() => { issQtyRef.current?.focus(); try { issQtyRef.current?.select(); } catch {} }, 60);
  const focusPuRate = () => setTimeout(() => { puRateRef.current?.focus(); try { puRateRef.current?.select(); } catch {} }, 60);
  const focusJobRate = () => setTimeout(() => { jobRateRef.current?.focus(); try { jobRateRef.current?.select(); } catch {} }, 60);

  // Mill Issue only handles active current-year Mill/Process challans (2022/LAST carried lots stay in LastYearLot)
  const isCurrentMillEntry = (j) => isMillWorkEntry(j) && !j.jsmCarried && String(j.lastYear || '').toUpperCase() !== 'LAST';
  const millJobs = useMemo(
    () => (jobWorkEntries || []).filter(isCurrentMillEntry),
    [jobWorkEntries]
  );

  // Sorted list of challans for Find
  const bookJobs = useMemo(() => {
    const list = [...millJobs];
    return list.sort((a, b) => {
      const da = new Date(a.issueDate || a.createdAt || 0).getTime();
      const db = new Date(b.issueDate || b.createdAt || 0).getTime();
      if (da !== db) return da - db;
      const numA = parseInt(String(a.challanNo || a.jobCardNo || '').replace(/\D/g, ''), 10);
      const numB = parseInt(String(b.challanNo || b.jobCardNo || '').replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
      return 0;
    });
  }, [millJobs]);

  const filteredChallans = useMemo(() => {
    const q = findSearch.trim().toLowerCase();
    if (!q) return bookJobs;
    return bookJobs.filter((j) => {
      const chNo = String(j.challanNo || j.jobCardNo || '').toLowerCase();
      const numOnly = chNo.replace(/\D/g, '');
      const mill = String(j.workerId?.name || '').toLowerCase();
      const item = String(j.lotId?.itemName || '').toLowerCase();
      return chNo.includes(q) || numOnly.includes(q) || mill.includes(q) || item.includes(q);
    });
  }, [bookJobs, findSearch]);

  const handleOpenFindModal = () => {
    setFindSearch('');
    const currentIdx = bookJobs.findIndex((j) => String(j._id || j.id) === String(selectedJobId));
    setFindActiveIdx(currentIdx >= 0 ? currentIdx : Math.max(0, bookJobs.length - 1));
    setFindOpen(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      try { findInputRef.current?.select(); } catch {}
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
      setFindActiveIdx((prev) => Math.min(prev + 1, filteredChallans.length - 1));
      return;
    }

    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.min(prev + 1, filteredChallans.length - 1));
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      setFindActiveIdx((prev) => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const job = filteredChallans[findActiveIdx];
      if (job) {
        loadJob(job._id || job.id, 'Edit');
        setFindOpen(false);
        toast.success(`Challan #${job.challanNo || job.jobCardNo} loaded in Edit mode`);
      }
    }
  };

  const mills = useMemo(
    () => (parties || []).filter(isMillParty),
    [parties]
  );

  const millOptions = useMemo(
    () => mills.map((m) => ({ value: m._id || m.id, label: m.name })),
    [mills]
  );

  const selectedMill = useMemo(() => {
    return mills.find((m) => String(m._id || m.id) === String(form.millId));
  }, [mills, form.millId]);

  const millBalance = useMemo(() => {
    if (!selectedMill) return null;
    return Number(selectedMill.closingBalance ?? selectedMill.balance ?? 0);
  }, [selectedMill]);

  const estJobAmt = useMemo(() => {
    const qty = Number(form.issQty) || 0;
    const rate = Number(form.jobRate) || 0;
    return Number((qty * rate).toFixed(2));
  }, [form.issQty, form.jobRate]);

  const estGoodsVal = useMemo(() => {
    const qty = Number(form.issQty) || 0;
    const rate = Number(form.puRate) || 0;
    return Number((qty * rate).toFixed(2));
  }, [form.issQty, form.puRate]);

  // Broker (JSM Mill Issue txt_Bname): broker accounts from the party master.
  const brokerOptions = useMemo(
    () => (parties || [])
      .filter((p) => p.type === 'Broker' || String(p.group || '').toUpperCase().includes('BROKER'))
      .map((p) => ({ value: p.name, label: p.name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [parties]
  );

  const weaverOptions = useMemo(() => {
    const weaverNames = new Set();

    // 1. Add all parties from the master Parties list
    (parties || []).forEach((p) => {
      if (p.name) weaverNames.add(p.name.trim());
    });

    // 2. Add any associated suppliers/weavers from inventory lots and purchases
    const purchaseById = new Map((purchases || []).map((p) => [String(p._id || p.id), p]));
    (purchases || []).forEach((p) => {
      const sName = p.supplierId?.name || p.supplierName || p.partyName || '';
      if (sName) weaverNames.add(sName.trim());
    });
    (inventoryLots || []).forEach((lot) => {
      const pid = String(lot.purchaseId?._id || lot.purchaseId || '');
      const purchase = pid ? purchaseById.get(pid) : null;
      const supplierName =
        purchase?.supplierId?.name ||
        purchase?.supplierName ||
        purchase?.partyName ||
        '';

      if (supplierName) weaverNames.add(supplierName.trim());
      if (lot.weaver) weaverNames.add(lot.weaver.trim());
    });

    // Weaver is optional: the list opens on focus with the current value highlighted, so a blank
    // option lets Enter move on with no weaver instead of auto-picking the first name.
    return [
      { value: '', label: '— No Weaver —' },
      ...Array.from(weaverNames)
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ value: name, label: name })),
    ];
  }, [parties, inventoryLots, purchases]);

  const purchaseLots = useMemo(
    () => findLotsFromPurchase(inventoryLots, fromPurchase),
    [inventoryLots, fromPurchase]
  );

  const availableLots = useMemo(() => {
    const issuedLotIds = new Set(
      (jobWorkEntries || [])
        .filter((j) => j.status === 'Issued')
        .map((j) => String(j.lotId?._id || j.lotId || ''))
        .filter(Boolean)
    );

    const open = (inventoryLots || []).filter(
      (lot) =>
        (Number(lot.remainingMtrs || 0) > 0 || Number(lot.remainingPcs || 0) > 0) &&
        lot.status !== 'Closed' &&
        (lot.holdStatus === 'None' || !lot.holdStatus) &&
        !issuedLotIds.has(String(lot._id || lot.id))
    );
    let list = open;
    if (fromPurchase && purchaseLots.length) {
      const activePurchaseLots = purchaseLots.filter(
        (lot) => !issuedLotIds.has(String(lot._id || lot.id))
      );
      const purchaseIds = new Set(activePurchaseLots.map((l) => String(l._id || l.id)));
      const rest = open.filter((l) => !purchaseIds.has(String(l._id || l.id)));
      list = [...activePurchaseLots, ...rest];
    }
    return [...list].sort((a, b) => {
      const la = String(a.lotId || '');
      const lb = String(b.lotId || '');
      return lotSort === 'asc' ? la.localeCompare(lb) : lb.localeCompare(la);
    });
  }, [inventoryLots, fromPurchase, purchaseLots, lotSort, jobWorkEntries]);

  const lotOptions = useMemo(() => {
    // the chosen lot may have no stock left (so it is not offered): still show its name, never its raw id
    const chosen = form.lotId && !availableLots.some((l) => String(l._id || l.id) === String(form.lotId))
      ? (inventoryLots || []).find((l) => String(l._id || l.id) === String(form.lotId))
      : null;
    return (chosen ? [chosen, ...availableLots] : availableLots).map((lot) => {
      const id = lot._id || lot.id;
      const name = lot.itemName || lot.itemId?.name || lot.itemId?.itemName || 'Item';
      const fromPur =
        fromPurchase && purchaseLots.some((p) => String(p._id || p.id) === String(id));
      const qtyLabel =
        Number(lot.totalMtrs || 0) > 0
          ? `${Number(lot.remainingMtrs || 0).toFixed(2)} mts`
          : `${Number(lot.remainingPcs || 0)} pcs`;
      return {
        value: id,
        label: `${fromPur ? '★ ' : ''}${lot.lotId || id.slice(-6)} · ${name} · ${qtyLabel}`,
      };
    });
  }, [availableLots, inventoryLots, form.lotId, fromPurchase, purchaseLots]);

  const itemOptions = useMemo(() => {
    const names = new Set();
    (availableLots || []).forEach((lot) => {
      const name = lot.itemName || lot.itemId?.name || lot.itemId?.itemName || '';
      if (name) names.add(name.trim());
    });
    return Array.from(names).sort().map((name) => ({ value: name, label: name }));
  }, [availableLots]);

  const processOptions = useMemo(
    () => PROCESS_TYPES.map((p) => ({ value: p, label: p })),
    []
  );

  const selectedLot = useMemo(
    () => availableLots.find((l) => String(l._id || l.id) === String(form.lotId)) || null,
    [availableLots, form.lotId]
  );

  const jobOptions = useMemo(() => {
    const list = [...millJobs];
    list.sort((a, b) => {
      const da = new Date(a.issueDate || a.createdAt || 0).getTime();
      const db = new Date(b.issueDate || b.createdAt || 0).getTime();
      return lotSort === 'asc' ? da - db : db - da;
    });
    return list.map((j) => ({
      value: j._id || j.id,
      label: `${j.challanNo || j.jobCardNo || '-'} · ${j.workerId?.name || 'Mill'} · ${Number(j.issueQty || 0).toFixed(2)} mts`,
    }));
  }, [millJobs, lotSort]);

  const getNextChallanNo = useCallback(async () => {
    const maxFromStore = millJobs.reduce((max, j) => {
      const raw = String(j.challanNo || j.jobCardNo || '').trim();
      const n = parseInt(raw, 10);
      if (!isNaN(n) && String(n) === raw && n > max) return n;
      return max;
    }, 0);

    let nextFromCounter = 1;
    try {
      const peeked = await peekBillNo('job');
      const num = parseInt(peeked, 10);
      if (!isNaN(num) && num > 0) nextFromCounter = num;
    } catch {
      nextFromCounter = 1;
    }

    return String(Math.max(maxFromStore + 1, nextFromCounter));
  }, [millJobs]);

  const resetForm = useCallback((nextChallan = '') => {
    setForm({
      ...emptyForm(selectedBook),
      ...(nextChallan ? { challanNo: nextChallan } : {}),
    });
    setSelectedJobId('');
    setFindOpen(false);
  }, [selectedBook]);

  const applyPurchasePrefill = useCallback((data, lots, purchasesList, partiesList) => {
    if (!data?.purchaseId && !(data?.lotCodes || []).length) {
      setFromPurchase(null);
      return;
    }
    setFromPurchase({
      purchaseId: data.purchaseId,
      invoiceNo: data.invoiceNo,
      lotCodes: data.lotCodes || [],
    });
    const matched = findLotsFromPurchase(lots, data);

    const purchaseById = new Map((purchasesList || []).map((p) => [String(p._id || p.id), p]));
    const pid = String(data.purchaseId || (matched[0]?.purchaseId?._id || matched[0]?.purchaseId) || '');
    const purchase = pid ? purchaseById.get(pid) : null;

    let supplierName =
      data.supplierName ||
      data.partyName ||
      data.weaver ||
      purchase?.supplierId?.name ||
      purchase?.supplierName ||
      purchase?.partyName ||
      (matched[0]?.weaver) ||
      '';

    if (!supplierName && purchase?.supplierId) {
      const pIdStr = String(purchase.supplierId._id || purchase.supplierId);
      const partyObj = (partiesList || []).find((p) => String(p._id || p.id) === pIdStr);
      if (partyObj) supplierName = partyObj.name;
    }

    if (matched.length) {
      const lot = matched[0];
      const lotId = lot._id || lot.id;
      const itemName = lot.itemName || lot.itemId?.name || lot.itemId?.itemName || '';
      const puRate = lot.rate ?? lot.purchaseRate ?? lot.avgRate ?? '';
      const prefillLrNo = data.lrNo || purchase?.lrNo || lot.lrNo || '';
      const prefillTransport = data.transport || purchase?.transport || lot.transport || '';
      setForm((f) => ({
        ...f,
        lotId,
        itemName,
        issPcs: String(lot.remainingPcs ?? ''),
        issQty: String(lot.remainingMtrs ?? ''),
        puRate: puRate !== '' && puRate != null ? String(puRate) : f.puRate,
        puBillNo: data.invoiceNo || f.puBillNo,
        weaver: supplierName || f.weaver || '',
        ...dispatchFromPurchase(f, { lrNo: prefillLrNo, transport: prefillTransport }, data.invoiceNo || f.puBillNo),
      }));
      toast.success(
        matched.length === 1
          ? `Lot loaded from Purchase ${data.invoiceNo || ''}`.trim()
          : `${matched.length} lots from Purchase ${data.invoiceNo || ''} — first lot selected`
      );
    } else {
      const prefillLrNo = data.lrNo || purchase?.lrNo || '';
      const prefillTransport = data.transport || purchase?.transport || '';
      setForm((f) => ({
        ...f,
        puBillNo: data.invoiceNo || f.puBillNo,
        weaver: supplierName || f.weaver || '',
        ...dispatchFromPurchase(f, { lrNo: prefillLrNo, transport: prefillTransport }, data.invoiceNo || f.puBillNo),
      }));
      toast.info('Purchase stock not in inventory yet — pick lot manually');
    }
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setBootLoading(false);
      setFromPurchase(null);
      return undefined;
    }
    let cancelled = false;
    const state = useStore.getState();
    const partyList = state.parties || [];
    const purchaseList = state.purchases || [];
    const lots = state.inventoryLots || [];
    const jobs = (state.jobWorkEntries || []).filter(isCurrentMillEntry);

    const hasBasicMasters = partyList.length > 0 && (state.items || []).length > 0;
    if (!hasBasicMasters) {
      setBootLoading(true);
    } else {
      setBootLoading(false);
    }

    // 1. INSTANT HYDRATION FROM STORE (0ms - no waiting for API roundtrips)
    if (initialData) {
      applyPurchasePrefill(initialData, lots, purchaseList, partyList);
      getNextChallanNo().then((nextNo) => {
        if (!cancelled) setField('challanNo', nextNo);
      });
      setMode('Add');
      setTimeout(() => {
        const millInput = document.querySelector('input[placeholder*="Search Mill"]');
        millInput?.focus();
      }, 100);
    } else {
      const sorted = [...jobs].sort((a, b) => {
        const da = new Date(a.issueDate || a.createdAt || 0).getTime();
        const db = new Date(b.issueDate || b.createdAt || 0).getTime();
        if (da !== db) return da - db;
        const numA = parseInt(String(a.challanNo || a.jobCardNo || '').replace(/\D/g, ''), 10);
        const numB = parseInt(String(b.challanNo || b.jobCardNo || '').replace(/\D/g, ''), 10);
        if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
        return 0;
      });
      const latest = sorted[sorted.length - 1];
      if (latest) {
        loadJob(latest._id || latest.id, 'View');
      } else {
        setMode('Add');
        getNextChallanNo().then((nextNo) => {
          if (!cancelled) resetForm(nextNo);
        });
      }
    }

    // 2. BACKGROUND REFRESH: fetch fresh data without holding up the modal screen
    const backgroundTasks = [];
    if (!partyList.length) backgroundTasks.push(fetchParties());
    if (!(state.items || []).length) backgroundTasks.push(fetchItems());
    backgroundTasks.push(fetchInventory());
    backgroundTasks.push(fetchJobs());
    if (initialData?.purchaseId && !purchaseList.length) {
      backgroundTasks.push(fetchPurchases());
    }

    Promise.all(backgroundTasks)
      .then(() => {
        if (cancelled) return;
        const freshState = useStore.getState();
        if (initialData) {
          applyPurchasePrefill(
            initialData,
            freshState.inventoryLots || [],
            freshState.purchases || [],
            freshState.parties || []
          );
        } else if (!jobs.length && (freshState.jobWorkEntries || []).some(isCurrentMillEntry) && mode === 'View') {
          const freshSorted = (freshState.jobWorkEntries || []).filter(isCurrentMillEntry).sort((a, b) => {
            const da = new Date(a.issueDate || a.createdAt || 0).getTime();
            const db = new Date(b.issueDate || b.createdAt || 0).getTime();
            if (da !== db) return da - db;
            const numA = parseInt(String(a.challanNo || a.jobCardNo || '').replace(/\D/g, ''), 10);
            const numB = parseInt(String(b.challanNo || b.jobCardNo || '').replace(/\D/g, ''), 10);
            if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
            return 0;
          });
          const freshLatest = freshSorted[freshSorted.length - 1];
          if (freshLatest) loadJob(freshLatest._id || freshLatest.id, 'View');
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setBootLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedBook, initialData]);

  const applyPuBillRow = (row) => {
    if (!row) return;
    const finalPcs = Number(row.balPcs) > 0 ? row.balPcs : (row.pcs || '');
    const finalMts = Number(row.balMts) > 0 ? row.balMts : (row.mts || '');

    // Resolve matching inventory lot if row.lotId is empty
    let resolvedLotId = row.lotId || '';
    if (!resolvedLotId) {
      const match = (inventoryLots || []).find((l) => {
        if (row.itemId && String(l.itemId?._id || l.itemId || '') === String(row.itemId)) return true;
        const nameA = (l.itemName || l.itemId?.name || '').trim().toLowerCase();
        const nameB = (row.itemName || '').trim().toLowerCase();
        return nameA && nameB && nameA === nameB;
      });
      if (match) {
        resolvedLotId = match._id || match.id;
      }
    }

    setForm((f) => ({
      ...f,
      puBillNo: row.billNo || f.puBillNo,
      weaver: row.weaver || row.supplierName || row.partyName || f.weaver,
      itemName: row.itemName || f.itemName,
      lotId: resolvedLotId || f.lotId,
      issPcs: finalPcs != null ? String(finalPcs) : f.issPcs,
      issQty: finalMts != null ? String(finalMts) : f.issQty,
      puRate: row.puRate != null ? String(row.puRate) : f.puRate,
      ...dispatchFromPurchase(f, row, row.billNo || f.puBillNo),
    }));
    toast.success(`Loaded from Purchase ${row.billNo} · ${row.itemName}`);
    setTimeout(focusIssPcs, 80); // after the picker's own close put the cursor back on Pu.BillNo
  };

  const handleWeaverChange = (val) => {
    // Re-confirming the same weaver (e.g. Enter while passing through) keeps the chosen bill/lot.
    setForm((f) => (f.weaver === (val || '') ? f : {
      ...f,
      weaver: val || '',
      puBillNo: '',
      itemName: '',
      lotId: '',
      issPcs: '',
      issQty: '',
      puRate: '',
      ...dispatchFromPurchase(f, null, ''),
    }));
  };

  const handleItemChange = (val) => {
    if (!val) {
      setForm((f) => ({
        ...f,
        itemName: '',
        lotId: '',
        issPcs: '',
        issQty: '',
        puRate: '',
      }));
      return;
    }
    const lot = availableLots.find((l) => {
      const name = l.itemName || l.itemId?.name || l.itemId?.itemName || '';
      return name.trim().toLowerCase() === val.trim().toLowerCase();
    });
    if (lot) {
      applyLot(lot._id || lot.id);
    } else {
      setField('itemName', val);
    }
  };

  const applyLot = (lotId) => {
    const lot = availableLots.find((l) => String(l._id || l.id) === String(lotId));
    if (!lot) {
      setForm((f) => ({ ...f, lotId: '', itemName: '', issPcs: '', issQty: '', puRate: '', weaver: '', puBillNo: '', ...dispatchFromPurchase(f, null, '') }));
      return;
    }
    const itemName = lot.itemName || lot.itemId?.name || lot.itemId?.itemName || '';
    const puRate =
      lot.rate ?? lot.purchaseRate ?? lot.avgRate ?? lot.itemId?.purchaseRate ?? '';

    // Look up supplier name (weaver) from purchases associated with this lot
    const purchaseById = new Map((purchases || []).map((p) => [String(p._id || p.id), p]));
    const pid = String(lot.purchaseId?._id || lot.purchaseId || '');
    const purchase = pid ? purchaseById.get(pid) : null;
    let supplierName =
      purchase?.supplierId?.name ||
      purchase?.supplierName ||
      purchase?.partyName ||
      lot.weaver ||
      '';

    if (!supplierName && purchase?.supplierId) {
      const pIdStr = String(purchase.supplierId._id || purchase.supplierId);
      const partyObj = (parties || []).find((p) => String(p._id || p.id) === pIdStr);
      if (partyObj) supplierName = partyObj.name;
    }

    setForm((f) => ({
      ...f,
      lotId,
      itemName,
      issPcs: String(lot.remainingPcs ?? ''),
      issQty: String(lot.remainingMtrs ?? ''),
      puRate: puRate !== '' && puRate != null ? String(puRate) : f.puRate,
      puBillNo: f.puBillNo || lot.invoiceNo || lot.purchaseInvoiceNo || '',
      weaver: supplierName || f.weaver || '',
      ...dispatchFromPurchase(
        f,
        { lrNo: purchase?.lrNo || lot.lrNo, transport: purchase?.transport || lot.transport },
        f.puBillNo || lot.invoiceNo || lot.purchaseInvoiceNo
      ),
    }));
    setTimeout(() => focusIssPcs(), 80);
  };

  const handleMillChange = (id) => {
    setField('millId', id);
    // After mill selected, move to Pu.BillNo
    if (id) focusPuBillNo();
  };

  const handleCreateMill = (search = '') => {
    setAccountModal({ open: true, initialData: { name: search || '', group: 'CREDITORS FOR PROCESS', type: 'Job Worker' } });
  };

  const handleMillSuccess = (party) => {
    fetchParties();
    const newId = party?._id || party?.id;
    if (newId) setField('millId', newId);
    setAccountModal({ open: false, initialData: null });
    toast.success(`Mill "${party?.name || 'New Mill'}" added`);
    // Immediately move focus forward to Pu.BillNo so user can continue via keyboard
    setTimeout(() => {
      focusPuBillNo();
    }, 80);
  };

  const handleNew = async () => {
    setMode('Add');
    setFromPurchase(null);
    const nextNo = await getNextChallanNo();
    resetForm(nextNo);
    setTimeout(() => {
      const el = document.querySelector('[data-erp-start="challan"]');
      if (!el || el.disabled) return;
      el.focus();
      try { el.select(); } catch { /* ignore */ }
    }, 80);
  };

  const handleEdit = () => {
    if (!selectedJobId) return toast.warning('Find a challan first');
    setMode('Edit');
  };

  const handleCancel = async () => {
    if (mode === 'Add') {
      const nextNo = await getNextChallanNo();
      resetForm(nextNo);
      return;
    }
    setMode('View');
    if (selectedJobId) loadJob(selectedJobId, 'View');
  };

  const loadJob = (id, targetMode = 'Edit') => {
    setSelectedJobId(id);
    if (!id) return;
    const job = jobWorkEntries.find((j) => String(j._id || j.id) === String(id));
    if (!job) return;
    setMode(targetMode);
    const remarks = String(job.remark || job.remarks || '');
    const [r1, ...rest] = remarks.split(/\n/);
    setForm({
      challanNo: job.challanNo || job.jobCardNo || '',
      date: job.issueDate ? String(job.issueDate).slice(0, 10) : today(),
      millId: job.workerId?._id || job.workerId || '',
      weaver: job.weaver || '',
      puBillNo: job.purchaseBillNo || '',
      itemName: job.lotId?.itemName || job.lotId?.itemId?.name || '',
      issPcs: String(job.issuePcs ?? ''),
      issQty: String(job.issueQty ?? ''),
      puRate: job.purchaseRate != null ? String(job.purchaseRate) : '',
      jobRate: job.jobRate != null ? String(job.jobRate) : String(job.processCharges || ''),
      lotId: job.lotId?._id || job.lotId || '',
      remark1: r1 || '',
      remark2: rest.join(' ') || '',
      transport: job.transport || '',
      lrNo: job.lrNo || '',
      autoLrNo: job.lrNo || '',
      autoTransport: job.transport || '',
      autoBillNo: String(job.purchaseBillNo || '').trim(),
      markaNo: job.markaNo || '',
      broker: job.broker || '',
      issKgs: job.issueKgs ? String(job.issueKgs) : '',
      masterName: job.masterName || '',
      hsnCd: job.hsnCode || job.hsnCd || '',
      procType: job.processType || 'Process Charge',
      finish: job.finish || '',
      book: selectedBook || 'PROCESS ISSUE BOOK',
    });
  };

  useEffect(() => {
    if (!isOpen) return undefined;

    const onKeyDown = (e) => {
      if (e.key === 'F3' || (e.altKey && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        e.stopPropagation();
        handleOpenFindModal();
        return;
      }

      const prevKey = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus';
      const nextKey = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'Equal';
      if ((prevKey || nextKey) && !e.ctrlKey && !e.altKey && mode === 'View' && !findOpen) {
        e.preventDefault();
        e.stopPropagation();
        const list = bookJobs || [];
        if (!list.length) return;
        const currentIdx = list.findIndex((j) => String(j._id || j.id) === String(selectedJobId));
        let nextIdx = currentIdx + (prevKey ? -1 : 1);
        if (currentIdx === -1) nextIdx = prevKey ? list.length - 1 : 0;
        if (nextIdx >= 0 && nextIdx < list.length) loadJob(list[nextIdx]._id || list[nextIdx].id, 'View');
        return;
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !findOpen && mode === 'View') {
        if (e.target?.closest?.('[data-find-modal], [data-book-selection-modal], [data-command-palette]')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        handleNew();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNew();
        return;
      }

      if ((e.altKey && e.key.toLowerCase() === 'e') || e.key === 'F2') {
        if (selectedJobId && mode === 'View') {
          e.preventDefault();
          setMode('Edit');
          toast.info('Switched to Edit mode');
        }
        return;
      }

      // Ctrl+Enter or Alt+S: Save challan from keyboard
      if (((e.ctrlKey || e.metaKey) && e.key === 'Enter') || (e.altKey && e.key.toLowerCase() === 's')) {
        e.preventDefault();
        e.stopPropagation();
        if (!locked && !saving) {
          handleSave(null);
        }
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, selectedJobId, mode, findOpen, bookJobs]);

  const handleJobCard = () => {
    if (locked) return;
    setField('challanNo', `JC-${Math.floor(100000 + Math.random() * 900000)}`);
    toast.info('Job Card No. assigned');
  };

  const handleSave = async (e, { keepOpen = false } = {}) => {
    if (e) e.preventDefault();
    if (locked) {
      toast.warning('Click Edit or New before saving');
      return false;
    }
    if (mode === 'Edit') {
      toast.warning('Issued challans cannot be edited — create New');
      return false;
    }
    if (!form.millId) {
      toast.error('Select Mill Name');
      return false;
    }
    if (!form.lotId) {
      toast.error('Select Lot No.');
      return false;
    }
    if (!form.puBillNo || String(form.puBillNo).trim() === '') {
      toast.error('Enter Purchase Bill No.');
      return false;
    }
    const typedPuBill = String(form.puBillNo).trim().toLowerCase();
    const isPuBillOccupied = millJobs.some(j => 
      j.status === 'Issued' && 
      String(j.purchaseBillNo || '').trim().toLowerCase() === typedPuBill
    );
    if (isPuBillOccupied) {
      toast.error(`Purchase Bill No. "${form.puBillNo}" is already occupied (currently in process).`);
      return false;
    }
    const qty = Number(form.issQty || 0);
    const pcs = Number(form.issPcs || 0);
    // Pcs-only lots (item purchased/tracked by piece count, no running meters) always
    // have totalMtrs === 0 — validate against pcs instead, or the check below would
    // always fail since remainingMtrs never has anything to give.
    const lotTracksMtrs = selectedLot ? Number(selectedLot.totalMtrs || 0) > 0 : true;
    if (lotTracksMtrs) {
      if (!qty || qty <= 0) {
        toast.error('Enter Iss Qty');
        return false;
      }
      // JSM lets stock go below zero: issuing more than the lot holds only warns (the lot goes negative)
      if (selectedLot && qty > Number(selectedLot.remainingMtrs || 0) + 0.0001) {
        toast.warning(`Iss Qty exceeds stock (${Number(selectedLot.remainingMtrs || 0).toFixed(2)}) — stock will go negative`);
      }
      if (selectedLot && pcs > 0 && Number(selectedLot.remainingPcs || 0) > 0 && pcs > Number(selectedLot.remainingPcs || 0) + 0.0001) {
        toast.warning(`Iss Pcs exceeds available stock (${Number(selectedLot.remainingPcs || 0)}) — stock will go negative`);
      }
    } else {
      if (!pcs || pcs <= 0) {
        toast.error('Enter Iss Pcs');
        return false;
      }
      if (selectedLot && pcs > Number(selectedLot.remainingPcs || 0) + 0.0001) {
        toast.warning(`Iss Pcs exceeds stock (${Number(selectedLot.remainingPcs || 0)}) — stock will go negative`);
      }
    }

    if (!form.challanNo || String(form.challanNo).trim() === '') {
      toast.error('Enter Challan No.');
      return false;
    }
    if (String(form.challanNo).trim().toUpperCase() === 'AUTO') {
      toast.error('Challan No. cannot be "AUTO". Please enter a valid challan number.');
      return false;
    }

    setSaving(true);
    try {
      const dispatchNotes = [
        form.transport ? `Transport: ${form.transport}` : '',
        form.lrNo ? `LR No: ${form.lrNo}` : '',
        form.markaNo ? `Bale/Marka: ${form.markaNo}` : '',
        form.hsnCd ? `HSN: ${form.hsnCd}` : '',
      ].filter(Boolean).join(' | ');
      const remark = [form.remark1, form.remark2, dispatchNotes].filter(Boolean).join('\n');
      const { millId, procType, finish, jobRate } = form;
      const payload = {
        jobCardNo: form.challanNo,
        challanNo: form.challanNo,
        issueDate: form.date,
        date: form.date,
        lotId: form.lotId,
        workerId: form.millId,
        processType: form.procType || 'Process Charge',
        workKind: 'Mill',
        finish: form.finish || '',
        issueQty: qty,
        issuePcs: pcs,
        weaver: form.weaver || '',
        purchaseBillNo: form.puBillNo || '',
        purchaseRate: Number(form.puRate) || 0,
        jobRate: Number(form.jobRate) || 0,
        processCharges: Number(form.jobRate) || 0,
        chargesRate: Number(form.jobRate) || 0,
        transport: form.transport || undefined,
        lrNo: form.lrNo || undefined,
        markaNo: form.markaNo || undefined,
        hsnCode: form.hsnCd || undefined,
        broker: form.broker || '',
        issueKgs: Number(form.issKgs) || 0,
        masterName: form.masterName || '',
        remark,
        remarks: remark,
      };
      const savedJob = (mode === 'Edit' && selectedJobId)
        ? await updateJobIssue(selectedJobId, payload)
        : await issueToMill(payload);
      toast.success('Mill Issue saved — stock reduced from lot');
      fetchInventory().catch(() => {});

      if (fromPurchase) {
        const freshLots = useStore.getState().inventoryLots || [];
        const remaining = findLotsFromPurchase(freshLots, fromPurchase);
        if (remaining.length) {
          const nextNo = await getNextChallanNo();
          const lot = remaining[0];
          const lotId = lot._id || lot.id;
          const itemName = lot.itemName || lot.itemId?.name || lot.itemId?.itemName || '';
          const puRate = lot.rate ?? lot.purchaseRate ?? lot.avgRate ?? '';
          setMode('Add');
          setForm({
            ...emptyForm(selectedBook),
            challanNo: nextNo,
            millId,
            procType,
            finish,
            jobRate,
            lotId,
            itemName,
            issPcs: String(lot.remainingPcs ?? ''),
            issQty: String(lot.remainingMtrs ?? ''),
            puRate: puRate !== '' && puRate != null ? String(puRate) : '',
            puBillNo: fromPurchase?.invoiceNo || '',
            ...dispatchFromPurchase({}, fromPurchase, fromPurchase?.invoiceNo),
          });
          setSelectedJobId('');
          toast.success(`Next lot from purchase ready (${remaining.length} left)`);
          return true;
        }
        setFromPurchase(null);
      }

      // Display newly saved challan in View mode
      const savedId = savedJob?._id || savedJob?.id;
      if (savedId) {
        loadJob(savedId, 'View');
      } else {
        setMode('View');
      }
      setFindOpen(false);
      return true;
    } catch (err) {
      toast.error(err, { fallback: 'Failed to save mill issue' });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => toast.warning('Delete issued challan from Mill Receive / Cancel flow');
  /**
   * Mill Challan sheet from the live form. The reference challan lists takas individually
   * in its A/B/C/D grid; this form captures the issue as totals only (Iss Pcs / Iss Qty),
   * so the grid is left blank rather than inventing per-taka meters, and the Total Taka /
   * Total Mts. figures printed are exactly the ones typed on screen.
   */
  const printData = useMemo(() => {
    const mill = mills.find((m) => String(m._id || m.id) === String(form.millId));
    const effectiveRate = Number(form.puRate || form.jobRate || 0);
    const effectiveMts = Number(form.issQty || 0);
    const taxableAmt = Number((effectiveMts * effectiveRate).toFixed(2));
    return {
      millName: mill?.name || '',
      millGstin: mill?.gstin || '',
      millStateCode: mill?.stateCode || (mill?.gstin ? String(mill.gstin).slice(0, 2) : ''),
      challanNo: form.challanNo,
      date: form.date,
      puBillNo: form.puBillNo,
      itemName: form.itemName,
      hsnCd: form.hsnCd || '',
      weaver: form.weaver,
      procType: form.procType || 'Process',
      takas: Array.isArray(form.pcsDetails) && form.pcsDetails.length > 0 ? form.pcsDetails : [],
      totalTaka: form.issPcs,
      totalMts: form.issQty,
      taxableAmt: taxableAmt,
      rate: effectiveRate,
      remark: [form.remark1, form.remark2].filter(Boolean).join(' '),
    };
  }, [form, mills]);

  const handlePrint = () => {
    if (!form.millId && !form.itemName) {
      return toast.warning('Nothing to print — select a mill / item first');
    }
    setPrintOpen(true);
  };

  const titleBook = selectedBook || 'PROCESS ISSUE BOOK';

  return (
    <>
      <ErpWindowedModal
        isOpen={isOpen}
        onClose={onClose}
        title={`Mill Issue [ ${titleBook} ]`}
        windowId="millIssue"
        className="job-book-window"
        bare
      >
        {({ WindowControls }) => (
          <div className="classic-erp-window erp-density erp-job-issue-window erp-mill-issue-window flex flex-col h-full min-h-0 !max-h-none" data-enter-skip={mode === 'View' ? 'true' : undefined} data-erp-bill data-erp-mode={mode}>
            <ErpBusyOverlay show={bootLoading} message="Loading mill issue…" />
            <ErpBusyOverlay show={!bootLoading && saving} message="Saving mill issue…" />

            <div className="classic-erp-header shrink-0">
              <span className="erp-window-title truncate">Mill Issue [ {titleBook} ]</span>
              <WindowControls />
            </div>

            <form
              onSubmit={(e) => handleSave(e)}
              className="classic-erp-body erp-job-issue-body flex-1 overflow-hidden min-h-0 flex flex-col"
            >
              <div className="flex items-center justify-between px-3 py-1.5 bg-blue-50/90 border-b border-blue-200 text-xs shrink-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-700">Material Source:</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold border border-emerald-300">
                    Warehouse Stock
                  </span>
                  <span className="text-slate-400 font-bold">OR</span>
                  <button
                    type="button"
                    onClick={() => setPuBillLookupOpen(true)}
                    disabled={locked}
                    className="px-2.5 py-0.5 rounded bg-blue-600 text-white font-bold hover:bg-blue-700 shadow-sm flex items-center gap-1 transition-all"
                    title="Fetch items directly from Purchase Bills"
                  >
                    <Search size={11} /> Fetch From Purchase Bill
                  </button>
                </div>
                {fromPurchase && (
                  <div className="font-bold text-blue-900">
                    From Purchase: {fromPurchase.invoiceNo}
                  </div>
                )}
              </div>

              {fromPurchase && (
                <div className="erp-mill-issue-purchase-bar shrink-0">
                  From Purchase {fromPurchase.invoiceNo || ''}
                  {purchaseLots.length
                    ? ` — ${purchaseLots.length} lot(s) available (★ in Lot No.)`
                    : ' — matching stock not found; pick lot manually.'}
                </div>
              )}

              <div className="classic-erp-frame erp-job-issue-split">
                <div className="classic-erp-stack erp-job-issue-main min-w-0">
                  {findOpen && (
                    <div className="classic-erp-field classic-erp-field--lg">
                      <span className="classic-erp-label blue-label">Find</span>
                      <ERPSelect
                        className="classic-erp-select"
                        value={selectedJobId}
                        onChange={(e) => loadJob(e.target.value)}
                        options={jobOptions}
                        placeholder="- Select Mill Issue Challan -"
                        recentKey="mill-issue-find"
                      />
                    </div>
                  )}

                  <div className="classic-erp-field">
                    <span className="classic-erp-label red-label">Challan No</span>
                    <input
                      ref={challanRef}
                      type="text"
                      className="classic-erp-input font-bold"
                      value={form.challanNo}
                      data-erp-start="challan"
                      data-enter-required="true"
                      data-enter-required-message="Challan No is required"
                      onChange={(e) => setField('challanNo', e.target.value)}
                      disabled={locked}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey && !locked) {
                          e.preventDefault(); e.stopPropagation();
                          if (!String(form.challanNo || '').trim()) {
                            toast.warning('Challan No is required');
                            return;
                          }
                          focusIssueDate();
                        }
                      }}
                    />
                  </div>

                  <div className="classic-erp-field">
                    <span className="classic-erp-label red-label">Date</span>
                    <div className="classic-erp-control">
                      <input
                        ref={dateRef}
                        type="date"
                        className="classic-erp-input erp-job-issue-date"
                        value={form.date}
                        onChange={(e) => setField('date', e.target.value)}
                        disabled={locked}
                        required
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !locked) {
                            e.preventDefault(); e.stopPropagation();
                            focusMill();
                          }
                        }}
                      />
                      <span className="erp-job-issue-weekday">{weekday(form.date)}</span>
                    </div>
                  </div>

                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label red-label">MillName</span>
                    <div className="classic-erp-control">
                      <ERPCombobox
                        value={form.millId}
                        onChange={handleMillChange}
                        disabled={locked}
                        data-autofocus={Boolean(fromPurchase || initialData) ? 'true' : undefined}
                        options={millOptions}
                        placeholder="Search Mill / Job Worker…"
                        recentKey="mill-issue-mill"
                        onCreateNew={!locked ? handleCreateMill : undefined}
                        createLabel="Mill"
                        autoFocusNext={false} // handleMillChange takes the cursor to Pu.BillNo
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !locked && form.millId) {
                            focusPuBillNo();
                          }
                        }}
                        allowClear
                      />
                      {!locked && (
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          title="Add Mill"
                          onClick={() => handleCreateMill('')}
                          className="erp-job-issue-add-btn"
                        >
                          <Plus size={11} /> Add
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className="classic-erp-field classic-erp-field--lg"
                    {...(fromPurchase && form.weaver ? { 'data-enter-skip': 'true' } : {})}
                  >
                    <span className="classic-erp-label">
                      Weaver
                      {fromPurchase && form.weaver ? (
                        <span className="ml-1 text-[10px] text-emerald-700 font-semibold">(From Purchase)</span>
                      ) : null}
                    </span>
                    <div className="classic-erp-control">
                      <ERPCombobox
                        value={form.weaver}
                        onChange={handleWeaverChange}
                        disabled={locked}
                        readOnly={Boolean(fromPurchase && form.weaver)}
                        data-enter-skip={Boolean(fromPurchase && form.weaver) ? 'true' : undefined}
                        options={weaverOptions}
                        placeholder="Search Weaver…"
                        recentKey="mill-issue-weaver"
                        allowClear={!fromPurchase}
                      />
                    </div>
                  </div>

                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label red-label">Pu.BillNo</span>
                    <div className="classic-erp-control">
                       <input
                         ref={puBillNoRef}
                        data-enter-own="true"
                        type="text"
                        className="classic-erp-input font-bold uppercase"
                        value={form.puBillNo}
                        onChange={(e) => setField('puBillNo', e.target.value)}
                        onClick={() => {
                          if (!locked && !form.puBillNo) {
                            fetchPurchases();
                            fetchInventory();
                            setPuBillLookupOpen(true);
                          }
                        }}
                        disabled={locked}
                        placeholder="Enter or click 🔍 to select Purchase Bill…"
                         onKeyDown={(e) => {
                           if (e.key === 'Enter' && !locked) {
                             e.preventDefault(); e.stopPropagation();
                             if (!form.puBillNo) {
                               fetchPurchases();
                               fetchInventory();
                               setPuBillLookupOpen(true);
                             } else {
                               const key = String(form.puBillNo || '').trim().toLowerCase();
                               const matchedPu = (purchases || []).find((p) =>
                                 [p.invoiceNo, p.supplierInvoiceNo, p.billNo].some((v) => String(v || '').trim().toLowerCase() === key)
                               );
                               // same bill: only fill blanks; another bill typed in: its own LR / transport
                               setForm((f) => (key === String(f.autoBillNo || '').toLowerCase()
                                 ? { ...f, lrNo: f.lrNo || matchedPu?.lrNo || '', transport: f.transport || matchedPu?.transport || '' }
                                 : { ...f, ...dispatchFromPurchase(f, matchedPu, f.puBillNo) }));
                               focusIssPcs();
                             }
                           }
                         }}
                      />
                      {!locked && (
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          title="Browse Purchase Bills"
                          onClick={() => {
                            fetchPurchases();
                            fetchInventory();
                            setPuBillLookupOpen(true);
                          }}
                          className="erp-job-issue-add-btn"
                        >
                          <Search size={11} /> Find
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label red-label">Item Name</span>
                    <div className="classic-erp-control">
                      <ERPCombobox
                        value={form.itemName}
                        onChange={handleItemChange}
                        disabled={locked}
                        options={itemOptions}
                        placeholder="Select Item Name…"
                        recentKey="mill-issue-item"
                        allowClear
                      />
                    </div>
                  </div>

                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label">Broker</span>
                    <div className="classic-erp-control">
                      <ERPCombobox
                        value={form.broker}
                        onChange={(val) => setField('broker', val || '')}
                        disabled={locked}
                        options={brokerOptions}
                        placeholder="Search Broker…"
                        recentKey="mill-issue-broker"
                        allowClear
                        optional
                      />
                    </div>
                  </div>

                  <div className="erp-job-issue-metrics">
                    {/* Column 1: Iss Pcs & Iss Qty */}
                    <div className="flex flex-col gap-1">
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Iss Pcs</span>
                        <input
                           ref={issPcsRef}
                          type="number"
                          className="classic-erp-input text-right font-bold"
                          value={form.issPcs}
                          onChange={(e) => setField('issPcs', e.target.value)}
                          disabled={locked}
                           onKeyDown={(e) => {
                             if (e.key === 'Enter' && !locked) {
                               e.preventDefault(); e.stopPropagation();
                               focusIssQty();
                             }
                           }}
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label red-label">Iss Qty</span>
                        <input
                           ref={issQtyRef}
                          type="number"
                          step="0.001"
                          className="classic-erp-input text-right font-bold"
                          value={form.issQty}
                          onChange={(e) => setField('issQty', e.target.value)}
                          disabled={locked}
                          required
                           onKeyDown={(e) => {
                             if (e.key === 'Enter' && !locked) {
                               e.preventDefault(); e.stopPropagation();
                               issKgsRef.current?.focus();
                               try { issKgsRef.current?.select(); } catch { /* number input */ }
                             }
                           }}
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Iss Kgs</span>
                        <input
                          ref={issKgsRef}
                          type="number"
                          step="0.001"
                          className="classic-erp-input text-right"
                          value={form.issKgs}
                          onChange={(e) => setField('issKgs', e.target.value)}
                          disabled={locked}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !locked) {
                              e.preventDefault(); e.stopPropagation();
                              focusPuRate();
                            }
                          }}
                        />
                      </div>
                    </div>

                    {/* Column 2: Pu.Rate & JobRate */}
                    <div className="flex flex-col gap-1">
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Pu.Rate</span>
                        <input
                            ref={puRateRef}
                          type="number"
                          step="0.01"
                          className="classic-erp-input text-right"
                          value={form.puRate}
                          onChange={(e) => setField('puRate', e.target.value)}
                          disabled={locked}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !locked) {
                                e.preventDefault(); e.stopPropagation();
                                focusJobRate();
                              }
                            }}
                        />
                      </div>
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">JobRate</span>
                        <input
                            ref={jobRateRef}
                          type="number"
                          step="0.01"
                          className="classic-erp-input text-right font-bold"
                          value={form.jobRate}
                          onChange={(e) => setField('jobRate', e.target.value)}
                          disabled={locked}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !locked) {
                                e.preventDefault(); e.stopPropagation();
                                focusRef(transportRef);
                              }
                            }}
                        />
                      </div>
                    </div>

                    {/* Column 3: Lot No. */}
                    <div className="flex flex-col gap-1">
                      <div className="classic-erp-field">
                        <span className="classic-erp-label red-label">Lot No.</span>
                        <ERPCombobox
                          value={form.lotId}
                          autoFocusNext={false}
                          onChange={(val) => {
                            // Enter on the lot already loaded: go on, do not reload it over the typed pcs/qty
                            if (val && String(val) === String(form.lotId)) focusRef(transportRef);
                            else applyLot(val);
                          }}
                          disabled={locked}
                          options={lotOptions}
                          placeholder="Select lot…"
                          recentKey="mill-issue-lot"
                          allowClear
                        />
                      </div>
                    </div>
                  </div>

                  {/* No rupee figures on a mill challan (owner 12-16): the Est. Goods Val / Est. Job Charges badges are gone. */}

                  {/* Dispatch Details — matching JSM _txt_transportname, _txt_lrno, _txt_markano, _txt_hsncode */}
                  <div className="grid grid-cols-4 gap-2 mt-2 pt-1.5 border-t border-slate-200 shrink-0">
                    <div className="classic-erp-field">
                      <span className="classic-erp-label text-[11px]">Transport</span>
                      <input
                        ref={transportRef}
                        type="text"
                        className="classic-erp-input text-xs"
                        placeholder="Transport Name"
                        value={form.transport || ''}
                        onChange={(e) => setField('transport', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); focusRef(lrNoRef); } }}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label text-[11px]">LR No</span>
                      <input
                        ref={lrNoRef}
                        type="text"
                        className="classic-erp-input text-xs font-semibold"
                        placeholder="LR Number"
                        value={form.lrNo || ''}
                        onChange={(e) => setField('lrNo', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); focusRef(markaNoRef); } }}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label text-[11px]">Bale/Marka</span>
                      <input
                        ref={markaNoRef}
                        type="text"
                        className="classic-erp-input text-xs"
                        placeholder="Bale / Marka"
                        value={form.markaNo || ''}
                        onChange={(e) => setField('markaNo', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); focusRef(hsnCdRef); } }}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label text-[11px]">HSN Code</span>
                      <input
                        ref={hsnCdRef}
                        type="text"
                        className="classic-erp-input text-xs text-center font-mono"
                        placeholder="5407"
                        value={form.hsnCd || ''}
                        onChange={(e) => setField('hsnCd', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); focusRef(remark1Ref); } }}
                        disabled={locked}
                      />
                    </div>
                  </div>

                  <div className="classic-erp-field classic-erp-field--lg mt-2">
                    <span className="classic-erp-label">Remark</span>
                    <div className="classic-erp-control classic-erp-control--stack">
                      <input
                        ref={remark1Ref}
                        type="text"
                        className="classic-erp-input"
                        value={form.remark1}
                        onChange={(e) => setField('remark1', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); focusRef(remark2Ref); } }}
                        disabled={locked}
                      />
                      <input
                        ref={remark2Ref}
                        type="text"
                        className="classic-erp-input"
                        value={form.remark2}
                        onChange={(e) => setField('remark2', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); focusRef(masterNameRef); } }}
                        disabled={locked}
                      />
                    </div>
                  </div>

                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label">Master</span>
                    <div className="classic-erp-control">
                      <input
                        ref={masterNameRef}
                        type="text"
                        className="classic-erp-input uppercase"
                        value={form.masterName || ''}
                        onChange={(e) => setField('masterName', e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter' && !locked) { e.preventDefault(); e.stopPropagation(); handleSave(null); } }}
                        disabled={locked}
                      />
                    </div>
                  </div>

                  {selectedLot && (
                    <div className="erp-job-issue-stock">
                      Stock: {Number(selectedLot.remainingPcs || 0)} pcs ·{' '}
                      {Number(selectedLot.remainingMtrs || 0).toFixed(2)} mts
                    </div>
                  )}
                </div>

                <aside className="erp-job-issue-side">
                  <div className="classic-erp-field">
                    <span className="classic-erp-label">ProcType</span>
                    <ERPSelect
                      className="classic-erp-select"
                      value={form.procType}
                      onChange={(e) => setField('procType', e.target.value)}
                      options={processOptions}
                      disabled={locked}
                    />
                  </div>



                  <div className="classic-erp-field">
                    <span className="classic-erp-label">Finish</span>
                    <ERPSelect
                      className="classic-erp-select"
                      value={form.finish}
                      onChange={(e) => setField('finish', e.target.value)}
                      options={FINISH_OPTIONS}
                      disabled={locked}
                    />
                  </div>

                  <div className="erp-job-issue-sort">
                    <button
                      type="button"
                      className={`classic-erp-btn ${lotSort === 'asc' ? 'btn-blue' : ''}`}
                      onClick={() => setLotSort('asc')}
                    >
                      Asc
                    </button>
                    <button
                      type="button"
                      className={`classic-erp-btn ${lotSort === 'desc' ? 'btn-blue' : ''}`}
                      onClick={() => setLotSort('desc')}
                    >
                      Desc
                    </button>
                  </div>

                  <button
                    type="button"
                    className="classic-erp-btn"
                    disabled={locked || saving}
                    onClick={() => handleSave(null, { keepOpen: true })}
                  >
                    Create Multi Challan
                  </button>

                  <p className="erp-job-issue-hint">F1 &gt; SelectAll / F2 &gt; UnSelectAll</p>
                </aside>
              </div>

              <div className="classic-erp-form-footer erp-job-issue-footer shrink-0">
                <button type="button" className="classic-erp-btn" onClick={handleNew} disabled={saving}>
                  New
                </button>
                <button
                  type="button"
                  className="classic-erp-btn"
                  onClick={handleEdit}
                  disabled={saving || mode !== 'View' || !selectedJobId}
                >
                  Edit
                </button>
                <button type="submit" className="classic-erp-btn btn-blue" disabled={saving || locked}>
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
                  title="Quick Find Challan (F3 / Alt+F)"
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
                  onClick={() => toast.info('Open Mill Receive for receipt detail')}
                >
                  ReceiptDetail
                </button>
                <button
                  type="button"
                  className="classic-erp-btn"
                  onClick={() => toast.info('Last year lot — use Lot No. search')}
                >
                  LastYearLot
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
              </div>
            </form>
          </div>
        )}
      </ErpWindowedModal>

      {/* Quick Issue / Challan Number Find Modal with + / - and Enter -> Edit */}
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
                <span className="bg-amber-400 text-slate-900 font-black px-1.5 py-0.5 rounded text-[11px]">FIND CHALLAN</span>
                <h3 className="font-bold text-xs uppercase tracking-wider">Quick Issue Selector</h3>
              </div>
              <span className="text-[10px] text-slate-300">
                <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">+</kbd> / <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">-</kbd> change · <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">Enter</kbd> Edit
              </span>
            </div>

            {/* Search / Quick Number Input */}
            <div className="p-3 bg-slate-100 border-b border-slate-300 flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700 shrink-0">Challan No:</span>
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
              <span className="text-[11px] font-bold text-slate-600 shrink-0">{filteredChallans.length} Records</span>
            </div>

            {/* Challan Numbers List */}
            <div className="overflow-y-auto p-2 flex-1 space-y-1 max-h-72 bg-slate-50">
              {filteredChallans.length === 0 ? (
                <div className="text-center py-10 text-xs text-slate-500 font-medium">
                  No challans found matching &quot;{findSearch}&quot;
                </div>
              ) : (
                filteredChallans.map((j, idx) => {
                  const isSelected = idx === findActiveIdx;
                  const cleanNo = String(j.challanNo || j.jobCardNo || idx + 1);
                  return (
                    <div
                      key={j._id || j.id || idx}
                      onClick={() => {
                        loadJob(j._id || j.id, 'Edit');
                        setFindOpen(false);
                        toast.success(`Challan #${cleanNo} loaded in Edit mode`);
                      }}
                      className={`px-3 py-2 rounded flex items-center justify-between cursor-pointer text-xs transition-all ${
                        isSelected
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
                            {j.workerId?.name || 'Mill / Job Worker'}
                          </div>
                          <div className={`text-[10px] ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                            {j.issueDate ? new Date(j.issueDate).toLocaleDateString('en-IN') : '—'} · {j.lotId?.itemName || 'Item'} · {Number(j.issueQty || 0).toFixed(2)} mts
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono font-bold">
                        <div>{Number(j.issuePcs || 0)} pcs</div>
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
                    const job = filteredChallans[findActiveIdx];
                    if (job) {
                      loadJob(job._id || job.id, 'Edit');
                      setFindOpen(false);
                      toast.success(`Challan #${job.challanNo || job.jobCardNo} loaded in Edit mode`);
                    }
                  }}
                  disabled={!filteredChallans.length}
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

      <AccountMasterModal
        isOpen={accountModal.open}
        onClose={() => setAccountModal({ open: false, initialData: null })}
        initialData={accountModal.initialData}
        onSuccess={handleMillSuccess}
      />

      <PuBillLookupModal
        isOpen={puBillLookupOpen}
        onClose={() => { setPuBillLookupOpen(false); focusPuBillNo(); }}
        weaver={form.weaver}
        inventoryLots={inventoryLots}
        purchases={purchases}
        items={items}
        onSelect={applyPuBillRow}
      />

      {printOpen && (
        <JobWorkPrint variant="millIssue" data={printData} onClose={() => setPrintOpen(false)} />
      )}
    </>
  );
};

export default IssueModal;
