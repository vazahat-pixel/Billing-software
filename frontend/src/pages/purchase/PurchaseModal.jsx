import React, { useState, useMemo, useEffect, useRef } from 'react';
import ErpTopLayer from '../../components/erp/ErpTopLayer';
import { createPortal } from 'react-dom';
import Modal from '../../components/ui/Modal';
import useStore from '../../store/useStore';
import { useConfig } from '../../context/ConfigContext';
import { resolvePurchaseFieldVisibility, buildBillFieldVisibility } from '../../utils/configHelpers';
import { toast } from '../../store/useToastStore';
import { notifyError, notifySuccess } from '../../utils/notify';
import { Trash2, Plus } from 'lucide-react';
import AccountMasterModal from '../masters/AccountMasterModal';
import { isPurchaseParty } from '../../utils/partyFilter';
import ItemMasterModal from '../masters/ItemMasterModal';
import BillSaveNextActions from '../../components/BillSaveNextActions';
import BillAutoFill from '../../components/BillAutoFill';
import PurchasePrint from './PurchasePrint';
import { warehousesApi } from '../../api';
import { ERPCombobox } from '../../components/erp';
import ErpWindowControls from '../../components/erp/ErpWindowControls';
import ErpKeyboardHintBar, { FORM_KEYBOARD_HINTS } from '../../components/erp/ErpKeyboardHintBar';
import useErpWindow from '../../hooks/useErpWindow';
import { erpConfirm, erpConfirmDeleteLine } from '../../utils/confirm';
import { resolveParty, buildWhatsAppMessage, openWhatsAppShare, shareInvoiceWhatsApp } from '../../utils/invoiceHelpers';
import { getFocusableElements, focusNextField, handleFormEnterKeyDown, handleFormArrowKeyDown } from '../../utils/formEnterNavigation';
import { ErpBusyOverlay, SaveButtonLabel } from '../../components/ui/loaders';
import useConfigStore from '../../store/useConfigStore';
import { cleanVNo } from '../../utils/normalizers';
import { resolveInvoiceSupplyType } from '../../utils/gstStateCodes';
import { money, lineTaxable } from '../../utils/salesBillCalc';
import PcsBreakdownModal from '../sales/PcsBreakdownModal';

const PURCHASE_KEYBOARD_HINTS = [
  { keys: '- / +', label: 'Prev/Next' },
  ...FORM_KEYBOARD_HINTS
];

const today = () => new Date().toISOString().split('T')[0];
const DEFAULT_UNITS = ['MTRS', 'PCS', 'KGS', 'NETQTY', 'QTY'];

// Fold Less/Add (the % adjustment entered in the Fold cell) applies to Qty- AND Pcs-billed
// lines — matching the reference software, where a piece-billed item (e.g. a garment) gets
// the same Fold-based Less/Add treatment as a Qty-billed one. NetQty uses its own, separate
// fold-DEDUCTION formula below and is not part of this set.
const isFoldLessUnit = (unit) => String(unit || '').toUpperCase() !== 'NETQTY';

const blankLine = () => ({
  id: Date.now(),
  srNo: 1,
  itemId: '',
  itemName: '',
  desc: '',
  fold: 0,
  cut: 0,
  pcs: 0,
  mts: 0,
  rate: 0,
  unit: 'MTRS',
  amount: 0,
  foldDeductionAmt: 0,
  foldLessAmt: 0,
  foldAddAmt: 0,
  dis1Per: 0,
  dis1Amt: 0,
  dis2Per: 0,
  dis2Amt: 0,
  addAmt: 0,
  gstPer: 0,
  gstAmt: 0,
  lotNo: '',
  weaverName: '',
});

/** The bill's serial in its book: JSM's SRAL_NO, else the part of the number before "/" ("31/1105" -> 31). */
const purchaseSerial = (p) => {
  if (Number(p?.jsmSralNo) > 0) return Number(p.jsmSralNo);
  const n = parseInt(String(p?.vNo || p?.invoiceNo || '').replace(/-OFF.*$/i, '').split('/')[0].replace(/\D/g, ''), 10);
  return Number.isNaN(n) ? 0 : n;
};

/** One book's bills of the current financial year, in JSM serial order (Find / Prev / Next / opening bill). */
const purchasesOfBook = (allIn, book) => {
    const all = Array.isArray(allIn) ? allIn : [];
    if (!all.length) return [];

    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const currentBookNorm = norm(book);

    // JSM keeps one company per year: the bill list is the current financial year's (April-March)
    const now = new Date(); const fyStart = new Date(Date.UTC(now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1, 3, 1));
    let list = all.filter((p) => {
      if (p.date && new Date(p.date) < fyStart && all.some((x) => x.date && new Date(x.date) >= fyStart)) return false;
      if (!currentBookNorm) return true;
      if (!p.bookId) return true;
      const bNorm = norm(p.bookId);
      return bNorm === currentBookNorm || bNorm.includes(currentBookNorm) || currentBookNorm.includes(bNorm);
    });

    // A book with no bills yet shows none (it used to show every book's bills mixed together).

    return [...list].sort((a, b) => {
      const getSeq = (p) => {
        // JSM's own serial of the bill in its book (SRAL_NO); "1/149" style numbers must not read as 1149
        if (Number(p.jsmSralNo) > 0) return Number(p.jsmSralNo);
        const raw = cleanVNo(String(p.vNo || p.invoiceNo || '').split('/')[0]);
        const n = parseInt(String(raw).replace(/\D/g, ''), 10);
        return isNaN(n) ? 0 : n;
      };
      const numA = getSeq(a);
      const numB = getSeq(b);
      if (numA && numB && numA !== numB) return numA - numB;
      return new Date(a.date || a.createdAt || 0) - new Date(b.date || b.createdAt || 0);
    });
};

const PurchaseModal = ({
  isOpen,
  onClose,
  initialData = null,
  selectedBook = null,
  readOnly = false,
  onChangeBook = null,
  onOpenSales,
  onOpenJobIssue,
  onOpenMillIssue
}) => {
  const { parties, items, purchases, inventoryLots, addPurchase, updatePurchase, deletePurchase, fetchParties, fetchItems, fetchPurchases, plan, user } = useStore();
  const { bundle } = useConfig();
  const companySettings = useConfigStore((s) => s.companySettings);
  const { showBroker } = resolvePurchaseFieldVisibility(bundle, user, plan);
  const billFields = useMemo(() => buildBillFieldVisibility(bundle, 'purchase'), [bundle]);
  const [mode, setMode] = useState('View');
  const [selectedPurchaseId, setSelectedPurchaseId] = useState('');
  const locked = readOnly || mode === 'View';
  const [error, setError] = useState('');
  const [saveNextActions, setSaveNextActions] = useState(null);
  const [printInvoiceId, setPrintInvoiceId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const openedOnceRef = useRef(false);
  const modalContainerRef = useRef(null);
  const suppBillRef = useRef(null);
  const challanRef = useRef(null);
  const chDateRef = useRef(null);
  const lastEnterRef = useRef({ time: 0, idx: -1 });
  const btnNewRef = useRef(null);

  const [showFindModal, setShowFindModal] = useState(false);
  const [findSearch, setFindSearch] = useState('');
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const findInputRef = useRef(null);
  const [warehouses, setWarehouses] = useState([]);
  const [pcsBreakdown, setPcsBreakdown] = useState({ open: false, lineIdx: -1, calcType: 'Mts' });
  const [billAttachment, setBillAttachment] = useState(null);

  const [header, setHeader] = useState({
    party: '',
    add: '',
    broker: '',
    book: selectedBook || 'PURCHASE BOOK',
    gstin: '',
    city: '',
    vNo: '',
    billNo: '',
    billDate: today(),
    challanNo: '',
    chDate: today(),
    type: 'INVOICE IN STATE',
    gstType: 'CGST+SGST',
    reverseCharge: 'No',
    warehouseId: ''
  });

  // Sorted list of bills in this book / company for Find and voucher navigation
  const bookPurchases = useMemo(() => purchasesOfBook(purchases, header.book), [purchases, header.book]);

  const filteredPurchases = useMemo(() => {
    const q = findSearch.trim().toLowerCase();
    if (!q) return bookPurchases;
    return bookPurchases.filter(p => {
      const vNo = String(p.vNo || p.invoiceNo || '').toLowerCase();
      const numOnly = vNo.replace(/\D/g, '');
      const party = String(p.supplierId?.name || '').toLowerCase();
      return vNo.includes(q) || numOnly.includes(q) || party.includes(q);
    });
  }, [bookPurchases, findSearch]);

  const handleOpenFindModal = () => {
    setFindSearch('');
    const currentIdx = bookPurchases.findIndex(p => (p._id || p.id) === selectedPurchaseId);
    setFindActiveIdx(currentIdx >= 0 ? currentIdx : Math.max(0, bookPurchases.length - 1));
    setShowFindModal(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      try { findInputRef.current?.select(); } catch {}
    }, 50);
  };

  const handleFindKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      setShowFindModal(false);
      return;
    }

    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.min(prev + 1, filteredPurchases.length - 1));
      return;
    }

    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.min(prev + 1, filteredPurchases.length - 1));
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.max(prev - 1, 0));
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const bill = filteredPurchases[findActiveIdx];
      if (bill) {
        loadPurchaseData(bill);
        setMode('Edit');
        setShowFindModal(false);
        toast.success(`Purchase #${bill.vNo || bill.invoiceNo} loaded in Edit mode`);
        setTimeout(() => {
          if (modalContainerRef.current) {
            const focusables = getFocusableElements(modalContainerRef.current);
            if (focusables.length > 0) {
              focusables[0].focus();
              try { focusables[0].select(); } catch {}
            }
          }
        }, 100);
      }
    }
  };

  const win = useErpWindow(isOpen, {
    id: 'purchase',
    title: `Purchase Invoice [ ${header.book || selectedBook || 'PURCHASE BOOK'} ]`,
    onClose,
  });

  const [gridItems, setGridItems] = useState([
    { id: 1, itemId: '', itemName: '', desc: '', fold: 0, cut: 0, pcs: 0, mts: 0, rate: 0, unit: 'MTRS', amount: 0, foldDeductionAmt: 0, foldLessAmt: 0, foldAddAmt: 0, dis1Per: 0, dis1Amt: 0, dis2Per: 0, dis2Amt: 0, addAmt: 0, gstPer: 0, gstAmt: 0, lotNo: '', weaverName: '', grossKgs: 0, tareKgs: 0, netKgs: 0, baleNo: '' }
  ]);
  const [extraUnits, setExtraUnits] = useState([]);

  // Configurable Grid Columns (Session & LocalStorage persisted)
  const DEFAULT_PURCHASE_COLS = {
    desc: true,
    fold: true,
    cut: true,
    weight: false,
    bale: false,
    dis1: true,
    dis2: true,
    addAmt: true,
    lotNo: true,
    weaverName: true,
  };
  const [purchaseCols, setPurchaseCols] = useState(() => {
    try {
      const saved = localStorage.getItem('erp_purchase_grid_cols');
      return saved ? { ...DEFAULT_PURCHASE_COLS, ...JSON.parse(saved) } : DEFAULT_PURCHASE_COLS;
    } catch {
      return DEFAULT_PURCHASE_COLS;
    }
  });
  const [showColMenu, setShowColMenu] = useState(false);
  const togglePurchaseCol = (key) => {
    setPurchaseCols((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('erp_purchase_grid_cols', JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const resetPurchaseCols = () => {
    setPurchaseCols(DEFAULT_PURCHASE_COLS);
    try {
      localStorage.removeItem('erp_purchase_grid_cols');
    } catch {}
  };

  const sumPcsDetails = (details) => {
    const rows = Array.isArray(details) ? details : [];
    const pcs = rows.reduce((s, r) => s + (Number(r.pcs ?? r.qty) || 0), 0);
    const netQty = rows.reduce((s, r) => {
      const rowPcs = Number(r.pcs ?? r.qty) || 0;
      const qtyBndl = Number(r.qtyBndl ?? r.qtyPerBndl) || 0;
      if (rowPcs > 0 && qtyBndl > 0) return s + rowPcs * qtyBndl;
      return s + (Number(r.netQty ?? r.kgs) || 0);
    }, 0);
    return { pcs, netQty: Number(netQty.toFixed(3)), kgs: Number(netQty.toFixed(3)), qty: pcs };
  };

  const openPcsBreakdown = (idx) => {
    const unit = String(gridItems[idx]?.unit || '').toUpperCase();
    let ct = 'Mts';
    if (['PCS', 'PC', 'NOS', 'NO'].includes(unit)) ct = 'Pcs';
    else if (unit === 'KGS' || unit === 'KG') ct = 'Kgs';
    else if (unit === 'MTRS' || unit === 'MTS' || unit === 'NETQTY' || unit === 'QTY') ct = 'Mts';
    ct = gridItems[idx]?._calcType || ct;
    setPcsBreakdown({ open: true, lineIdx: idx, calcType: ct });
  };

  const handlePcsBreakdownSave = (details, calcType = 'Mts') => {
    const idx = pcsBreakdown.lineIdx;
    if (idx < 0) return;
    const { pcs, netQty } = sumPcsDetails(details);

    let newUnit = gridItems[idx]?.unit || 'MTRS';
    let newMts = gridItems[idx]?.mts || 0;
    let newPcs = pcs > 0 ? pcs : (gridItems[idx]?.pcs || 0);

    if (calcType === 'Pcs') {
      newUnit = 'PCS';
      newPcs = netQty > 0 ? netQty : pcs;
      newMts = 0;
    } else if (calcType === 'Kgs') {
      newUnit = 'KGS';
      newPcs = pcs > 0 ? pcs : (gridItems[idx]?.pcs || 0);
      newMts = netQty > 0 ? netQty : (gridItems[idx]?.mts || 0);
    } else {
      newUnit = 'MTRS';
      newPcs = pcs > 0 ? pcs : (gridItems[idx]?.pcs || 0);
      newMts = netQty > 0 ? netQty : (gridItems[idx]?.mts || 0);
    }

    patchLine(idx, {
      pcsDetails: details,
      pcs: newPcs,
      mts: newMts,
      unit: newUnit,
      _calcType: calcType,
      _mtsManual: true,
      _amountManual: false,
    }, 'pcsDetails');
    setPcsBreakdown({ open: false, lineIdx: -1, calcType: 'Mts' });

    // Focus Rate field directly after Pcs breakdown so user can continue typing
    setTimeout(() => {
      const table = modalContainerRef.current?.querySelector('.classic-erp-table');
      const trs = table?.querySelectorAll('tbody tr');
      const targetRow = trs?.[idx];
      const rateInput = targetRow?.querySelector('.col-rate input') || targetRow?.querySelectorAll('td')?.[7]?.querySelector('input');
      rateInput?.focus();
      rateInput?.select?.();
    }, 60);
  };

  const focusRowItem = (rowIndex, attempt = 0) => {
    const table = modalContainerRef.current?.querySelector('.classic-erp-table');
    const trs = table?.querySelectorAll('tbody tr');
    const targetRow = trs?.[rowIndex];
    if (!targetRow) {
      if (attempt < 15) {
        setTimeout(() => focusRowItem(rowIndex, attempt + 1), 35);
      }
      return;
    }
    const gridPanel = modalContainerRef.current?.querySelector('.erp-grid-panel') || table?.parentElement;
    if (gridPanel) gridPanel.scrollLeft = 0;
    const input = targetRow.querySelector('[data-erp-combobox-input]')
      || targetRow.querySelector('[data-line-start]')
      || targetRow.querySelector('input:not([disabled]):not([readonly])');
    if (input) {
      input.focus();
      try { input.select?.(); } catch { /* ignore */ }
    }
  };

  const deleteRow = async (idx) => {
    if (locked) return;
    const ok = await erpConfirmDeleteLine();
    if (!ok) return;
    const updated = gridItems.filter((_, i) => i !== idx);
    const nextRows = updated.length ? updated : [blankLine()];
    setGridItems(nextRows);
    const targetIdx = Math.min(idx, nextRows.length - 1);
    setTimeout(() => focusRowItem(targetIdx), 50);
  };

  const handleLineComplete = (idx, e) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || locked) return;
    if (e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();

    if (idx < gridItems.length - 1) {
      focusRowItem(idx + 1);
      return;
    }

    setGridItems((prev) => [...prev, { ...blankLine(), id: prev.length + 1, srNo: prev.length + 1 }]);
    setTimeout(() => focusRowItem(idx + 1), 40);
  };

  const lineQty = (row) => {
    const unit = String(row?.unit || 'MTRS').toUpperCase();
    if (['PCS', 'PC', 'NOS', 'NO'].includes(unit)) {
      return Number(row?.pcs || 0);
    }
    if (['KGS', 'KG'].includes(unit)) {
      return Number(row?.mts || row?.kgs || row?.netQty || row?.pcs || 0);
    }
    return Number(row?.mts || 0);
  };

  const computeLine = (row, fieldChanged = '') => {
    let cut = Number(row.cut) || 0;
    let pcs = Number(row.pcs) || 0;
    let mts = Number(row.mts) || 0;

    if (fieldChanged === 'cut' || fieldChanged === 'pcs' || fieldChanged === 'itemId') {
      if (cut > 0 && pcs > 0) {
        mts = Number((cut * pcs).toFixed(3));
      }
    } else if (fieldChanged !== 'mts' && !row._mtsManual) {
      if (cut > 0 && pcs > 0) {
        mts = Number((cut * pcs).toFixed(3));
      }
    }

    const rate = Number(row.rate) || 0;
    const qty = lineQty({ ...row, pcs, mts });
    const unit = String(row.unit || 'MTRS').toUpperCase();
    const isNetQty = unit === 'NETQTY';
    const isQty = isFoldLessUnit(unit);

    // Step 1: Gross amount from qty × rate
    const grossAmt = rate > 0 ? Number((qty * rate).toFixed(2)) : Number(row.amount || 0);

    // Step 2 (NETQTY only): Apply fold % reduction BEFORE discounts.
    let foldDeductionAmt = 0;
    let foldLessAmt = 0;
    let foldAddAmt = 0;
    let baseAmt = grossAmt;
    const rawFold = Number(row.fold) || 0;

    if (isNetQty && !row._amountManual) {
      if (rawFold > 0 && rawFold < 100) {
        foldDeductionAmt = Number(((grossAmt * (100 - rawFold)) / 100).toFixed(2));
        baseAmt = Number((grossAmt - foldDeductionAmt).toFixed(2));
      }
    }

    // Step 2b (Qty/Pcs units): Fold Less / Fold Add
    // Fold applies only when explicitly entered (rawFold > 0 and rawFold !== 100).
    // If empty (0) or standard (100), NO deduction or addition is made!
    if (isQty && !row._amountManual) {
      if (rawFold > 0 && rawFold < 100) {
        foldLessAmt = Number(((grossAmt * (100 - rawFold)) / 100).toFixed(2));
        baseAmt = Number((grossAmt - foldLessAmt).toFixed(2));
      } else if (rawFold > 100) {
        foldAddAmt = Number(((grossAmt * (rawFold - 100)) / 100).toFixed(2));
        baseAmt = Number((grossAmt + foldAddAmt).toFixed(2));
      }
    }

    // Step 3: amount stored on row
    //   QTY unit  → always GROSS (Meter × Rate)
    //   NETQTY unit → net (foldDeductionAmt already subtracted)
    const amount = row._amountManual
      ? Number(row.amount || 0)
      : isQty
        ? grossAmt
        : baseAmt;

    // Step 4: Discounts applied on fold-adjusted baseAmt (QTY) or amount (others)
    const discountBase = isQty ? baseAmt : amount;
    const dis1Per = Number(row.dis1Per) || 0;
    const dis1Amt = dis1Per > 0 && !row._dis1Manual
      ? Number(((discountBase * dis1Per) / 100).toFixed(2))
      : Number(row.dis1Amt) || 0;

    const dis2Per = Number(row.dis2Per) || 0;
    const dis2Amt = dis2Per > 0 && !row._dis2Manual
      ? Number((((discountBase - dis1Amt) * dis2Per) / 100).toFixed(2))
      : Number(row.dis2Amt) || 0;

    const addAmt = Number(row.addAmt) || 0;
    const taxable = Number((discountBase - dis1Amt - dis2Amt + addAmt).toFixed(2));

    const gstPer = Number(row.gstPer) || 0;
    const gstAmt = gstPer > 0
      ? Number(((taxable * gstPer) / 100).toFixed(2))
      : Number(row.gstAmt) || 0;

    return {
      ...row,
      cut,
      pcs,
      mts,
      amount,
      foldDeductionAmt,
      foldLessAmt,
      foldAddAmt,
      dis1Per,
      dis1Amt,
      dis2Per,
      dis2Amt,
      addAmt,
      gstPer,
      gstAmt,
    };
  };

  const patchLine = (idx, patch, fieldChanged = '') => {
    setGridItems((prev) => {
      const updated = [...prev];
      const merged = { ...updated[idx], ...patch };
      updated[idx] = computeLine(merged, fieldChanged);
      return updated;
    });
  };

  const [footer, setFooter] = useState({
    discountAmt: 0,
    discountSign: '-',
    lessAmt: 0,
    lessSign: '-',
    addAmt: 0,
    addSign: '+',
    octroi: 0,
    octroiSign: '+',
    itcEligibility: 'Inputs',
    roundOff: 0,
    rcmCharge: 0,
    rcmChargeSign: '+',
    remarks: ''
  });

  const loadPurchaseData = (pur) => {
    if (!pur) return;
    const purId = pur._id || pur.id || '';
    if (purId) setSelectedPurchaseId(purId);
    setBillAttachment(pur.billAttachment || null);
    setHeader({
      party: pur.supplierId?._id || pur.supplierId || '',
      add: pur.narration || '',
      broker: pur.brokerId || '',
      book: pur.bookId || selectedBook || 'PURCHASE BOOK',
      gstin: pur.supplierId?.gstin || '',
      city: pur.station || '',
      vNo: String(purchaseSerial(pur) || cleanVNo(pur.vNo || pur.invoiceNo) || '1'),
      invoiceNo: pur.invoiceNo || '',
      billNo: pur.supplierInvoiceNo || pur.billNo || '',
      billDate: pur.date ? String(pur.date).split('T')[0] : today(),
      challanNo: pur.challanNo || '',
      chDate: pur.challanDate ? String(pur.challanDate).split('T')[0] : today(),
      type: pur.invoiceType || (pur.gstType === 'IGST' ? 'INVOICE OUT OF STATE' : 'INVOICE IN STATE'),
      gstType: pur.gstType || 'CGST+SGST',
      reverseCharge: pur.reverseCharge || 'No',
      warehouseId: pur.warehouseId?._id || pur.warehouseId || ''
    });

    setGridItems((Array.isArray(pur.items) ? pur.items : []).map((item, idx) => ({
      id: idx + 1,
      itemId: item.itemId?._id || item.itemId || '',
      itemName: item.itemId?.itemName || item.itemName || '',
      desc: item.desc || '',
      fold: item.fold || 0,
      cut: item.cut || 0,
      pcs: item.pcs || 0,
      mts: item.mts || 0,
      rate: item.rate || 0,
      unit: item.unit || item.itemId?.unit || 'MTRS',
      amount: item.amount || 0,
      foldDeductionAmt: item.foldDeductionAmt || 0,
      foldLessAmt: item.foldLessAmt || 0,
      foldAddAmt: item.foldAddAmt || 0,
      dis1Per: item.dis1Per || 0,
      dis1Amt: item.dis1Amt || 0,
      dis2Per: item.dis2Per || 0,
      dis2Amt: item.dis2Amt || 0,
      addAmt: item.addAmt || 0,
      gstPer: item.gstPer || 0,
      gstAmt: item.gstAmt || 0,
      lotNo: item.lotNo || '',
      weaverName: item.weaverName || '',
      grossKgs: Number(item.grossKgs || 0),
      tareKgs: Number(item.tareKgs || 0),
      netKgs: Number(item.netKgs || 0),
      baleNo: item.baleNo || '',
      pcsDetails: Array.isArray(item.pcsDetails) ? item.pcsDetails : [],
    })));

    setFooter({
      discountAmt: pur.discountAmt || 0,
      discountSign: pur.discountSign || '-',
      lessAmt: pur.lessAmt || 0,
      lessSign: pur.lessSign || '-',
      addAmt: pur.addAmt || 0,
      addSign: pur.addSign || '+',
      octroi: pur.octroi || 0,
      octroiSign: pur.octroiSign || '+',
      rdAmt: pur.rdAmt || 0,
      tcsRate: pur.tcsRate || 0,
      tcsAmt: pur.tcsAmt || 0,
      itcEligibility: pur.itcEligibility || 'Inputs',
      roundOff: pur.roundOff || 0,
      rcmCharge: pur.rcmCharge || 0,
      rcmChargeSign: pur.rcmChargeSign || '+',
      remarks: pur.narration || ''
    });
  };

  const navigateToAdjacentBill = (dir) => {
    if (mode !== 'View') return;
    if (!bookPurchases.length) {
      toast.info('No purchase bills to navigate');
      return;
    }
    const currentIdx = bookPurchases.findIndex((p) => String(p._id || p.id) === String(selectedPurchaseId));
    if (currentIdx === -1) {
      if (dir < 0) {
        const lastBill = bookPurchases[bookPurchases.length - 1];
        loadPurchaseData(lastBill);
        setMode('View');
        toast.info(`Bill #${purchaseSerial(lastBill) || lastBill.supplierInvoiceNo || ''} (${bookPurchases.length}/${bookPurchases.length})`);
      } else {
        const firstBill = bookPurchases[0];
        loadPurchaseData(firstBill);
        setMode('View');
        toast.info(`Bill #${purchaseSerial(firstBill) || firstBill.supplierInvoiceNo || ''} (1/${bookPurchases.length})`);
      }
      return;
    }

    const nextIdx = currentIdx + dir;
    if (nextIdx >= 0 && nextIdx < bookPurchases.length) {
      const nextBill = bookPurchases[nextIdx];
      loadPurchaseData(nextBill);
      setMode('View');
      toast.info(`Bill #${purchaseSerial(nextBill) || nextBill.supplierInvoiceNo || ''} (${nextIdx + 1}/${bookPurchases.length})`);
    } else if (nextIdx >= bookPurchases.length && dir > 0) {
      toast.info(`Last bill reached (${bookPurchases.length}/${bookPurchases.length})`);
    } else if (nextIdx < 0) {
      toast.info(`First bill reached (1/${bookPurchases.length})`);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      openedOnceRef.current = false;
      setSaveNextActions(null);
      setPrintInvoiceId(null);
      setBootLoading(false);
      return;
    }

    const incomingId = String(initialData?._id || initialData?.id || '');
    if (!openedOnceRef.current) {
      openedOnceRef.current = incomingId || 'open';
      setSaveNextActions(null);
      setPrintInvoiceId(null);
      setBillAttachment(null);
      if (initialData && Array.isArray(initialData.items)) {
        loadPurchaseData(initialData);
        setSelectedPurchaseId(incomingId);
        setMode('View');
      } else if (readOnly) {
        setMode('View');
      } else if (purchasesOfBook(purchases, selectedBook || header.book).length > 0) {
        // the book just picked (header.book still holds the book of the last time this window was open)
        const list = purchasesOfBook(purchases, selectedBook || header.book);
        const last = list[list.length - 1];
        loadPurchaseData(last);
        setMode('View');
      } else {
        setSelectedPurchaseId('');
        setMode('View');
        getNextVNo().then((no) => {
          if (!cancelled) setHeader((h) => ({ ...h, vNo: cleanVNo(no) || '1', billNo: h.billNo || '' }));
        });
      }
    } else if (incomingId && openedOnceRef.current !== incomingId && Array.isArray(initialData?.items)) {
      openedOnceRef.current = incomingId;
      loadPurchaseData(initialData);
      setSelectedPurchaseId(incomingId);
      setMode('View');
    }

    let cancelled = false;
    const state = useStore.getState();
    const needParties = !(state.parties && state.parties.length);
    const needItems = !(state.items && state.items.length);
    const blocking = [];
    if (needParties) blocking.push(fetchParties());
    if (needItems) blocking.push(fetchItems());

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
    warehousesApi.list().then((list) => setWarehouses(Array.isArray(list) ? list : [])).catch(() => setWarehouses([]));

    // Always fetch latest purchases on modal open
    fetchPurchases().catch(() => {});

    const t = setTimeout(() => {
      if (modalContainerRef.current) {
        const focusables = getFocusableElements(modalContainerRef.current);
        if (focusables.length > 0) {
          focusables[0].focus();
          if (typeof focusables[0].select === 'function') {
            try { focusables[0].select(); } catch {}
          }
        }
      }
    }, 80);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isOpen, readOnly, selectedBook, fetchParties, fetchItems, fetchPurchases]);

  // When purchases load into store (e.g. from background fetch) and no bill is selected yet:
  useEffect(() => {
    if (!isOpen) return undefined;
    if (initialData || readOnly || mode === 'Add' || mode === 'Edit' || selectedPurchaseId) return undefined;
    if (!bookPurchases.length) return undefined;
    const last = bookPurchases[bookPurchases.length - 1];
    loadPurchaseData(last);
    setMode('View');
    return undefined;
  }, [isOpen, bookPurchases, initialData, readOnly, mode, selectedPurchaseId]);

  useEffect(() => {
    if (isOpen && selectedBook) {
      setHeader((h) => ({ ...h, book: selectedBook }));
    }
  }, [isOpen, selectedBook]);

  useEffect(() => {
    if (!isOpen) return undefined;

    const onKeyDown = (e) => {
      if (document.querySelector('[data-erp-confirm-dialog]')) return;
      // F3 or Alt+F: Open Find Bill dialog
      if (e.key === 'F3' || (e.altKey && e.key.toLowerCase() === 'f')) {
        e.preventDefault();
        e.stopPropagation();
        handleOpenFindModal();
        return;
      }

      // 1. If user is typing inside ANY text input or textarea (e.g. Supp. Bill No '-' or remarks),
      // NEVER intercept + or - or navigation keys! Let the input receive the typed character.
      const el = e.target;
      const inTextInput = el && (
        (el.tagName === 'INPUT' && !['button', 'submit', 'checkbox', 'radio'].includes(el.type)) ||
        el.tagName === 'TEXTAREA' ||
        el.isContentEditable
      );
      if (inTextInput) {
        return;
      }

      // 2. Bill navigation keys (+ / -): ONLY allowed in View mode (when viewing/finding saved bills).
      // When bill entry has started (mode === 'Add' or 'Edit'), + and - MUST NOT change bills!
      const prevKey = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus' || e.key === 'PageUp';
      const nextKey = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'Equal' || e.key === 'PageDown';
      if ((prevKey || nextKey) && !e.ctrlKey && !e.altKey && !showFindModal) {
        if (mode === 'View' && !readOnly) {
          e.preventDefault();
          e.stopPropagation();
          navigateToAdjacentBill(prevKey ? -1 : 1);
          return;
        }
        return;
      }

      if (mode === 'View' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName)) {
          const bar = modalContainerRef.current?.querySelector('.erp-bill-action-bar');
          if (bar) {
            const buttons = Array.from(bar.querySelectorAll('button:not([disabled])'));
            const currentIndex = buttons.indexOf(document.activeElement);
            if (buttons.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const nextIndex = currentIndex === -1
                ? (e.key === 'ArrowRight' ? 0 : buttons.length - 1)
                : e.key === 'ArrowRight'
                  ? (currentIndex + 1) % buttons.length
                  : (currentIndex - 1 + buttons.length) % buttons.length;
              buttons[nextIndex]?.focus();
              return;
            }
          }
        }
      }

      // Enter on a saved bill starts a new one, cursor on Bill No.
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !showFindModal) {
        if (e.target?.closest?.('[data-book-selection-modal], [data-command-palette]')) return;
        const own = modalContainerRef.current?.closest('.erp-bill-window-shell') || modalContainerRef.current;
        const inOwn = own && e.target instanceof Node && own.contains(e.target);
        if (!inOwn && e.target instanceof Element && e.target.closest('[data-erp-dialog], [data-form-enter-nav], .classic-erp-window')) return;
        const el = e.target;
        if (el instanceof HTMLButtonElement || el?.closest?.('button')) return;
        const inField = el && (
          el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
          || el.closest?.('[data-erp-combobox]')
        );
        if (mode === 'View' && !readOnly) {
          e.preventDefault();
          e.stopPropagation();
          handleNewRef.current?.();
          return;
        }
        if (mode === 'Add' && !inField && !readOnly) {
          e.preventDefault();
          e.stopPropagation();
          const sr = document.getElementById('purchase-srno');
          if (sr) {
            sr.focus();
            try { sr.select?.(); } catch {}
          } else {
            focusPurchaseBillNo();
          }
          return;
        }
      }

      // Alt+N: New Bill
      if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNew();
        return;
      }

      // Alt+E or F2: Edit Bill
      if ((e.altKey && e.key.toLowerCase() === 'e') || e.key === 'F2') {
        if (selectedPurchaseId && mode === 'View') {
          e.preventDefault();
          setMode('Edit');
          toast.info('Switched to Edit mode');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, selectedPurchaseId, mode, showFindModal, bookPurchases, readOnly, gridItems]);

  useEffect(() => {
    if (isOpen && mode === 'View' && !showFindModal) {
      const timer = setTimeout(() => {
        btnNewRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isOpen, mode, showFindModal]);

  const handleSelectPurchase = (e) => {
    const id = e.target.value;
    setSelectedPurchaseId(id);
    if (id) {
      const pur = purchases.find(p => p._id === id || p.id === id);
      if (pur) {
        loadPurchaseData(pur);
        setMode('View');
      }
    }
  };

  const [inlineModal, setInlineModal] = useState({
    type: null, target: 'party', initialData: null, rowIndex: null
  });

  /** Real running total — sum of this party's past purchases (already loaded in the store), excludes cancelled/this same open bill. */
  const partyTotalPurchase = useMemo(() => {
    if (!header.party) return 0;
    return (purchases || [])
      .filter((p) => {
        const pid = p.supplierId?._id || p.supplierId;
        if (String(pid) !== String(header.party)) return false;
        if (p.status === 'cancelled') return false;
        if (selectedPurchaseId && String(p._id || p.id) === String(selectedPurchaseId)) return false;
        return true;
      })
      .reduce((sum, p) => sum + (Number(p.netAmount) || 0), 0);
  }, [purchases, header.party, selectedPurchaseId]);

  const calculations = useMemo(() => {
    let gross = 0;
    let linesTaxable = 0;
    let linesGst = 0;
    let linesGstBase = 0;

    gridItems.forEach((item) => {
      gross = money(gross + money(item.amount));
      linesTaxable = money(linesTaxable + lineTaxable(item));
      linesGst = money(linesGst + money(item.gstAmt));

      const unit = String(item.unit || 'MTRS').toUpperCase();
      const isQty = isFoldLessUnit(unit);
      let rowBase = money(item.amount);
      if (isQty) {
        rowBase = money(rowBase - money(item.foldLessAmt) + money(item.foldAddAmt));
      }
      const dis1 = money(item.dis1Amt);
      const dis2 = money(item.dis2Amt);
      const add = money(item.addAmt);
      linesGstBase = money(linesGstBase + money(rowBase - dis1 - dis2 + add));
    });

    let totalAdd = 0;
    let totalLess = 0;
    const adjust = (val, sign) => {
      const parsed = money(val);
      if (sign === '+') {
        totalAdd = money(totalAdd + parsed);
        return parsed;
      }
      totalLess = money(totalLess + parsed);
      return money(-parsed);
    };

    let taxable = linesTaxable;
    // FOLD LESS on QTY-unit lines lives only as a per-line, gross-based amount (item.amount
    // stays gross for QTY so the grid can keep showing Meter × Rate) — the "Auto-sync footer
    // fold less/add values" effect below rolls it into footer.lessAmt/addAmt, which is netted
    // out right here via adjust(footer.lessAmt, ...), so no separate handling is needed.
    taxable = money(taxable + adjust(footer.discountAmt, footer.discountSign));
    taxable = money(taxable + adjust(footer.lessAmt, footer.lessSign));
    taxable = money(taxable + adjust(footer.addAmt, footer.addSign));
    taxable = money(taxable + adjust(footer.octroi, footer.octroiSign));
    totalLess = money(totalLess + money(footer.rdAmt));
    taxable = money(taxable - money(footer.rdAmt));
    if (taxable < 0) taxable = 0;

    const isUnregistered = /UNREGISTERED/i.test(header.type || '');
    const isOutOfState = (header.type || '').includes('OUT OF STATE');

    // Footer adjustments (Discount/Less/Add/Octroi/RD Amt) change the Taxable Amount, so GST
    // must scale with it too — otherwise Octroi only affects the displayed total, not the tax,
    // and the on-screen preview won't match what the server actually saves.
    const gstAmt = isUnregistered
      ? 0
      : linesGstBase > 0
        ? money(linesGst * (taxable / linesGstBase))
        : linesGst;
    const cgst = isOutOfState ? 0 : money(gstAmt / 2);
    const sgst = isOutOfState ? 0 : money(gstAmt - cgst);
    const igst = isOutOfState ? gstAmt : 0;

    const rcmVal = money(footer.rcmCharge);
    const rcmDelta = footer.rcmChargeSign === '+' ? rcmVal : money(-rcmVal);
    if (rcmVal) {
      if (footer.rcmChargeSign === '+') totalAdd = money(totalAdd + rcmVal);
      else totalLess = money(totalLess + rcmVal);
    }

    const tcsAmt = footer.tcsRate > 0 ? money((taxable * footer.tcsRate) / 100) : money(footer.tcsAmt);

    const net = money(taxable + gstAmt + money(footer.roundOff) + rcmDelta + tcsAmt);

    return { gross, taxable, gstAmt, cgst, sgst, igst, net, totalAdd, totalLess, tcsAmt, rcmDelta, isUnregistered, isOutOfState };
  }, [gridItems, footer, header.type]);

  // Auto round-off Net Amount to the nearest rupee (Indian invoicing convention),
  // unless the user has typed a manual override in the Round Off field.
  useEffect(() => {
    if (locked || footer.roundOffManual) return;
    const preRound = Number(
      (calculations.taxable + calculations.gstAmt + calculations.rcmDelta + calculations.tcsAmt).toFixed(2)
    );
    const auto = Number((Math.round(preRound) - preRound).toFixed(2));
    if (Number(footer.roundOff || 0) !== auto) {
      setFooter(prev => ({ ...prev, roundOff: auto }));
    }
  }, [calculations.taxable, calculations.gstAmt, calculations.rcmDelta, calculations.tcsAmt, footer.roundOff, footer.roundOffManual, locked]);

  useEffect(() => {
    if (!isOpen || readOnly || mode === 'View') return;
    if (!warehouses.length || header.warehouseId) return;
    const first = warehouses[0]?._id || warehouses[0]?.id;
    if (first) setHeader((h) => ({ ...h, warehouseId: first }));
  }, [isOpen, readOnly, mode, warehouses, header.warehouseId]);

  // Auto-sync footer fold less/add values based on line items (only when in edit/add mode)
  useEffect(() => {
    if (locked) return;
    let totalFoldLess = 0;
    let totalFoldAdd = 0;
    
    gridItems.forEach(item => {
      const u = String(item.unit || '').toUpperCase();
      if (isFoldLessUnit(u)) {
        totalFoldLess += Number(item.foldLessAmt || 0);
        totalFoldAdd += Number(item.foldAddAmt || 0);
      }
    });

    setFooter(prev => {
      const updates = {};
      
      // Update LESS
      if (totalFoldLess > 0) {
        updates.lessAmt = Number(totalFoldLess.toFixed(2));
        updates.lessSign = '-';
      } else {
        updates.lessAmt = 0;
      }

      // Update ADD
      if (totalFoldAdd > 0) {
        updates.addAmt = Number(totalFoldAdd.toFixed(2));
        updates.addSign = '+';
      } else {
        updates.addAmt = 0;
      }

      // Avoid infinite loop / redundant state updates
      if (prev.lessAmt !== updates.lessAmt || 
          prev.lessSign !== updates.lessSign || 
          prev.addAmt !== updates.addAmt || 
          prev.addSign !== updates.addSign) {
        return { ...prev, ...updates };
      }
      return prev;
    });
  }, [gridItems, locked]);

  const handleCreateAccount = (search) => setInlineModal({ type: 'account', target: 'party', initialData: { name: search, group: 'SUNDRY CREDITORS' } });
  const handleCreateBroker = (search) => setInlineModal({ type: 'account', target: 'broker', initialData: { name: search, group: 'BROKER' } });
  const handleCreateItem = (search, index) => setInlineModal({ type: 'item', initialData: { itemName: search }, rowIndex: index });

  const focusPurchaseBillNo = () => {
    setTimeout(() => {
      const bill = suppBillRef.current || modalContainerRef.current?.querySelector('input[data-enter-order="2"]') || modalContainerRef.current?.querySelector('.erp-sales-ref-meta input:not([disabled])') || modalContainerRef.current?.querySelector('.erp-sales-bill-meta input:not([disabled])');
      if (bill) {
        bill.focus();
        try { bill.select?.(); } catch { /* ignore */ }
      }
    }, 50);
  };

  const focusPurchaseDate = () => {
    setTimeout(() => {
      const dateEl = modalContainerRef.current?.querySelector('input[type="date"][data-enter-order="3"]');
      if (dateEl) {
        dateEl.focus();
      }
    }, 50);
  };

  const focusPurchaseVendor = () => {
    setTimeout(() => {
      const vendorEl = modalContainerRef.current?.querySelector('.classic-erp-header-party [data-erp-combobox-input]');
      if (vendorEl) {
        vendorEl.focus();
        try { vendorEl.select?.(); } catch { /* ignore */ }
      }
    }, 50);
  };

  const focusPurchaseBroker = () => {
    setTimeout(() => {
      const brokerEl = modalContainerRef.current?.querySelector('.erp-sales-broker-row [data-erp-combobox-input]');
      if (brokerEl) {
        brokerEl.focus();
        try { brokerEl.select?.(); } catch { /* ignore */ }
      } else {
        focusFirstItem();
      }
    }, 50);
  };

  const focusFirstItem = () => {
    setTimeout(() => {
      focusRowItem(0);
    }, 80);
  };

  const focusAfterParty = () => {
    setTimeout(() => {
      if (showBroker) {
        focusPurchaseBroker();
      } else {
        focusFirstItem();
      }
    }, 80);
  };

  const focusAfterBroker = () => {
    focusFirstItem();
  };

  const handleAccountSuccess = (newAccount) => {
    fetchParties();
    const id = newAccount._id || newAccount.id;
    const target = inlineModal.target;
    setInlineModal({ type: null, target: 'party', initialData: null, rowIndex: null });

    if (target === 'broker') {
      setHeader(prev => ({ ...prev, broker: id }));
      focusAfterBroker();
      return;
    }
    setHeader(prev => ({
      ...prev, party: id, add: newAccount.address || '', gstin: newAccount.gstin || '', city: newAccount.station || newAccount.city || ''
    }));
    focusAfterParty();
  };

  const handleItemSuccess = (newItem) => {
    fetchItems();
    const rIdx = inlineModal.rowIndex;
    setInlineModal({ type: null, target: 'party', initialData: null, rowIndex: null });
    if (rIdx == null) return;

    const itemUnit = String(newItem.unit || 'MTRS').toUpperCase();
    if (itemUnit) {
      setExtraUnits(prev => prev.includes(itemUnit) ? prev : [...prev, itemUnit]);
    }

    patchLine(rIdx, {
      itemId: newItem._id || newItem.id,
      itemName: newItem.itemName || newItem.name || '',
      rate: Number(newItem.purRate || newItem.purchaseRate || 0),
      unit: itemUnit || 'MTRS',
      gstPer: Number(newItem.gstRate || 0),
    }, 'itemId');

    setTimeout(() => {
      const table = modalContainerRef.current?.querySelector('.classic-erp-table');
      const trs = table?.querySelectorAll('tbody tr');
      const rowTr = trs?.[rIdx];
      if (rowTr) {
        const inputs = Array.from(rowTr.querySelectorAll('input:not([disabled]):not([readonly]), select:not([disabled])'));
        const nextInput = inputs.find(el => !el.hasAttribute('data-erp-combobox-input') && !el.closest('[data-erp-combobox]'));
        if (nextInput) {
          nextInput.focus();
          try { nextInput.select(); } catch {}
        }
      }
    }, 150);
  };

  // JSM numbers purchase bills per book and per year (SRAL_NO): the next bill of this book is its last serial + 1.
  // bookPurchases is already this book's bills of the current financial year.
  const getNextVNo = React.useCallback(async () => {
    const list = bookPurchases || [];
    const withSral = list.filter((p) => Number(p.jsmSralNo) > 0);
    const seqs = (withSral.length ? withSral : list)
      .map((p) => purchaseSerial(p))
      .filter((n) => n > 0 && n < 100000);
    return String((seqs.length ? Math.max(...seqs) : 0) + 1);
  }, [purchases, bookPurchases]);

  // Same rule as the JSM import: the plain serial when free, else serial/book (and /2, /3 ... if needed)
  const uniquePurchaseNo = (serial, book) => {
    const base = String(serial || '').trim();
    if (!base || base === 'AUTO') return undefined;
    const taken = new Set((purchases || []).map((p) => String(p.invoiceNo || '').trim()));
    if (!taken.has(base)) return base;
    const tag = String(book || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').map((w) => w.slice(0, 4)).join('');
    const fy = (() => { const d = new Date(); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; })();
    for (const v of [`${base}/${tag}`, `${base}/${tag}/${fy}`]) if (!taken.has(v)) return v;
    let i = 2; while (taken.has(`${base}/${tag}/${i}`)) i += 1;
    return `${base}/${tag}/${i}`;
  };

  const handleNew = async () => {
    const nextNo = await getNextVNo();
    setSelectedPurchaseId('');
    setMode('Add');
    setBillAttachment(null);
    setHeader({
      party: '',
      add: '',
      broker: '',
      book: selectedBook || 'PURCHASE BOOK',
      gstin: '',
      city: '',
      vNo: nextNo,
      billNo: '',
      billDate: today(),
      challanNo: '',
      chDate: today(),
      type: 'INVOICE IN STATE',
      gstType: 'CGST+SGST',
      reverseCharge: 'No',
      warehouseId: warehouses[0]?._id || warehouses[0]?.id || ''
    });
    setGridItems([blankLine()]);
    setFooter({
      discountAmt: 0,
      discountSign: '-',
      lessAmt: 0,
      lessSign: '-',
      addAmt: 0,
      addSign: '+',
      octroi: 0,
      octroiSign: '+',
      rdAmt: 0,
      tcsRate: 0,
      tcsAmt: 0,
      itcEligibility: 'Inputs',
      roundOff: 0,
      rcmCharge: 0,
      rcmChargeSign: '+',
      remarks: ''
    });
    toast.info(`New Purchase Bill — Sr No ${nextNo}`);
    setTimeout(() => {
      const sr = document.getElementById('purchase-srno');
      if (!sr) return;
      sr.focus();
      try { sr.select(); } catch { /* ignore */ }
    }, 80);
  };

  const handleNewRef = useRef(handleNew);
  handleNewRef.current = handleNew;

  const handleBillAutoApply = ({ header: h, gridItems: rows, attachment, footer: f }) => {
    setHeader((prev) => {
      // Prefer party from draft; when party set, also pull gstin/city from masters if draft incomplete
      let party = h.party || prev.party;
      let gstin = h.gstin || prev.gstin;
      let city = h.city || prev.city;
      let add = h.add || prev.add;
      if (party) {
        const p = parties.find((x) => x._id === party || x.id === party);
        if (p) {
          gstin = gstin || p.gstin || '';
          city = city || p.station || p.city || '';
          add = add || p.address || '';
        }
      }
      return {
        ...prev,
        party,
        gstin,
        city,
        add,
        billNo: h.billNo != null && h.billNo !== '' ? h.billNo : prev.billNo,
        billDate: h.billDate || prev.billDate,
        chDate: h.chDate || h.billDate || prev.chDate,
        type: h.type || prev.type,
        gstType: h.gstType || prev.gstType,
      };
    });
    if (rows?.length) {
      // Collapse OCR duplicate rows (same item + qty + rate)
      const seen = new Map();
      for (const r of rows) {
        const key = `${r.itemId || r.itemName || ''}|${Number(r.mts || 0)}|${Number(r.rate || 0)}`;
        if (!seen.has(key)) seen.set(key, r);
      }
      const unique = [...seen.values()];
      setGridItems(
        unique.map((r, idx) => ({
          ...r,
          id: idx + 1,
          // ensure numbers so calc / save work
          pcs: Number(r.pcs || 0),
          mts: Number(r.mts || 0),
          rate: Number(r.rate || 0),
          amount: Number(r.amount || 0),
          // Use the rate actually parsed off the supplier's bill; default to 0 (no GST)
          // rather than assuming 5% — guessing a rate the scanned bill never showed puts
          // tax on the invoice that the supplier did not charge.
          gstPer: Number(r.gstPer || 0),
          gstAmt: Number(r.gstAmt || 0),
        }))
      );
    }
    if (f && (f.roundOff != null || f.roundOff === 0)) {
      setFooter((prev) => ({ ...prev, roundOff: Number(f.roundOff) || 0 }));
    }
    if (attachment) {
      setBillAttachment({
        fileName: attachment.fileName || '',
        mimeType: attachment.mimeType || '',
        extractedAt: attachment.extractedAt || new Date().toISOString(),
      });
    }
    if (mode === 'View') setMode('Add');
  };

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (saving) return;
    if (!header.party) return toast.error('Please select a Supplier/Party first');
    const validLines = gridItems.filter(i => (i.itemId || i.desc) && (Number(i.mts || i.pcs || 0) > 0 || Number(i.rate || 0) > 0));
    if (validLines.length === 0) return toast.error('Please add at least one line item with Quantity and Rate');
    // Item Name is compulsory on every line (as JSM): a description-only line would save with no item/stock link.
    const noItem = gridItems.findIndex((i) => !i.itemId && (i.desc || Number(i.mts) || Number(i.pcs) || Number(i.rate)));
    if (noItem >= 0) return toast.error(`Item Name is required on line ${noItem + 1}`);
    setSaving(true);
    try {
      const payload = {
        supplierId: header.party,
        supplierName: parties.find(p => p._id === header.party || p.id === header.party)?.name || '',
        // invoiceNo is the bill's unique key in the company (all books, all years); the book serial is jsmSralNo
        invoiceNo: mode === 'Edit' && header.invoiceNo ? header.invoiceNo : uniquePurchaseNo(header.vNo, header.book),
        jsmSralNo: Number(header.vNo) > 0 ? Number(header.vNo) : undefined,
        supplierInvoiceNo: header.billNo,
        date: header.billDate,
        challanNo: header.challanNo,
        challanDate: header.chDate,
        bookId: header.book,
        brokerId: header.broker || undefined,
        type: header.type,
        invoiceType: header.type,
        reverseCharge: header.reverseCharge,
        warehouseId: header.warehouseId || null,
        billAttachment: billAttachment
          ? {
            fileName: billAttachment.fileName || '',
            mimeType: billAttachment.mimeType || '',
            extractedAt: billAttachment.extractedAt || null,
          }
          : undefined,
        narration: footer.remarks,
        discountAmt: footer.discountAmt,
        discountSign: footer.discountSign,
        lessAmt: footer.lessAmt,
        lessSign: footer.lessSign,
        addAmt: footer.addAmt,
        addSign: footer.addSign,
        octroi: footer.octroi,
        octroiSign: footer.octroiSign,
        rdAmt: footer.rdAmt,
        tcsRate: footer.tcsRate,
        tcsAmt: calculations.tcsAmt,
        itcEligibility: footer.itcEligibility,
        roundOff: footer.roundOff,
        rcmCharge: footer.rcmCharge,
        rcmChargeSign: footer.rcmChargeSign,
        items: validLines.map((i, idx) => ({
          srNo: idx + 1,
          itemId: i.itemId,
          desc: i.desc,
          fold: Number(i.fold || 0),
          cut: Number(i.cut || 0),
          pcs: Number(i.pcs || 0),
          mts: Number(i.mts || 0),
          rate: Number(i.rate || 0),
          unit: i.unit || 'MTRS',
          foldDeductionAmt: Number(i.foldDeductionAmt || 0),
          foldLessAmt: Number(i.foldLessAmt || 0),
          foldAddAmt: Number(i.foldAddAmt || 0),
          dis1Per: Number(i.dis1Per || 0),
          dis1Amt: Number(i.dis1Amt || 0),
          dis2Per: Number(i.dis2Per || 0),
          dis2Amt: Number(i.dis2Amt || 0),
          addAmt: Number(i.addAmt || 0),
          lotNo: i.lotNo || '',
          weaverName: i.weaverName || '',
          grossKgs: Number(i.grossKgs || 0),
          tareKgs: Number(i.tareKgs || 0),
          netKgs: Number(i.netKgs || 0),
          baleNo: i.baleNo || '',
          // Unregistered supplier: no GST on the bill at all. The header totals and the
          // server both force this to 0 already, so the per-line figures must match —
          // otherwise the saved lines claim tax that the bill itself doesn't carry, and
          // any line-level GST report would double-count against a zero-GST invoice.
          gstPer: calculations.isUnregistered ? 0 : Number(i.gstPer || 0),
          gstAmt: calculations.isUnregistered ? 0 : Number(i.gstAmt || 0),
          pcsDetails: Array.isArray(i.pcsDetails) ? i.pcsDetails : [],
        })),
        taxableAmount: calculations.taxable,
        gstAmount: calculations.gstAmt,
        netAmount: calculations.net,
        gstType: (header.type || '').includes('OUT OF STATE') ? 'IGST' : 'CGST+SGST',
        cgst: calculations.cgst,
        sgst: calculations.sgst,
        igst: calculations.igst,
      };

      const isUpdating = mode === 'Edit' && !!selectedPurchaseId;
      const targetId = isUpdating ? selectedPurchaseId : null;

      const saved = isUpdating && targetId
        ? await updatePurchase(targetId, payload)
        : await addPurchase(payload);
      const savedId = saved?._id || saved?.id || targetId;
      if (savedId) {
        setSelectedPurchaseId(savedId);
      }
      toast.success('Purchase saved — stock increased in warehouse');
      setSaveNextActions({
        id: savedId,
        invoiceNo: saved?.invoiceNo || header.vNo,
        offlinePending: !!saved?.offlinePending,
        invoice: saved
      });
      setMode('View');
      fetchPurchases();
    } catch (err) {
      const status = err.response?.status || err.status;
      const code = err.response?.data?.errorCode;
      notifyError(err, 'Failed to save purchase bill');
      // Duplicate voucher — reset to AUTO so next Save gets a fresh number
      if (status === 409 || code === 'CONFLICT') {
        const next = await getNextVNo();
        setHeader((h) => ({ ...h, vNo: next }));
        if (mode !== 'Edit') setMode('Add');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const id = selectedPurchaseId;
    if (!id) return toast.error('Select a purchase bill first');
    if (!(await erpConfirm({
      title: 'Cancel Purchase',
      message: 'Are you sure you want to cancel/delete this purchase bill?',
      confirmLabel: 'Delete',
      danger: true,
    }))) return;
    try {
      await deletePurchase(id);
      toast.success('Purchase bill cancelled!');
      handleNew();
      fetchPurchases();
    } catch (err) {
      toast.error(err, { fallback: 'Failed to delete purchase bill' });
    }
  };

  const handleCancel = () => {
    if (selectedPurchaseId) {
      const pur = purchases.find(p => String(p._id || p.id) === String(selectedPurchaseId));
      if (pur) loadPurchaseData(pur);
    } else if (bookPurchases.length) {
      loadPurchaseData(bookPurchases[bookPurchases.length - 1]);
    }
    setMode('View');
  };

  const itemStockMap = useMemo(() => {
    const map = {};
    (inventoryLots || []).forEach((lot) => {
      const lotItemId = String(lot.itemId?._id || lot.itemId || lot.item_id || '');
      if (!lotItemId) return;
      const status = String(lot.status || 'Available').toLowerCase();
      if (status === 'closed' || status === 'exhausted' || status === 'reserved') return;
      const mts = Number(lot.remainingMtrs ?? lot.mts ?? lot.qty ?? 0);
      const pcs = Number(lot.remainingPcs ?? lot.pcs ?? 0);
      if (!map[lotItemId]) map[lotItemId] = { mts: 0, pcs: 0, lots: 0 };
      map[lotItemId].mts += mts;
      map[lotItemId].pcs += pcs;
      map[lotItemId].lots += 1;
    });
    return map;
  }, [inventoryLots]);

  // Purchase is billed from Suppliers only — Customers/Job Workers etc. showing up here
  // was the exact confusion this list is meant to prevent.
  const vendorOptions = useMemo(
    () =>
      parties
        .filter(isPurchaseParty)
        .map((p) => {
          let badge = null;
          const bal = Number(p.outstandingPayable || 0);
          if (bal > 0) {
            badge = { text: `₹${bal.toFixed(0)} Cr`, tone: 'warn' };
          } else if (Number(p.openingBalance || 0) > 0) {
            badge = { text: `₹${Number(p.openingBalance).toFixed(0)} ${p.openingBalanceType || 'Cr'}`, tone: 'default' };
          }
          return {
            value: p._id || p.id,
            label: p.name,
            meta: [p.gstin, p.station || p.city].filter(Boolean).join(' · '),
            badge,
          };
        }),
    [parties]
  );

  const brokerOptions = useMemo(
    () => {
      const list = parties
        .filter((p) => p.type === 'Broker' || /BROKER/i.test(String(p.group || '')))
        .map((p) => ({ value: p._id || p.id, label: p.name }));
      return [
        { value: '', label: '- None (Direct) -' },
        ...list,
      ];
    },
    [parties]
  );

  const warehouseOptions = useMemo(
    () =>
      warehouses.map((w) => ({
        value: w._id || w.id,
        label: w.name,
        meta: w.code || '',
      })),
    [warehouses]
  );

  const itemOptions = useMemo(
    () =>
      items.map((i) => {
        const iId = String(i._id || i.id);
        const live = itemStockMap[iId];
        let badge = null;
        if (live && (live.mts > 0 || live.pcs > 0)) {
          const qtyText = live.mts > 0 ? `${Number(live.mts.toFixed(1))} ${i.unit || 'MTR'}` : `${live.pcs} PCS`;
          badge = { text: `${qtyText} (${live.lots} lot${live.lots > 1 ? 's' : ''})`, tone: 'ok' };
        } else if (Number(i.openingStock || i.openingQty || 0) > 0) {
          badge = { text: `${Number(i.openingStock || i.openingQty)} ${i.unit || 'MTR'}`, tone: 'default' };
        } else {
          badge = { text: `0 ${i.unit || 'MTR'}`, tone: 'warn' };
        }
        return {
          value: iId,
          label: i.itemName || i.name,
          meta: i.hsnCode ? `HSN ${i.hsnCode}` : '',
          badge,
        };
      }),
    [items, itemStockMap]
  );

  const unitOptions = useMemo(() => {
    const fromItems = items.map((i) => String(i.unit || '').trim().toUpperCase()).filter(Boolean);
    const fromLines = gridItems.map((r) => String(r.unit || '').trim().toUpperCase()).filter(Boolean);
    const all = [...DEFAULT_UNITS, ...fromItems, ...fromLines, ...extraUnits.map((u) => String(u).toUpperCase())];
    return [...new Set(all.filter(Boolean))].map((u) => ({ value: u, label: u }));
  }, [items, gridItems, extraUnits]);

  const handleCreateUnit = (name, idx) => {
    const u = String(name || '').trim().toUpperCase();
    if (!u) return;
    setExtraUnits((prev) => (prev.includes(u) ? prev : [...prev, u]));
    patchLine(idx, { unit: u });
    toast.success(`Unit "${u}" added`);
  };

  const onVendorSelect = (val) => {
    if (!val) {
      setHeader({ ...header, party: '', add: '', gstin: '', city: '' });
      return;
    }
    const p = parties.find((x) => (x._id || x.id) === val);
    const autoType = resolveInvoiceSupplyType({
      partyGstin: p?.gstin,
      partyStateCode: p?.stateCode || p?.state,
      companyGstin: companySettings?.gstin || companySettings?.GSTIN,
      companyStateCode: companySettings?.stateCode || companySettings?.state,
    });
    setHeader({
      ...header,
      party: val,
      add: p?.address || '',
      gstin: p?.gstin || '',
      city: p?.station || p?.city || '',
      ...(autoType ? { type: autoType } : {}),
    });
    // After vendor selected, move focus to broker (or item list if broker hidden)
    focusAfterParty();
  };

  // When vendor + company states are known, registered IN/OUT follows GSTIN (matches backend).
  // Unregistered invoice types stay freely selectable.
  const registeredSupplyAuto = useMemo(() => {
    const p = parties.find((x) => (x._id || x.id) === header.party);
    return resolveInvoiceSupplyType({
      partyGstin: p?.gstin || header.gstin,
      partyStateCode: p?.stateCode || p?.state,
      companyGstin: companySettings?.gstin || companySettings?.GSTIN,
      companyStateCode: companySettings?.stateCode || companySettings?.state,
    });
  }, [header.party, header.gstin, parties, companySettings]);

  const onPurchaseItemSelect = (val, idx) => {
    if (!val) return;
    const item = items.find((i) => (i._id || i.id) === val);
    patchLine(idx, {
      itemId: val,
      itemName: item?.itemName || item?.name || '',
      cut: Number(item?.cut || gridItems[idx].cut || 0),
      rate: item?.purRate || item?.purchaseRate || 0,
      unit: String(item?.unit || 'MTRS').toUpperCase(),
      gstPer: Number(item?.gstRate || 0),
    }, 'itemId');
  };

  const handleDirectSaleBill = () => {
    const targetId = selectedPurchaseId || saveNextActions?.id;
    const inv = purchases.find((p) => String(p._id || p.id) === String(targetId)) || saveNextActions?.invoice;
    const pItems = Array.isArray(inv?.items) && inv.items.length > 0 ? inv.items : gridItems;
    const validItems = pItems.filter((i) => i.itemId || i.desc);
    if (!validItems.length) {
      toast.warning('No items found in purchase to sell');
      return;
    }
    const salesData = {
      fromPurchase: true,
      purchaseId: targetId || 'temp',
      purchaseBillNo: header.vNo || header.billNo || inv?.invoiceNo,
      brokerId: header.broker || undefined,
      type: header.type || 'INVOICE IN STATE',
      items: validItems.map((item) => {
        const itemObj = items.find((it) => String(it._id || it.id) === String(item.itemId?._id || item.itemId));
        return {
          itemId: item.itemId?._id || item.itemId || '',
          itemName: item.itemName || item.itemId?.itemName || item.itemId?.name || itemObj?.name || '',
          desc: item.desc || '',
          fold: Number(item.fold || 0),
          cut: Number(item.cut || 0),
          pcs: Number(item.pcs || 0),
          mts: Number(item.mts || 0),
          rate: Number(item.saleRate || itemObj?.salesRate || item.rate || 0),
          saleRate: Number(item.saleRate || itemObj?.salesRate || item.rate || 0),
          unit: String(item.unit || item.itemId?.unit || itemObj?.unit || 'MTRS').toUpperCase(),
          amount: Number(item.amount || 0),
          gstPer: Number(item.gstPer ?? itemObj?.gstRate ?? 0),
          gstAmt: Number(item.gstAmt || 0),
          pcsDetails: Array.isArray(item.pcsDetails) ? item.pcsDetails : [],
        };
      }),
    };
    onOpenSales?.(salesData);
  };

  // Admin › Dynamic Config › Feature Flags decides which of the three a company is offered
  const nextFlag = (key) => useConfigStore.getState().isFlagEnabled(key, true);
  const nextStepActions = [
    onOpenSales && nextFlag('purchase_next_sale') && {
      key: 'sales',
      label: '1. Direct Sale Bill (from this purchase)',
      onClick: () => {
        setSaveNextActions(null);
        handleDirectSaleBill();
      }
    },
    onOpenMillIssue && nextFlag('purchase_next_mill_issue') && {
      key: 'millIssue',
      label: '2. Mill Issue (from purchased stock)',
      onClick: () => {
        const inv = saveNextActions?.invoice || purchases.find((p) => String(p._id || p.id) === String(saveNextActions?.id));
        const suppObj = parties.find((p) => String(p._id || p.id) === String(inv?.supplierId?._id || inv?.supplierId || header.party));
        const sName = suppObj?.name || inv?.supplierName || inv?.partyName || '';
        const ctx = {
          purchaseId: saveNextActions?.id,
          invoiceNo: saveNextActions?.invoiceNo || saveNextActions?.invoice?.invoiceNo,
          supplierName: sName,
          partyName: sName,
          weaver: sName,
          lrNo: saveNextActions?.invoice?.lrNo || header.lrNo || '',
          transport: saveNextActions?.invoice?.transport || header.transport || '',
          lotCodes: (saveNextActions?.invoice?.items || [])
            .map((i) => i.lotId)
            .filter(Boolean),
        };
        setSaveNextActions(null);
        onOpenMillIssue(ctx);
      }
    },
    onOpenJobIssue && nextFlag('purchase_next_job_issue') && {
      key: 'jobIssue',
      label: '3. Job Issue (from purchased stock)',
      onClick: () => {
        const inv = saveNextActions?.invoice || purchases.find((p) => String(p._id || p.id) === String(saveNextActions?.id));
        const suppObj = parties.find((p) => String(p._id || p.id) === String(inv?.supplierId?._id || inv?.supplierId || header.party));
        const sName = suppObj?.name || inv?.supplierName || inv?.partyName || '';
        const ctx = {
          purchaseId: saveNextActions?.id,
          invoiceNo: saveNextActions?.invoiceNo || saveNextActions?.invoice?.invoiceNo || header.billNo,
          supplierName: sName,
          partyName: sName,
          items: saveNextActions?.invoice?.items || gridItems || [],
          fromPurchase: true,
        };
        setSaveNextActions(null);
        onOpenJobIssue(ctx);
      }
    }
  ].filter(Boolean)
    // keep the 1 / 2 / 3 hot keys in step with what is shown
    .map((a, i) => ({ ...a, label: a.label.replace(/^\d+\.\s*/, `${i + 1}. `) }));

  return (
    <>
      <Modal
        isOpen={isOpen && !win.isMinimized}
        onClose={onClose}
        bare
        style={win.modalStyle}
        className={win.modalClassName}
        inertBackdrop={win.inertBackdrop}
        overlayZ={win.z}
      >
        <div
          className="flex flex-col h-full min-h-0 overflow-hidden bg-[var(--bg-card)] erp-bill-window-shell relative"
          onPointerDown={win.onShellPointerDown}
        >
          <div className="classic-erp-window erp-density erp-sales-bill-compact flex flex-col flex-1 min-h-0 overflow-hidden !max-h-none !h-auto" data-erp-bill data-erp-mode={mode}>
            <ErpBusyOverlay show={bootLoading} message="Loading purchase bill…" />
            <ErpBusyOverlay show={!bootLoading && saving} message="Saving purchase…" />
            <div className="classic-erp-header shrink-0">
              <span className="erp-window-title truncate flex items-center gap-1.5">
                Purchase Invoice [ {header.book} ]
                {onChangeBook && (
                  <button
                    type="button"
                    onClick={onChangeBook}
                    className="text-[9px] font-bold text-amber-200 hover:text-white bg-blue-900/60 hover:bg-blue-800 px-1.5 py-0.5 rounded border border-blue-400/40 transition-colors ml-1 cursor-pointer"
                    title="Click to switch book"
                  >
                    Change Book ▾
                  </button>
                )}
              </span>
              <ErpWindowControls
                isMaximized={win.isMaximized}
                onMinimize={win.minimize}
                onToggleMax={win.toggleMax}
                onClose={onClose}
              />
            </div>

            <div ref={modalContainerRef} className="classic-erp-body flex-1 min-h-0 overflow-hidden erp-bill-layout">
              {mode === 'View' && (
                <div className="classic-erp-frame flex gap-2 items-center shrink-0">
                  <span className="classic-erp-label blue-label font-bold">Find Purchase:</span>
                  <button
                    type="button"
                    className="px-2.5 py-0.5 text-xs font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded cursor-pointer border border-slate-400 transition-colors shrink-0"
                    onClick={() => navigateToAdjacentBill(-1)}
                    title="Previous Bill (- or PageUp)"
                  >
                    ◀ Prev (-)
                  </button>
                  <select className="classic-erp-input flex-1" value={selectedPurchaseId} onChange={handleSelectPurchase}>
                    <option value="">- Select Purchase to View/Edit ({bookPurchases.length} bills) -</option>
                    {bookPurchases.map(p => (
                      <option key={p._id || p.id} value={p._id || p.id}>
                        Voucher #{Number(p.jsmSralNo) > 0 ? p.jsmSralNo : (p.invoiceNo || p.vNo || p.supplierInvoiceNo || '')} - {p.supplierId?.name || p.supplierName || 'Party'} (₹{Number(p.netAmount || 0).toFixed(2)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="px-2.5 py-0.5 text-xs font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded cursor-pointer border border-slate-400 transition-colors shrink-0"
                    onClick={() => navigateToAdjacentBill(1)}
                    title="Next Bill (+ or PageDown)"
                  >
                    Next (+) ▶
                  </button>
                </div>
              )}

              {!locked && (
                <div className="shrink-0 erp-autofill-bar">
                  <BillAutoFill
                    parties={parties}
                    items={items}
                    disabled={locked}
                    onApply={handleBillAutoApply}
                    onMastersChanged={async () => {
                      await Promise.all([fetchParties(), fetchItems()]);
                    }}
                  />
                </div>
              )}

              {/* Vendor left | Bill right (same as sales) */}
              <div className="classic-erp-frame classic-erp-header-split erp-sales-top shrink-0">
                <div className="classic-erp-stack classic-erp-header-bill">
                  <div className="classic-erp-meta-grid erp-sales-bill-meta">
                    {billFields.header('vNo') && (
                      <div className="classic-erp-field" style={{ gridColumn: 'span 2' }}>
                        <span className="classic-erp-label">SrNo:</span>
                        <input
                          id="purchase-srno"
                          data-enter-order="1"
                          data-enter-include=""
                          type="text"
                          className="classic-erp-input font-bold text-center"
                          style={{ width: '100%', maxWidth: 'none' }}
                          value={header.vNo || '1'}
                          readOnly
                          title="Sr No — Enter moves to Supp. Bill No"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              e.stopPropagation();
                              focusPurchaseBillNo();
                            }
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="classic-erp-meta-grid erp-sales-ref-meta">
                    <div className="classic-erp-field">
                      <span className="classic-erp-label red-label">Supp. Bill *:</span>
                      <input
                        ref={suppBillRef}
                        type="text"
                        data-enter-order="2"
                        className="classic-erp-input"
                        value={header.billNo}
                        placeholder="Supp Bill No…"
                        data-enter-required="true"
                        data-enter-required-message="Bill No is required"
                        onChange={e => setHeader({ ...header, billNo: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!String(header.billNo || '').trim()) {
                              toast.warning('Bill No is required');
                              return;
                            }
                            focusPurchaseDate();
                          }
                        }}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label red-label">Date *:</span>
                      <input
                        type="date"
                        data-enter-order="3"
                        className="classic-erp-input"
                        value={header.billDate}
                        onChange={e => {
                          const val = e.target.value;
                          setHeader(prev => ({
                            ...prev,
                            billDate: val,
                            chDate: (!prev.chDate || prev.chDate === prev.billDate) ? val : prev.chDate
                          }));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            const val = e.target.value || header.billDate;
                            setHeader(prev => ({
                              ...prev,
                              billDate: val,
                              chDate: val
                            }));
                            challanRef.current?.focus();
                            try { challanRef.current?.select(); } catch { /* ignore */ }
                          }
                        }}
                        disabled={locked}
                      />
                    </div>
                    {/* Enter order: Supp. Bill → Date → Challan → Ch Date → Vendor */}
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Challan:</span>
                      <input
                        ref={challanRef}
                        type="text"
                        data-enter-order="3.1"
                        className="classic-erp-input"
                        value={header.challanNo}
                        placeholder="Challan No"
                        onChange={e => setHeader({ ...header, challanNo: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            chDateRef.current?.focus();
                          }
                        }}
                        disabled={locked}
                      />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Ch Date:</span>
                      <input
                        ref={chDateRef}
                        type="date"
                        data-enter-order="3.2"
                        className="classic-erp-input"
                        value={header.chDate}
                        onChange={e => setHeader({ ...header, chDate: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            focusPurchaseVendor();
                          }
                        }}
                        disabled={locked}
                      />
                    </div>
                  </div>
                </div>

                <div className="classic-erp-stack classic-erp-header-party">
                  <div className="classic-erp-field classic-erp-field--lg">
                    <span className="classic-erp-label red-label">Vendor *:</span>
                    <div className="classic-erp-control" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <ERPCombobox
                        value={header.party}
                        data-enter-order="4"
                        onChange={onVendorSelect}
                        options={vendorOptions}
                        placeholder="Search vendor / supplier…"
                        disabled={locked}
                        recentKey="purchase-vendor"
                        onCreateNew={!locked ? (q) => handleCreateAccount(q) : undefined}
                        createLabel="Vendor"
                        inputClassName="border-0 flex-1"
                      />
                      {!locked && (
                        <button type="button" tabIndex={-1} data-enter-skip="true" title="Add new vendor" onClick={() => handleCreateAccount('')}
                          style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2, padding: '2px 6px', fontSize: 10, fontWeight: 700, color: '#fff', background: '#16a34a', border: 'none', borderRadius: 3, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                          <Plus size={10} /> Add
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="classic-erp-meta-grid erp-sales-party-meta">
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Gstin:</span>
                      <input type="text" className="classic-erp-input" value={header.gstin} readOnly tabIndex={-1} data-enter-skip="true" />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">City:</span>
                      <input type="text" className="classic-erp-input" value={header.city} readOnly tabIndex={-1} data-enter-skip="true" />
                    </div>
                  </div>
                  <div className="classic-erp-meta-grid--3 erp-sales-broker-row">
                    {showBroker ? (
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Broker:</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                          <ERPCombobox
                            value={header.broker}
                            data-enter-order="5"
                            onChange={(val) => {
                              setHeader((prev) => ({ ...prev, broker: val }));
                              focusFirstItem();
                            }}
                            options={brokerOptions}
                            placeholder="Search broker / None…"
                            disabled={locked}
                            allowClear
                            recentKey="purchase-broker"
                            onCreateNew={!locked ? (q) => handleCreateBroker(q) : undefined}
                            createLabel="Broker"
                          />
                          {!locked && (
                            <button type="button" tabIndex={-1} data-enter-skip="true" title="Add new broker" onClick={() => handleCreateBroker('')}
                              style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2, padding: '2px 6px', fontSize: 10, fontWeight: 700, color: '#fff', background: '#16a34a', border: 'none', borderRadius: 3, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                              <Plus size={10} /> Add
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div />
                    )}
                    {billFields.header('reverseCharge') && (
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">RCM:</span>
                        <select
                          className="classic-erp-select"
                          value={header.reverseCharge}
                          onChange={e => setHeader({ ...header, reverseCharge: e.target.value })}
                          disabled={locked}
                          tabIndex={-1}
                          data-enter-skip="true"
                        >
                          <option value="No">No</option>
                          <option value="Yes">Yes</option>
                        </select>
                      </div>
                    )}
                    {billFields.header('type') && (
                      <div className="classic-erp-field">
                        <span className="classic-erp-label">Type *:</span>
                        <select
                          className="classic-erp-select"
                          value={header.type}
                          onChange={(e) => {
                            let next = e.target.value;
                            if (!next.includes('UNREGISTERED') && registeredSupplyAuto) {
                              next = registeredSupplyAuto;
                            }
                            setHeader({ ...header, type: next });
                          }}
                          disabled={locked}
                          tabIndex={-1}
                          data-enter-skip="true"
                          title={registeredSupplyAuto ? 'Registered IN/OUT auto from party vs company GSTIN/state' : undefined}
                        >
                          <option value="INVOICE IN STATE">INVOICE IN STATE</option>
                          <option value="INVOICE OUT OF STATE">INVOICE OUT OF STATE</option>
                          <option value="UNREGISTERED INVOICE (IN STATE)">UNREGISTERED INVOICE (IN STATE)</option>
                          <option value="UNREGISTERED INVOICE (OUT OF STATE)">UNREGISTERED INVOICE (OUT OF STATE)</option>
                        </select>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between px-2 py-1 bg-slate-100 dark:bg-slate-800 border-x border-t border-slate-300 text-xs shrink-0">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Line Items Grid</span>
                <div className="relative">
                  <button
                    type="button"
                    className="px-2 py-0.5 text-[10px] font-bold bg-white dark:bg-slate-700 hover:bg-slate-50 border border-slate-300 rounded shadow-xs flex items-center gap-1 cursor-pointer"
                    onClick={() => setShowColMenu((v) => !v)}
                    title="Configure visible columns"
                  >
                    <span>⚙ Columns</span>
                    <span className="text-[9px]">▾</span>
                  </button>
                  {showColMenu && (
                    <div
                      className="absolute right-0 top-full mt-1 w-48 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded shadow-lg p-2 z-50 text-[11px]"
                      onMouseLeave={() => setShowColMenu(false)}
                    >
                      <div className="font-bold text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700 pb-1 mb-1.5 flex justify-between items-center">
                        <span>Column Visibility</span>
                        <button
                          type="button"
                          onClick={resetPurchaseCols}
                          className="text-[9px] text-blue-600 hover:underline cursor-pointer"
                        >
                          Reset
                        </button>
                      </div>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.desc} onChange={() => togglePurchaseCol('desc')} />
                        <span>Description (Desc)</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.fold} onChange={() => togglePurchaseCol('fold')} />
                        <span>Fold Less/Add</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.cut} onChange={() => togglePurchaseCol('cut')} />
                        <span>Cut</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.dis1} onChange={() => togglePurchaseCol('dis1')} />
                        <span>Discount 1 (%, Amt)</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.dis2} onChange={() => togglePurchaseCol('dis2')} />
                        <span>Discount 2 (%, Amt)</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.addAmt} onChange={() => togglePurchaseCol('addAmt')} />
                        <span>Add Amount</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.weight} onChange={() => togglePurchaseCol('weight')} />
                        <span>Weight (Gross / Tare / Net Kgs)</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.bale} onChange={() => togglePurchaseCol('bale')} />
                        <span>Bale No</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.lotNo} onChange={() => togglePurchaseCol('lotNo')} />
                        <span>Lot No</span>
                      </label>
                      <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                        <input type="checkbox" checked={purchaseCols.weaverName} onChange={() => togglePurchaseCol('weaverName')} />
                        <span>Weaver / Mill</span>
                      </label>
                    </div>
                  )}
                </div>
              </div>
              <div className="classic-erp-table-container erp-grid-panel erp-sales-grid">
                <table
                  className="classic-erp-table"
                  data-line-grid
                  onKeyDown={(e) => { handleFormEnterKeyDown(e); handleFormArrowKeyDown(e); }}
                >
                  <thead>
                    <tr>
                      <th className="col-sr text-center font-bold">SrNo</th>
                      <th className="col-item">Item Name *</th>
                      {purchaseCols.desc && <th className="col-desc">Desc</th>}
                      {purchaseCols.fold && <th className="col-num text-center">Fold</th>}
                      {purchaseCols.cut && <th className="col-num text-center">Cut</th>}
                      {purchaseCols.weight && (
                        <>
                          <th className="col-num text-center" title="Gross Weight (Kgs)">Gross</th>
                          <th className="col-num text-center" title="Tare / Less Weight (Kgs)">Tare</th>
                          <th className="col-num text-center font-bold" title="Net Weight (Kgs)">Net Kgs</th>
                        </>
                      )}
                      {purchaseCols.bale && <th className="col-num text-center" title="Bale / Package No">Bale No</th>}
                      <th className="col-num text-center">Pcs</th>
                      <th className="col-qty text-center">Qty</th>
                      <th className="col-qty text-right">Rate</th>
                      <th className="col-unit text-center">Per/Unit</th>
                      <th className="col-amt text-right">Amount</th>
                      {purchaseCols.dis1 && (
                        <>
                          <th className="col-pct text-center">DIS1%</th>
                          <th className="col-amt text-right">DISAMT</th>
                        </>
                      )}
                      {purchaseCols.dis2 && (
                        <>
                          <th className="col-pct text-center">DIS2%</th>
                          <th className="col-amt text-right">DISAMT.</th>
                        </>
                      )}
                      {purchaseCols.addAmt && <th className="col-amt text-right">AddAmt</th>}
                      {purchaseCols.lotNo && <th className="col-ref text-center">Lot No</th>}
                      {purchaseCols.weaverName && <th className="col-ref text-left">Weaver</th>}
                      <th className="col-pct text-center">GST%</th>
                      <th className="col-amt text-right">GSTAmt</th>
                      <th className="col-del"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {gridItems.map((row, idx) => (
                      <tr
                        key={row.id || idx}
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
                            deleteRow(idx);
                            return;
                          }

                          if (isPlainDelete) {
                            const el = e.target;
                            const isInputOrTextarea = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA');
                            if (!isInputOrTextarea || !el.value?.trim()) {
                              e.preventDefault();
                              e.stopPropagation();
                              deleteRow(idx);
                            }
                          }
                        }}
                      >
                        <td
                          className="col-sr text-center font-bold select-none cursor-pointer"
                          tabIndex={-1}
                          data-enter-skip="true"
                          title="Sr No — Click to select, Delete removes this line"
                          onKeyDown={(e) => {
                            if (e.key === 'Delete') {
                              e.preventDefault();
                              deleteRow(idx);
                            }
                          }}
                        >
                          {idx + 1}
                        </td>
                        <td className="col-item" style={{ position: 'relative' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 }}>
                            <ERPCombobox
                              value={row.itemId}
                              openOnEnter
                              data-enter-order={idx === 0 ? "6" : undefined}
                              onChange={(val) => onPurchaseItemSelect(val, idx)}
                              options={itemOptions}
                              placeholder="Search item…"
                              disabled={locked}
                              recentKey="purchase-item"
                              onCreateNew={!locked ? (q) => handleCreateItem(q, idx) : undefined}
                              createLabel="Item"
                              inputClassName="border-0"
                            />
                            {!locked && (
                              <button type="button" tabIndex={-1} data-enter-skip="true" title="Add new item" onClick={() => handleCreateItem('', idx)}
                                style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', padding: '2px 5px', fontSize: 10, fontWeight: 700, color: '#16a34a', background: 'transparent', border: '1px solid #16a34a', borderRadius: 4, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                <Plus size={10} />
                              </button>
                            )}
                          </div>
                        </td>
                        {purchaseCols.desc && (
                          <td className="col-desc">
                            <input type="text" className="classic-erp-input w-full border-0" value={row.desc || ''} onChange={e => patchLine(idx, { desc: e.target.value })} disabled={locked} />
                          </td>
                        )}
                        {purchaseCols.fold && (
                          <td className="col-num">
                            <input type="number" className="classic-erp-input w-full text-center border-0" value={row.fold || ''} onChange={e => patchLine(idx, { fold: Number(e.target.value) })} disabled={locked} />
                            {isFoldLessUnit(row.unit) && (row.foldLessAmt || 0) > 0 && (
                              <span
                                className="block text-center font-mono leading-none"
                                style={{ fontSize: 9, color: '#c2410c', paddingTop: 1 }}
                                title={`Fold Less: ${(row.foldLessAmt || 0).toFixed(2)} deducted from Taxable`}
                              >
                                less {(row.foldLessAmt || 0).toFixed(2)}
                              </span>
                            )}
                            {isFoldLessUnit(row.unit) && (row.foldAddAmt || 0) > 0 && (
                              <span
                                className="block text-center font-mono leading-none"
                                style={{ fontSize: 9, color: '#16a34a', paddingTop: 1 }}
                                title={`Fold Add: ${(row.foldAddAmt || 0).toFixed(2)} added to Taxable`}
                              >
                                add {(row.foldAddAmt || 0).toFixed(2)}
                              </span>
                            )}
                          </td>
                        )}
                        {purchaseCols.cut && (
                          <td className="col-num">
                            <input type="number" className="classic-erp-input w-full text-center border-0" value={row.cut || ''} onChange={e => patchLine(idx, { cut: Number(e.target.value) || 0, _mtsManual: false }, 'cut')} disabled={locked} placeholder="0" />
                          </td>
                        )}
                        {purchaseCols.weight && (
                          <>
                            <td className="col-num">
                              <input
                                type="number"
                                step="0.01"
                                className="classic-erp-input w-full text-right border-0"
                                value={row.grossKgs || ''}
                                onChange={(e) => {
                                  const gross = parseFloat(e.target.value) || 0;
                                  const tare = parseFloat(row.tareKgs) || 0;
                                  const net = Math.max(0, Number((gross - tare).toFixed(3)));
                                  patchLine(idx, { grossKgs: gross, netKgs: net }, 'grossKgs');
                                }}
                                placeholder="0.00"
                                title="Gross Weight in Kgs"
                                disabled={locked}
                              />
                            </td>
                            <td className="col-num">
                              <input
                                type="number"
                                step="0.01"
                                className="classic-erp-input w-full text-right border-0"
                                value={row.tareKgs || ''}
                                onChange={(e) => {
                                  const tare = parseFloat(e.target.value) || 0;
                                  const gross = parseFloat(row.grossKgs) || 0;
                                  const net = Math.max(0, Number((gross - tare).toFixed(3)));
                                  patchLine(idx, { tareKgs: tare, netKgs: net }, 'tareKgs');
                                }}
                                placeholder="0.00"
                                title="Tare / Less Weight in Kgs"
                                disabled={locked}
                              />
                            </td>
                            <td className="col-num">
                              <input
                                type="number"
                                step="0.01"
                                className="classic-erp-input w-full text-right border-0 font-bold bg-slate-50"
                                value={row.netKgs || ''}
                                onChange={(e) => patchLine(idx, { netKgs: parseFloat(e.target.value) || 0 }, 'netKgs')}
                                placeholder="0.00"
                                title="Net Weight in Kgs (Gross - Tare)"
                                disabled={locked}
                              />
                            </td>
                          </>
                        )}
                        {purchaseCols.bale && (
                          <td className="col-num">
                            <input
                              type="text"
                              className="classic-erp-input w-full text-center border-0 font-mono"
                              value={row.baleNo || ''}
                              onChange={(e) => patchLine(idx, { baleNo: e.target.value }, 'baleNo')}
                              placeholder="Bale#"
                              title="Bale / Package Number"
                              disabled={locked}
                            />
                          </td>
                        )}
                        <td className="col-num">
                          <div className="flex items-center w-full relative">
                            <input
                              type="number"
                              className="classic-erp-input w-full text-center border-0 font-bold"
                              value={row.pcs > 0 ? row.pcs : ''}
                              onChange={e => patchLine(idx, { pcs: Number(e.target.value) || 0, _mtsManual: false }, 'pcs')}
                              onKeyDown={(e) => {
                                if (!locked && (e.key === '0' || e.key === 'Numpad0')) {
                                  const isAllSelected = e.target.selectionStart === 0 && e.target.selectionEnd === String(e.target.value || '').length;
                                  if (!e.target.value || e.target.value === '0' || isAllSelected) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    openPcsBreakdown(idx);
                                  }
                                }
                              }}
                              onDoubleClick={() => !locked && openPcsBreakdown(idx)}
                              disabled={locked}
                              min="0"
                              step="1"
                              placeholder="0"
                              title="Type pcs or press 0 to open Pcs/Qty breakdown"
                            />
                          </div>
                        </td>
                        <td className="col-qty">
                          <input type="number" className="classic-erp-input w-full text-center border-0" value={row.mts > 0 ? row.mts : ''} onChange={e => patchLine(idx, { mts: Number(e.target.value) || 0, _mtsManual: true, _amountManual: false }, 'mts')} disabled={locked} min="0" step="0.001" placeholder="0.000" title="Auto = Cut × Pcs. Type to override." />
                        </td>
                        <td className="col-qty col-rate">
                          <input type="number" className="classic-erp-input w-full text-right border-0" value={row.rate || ''} onChange={e => patchLine(idx, { rate: Number(e.target.value) })} disabled={locked} />
                        </td>
                        <td className="col-unit">
                          <ERPCombobox
                            value={String(row.unit || 'MTRS').toUpperCase()}
                            onChange={(val) => patchLine(idx, { unit: String(val || 'MTRS').toUpperCase(), _amountManual: false })}
                            options={unitOptions}
                            placeholder="Unit…"
                            disabled={locked}
                            openOnEnter
                            onCreateNew={!locked ? (q) => handleCreateUnit(q, idx) : undefined}
                            createLabel="Unit"
                            emptyMessage="No unit — type & Create"
                            inputClassName="border-0 text-center font-bold"
                          />
                        </td>
                        <td className="col-amt">
                          <input type="number" step="0.01" className="classic-erp-input w-full text-right border-0 font-mono font-bold" value={row.amount || ''} onChange={e => patchLine(idx, { amount: Number(e.target.value) })} disabled={locked} />
                          {String(row.unit || '').toUpperCase() === 'NETQTY' && row.foldDeductionAmt > 0 && (
                            <span
                              className="block text-right font-mono leading-none"
                              style={{ fontSize: 9, color: '#c2410c', paddingRight: 2 }}
                              title={`Fold deduction: Gross ${(row.amount + row.foldDeductionAmt).toFixed(2)} × ${100 - (row.fold || 0)}% = −${row.foldDeductionAmt.toFixed(2)}`}
                            >
                              fold −{row.foldDeductionAmt.toFixed(2)}
                            </span>
                          )}
                        </td>
                        {purchaseCols.dis1 && (
                          <>
                            <td className="col-pct">
                              <input type="number" step="0.01" className="classic-erp-input w-full text-center border-0" value={row.dis1Per || ''} onChange={e => patchLine(idx, { dis1Per: Number(e.target.value), _dis1Manual: false })} disabled={locked} />
                            </td>
                            <td className="col-amt">
                              <input type="number" step="0.01" className="classic-erp-input w-full text-right border-0 font-mono text-red-700 font-bold" value={row.dis1Amt || ''} onChange={e => patchLine(idx, { dis1Amt: Number(e.target.value), _dis1Manual: true })} disabled={locked} />
                            </td>
                          </>
                        )}
                        {purchaseCols.dis2 && (
                          <>
                            <td className="col-pct">
                              <input type="number" step="0.01" className="classic-erp-input w-full text-center border-0" value={row.dis2Per || ''} onChange={e => patchLine(idx, { dis2Per: Number(e.target.value), _dis2Manual: false })} disabled={locked} placeholder="%" />
                            </td>
                            <td className="col-amt">
                              <input type="number" step="0.01" className="classic-erp-input w-full text-right border-0 font-mono text-red-700 font-bold" value={row.dis2Amt || ''} onChange={e => patchLine(idx, { dis2Amt: Number(e.target.value), _dis2Manual: true })} disabled={locked} />
                            </td>
                          </>
                        )}
                        {purchaseCols.addAmt && (
                          <td className="col-amt">
                            <input
                              type="number"
                              step="0.01"
                              className="classic-erp-input w-full text-right border-0"
                              value={row.addAmt || ''}
                              onChange={e => patchLine(idx, { addAmt: Number(e.target.value) })}
                              disabled={locked}
                            />
                          </td>
                        )}
                        {purchaseCols.lotNo && (
                          <td className="col-ref">
                            <input
                              type="text"
                              className="classic-erp-input w-full border-0 text-center font-mono font-bold"
                              value={row.lotNo || ''}
                              onChange={e => patchLine(idx, { lotNo: e.target.value })}
                              placeholder="Lot #"
                              disabled={locked}
                              title="Textile Lot Number"
                            />
                          </td>
                        )}
                        {purchaseCols.weaverName && (
                          <td className="col-ref">
                            <input
                              type="text"
                              className="classic-erp-input w-full border-0"
                              value={row.weaverName || ''}
                              onChange={e => patchLine(idx, { weaverName: e.target.value })}
                              placeholder="Weaver"
                              disabled={locked}
                              title="Weaver / Mill Name"
                            />
                          </td>
                        )}
                        <td className="col-pct">
                          <input type="number" step="0.01" className="classic-erp-input w-full text-center border-0" value={calculations.isUnregistered ? 0 : (row.gstPer || '')} onChange={e => patchLine(idx, { gstPer: Number(e.target.value) })} disabled={locked || calculations.isUnregistered} title={calculations.isUnregistered ? 'No GST on an unregistered-supplier bill' : undefined} />
                        </td>
                        <td className="col-amt">
                          <input
                            type="number"
                            step="0.01"
                            data-enter-action="true"
                            className="classic-erp-input w-full text-right border-0 font-mono font-bold text-blue-800"
                            value={calculations.isUnregistered ? 0 : (row.gstAmt || '')}
                            onChange={e => patchLine(idx, { gstAmt: Number(e.target.value) })}
                            onKeyDown={e => handleLineComplete(idx, e)}
                            disabled={locked || calculations.isUnregistered}
                            title={calculations.isUnregistered ? 'No GST on an unregistered-supplier bill' : 'Press Enter to jump to next row'}
                          />
                        </td>
                        <td className="col-del text-center">
                          <button
                            type="button"
                            tabIndex={locked ? -1 : 0}
                            title="Delete line (Delete / Space / Enter or Shift+Delete from any column)"
                            data-delete-line
                            onClick={() => deleteRow(idx)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ' || e.key === 'Delete') {
                                e.preventDefault();
                                e.stopPropagation();
                                deleteRow(idx);
                              }
                            }}
                            className="text-red-700 hover:text-red-950 hover:bg-red-100 focus:bg-red-200 focus:outline-none focus:ring-1 focus:ring-red-500 rounded p-1 transition-colors"
                            disabled={locked}
                          >
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-between items-center bg-[var(--bg-subtle)] p-1 border border-[var(--border)] rounded-md shrink-0 erp-sales-stockbar">
                <span className="text-[11px] font-semibold text-slate-500">Press Enter at the end of a line to jump to the next row</span>
                <div className="text-xs font-bold text-black font-mono">
                  TOTAL Pcs: <span className="text-blue-800">{gridItems.reduce((a, b) => a + (Number(b.pcs) || 0), 0)}</span>
                  {' / '}Qty: <span className="text-blue-800">{gridItems.reduce((a, b) => a + (Number(b.mts) || 0), 0).toFixed(2)}</span>
                </div>
              </div>

              <div className="grid grid-cols-12 gap-1.5 erp-sales-footer shrink-0" data-enter-footer>
                <div className="col-span-4 classic-erp-frame classic-erp-stack p-2">
                  {[
                    { label: 'DISCOUNT', key: 'discountAmt', signKey: 'discountSign' },
                    { label: 'LESS', key: 'lessAmt', signKey: 'lessSign' },
                    { label: 'ADD', key: 'addAmt', signKey: 'addSign' },
                    { label: 'OCTROI', key: 'octroi', signKey: 'octroiSign' }
                  ].map(adj => (
                    <div key={adj.key} className="classic-erp-adj-row">
                      <span className="classic-erp-label">{adj.label}:</span>
                      <select className="classic-erp-select text-center font-bold" value={footer[adj.signKey]} onChange={e => setFooter({ ...footer, [adj.signKey]: e.target.value })} disabled={locked}>
                        <option value="-">-</option>
                        <option value="+">+</option>
                      </select>
                      <input type="number" className="classic-erp-input text-right" value={footer[adj.key] || ''} onChange={e => setFooter({ ...footer, [adj.key]: Number(e.target.value) })} disabled={locked} />
                    </div>
                  ))}
                  <div className="classic-erp-field classic-erp-field--lg pt-1 border-t border-[var(--border)]">
                    <span className="classic-erp-label">ITC:</span>
                    <select className="classic-erp-select" value={footer.itcEligibility} onChange={e => setFooter({ ...footer, itcEligibility: e.target.value })} disabled={locked}>
                      <option value="Inputs">Inputs</option>
                      <option value="Capital Goods">Capital Goods</option>
                      <option value="None">None</option>
                    </select>
                  </div>
                </div>

                <div className="col-span-4 classic-erp-frame classic-erp-stack p-2">
                  <span className="classic-erp-frame-title">Remarks</span>
                  <textarea className="classic-erp-textarea w-full resize-none text-[11px]" rows={4} value={footer.remarks} onChange={e => setFooter({ ...footer, remarks: e.target.value })} disabled={locked} placeholder="Optional remarks…" />
                </div>

                <div className="col-span-4 classic-erp-frame flex flex-col justify-between p-2 bg-[var(--accent-light)] pb-2.5 text-[11px]">
                  <div className="space-y-1">
                    <div className="classic-erp-total-row font-bold">
                      <span className="classic-erp-label text-slate-800">Gross Amt:</span>
                      <span className="font-mono text-black">₹{calculations.gross.toFixed(2)}</span>
                    </div>
                    {Number(footer.foldLess || 0) > 0 && (
                      <div className="classic-erp-total-row font-bold">
                        <span className="classic-erp-label text-orange-700">Fold Less:</span>
                        <span className="font-mono text-orange-700">
                          {footer.foldLessSign === '+' ? '+' : '-'}₹{Number(footer.foldLess).toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="classic-erp-total-row font-bold border-t border-[var(--border)] pt-0.5">
                      <span className="classic-erp-label text-slate-800">Taxable Amt:</span>
                      <span className="font-mono text-black shrink-0">₹{calculations.taxable.toFixed(2)}</span>
                    </div>
                    {/* Intra-state shows the CGST/SGST pair, inter-state shows IGST. Keyed off
                        the same isOutOfState test the totals use — an exact match on
                        'INVOICE IN STATE' would wrongly show IGST for the UNREGISTERED
                        (IN STATE) type, which is still an intra-state bill. */}
                    {!calculations.isOutOfState ? (
                      <>
                        <div className="classic-erp-total-row font-bold">
                          <span className="classic-erp-label text-slate-800">CGST:</span>
                          <span className="font-mono text-black">₹{calculations.cgst.toFixed(2)}</span>
                        </div>
                        <div className="classic-erp-total-row font-bold">
                          <span className="classic-erp-label text-slate-800">SGST:</span>
                          <span className="font-mono text-black">₹{calculations.sgst.toFixed(2)}</span>
                        </div>
                      </>
                    ) : (
                      <div className="classic-erp-total-row font-bold">
                        <span className="classic-erp-label text-slate-800">IGST:</span>
                        <span className="font-mono text-black">₹{calculations.igst.toFixed(2)}</span>
                      </div>
                    )}
                    <div className="classic-erp-adj-row font-bold">
                      <span className="classic-erp-label text-slate-800">RCM:</span>
                      <select className="classic-erp-select text-center font-bold" value={footer.rcmChargeSign} onChange={e => setFooter({ ...footer, rcmChargeSign: e.target.value })} disabled={locked}>
                        <option value="-">-</option>
                        <option value="+">+</option>
                      </select>
                      <input type="number" className="classic-erp-input text-right font-mono" value={footer.rcmCharge || ''} onChange={e => setFooter({ ...footer, rcmCharge: Number(e.target.value) })} disabled={locked} />
                    </div>
                    <div className="classic-erp-total-row font-bold border-t border-[var(--border)] pt-0.5">
                      <span className="classic-erp-label text-slate-800">Round Off:</span>
                      <input
                        type="number"
                        step="0.01"
                        className="classic-erp-input w-24 text-right font-mono"
                        value={footer.roundOff}
                        onChange={e => setFooter({ ...footer, roundOff: Number(e.target.value), roundOffManual: true })}
                        disabled={locked}
                        title="Auto-rounded to nearest rupee (Section 170 CGST Act). Type to override."
                      />
                    </div>
                  </div>
                  <div className="classic-erp-total-row font-bold pt-1.5 border-t-2 border-[#000] mt-1">
                    <span className="classic-erp-label text-blue-900 text-sm">NET AMOUNT:</span>
                    <span className="font-mono text-blue-900 text-lg shrink-0">₹{calculations.net.toFixed(2)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Action bar — outside scroll/window so New/Save never clip */}
          <div
            className="erp-bill-action-bar shrink-0 flex flex-wrap items-center justify-end gap-1.5 px-2 py-1 border-t border-[var(--border)] bg-[var(--bg-base,#f8fafc)]"
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                const buttons = Array.from(e.currentTarget.querySelectorAll('button:not([disabled])'));
                const currentIndex = buttons.indexOf(document.activeElement);
                if (buttons.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  const nextIndex = currentIndex === -1
                    ? (e.key === 'ArrowRight' ? 0 : buttons.length - 1)
                    : e.key === 'ArrowRight'
                      ? (currentIndex + 1) % buttons.length
                      : (currentIndex - 1 + buttons.length) % buttons.length;
                  buttons[nextIndex]?.focus();
                }
              }
            }}
          >
            <ErpKeyboardHintBar items={mode === 'View' ? PURCHASE_KEYBOARD_HINTS : FORM_KEYBOARD_HINTS} dense className="mr-auto min-w-0 flex-1 max-w-full sm:max-w-[55%]" />
            <button ref={btnNewRef} className="classic-erp-btn" type="button" onClick={handleNew} disabled={readOnly || mode !== 'View' || saving} title="New Bill (Alt+N)">New</button>
            <button className="classic-erp-btn btn-blue" type="button" data-enter-save onClick={handleSave} disabled={locked || saving || bootLoading}>
              <SaveButtonLabel saving={saving} />
            </button>
            <button className="classic-erp-btn" type="button" onClick={handleCancel} disabled={locked || saving}>Cancel</button>
            <button className="classic-erp-btn font-bold bg-amber-100 border-amber-400 text-amber-900" type="button" onClick={handleOpenFindModal} disabled={saving} title="Quick Find Bill No (F3 / Alt+F)">Find (F3)</button>
            <button className="classic-erp-btn" type="button" onClick={() => setMode('Edit')} disabled={readOnly || mode !== 'View' || !selectedPurchaseId || saving} title="Edit Bill (F2 / Alt+E)">Edit</button>
            <button className="classic-erp-btn btn-red" type="button" onClick={handleDelete} disabled={readOnly || locked || saving || !selectedPurchaseId}>Delete</button>
            <button className="classic-erp-btn btn-blue" type="button" onClick={() => selectedPurchaseId && setPrintInvoiceId(selectedPurchaseId)} disabled={!selectedPurchaseId}>PDF / Print</button>
            {onOpenSales && selectedPurchaseId && (
              <button className="classic-erp-btn font-bold bg-emerald-100 border-emerald-500 text-emerald-900 hover:bg-emerald-200" type="button" onClick={handleDirectSaleBill} disabled={saving} title="Direct Sale Bill from this purchase">Direct Sale</button>
            )}
            <button className="classic-erp-btn" type="button" onClick={onClose}>Exit</button>
          </div>
        </div>
        {win.mode === 'normal' && (
          <div
            className="erp-window-resize-handle"
            onPointerDown={win.onResizePointerDown}
            title="Drag to resize"
          />
        )}

        <PcsBreakdownModal
          isOpen={pcsBreakdown.open}
          onClose={() => {
            const lineIdx = pcsBreakdown.lineIdx;
            setPcsBreakdown({ open: false, lineIdx: -1, calcType: 'Mts' });
            if (lineIdx >= 0) {
              setTimeout(() => {
                const table = modalContainerRef.current?.querySelector('.classic-erp-table');
                const trs = table?.querySelectorAll('tbody tr');
                const pcsInput = trs?.[lineIdx]?.querySelectorAll('.col-num input')?.[2] || trs?.[lineIdx]?.querySelector('.col-num input');
                pcsInput?.focus();
              }, 60);
            }
          }}
          rows={pcsBreakdown.lineIdx >= 0 ? gridItems[pcsBreakdown.lineIdx]?.pcsDetails || [] : []}
          initialCalcType={pcsBreakdown.calcType}
          onSave={handlePcsBreakdownSave}
          locked={locked}
          overlayZ={Math.max((win.z || 1200) + 80, 10080)}
        />

        <AccountMasterModal
          isOpen={inlineModal.type === 'account'}
          onClose={() => setInlineModal({ type: null, target: 'party', initialData: null, rowIndex: null })}
          initialData={inlineModal.initialData}
          onSuccess={handleAccountSuccess}
        />
        <ItemMasterModal
          isOpen={inlineModal.type === 'item'}
          onClose={() => setInlineModal({ type: null, target: 'party', initialData: null, rowIndex: null })}
          initialData={inlineModal.initialData}
          onSuccess={handleItemSuccess}
        />
      </Modal>

      {/* Quick Purchase Bill Number Find Modal with + / - and Enter -> Edit */}
      {showFindModal && (
        <ErpTopLayer>
        <div
          className="fixed inset-0 bg-black/60 z-[10070] flex items-center justify-center p-4"
          onClick={() => setShowFindModal(false)}
        >
          <div
            className="bg-white rounded-lg shadow-2xl border-2 border-slate-700 w-full max-w-md overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-100"
            onClick={(e) => e.stopPropagation()}
            style={{ maxHeight: '82vh' }}
          >
            {/* Header */}
            <div className="bg-[#1a3353] text-white px-4 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="bg-amber-400 text-slate-900 font-black px-1.5 py-0.5 rounded text-[11px]">FIND BILL</span>
                <h3 className="font-bold text-xs uppercase tracking-wider">Quick Purchase Selector</h3>
              </div>
              <span className="text-[10px] text-slate-300">
                <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">+</kbd> / <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">-</kbd> change · <kbd className="bg-slate-700 px-1 py-0.5 rounded font-mono font-bold">Enter</kbd> Edit
              </span>
            </div>

            {/* Search / Quick Number Input */}
            <div className="p-3 bg-slate-100 border-b border-slate-300 flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700 shrink-0">Bill No:</span>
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
              <span className="text-[11px] font-bold text-slate-600 shrink-0">{filteredPurchases.length} Bills</span>
            </div>

            {/* Bill Numbers List */}
            <div className="overflow-y-auto p-2 flex-1 space-y-1 max-h-72 bg-slate-50">
              {filteredPurchases.length === 0 ? (
                <div className="text-center py-10 text-xs text-slate-500 font-medium">
                  No purchase bills found matching &quot;{findSearch}&quot;
                </div>
              ) : (
                filteredPurchases.map((b, idx) => {
                  const isSelected = idx === findActiveIdx;
                  const cleanNo = String(b.vNo || b.invoiceNo || idx + 1);
                  return (
                    <div
                      key={b._id || b.id || idx}
                      onClick={() => {
                        loadPurchaseData(b);
                        setMode('Edit');
                        setShowFindModal(false);
                        toast.success(`Purchase #${cleanNo} loaded in Edit mode`);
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
                            {b.supplierId?.name || 'Supplier'}
                          </div>
                          <div className={`text-[10px] ${isSelected ? 'text-blue-100' : 'text-slate-500'}`}>
                            {b.date ? new Date(b.date).toLocaleDateString('en-IN') : '—'} · {b.items?.length || 0} items
                          </div>
                        </div>
                      </div>
                      <div className="text-right font-mono font-bold">
                        <div>₹{Number(b.netAmount || b.taxableAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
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
                  onClick={() => setShowFindModal(false)}
                  className="px-3 py-1 bg-white border border-slate-400 rounded text-xs hover:bg-slate-100 font-semibold"
                >
                  Cancel (Esc)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const bill = filteredPurchases[findActiveIdx];
                    if (bill) {
                      loadPurchaseData(bill);
                      setMode('Edit');
                      setShowFindModal(false);
                      toast.success(`Purchase #${bill.vNo || bill.invoiceNo} loaded in Edit mode`);
                    }
                  }}
                  disabled={!filteredPurchases.length}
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

      {typeof document !== 'undefined' && saveNextActions && createPortal(
        <BillSaveNextActions
          open
          title="Purchase Saved"
          invoiceNo={saveNextActions.invoiceNo}
          offlinePending={saveNextActions.offlinePending}
          actions={nextStepActions}
          onPdf={() => {
            if (saveNextActions.id) setPrintInvoiceId(saveNextActions.id);
          }}
          onPrint={() => {
            if (saveNextActions.id) setPrintInvoiceId(saveNextActions.id);
          }}
          onWhatsApp={async () => {
            const inv = saveNextActions.invoice || purchases.find((p) => p._id === saveNextActions.id || p.id === saveNextActions.id);
            if (!inv) return;
            const party = resolveParty(inv.supplierId, parties);
            try {
              const res = await shareInvoiceWhatsApp({ type: 'purchase', invoice: inv, party });
              if (res.mode === 'api') notifySuccess(res.message || 'WhatsApp sent');
              else notifySuccess('WhatsApp opened — confirm send on your device');
            } catch (err) {
              openWhatsAppShare(buildWhatsAppMessage({ type: 'purchase', invoice: inv, party }), party?.phone || party?.mobile);
            }
          }}
          onNew={() => {
            setSaveNextActions(null);
            handleNew();
          }}
          onClose={() => setSaveNextActions(null)}
        />,
        document.body
      )}

      {typeof document !== 'undefined' && printInvoiceId && createPortal(
        <PurchasePrint invoiceId={printInvoiceId} onClose={() => setPrintInvoiceId(null)} />,
        document.body
      )}
    </>
  );
};

export default PurchaseModal;
