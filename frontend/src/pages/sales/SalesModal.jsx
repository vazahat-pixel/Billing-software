import React, { useState, useMemo, useEffect, useRef } from 'react';
import ErpTopLayer from '../../components/erp/ErpTopLayer';
import { salesApi } from '../../api/sales.api';
import { reportsApi } from '../../api/report.api';
import { subMastersApi } from '../../api/masters.api';
import { useGlobalMasters, globalNames } from '../../utils/globalMasters';
import { createPortal } from 'react-dom';
import Modal from '../../components/ui/Modal';
import useStore from '../../store/useStore';
import { useConfig } from '../../context/ConfigContext';
import { resolveSalesFieldVisibility, buildBillFieldVisibility } from '../../utils/configHelpers';
import { toast } from '../../store/useToastStore';
import { notifyError, notifySuccess } from '../../utils/notify';
import { Trash2, Plus } from 'lucide-react';
import AccountMasterModal from '../masters/AccountMasterModal';
import { isSalesParty } from '../../utils/partyFilter';
import ItemMasterModal from '../masters/ItemMasterModal';
import BillSaveNextActions from '../../components/BillSaveNextActions';
import SalesPrint from './SalesPrint';
import { ERPCombobox } from '../../components/erp';
import ErpWindowControls from '../../components/erp/ErpWindowControls';
import ErpKeyboardHintBar, { FORM_KEYBOARD_HINTS } from '../../components/erp/ErpKeyboardHintBar';
import useErpWindow from '../../hooks/useErpWindow';
import { erpConfirm, erpConfirmDeleteLine } from '../../utils/confirm';
import { resolveParty, buildWhatsAppMessage, openWhatsAppShare, shareInvoiceWhatsApp } from '../../utils/invoiceHelpers';
import { getFocusableElements, focusPrevField } from '../../utils/formEnterNavigation';
import { ErpBusyOverlay, SaveButtonLabel } from '../../components/ui/loaders';
import useConfigStore from '../../store/useConfigStore';
import { calcSalesBillTotals } from '../../utils/salesBillCalc';
import { resolveInvoiceSupplyType } from '../../utils/gstStateCodes';
import PcsBreakdownModal from './PcsBreakdownModal';
import { peekBillNo } from '../../utils/nextBillNo';
import LrEntryModal from './LrEntryModal';
import PurchasePickModal from './PurchasePickModal';
import { findPurchasesByNo, purchaseLinesForSale, purchaseSerial, salesOfPurchase } from '../../utils/purchaseToSale';

const SALES_KEYBOARD_HINTS = [
  { keys: '- / +', label: 'Prev/Next' },
  ...FORM_KEYBOARD_HINTS
];

const today = () => new Date().toISOString().split('T')[0];
const DEFAULT_UNITS = ['PCS', 'KGS', 'NETQTY', 'QTY'];

/** Per/Unit → which qty drives amount (Rate × qty).
 * For NETQTY: qty = full mts (gross). Fold reduction is applied at the AMOUNT level in computeLine.
 */
const lineQty = (row) => {
  const unit = String(row?.unit || 'MTRS').toUpperCase();
  if (['PCS', 'PC', 'NOS', 'NO'].includes(unit)) {
    return Number(row?.pcs || 0);
  }
  if (['KGS', 'KG'].includes(unit)) {
    return Number(row?.mts || row?.kgs || row?.netQty || 0);
  }
  return Number(row?.mts || 0);
};

/**
 * Sum breakdown details.
 * NetQty per row = Pcs × Qty/Bndl (stored as qtyBndl).
 * Falls back to stored netQty/kgs for old data.
 */
const sumPcsDetails = (details = []) => {
  const rows = Array.isArray(details) ? details : [];
  const pcs = rows.reduce((s, r) => s + (Number(r.pcs ?? r.qty) || 0), 0);
  const netQty = rows.reduce((s, r) => {
    // Prefer computed: pcs × qtyBndl; fallback to stored netQty/kgs
    const rowPcs = Number(r.pcs ?? r.qty) || 0;
    const qtyBndl = Number(r.qtyBndl ?? r.qtyPerBndl) || 0;
    if (rowPcs > 0 && qtyBndl > 0) return s + rowPcs * qtyBndl;
    return s + (Number(r.netQty ?? r.kgs) || 0);
  }, 0);
  return { pcs, netQty: Number(netQty.toFixed(3)), kgs: Number(netQty.toFixed(3)), qty: pcs };
};

const SalesModal = ({ isOpen, onClose, initialData = null, selectedBook = null, readOnly = false, onChangeBook = null }) => {
  const {
    parties,
    items,
    addSale,
    updateSale,
    deleteSale,
    sales,
    inventoryLots,
    fetchParties,
    fetchItems,
    fetchSales,
    fetchInventory,
    purchases,
    fetchPurchases,
    plan,
    user,
  } = useStore();
  const companySettings = useConfigStore((s) => s.companySettings);
  const { bundle } = useConfig();
  const { showBroker, showChallan } = resolveSalesFieldVisibility(bundle, user, plan);
  const billFields = useMemo(() => buildBillFieldVisibility(bundle, 'sales'), [bundle]);
  const [activeItemId, setActiveItemId] = useState('');
  const [mode, setMode] = useState('View');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const locked = readOnly || mode === 'View';
  const [saving, setSaving] = useState(false);
  const [bootLoading, setBootLoading] = useState(false);
  const [saveNextActions, setSaveNextActions] = useState(null);
  const [printInvoiceId, setPrintInvoiceId] = useState(null);
  const [printInvoiceData, setPrintInvoiceData] = useState(null);
  const [lrModalOpen, setLrModalOpen] = useState(false);
  const openedOnceRef = useRef(false);
  const modalContainerRef = useRef(null);
  const lastEnterRef = useRef({ time: 0, idx: -1 });
  const btnNewRef = useRef(null);

  const [showFindModal, setShowFindModal] = useState(false);
  const [findSearch, setFindSearch] = useState('');
  const [findActiveIdx, setFindActiveIdx] = useState(0);
  const findInputRef = useRef(null);

  const [header, setHeader] = useState({
    party: '',
    add: '',
    broker: '',
    book: selectedBook || 'SALES BOOK',
    gstin: '',
    city: '',
    haste: '',
    billNo: '',
    billDate: today(),
    challanNo: '',
    chDate: today(),
    orderNo: '',
    orderDate: today(),
    type: 'INVOICE IN STATE',
    billType: '',
    gstType: 'CGST+SGST'
  });

  // Sorted list of bills in this book / company for Find
  const bookSales = useMemo(() => {
    const list = (sales || []).filter(s => {
      if (header.book && s.bookId) {
        return String(s.bookId).toLowerCase() === String(header.book).toLowerCase();
      }
      return true;
    });
    // JSM order: financial year, then bill number (its first run of digits: "101/SCC28" is bill 101), then date
    const billNum = (s) => parseInt(String(s.invoiceNo || '').match(/\d+/)?.[0] ?? '', 10);
    const fyOf = (s) => { const d = new Date(s.date || 0); return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; };
    return [...list].sort((a, b) => {
      if (fyOf(a) !== fyOf(b)) return fyOf(a) - fyOf(b);
      const numA = billNum(a);
      const numB = billNum(b);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
      return new Date(a.date || 0) - new Date(b.date || 0);
    });
  }, [sales, header.book]);

  const filteredBills = useMemo(() => {
    const q = findSearch.trim().toLowerCase();
    if (!q) return bookSales;
    const exact = bookSales.filter((s) => {
      const numOnly = String(s.invoiceNo || '').replace(/\D/g, '');
      return numOnly === q || String(Number(numOnly)) === String(Number(q));
    });
    if (exact.length) return exact;
    return bookSales.filter(s => {
      const invNo = String(s.invoiceNo || '').toLowerCase();
      const numOnly = invNo.replace(/\D/g, '');
      const party = String(s.customerId?.name || '').toLowerCase();
      return invNo.includes(q) || numOnly.includes(q) || party.includes(q);
    });
  }, [bookSales, findSearch]);

  const navigateToAdjacentBill = (dir) => {
    if (!bookSales.length) return;
    const currentIdx = bookSales.findIndex(b => (b._id || b.id) === selectedInvoiceId);
    let nextIdx = currentIdx + dir;
    if (currentIdx === -1) nextIdx = dir > 0 ? 0 : bookSales.length - 1;
    if (nextIdx >= 0 && nextIdx < bookSales.length) {
      const nextBill = bookSales[nextIdx];
      loadInvoiceData(nextBill);
      toast.info(`Bill #${nextBill.invoiceNo} (${nextIdx + 1}/${bookSales.length})`);
    }
  };

  const handleOpenFindModal = () => {
    setFindSearch('');
    const currentIdx = bookSales.findIndex(b => (b._id || b.id) === selectedInvoiceId);
    setFindActiveIdx(currentIdx >= 0 ? currentIdx : Math.max(0, bookSales.length - 1));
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

    // '+' key: Next Bill
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.min(prev + 1, filteredBills.length - 1));
      return;
    }

    // '-' key: Previous Bill
    if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.max(prev - 1, 0));
      return;
    }

    // ArrowDown / PageDown: Next Bill
    if (e.key === 'ArrowDown' || e.key === 'PageDown') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.min(prev + 1, filteredBills.length - 1));
      return;
    }

    // ArrowUp / PageUp: Previous Bill
    if (e.key === 'ArrowUp' || e.key === 'PageUp') {
      e.preventDefault();
      setFindActiveIdx(prev => Math.max(prev - 1, 0));
      return;
    }

    // Enter: Select and immediately open in EDIT mode!
    if (e.key === 'Enter') {
      e.preventDefault();
      const bill = filteredBills[findActiveIdx];
      if (bill) {
        loadInvoiceData(bill);
        setMode('View');
        setShowFindModal(false);
        toast.success(`Bill #${bill.invoiceNo}`);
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
    id: 'sales',
    title: `Sales Invoice [ ${header.book || selectedBook || 'SALES BOOK'} ]`,
    onClose,
  });

  /**
   * Auto-calc amount from mts × rate whenever either changes.
   * If user has manually typed an amount we DON'T override (amountManual flag).
   * dis1Per% → dis1Amt; dis2Per% → dis2Amt auto-fill when pct changes.
   */
  /**
   * Auto-calc Mts from Cut × Pcs, and amount from Mts (or Pcs) × rate whenever either changes.
   * If user has manually typed an amount or mts we DON'T override (amountManual / mtsManual flags).
   * dis1Per% → dis1Amt; dis2Per% → dis2Amt auto-fill when pct changes.
   */
  const computeLine = (row, fieldChanged = '') => {
    let cut = Number(row.cut) || 0;
    let pcs = Number(row.pcs) || 0;
    let mts = Number(row.mts) || 0;

    // Auto-calculate meters from cut * pcs if cut & pcs > 0
    if (fieldChanged === 'cut' || fieldChanged === 'pcs' || fieldChanged === 'itemId') {
      if (cut > 0 && pcs > 0) {
        mts = Number((cut * pcs).toFixed(3));
      }
    } else if (fieldChanged !== 'mts' && !row._mtsManual) {
      if (cut > 0 && pcs > 0) {
        mts = Number((cut * pcs).toFixed(3));
      }
    }

    const rate = Number(row.saleRate) || 0;
    const qty = lineQty({ ...row, pcs, mts });
    const unit = String(row.unit || 'MTRS').toUpperCase();
    const isNetQty = unit === 'NETQTY';
    const isQtyOrPcs = unit === 'QTY' || unit === 'PCS' || unit === 'PC' || unit === 'MTRS' || unit === 'MTS';

    // Step 1: Gross amount from qty × rate
    const grossAmt = rate > 0 ? Number((qty * rate).toFixed(2)) : Number(row.amount || 0);

    // Step 2 (NETQTY only): Apply fold % reduction BEFORE discounts.
    let foldDeductionAmt = 0;
    let foldLessAmt = 0;
    let foldAddAmt = 0;
    let baseAmt = grossAmt;
    if (isNetQty && !row._amountManual) {
      const fold = Number(row.fold || 0);
      if (fold > 0) {
        foldDeductionAmt = Number(((grossAmt * (100 - fold)) / 100).toFixed(2));
        baseAmt = Number((grossAmt - foldDeductionAmt).toFixed(2));
      }
    }

    // Step 2b (QTY / PCS / MTRS units): Fold Less / Fold Add
    //   baseAmt (used for discounts / GST / taxable) is adjusted by fold:
    //     fold = 100 → no adjustment
    //     fold < 100 → foldLessAmt = grossAmt × (100 − fold) / 100; baseAmt = grossAmt − foldLessAmt
    //     fold > 100 → foldAddAmt  = grossAmt × (fold − 100) / 100; baseAmt = grossAmt + foldAddAmt
    if ((isQtyOrPcs || unit === 'QTY') && !row._amountManual) {
      const fold = Number(row.fold || 100);
      if (fold > 0 && fold < 100) {
        foldLessAmt = Number(((grossAmt * (100 - fold)) / 100).toFixed(2));
        baseAmt = Number((grossAmt - foldLessAmt).toFixed(2));
      } else if (fold > 100) {
        foldAddAmt = Number(((grossAmt * (fold - 100)) / 100).toFixed(2));
        baseAmt = Number((grossAmt + foldAddAmt).toFixed(2));
      }
    }

    // Step 3: amount stored on row
    //   QTY/PCS unit  → always GROSS (Meter/Pcs × Rate); fold adjustment shown in foldLessAmt / foldAddAmt
    //   All others → fold-reduced base (or manual override)
    const amount = row._amountManual
      ? Number(row.amount || 0)
      : isQtyOrPcs
        ? grossAmt
        : baseAmt;

    // Step 4: Discounts applied on fold-adjusted baseAmt (QTY/PCS) or amount (others)
    const discountBase = isQtyOrPcs ? baseAmt : amount;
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
      foldDeductionAmt,
      foldLessAmt,
      foldAddAmt,
      amount,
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

  const recalcLine = (row) => {
    const cut = Number(row.cut || 0);
    const pcs = Number(row.pcs || 0);
    const mts = Number(row.mts || 0);
    const isAutoMts = cut > 0 && pcs > 0 && Math.abs(mts - Number((cut * pcs).toFixed(3))) < 0.001;
    return computeLine({
      ...row,
      _amountManual: Number(row.amount || 0) > 0,
      _mtsManual: mts > 0 && !isAutoMts,
      amount: Number(row.amount || 0),
      dis1Per: Number(row.dis1Per || 0),
      dis1Amt: Number(row.dis1Amt || 0),
      dis2Per: Number(row.dis2Per || 0),
      dis2Amt: Number(row.dis2Amt || 0),
      addAmt: Number(row.addAmt || 0),
      gstPer: Number(row.gstPer || 0),
      gstAmt: Number(row.gstAmt || 0),
    });
  };

  /** A line copied from a purchase: worked out afresh (with its fold less), unless the purchase amount was typed by hand. */
  const purchaseLine = (row) => {
    const fresh = recalcLine({ ...row, amount: 0, gstAmt: 0 });
    const bought = Number(row.amount || 0);
    return !bought || Math.abs(fresh.amount - bought) < 0.02 ? fresh : recalcLine(row);
  };

  const blankLine = () => ({
    id: Date.now(),
    itemId: '',
    itemName: '',
    desc: '',
    fold: 0,
    cut: 0,
    pcs: 0,
    mts: 0,
    saleRate: 0,
    unit: 'MTRS',
    mrp: 0,
    rdPer: 0,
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
    lotId: null,
    lotNo: '',
    pcsDetails: [],
  });

  const [gridItems, setGridItems] = useState([
    { id: 1, itemId: '', itemName: '', desc: '', fold: 0, cut: 0, pcs: 0, mts: 0, saleRate: 0, unit: 'MTRS', mrp: 0, rdPer: 0, amount: 0, foldDeductionAmt: 0, foldLessAmt: 0, foldAddAmt: 0, dis1Per: 0, dis1Amt: 0, dis2Per: 0, dis2Amt: 0, addAmt: 0, gstPer: 0, gstAmt: 0, lotId: null, lotNo: '', grossKgs: 0, tareKgs: 0, netKgs: 0, baleNo: '', pcsDetails: [] }
  ]);
  const [extraUnits, setExtraUnits] = useState([]);
  const [pcsBreakdown, setPcsBreakdown] = useState({ open: false, lineIdx: -1, calcType: 'Mts' });

  // Configurable Grid Columns (Session & LocalStorage persisted)
  const DEFAULT_SALES_COLS = {
    desc: true,
    fold: true,
    cut: true,
    weight: false,
    bale: false,
    dis1: true,
    dis2: true,
    addAmt: true,
  };
  // T.Sales = this financial year's sales (1 April - 31 March of the bill being shown), cancelled bills left
  // out — the same total the Sales register / P&L show. It summed every bill in memory before: all years,
  // the old outstanding bills brought in by the JSM import, and cancelled ones too.
  const yearSalesTotal = useMemo(() => {
    const d = header?.date ? new Date(header.date) : new Date();
    const base = Number.isNaN(d.getTime()) ? new Date() : d;
    const y = base.getMonth() >= 3 ? base.getFullYear() : base.getFullYear() - 1;
    const from = new Date(y, 3, 1).getTime();
    const to = new Date(y + 1, 2, 31, 23, 59, 59).getTime();
    // As in JSM: T.Sales is the balance of this book's sales account, i.e. the taxable value (before
    // GST) of this book's bills in the financial year. Bills saved without a book belong to SALES BOOK.
    const book = String(header?.book || selectedBook || 'SALES BOOK').trim().toUpperCase();
    return (sales || []).reduce((sum, s) => {
      if (/cancel/i.test(String(s.status || ''))) return sum;
      if (String(s.bookId || 'SALES BOOK').trim().toUpperCase() !== book) return sum;
      const t = new Date(s.date || s.invoiceDate || 0).getTime();
      return t >= from && t <= to ? sum + Number(s.taxableAmount || 0) : sum;
    }, 0);
  }, [sales, header?.date, header?.book, selectedBook]);

  const [salesCols, setSalesCols] = useState(() => {
    try {
      const saved = localStorage.getItem('erp_sales_grid_cols');
      return saved ? { ...DEFAULT_SALES_COLS, ...JSON.parse(saved) } : DEFAULT_SALES_COLS;
    } catch {
      return DEFAULT_SALES_COLS;
    }
  });
  const [showColMenu, setShowColMenu] = useState(false);
  const toggleSalesCol = (key) => {
    setSalesCols((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem('erp_sales_grid_cols', JSON.stringify(next));
      } catch {}
      return next;
    });
  };
  const resetSalesCols = () => {
    setSalesCols(DEFAULT_SALES_COLS);
    try {
      localStorage.removeItem('erp_sales_grid_cols');
    } catch {}
  };

  const [footer, setFooter] = useState({
    transport: '',
    station: '',
    lrNo: '',
    lrDate: today(),
    baleNo: '',
    freight: 0,
    weight: 0,
    eway: '',
    remarks: '',
    foldLess: 0,
    foldLessSign: '-',
    rdAmt: 0,
    rdAmtSign: '-',
    discountAmt: 0,
    discountSign: '-',
    lessAmt: 0,
    lessSign: '-',
    addAmt: 0,
    addSign: '+',
    dueDays: 0,
    dueDate: today(),
    tcsRate: 0.0,
    roundOff: 0
  });

  // Rates for GST
  const [gstRates, setGstRates] = useState({
    cgstRate: 0,
    sgstRate: 0,
    igstRate: 0
  });

  useEffect(() => {
    const itemWithGst = gridItems.find(item => Number(item.gstPer) > 0);
    if (itemWithGst) {
      const totalGst = Number(itemWithGst.gstPer);
      setGstRates({
        cgstRate: Number((totalGst / 2).toFixed(2)),
        sgstRate: Number((totalGst / 2).toFixed(2)),
        igstRate: totalGst
      });
    } else {
      setGstRates({
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 0
      });
    }
  }, [gridItems]);

  useEffect(() => {
    if (!isOpen) {
      openedOnceRef.current = false;
      setSaveNextActions(null);
      setPrintInvoiceId(null);
      setPrintInvoiceData(null);
      setBootLoading(false);
      // forget the bill that was being looked at, so the form opens on the latest bill again
      setSelectedInvoiceId('');
      setMode('View');
      return;
    }

    // Open the form immediately; only block if masters are missing from store.
    const isFromPurchase = !!initialData?.fromPurchase;
    const incomingId = isFromPurchase
      ? `from-purchase-${initialData.purchaseId || Date.now()}`
      : String(initialData?._id || initialData?.id || '');

    if (!openedOnceRef.current) {
      openedOnceRef.current = incomingId || 'open';
      setSaveNextActions(null);
      setPrintInvoiceId(null);
      if (initialData && Array.isArray(initialData.items)) {
        loadInvoiceData(initialData);
        if (isFromPurchase) {
          setSelectedInvoiceId('');
          setMode('Add');
        } else {
          setSelectedInvoiceId(incomingId);
          setMode(readOnly ? 'View' : 'Edit');
        }
      } else if (readOnly) {
        setMode('View');
      } else if (!readOnly) {
        setMode('View');
      }
    } else if (incomingId && openedOnceRef.current !== incomingId && Array.isArray(initialData?.items)) {
      openedOnceRef.current = incomingId;
      loadInvoiceData(initialData);
      if (isFromPurchase) {
        setSelectedInvoiceId('');
        setMode('Add');
      } else {
        setSelectedInvoiceId(incomingId);
        setMode(readOnly ? 'View' : 'Edit');
      }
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
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setBootLoading(false);
        });
    } else {
      setBootLoading(false);
    }

    // Warm find-lists / stock in background — do not block the form shell.
    Promise.all([
      state.sales?.length ? Promise.resolve() : fetchSales(),
      fetchInventory(),
    ]).catch(() => {});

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
  }, [isOpen, initialData, readOnly, selectedBook, fetchParties, fetchItems, fetchSales, fetchInventory]);

  useEffect(() => {
    if (isOpen && selectedBook) {
      setHeader((h) => ({ ...h, book: selectedBook }));
    }
  }, [isOpen, selectedBook]);

  // Purchase number typed in a new sale bill: that purchase's lines fill the bill, as Direct Sale does.
  const [purNo, setPurNo] = useState('');
  const [purPick, setPurPick] = useState(null);
  const [purLoaded, setPurLoaded] = useState('');
  // a number is typed and its items are not in the bill yet: Enter fetches them, else Enter goes to the next box
  const purNoPending = !!purNo.trim() && purNo.trim() !== purLoaded;

  const fillFromPurchase = async (pur) => {
    setPurPick(null);
    const hasLines = gridItems.some((i) => i.itemId || Number(i.mts) || Number(i.pcs));
    if (hasLines && !(await erpConfirm({
      title: 'Fill from Purchase',
      message: 'This bill already has items. Replace them with the items of the purchase?',
      confirmLabel: 'Replace',
    }))) return;
    const no = String(purchaseSerial(pur) || pur.invoiceNo || '');
    setPurNo(no);
    setPurLoaded(no);
    setGridItems(purchaseLinesForSale(pur.items, items).map((line, idx) => purchaseLine({
      ...blankLine(), ...line, id: idx + 1, srNo: idx + 1,
    })));
    setHeader((h) => ({ ...h, challanNo: !h.challanNo || /^PUR#/i.test(h.challanNo) ? `PUR#${no}` : h.challanNo }));
    const supplier = pur.supplierId?.name || pur.supplierName || '';
    const sold = salesOfPurchase(pur, sales).map((s) => s.invoiceNo);
    if (sold.length) toast.warning(`Purchase ${no} (${supplier}) is already in sale bill ${sold.slice(0, 5).join(', ')}. Check the quantity.`);
    else toast.success(`Purchase ${no} (${supplier}) items loaded`);
    setTimeout(() => {
      const box = modalContainerRef.current;
      const next = header.party
        ? box?.querySelector('.classic-erp-table tbody input[data-erp-combobox-input]')
        : box?.querySelector('.classic-erp-header-party input[data-erp-combobox-input]');
      next?.focus();
      try { next?.select?.(); } catch { /* ignore */ }
    }, 120);
  };

  const lookupPurchase = async () => {
    const typed = purNo.trim();
    let found = findPurchasesByNo(purchases, typed, header.billDate);
    if (!found.length) {
      await Promise.resolve(fetchPurchases()).catch(() => {});
      found = findPurchasesByNo(useStore.getState().purchases, typed, header.billDate);
    }
    if (!found.length) toast.warning(`Purchase ${typed} not found`);
    else if (found.length === 1) await fillFromPurchase(found[0]);
    else setPurPick(found);
  };

  const loadInvoiceData = (inv) => {
    const isFromPurchase = !!inv?.fromPurchase;
    const fromPurNo = isFromPurchase ? String(inv.purchaseBillNo || '') : (/^PUR#(.+)$/i.exec(inv?.challanNo || '')?.[1] || '');
    setPurNo(fromPurNo);
    setPurLoaded(fromPurNo);
    const invId = isFromPurchase ? '' : (inv._id || inv.id || '');
    if (invId) setSelectedInvoiceId(invId);
    else if (isFromPurchase) setSelectedInvoiceId('');

    const partyObj = typeof inv.customerId === 'object' ? inv.customerId : (parties || []).find((p) => String(p._id || p.id) === String(inv.customerId));
    const resolvedCity = inv.station || inv.customerId?.station || inv.customerId?.city || partyObj?.station || partyObj?.city || inv.city || '';
    const resolvedTransport = inv.transport || inv.customerId?.transport || partyObj?.transport || '';
    const rawBroker = typeof inv.brokerId === 'object' ? (inv.brokerId?._id || inv.brokerId?.id) : (inv.brokerId || partyObj?.brokerId || '');
    let resolvedBroker = rawBroker;
    if (resolvedBroker && !(parties || []).some((p) => String(p._id || p.id) === String(resolvedBroker))) {
      const matched = (parties || []).find((p) => p.name?.trim().toLowerCase() === String(resolvedBroker).trim().toLowerCase());
      if (matched) resolvedBroker = matched._id || matched.id;
    }

    setHeader({
      party: isFromPurchase ? '' : (inv.customerId?._id || inv.customerId || ''),
      add: isFromPurchase ? '' : (inv.remarks || ''),
      broker: isFromPurchase ? '' : (resolvedBroker || ''),
      book: inv.bookId || selectedBook || 'SALES BOOK',
      gstin: isFromPurchase ? '' : (inv.customerId?.gstin || partyObj?.gstin || ''),
      city: isFromPurchase ? '' : resolvedCity,
      haste: isFromPurchase ? '' : (inv.haste || ''),
      billNo: isFromPurchase ? '' : (inv.invoiceNo || ''),
      billDate: inv.date && !isFromPurchase ? inv.date.split('T')[0] : today(),
      challanNo: isFromPurchase ? (inv.purchaseBillNo ? `PUR#${inv.purchaseBillNo}` : '') : (inv.challanNo || ''),
      chDate: inv.chDate ? inv.chDate.split('T')[0] : today(),
      orderNo: inv.orderNo || '',
      orderDate: inv.orderDate ? inv.orderDate.split('T')[0] : today(),
      type: inv.gstType === 'IGST' ? 'INVOICE OUT OF STATE' : (inv.type || 'INVOICE IN STATE'),
      billType: inv.jsmType || '',
      gstType: inv.gstType || 'CGST+SGST'
    });

    if (isFromPurchase) {
      peekBillNo('sales').then((nextNo) => {
        // never over a number the operator has already typed while this was on its way
        setHeader((h) => (String(h.billNo || '').trim() ? h : { ...h, billNo: nextNo || '1' }));
      });
    }

    setGridItems((Array.isArray(inv.items) ? inv.items : []).map((item, idx) => {
      const masterItem = items.find((it) => String(it._id || it.id) === String(item.itemId?._id || item.itemId));
      const effectiveRate = isFromPurchase ? Number(item.saleRate || 0) : Number(item.saleRate || masterItem?.salesRate || item.rate || 0);
      return (isFromPurchase ? purchaseLine : recalcLine)({
        id: idx + 1,
        srNo: idx + 1,
        itemId: item.itemId?._id || item.itemId || '',
        lotId: item.lotId?._id || item.lotId || null,
        lotNo: item.lotNo || '',
        itemName: item.itemName || item.itemId?.itemName || item.itemId?.name || masterItem?.name || '',
        desc: item.desc || '',
        fold: Number(item.fold || 0),
        cut: Number(item.cut || 0),
        pcs: Number(item.pcs || 0),
        mts: Number(item.mts || 0),
        saleRate: effectiveRate,
        unit: String(item.unit || item.itemId?.unit || masterItem?.unit || 'MTRS').toUpperCase(),
        mrp: Number(item.mrp || 0),
        rdPer: Number(item.rdPer || 0),
        amount: Number(item.amount || 0),
        foldDeductionAmt: Number(item.foldDeductionAmt || 0),
        foldLessAmt: Number(item.foldLessAmt || 0),
        foldAddAmt: Number(item.foldAddAmt || 0),
        dis1Per: Number(item.dis1Per || 0),
        dis1Amt: Number(item.dis1Amt || 0),
        dis2Per: Number(item.dis2Per || 0),
        dis2Amt: Number(item.dis2Amt || 0),
        addAmt: Number(item.addAmt || 0),
        gstPer: Number(item.gstPer ?? item.itemId?.gstRate ?? masterItem?.gstRate ?? 0),
        gstAmt: Number(item.gstAmt || 0),
        grossKgs: Number(item.grossKgs || 0),
        tareKgs: Number(item.tareKgs || 0),
        netKgs: Number(item.netKgs || 0),
        baleNo: item.baleNo || '',
        pcsDetails: Array.isArray(item.pcsDetails) ? item.pcsDetails : [],
      });
    }));

    if (isFromPurchase) {
      setTimeout(() => {
        const partyInput = modalContainerRef.current?.querySelector('.classic-erp-header-party .erp-combobox-input, .classic-erp-header-party input, [data-recent-key="sales-party"] input, [data-erp-combobox-input]');
        if (partyInput) {
          partyInput.focus();
          try { partyInput.select?.(); } catch {}
        }
      }, 150);
      toast.info('Purchase items loaded! Select customer to complete Sale Bill.');
    }

    setFooter({
      transport: resolvedTransport,
      station: resolvedCity,
      lrNo: inv.lrNo || '',
      lrDate: inv.lrDate ? inv.lrDate.split('T')[0] : today(),
      baleNo: inv.baleNo || '',
      freight: inv.freight || 0,
      weight: inv.weight || 0,
      eway: inv.eway || '',
      remarks: inv.remarks || '',
      foldLess: inv.foldLess || 0,
      foldLessSign: inv.foldLessSign || '-',
      rdAmt: inv.rdAmt || 0,
      rdAmtSign: inv.rdAmtSign || '-',
      discountAmt: inv.discountAmt || 0,
      discountSign: inv.discountSign || '-',
      lessAmt: inv.lessAmt || 0,
      lessSign: inv.lessSign || '-',
      addAmt: inv.addAmt || 0,
      addSign: inv.addSign || '+',
      dueDays: inv.dueDays || 0,
      dueDate: inv.dueDate ? inv.dueDate.split('T')[0] : today(),
      tcsRate: inv.tcsPer || 0.0,
      roundOff: inv.roundOff || 0
    });

    setGstRates({
      cgstRate: inv.cgst && inv.taxableAmount ? Number(((inv.cgst / inv.taxableAmount) * 100).toFixed(1)) : 2.5,
      sgstRate: inv.sgst && inv.taxableAmount ? Number(((inv.sgst / inv.taxableAmount) * 100).toFixed(1)) : 2.5,
      igstRate: inv.igst && inv.taxableAmount ? Number(((inv.igst / inv.taxableAmount) * 100).toFixed(1)) : 5.0
    });
  };

  const handleSelectInvoice = (e) => {
    const id = e.target.value;
    setSelectedInvoiceId(id);
    if (id) {
      const inv = sales.find(s => s._id === id || s.id === id);
      if (inv) {
        loadInvoiceData(inv);
        setMode('View');
      }
    }
  };

  const [inlineModal, setInlineModal] = useState({
    type: null, target: 'party', initialData: null, rowIndex: null
  });

  // Due date auto calculation
  useEffect(() => {
    if (header.billDate) {
      const date = new Date(header.billDate);
      const days = parseInt(footer.dueDays || 0);
      if (!isNaN(days)) {
        date.setDate(date.getDate() + days);
        setFooter(prev => ({ ...prev, dueDate: date.toISOString().split('T')[0] }));
      }
    }
  }, [header.billDate, footer.dueDays]);

  // Auto-sync footer fold less/add values based on line items (only when in edit/add mode)
  useEffect(() => {
    if (locked) return;
    let totalFoldLess = 0;
    let totalFoldAdd = 0;
    
    gridItems.forEach(item => {
      totalFoldLess += Number(item.foldLessAmt || 0);
      totalFoldAdd += Number(item.foldAddAmt || 0);
    });

    setFooter(prev => {
      const updates = {};
      
      // Update FOLD LESS
      if (totalFoldLess > 0) {
        updates.foldLess = Number(totalFoldLess.toFixed(2));
        updates.foldLessSign = '-';
      } else {
        updates.foldLess = 0;
      }

      // Update ADD
      if (totalFoldAdd > 0) {
        updates.addAmt = Number(totalFoldAdd.toFixed(2));
        updates.addSign = '+';
      } else {
        updates.addAmt = 0;
      }

      // Avoid infinite loop / redundant state updates
      if (prev.foldLess !== updates.foldLess || 
          prev.foldLessSign !== updates.foldLessSign || 
          prev.addAmt !== updates.addAmt || 
          prev.addSign !== updates.addSign) {
        return { ...prev, ...updates };
      }
      return prev;
    });
  }, [gridItems, locked]);

  const calculations = useMemo(
    () => calcSalesBillTotals(gridItems, footer, header, gstRates),
    [gridItems, footer, header, gstRates]
  );

  // Auto round-off Net Amount to the nearest rupee (Indian invoicing convention),
  // unless the user has typed a manual override in the Round Off field.
  useEffect(() => {
    if (locked || footer.roundOffManual) return;
    const preRound = Number((calculations.taxable + calculations.gstAmt + calculations.tcsAmt).toFixed(2));
    const auto = Number((Math.round(preRound) - preRound).toFixed(2));
    if (Number(footer.roundOff || 0) !== auto) {
      setFooter(prev => ({ ...prev, roundOff: auto }));
    }
  }, [calculations.taxable, calculations.gstAmt, calculations.tcsAmt, footer.roundOff, footer.roundOffManual, locked]);

  const currentItemInfo = useMemo(() => {
    if (!activeItemId) return null;
    return items.find((i) => (i._id || i.id) === activeItemId) || null;
  }, [activeItemId, items]);

  /** Live stock from Inventory lots (Item Master stock fields stay 0 after purchase). */
  const currentItemStock = useMemo(() => {
    if (!activeItemId) {
      return { pcs: 0, mts: 0, lots: 0 };
    }
    const open = (inventoryLots || []).filter((lot) => {
      const lotItemId = lot.itemId?._id || lot.itemId || lot.item_id || '';
      if (String(lotItemId) !== String(activeItemId)) return false;
      const status = String(lot.status || 'Available').toLowerCase();
      if (status === 'closed' || status === 'exhausted' || status === 'reserved') return false;
      return (Number(lot.remainingMtrs ?? lot.mts ?? lot.qty ?? 0) > 0) ||
        (Number(lot.remainingPcs ?? lot.pcs ?? 0) > 0);
    });
    const pcs = open.reduce((s, l) => s + Number(l.remainingPcs ?? l.pcs ?? 0), 0);
    const mts = open.reduce((s, l) => s + Number(l.remainingMtrs ?? l.mts ?? l.qty ?? 0), 0);
    return { pcs, mts: Number(mts.toFixed(3)), lots: open.length };
  }, [activeItemId, inventoryLots]);

  const lotHistory = useMemo(() => {
    if (!activeItemId) return [];
    const rows = [];
    sales.forEach(sale => {
      (sale.items || []).forEach(item => {
        const iId = item.itemId?._id || item.itemId || '';
        if (iId === activeItemId) {
          rows.push({
            billNo: sale.invoiceNo,
            billDt: sale.date,
            cut: item.cut || 0,
            pcs: item.pcs || 0,
            qty: item.mts || 0,
            rate: item.rate || 0,
            mrp: item.mrp || 0,
            amount: item.amount || 0,
            fold: item.fold || 0,
            rdPer: item.rdPer || 0,
            dis1Per: item.dis1Per || 0,
            dis2Per: item.dis2Per || 0,
            dis1Amt: item.dis1Amt || 0,
            dis2Amt: item.dis2Amt || 0,
            party: sale.customerId?.name || ''
          });
        }
      });
    });
    return rows;
  }, [activeItemId, sales]);

  const handleCreateAccount = (search) => setInlineModal({ type: 'account', target: 'party', initialData: { name: search } });
  const handleCreateBroker = (search) => setInlineModal({ type: 'account', target: 'broker', initialData: { name: search, group: 'BROKER' } });
  const handleCreateItem = (search, index) => setInlineModal({ type: 'item', initialData: { itemName: search }, rowIndex: index });

  const focusAfterParty = () => {
    setTimeout(() => {
      const partyContainer = modalContainerRef.current?.querySelector('.classic-erp-header-party');
      const cityInput = partyContainer?.querySelector('.erp-sales-party-meta input:not([readonly]):not([disabled])');
      const brokerInput = partyContainer?.querySelector('.erp-sales-broker-row [data-erp-combobox-input], .erp-sales-broker-row input, .erp-sales-broker-row select');
      const targetEl = (cityInput && !cityInput.value) ? cityInput : (brokerInput || cityInput);
      if (targetEl) {
        targetEl.focus();
        try { targetEl.select?.(); } catch {}
      }
    }, 120);
  };

  const focusAfterBroker = () => {
    setTimeout(() => {
      const partyContainer = modalContainerRef.current?.querySelector('.classic-erp-header-party');
      const nextEl = partyContainer?.querySelector('.erp-sales-broker-row input:not([readonly]):not([disabled]):not([data-erp-combobox-input]), .erp-sales-broker-row select:not([disabled])');
      if (nextEl) {
        nextEl.focus();
      }
    }, 120);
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
      ...prev,
      party: id,
      add: newAccount.address || '',
      gstin: newAccount.gstin || '',
      city: newAccount.station || newAccount.city || '',
      ...(newAccount.brokerId ? { broker: newAccount.brokerId } : {})
    }));
    focusAfterParty();
  };

  const handleItemSuccess = async (newItem) => {
    fetchItems();
    const itemId = newItem._id || newItem.id;
    const rIdx = inlineModal.rowIndex;
    setInlineModal({ type: null, target: 'party', initialData: null, rowIndex: null });
    if (rIdx == null || rIdx < 0) return;

    const itemUnit = String(newItem.unit || 'MTRS').toUpperCase();
    if (itemUnit) {
      setExtraUnits(prev => prev.includes(itemUnit) ? prev : [...prev, itemUnit]);
    }

    patchLine(rIdx, {
      itemId: itemId,
      itemName: newItem.itemName || newItem.name || '',
      saleRate: Number(newItem.salesRate || 0),
      gstPer: Number(newItem.gstRate ?? newItem.taxRate ?? 0),
      unit: itemUnit,
      cut: Number(newItem.cut || 0),
    }, 'itemId');
    setActiveItemId(itemId);

    // Focus next input in row (Desc, Fold, Cut, Pcs, Qty, Rate)
    setTimeout(() => {
      const grid = modalContainerRef.current?.querySelector('.erp-sales-grid');
      const trs = grid?.querySelectorAll('tbody tr');
      const rowTr = trs?.[rIdx];
      if (rowTr) {
        const inputs = Array.from(rowTr.querySelectorAll('input:not([disabled]):not([readonly]), select:not([disabled])'));
        const nextInput = inputs.find(el => !el.hasAttribute('data-erp-combobox-input') && !el.closest('[data-erp-combobox]'));
        if (nextInput) {
          nextInput.focus();
          try { nextInput.select?.(); } catch {}
        }
      }
    }, 120);
  };

  const handleNew = async () => {
    const billNo = await peekBillNo('sales');
    setPurNo('');
    setPurLoaded('');
    setSelectedInvoiceId('');
    setHeader({
      party: '',
      add: '',
      broker: '',
      book: selectedBook || 'SALES BOOK',
      gstin: '',
      city: '',
      haste: '',
      billNo,
      billDate: today(),
      challanNo: '',
      chDate: today(),
      orderNo: '',
      orderDate: today(),
      type: 'INVOICE IN STATE',
      billType: '',
      gstType: 'CGST+SGST'
    });
    setGridItems([blankLine()]);
    setFooter({
      transport: '',
      station: '',
      lrNo: '',
      lrDate: today(),
      baleNo: '',
      freight: 0,
      weight: 0,
      eway: '',
      remarks: '',
      foldLess: 0,
      foldLessSign: '-',
      rdAmt: 0,
      rdAmtSign: '-',
      discountAmt: 0,
      discountSign: '-',
      lessAmt: 0,
      lessSign: '-',
      addAmt: 0,
      addSign: '+',
      dueDays: 0,
      dueDate: today(),
      tcsRate: 0.0,
      roundOff: 0
    });
    setMode('Add');
    setTimeout(() => {
      const bill = modalContainerRef.current?.querySelector('.erp-sales-bill-meta input');
      bill?.focus();
      try { bill?.select(); } catch { /* ignore */ }
    }, 40);
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    if (initialData || readOnly || mode === 'Add' || mode === 'Edit' || selectedInvoiceId) return undefined;
    if (!bookSales.length) return undefined;
    const last = bookSales[bookSales.length - 1];
    loadInvoiceData(last);
    setMode('View');
    return undefined;
  }, [isOpen, bookSales, initialData, readOnly, mode, selectedInvoiceId]);

  const handleNewRef = useRef(handleNew);
  handleNewRef.current = handleNew;

  useEffect(() => {
    if (isOpen && mode === 'View' && !showFindModal) {
      const timer = setTimeout(() => {
        btnNewRef.current?.focus();
      }, 50);
      return () => clearTimeout(timer);
    }
  }, [isOpen, mode, showFindModal]);

  useEffect(() => {
    if (!isOpen || showFindModal) return undefined;
    const onKey = (e) => {
      if (document.querySelector('[data-erp-confirm-dialog]')) return;
      if (e.key === 'F3') {
        e.preventDefault();
        e.stopPropagation();
        handleOpenFindModal();
        return;
      }
      const prevKey = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus' || e.key === 'PageUp';
      const nextKey = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'Equal' || e.key === 'PageDown';
      if ((prevKey || nextKey) && !e.ctrlKey && !e.altKey && mode === 'View' && !readOnly) {
        e.preventDefault();
        e.stopPropagation();
        navigateToAdjacentBill(prevKey ? -1 : 1);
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
      if (mode !== 'View' || readOnly) return;
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
        if (e.target?.closest?.('[data-book-selection-modal], [data-command-palette]')) return;
        if (e.target instanceof HTMLButtonElement || e.target?.closest?.('button')) return;
        const own = modalContainerRef.current?.closest('.erp-bill-window-shell') || modalContainerRef.current;
        const inOwn = own && e.target instanceof Node && own.contains(e.target);
        if (!inOwn && e.target instanceof Element && e.target.closest('[data-erp-dialog], [data-form-enter-nav], .classic-erp-window')) return;
        e.preventDefault();
        e.stopPropagation();
        handleNewRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, showFindModal, mode, readOnly, bookSales, selectedInvoiceId]);

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (saving) return;
    if (!header.billNo) return toast.error('Bill No is required');


    const validLines = gridItems.filter((i) => i.itemId || i.desc || Number(i.mts) || Number(i.pcs) || Number(i.saleRate));
    if (validLines.length === 0) {
      return toast.error('Please add at least one item line');
    }
    for (let i = 0; i < validLines.length; i += 1) {
      const line = validLines[i];
      const n = i + 1;
      if (!line.itemId) return toast.error(`Item Name is required on line ${n}`);
      if (!(Number(line.pcs) > 0 || Number(line.mts) > 0)) return toast.error(`Quantity (Pcs or Mts) is required on line ${n}`);
      if (!(Number(line.saleRate) > 0)) return toast.error(`Rate is required on line ${n}`);
    }
    setSaving(true);

    try {
      const payload = {
        customerId: header.party,
        invoiceNo: header.billNo,
        date: header.billDate,
        bookId: header.book,
        orderNo: header.orderNo,
        orderDate: header.orderDate,
        challanNo: header.challanNo,
        chDate: header.chDate,
        brokerId: header.broker || null,
        haste: header.haste,
        type: header.type,
        jsmType: header.billType || undefined,
        transport: footer.transport,
        station: footer.station,
        lrNo: footer.lrNo,
        lrDate: footer.lrDate,
        baleNo: footer.baleNo,
        freight: footer.freight,
        weight: footer.weight,
        eway: footer.eway,
        remarks: footer.remarks,
        foldLess: footer.foldLess,
        foldLessSign: footer.foldLessSign,
        rdAmt: footer.rdAmt,
        rdAmtSign: footer.rdAmtSign,
        discountAmt: footer.discountAmt,
        discountSign: footer.discountSign,
        lessAmt: footer.lessAmt,
        lessSign: footer.lessSign,
        addAmt: footer.addAmt,
        addSign: footer.addSign,
        dueDays: footer.dueDays,
        dueDate: footer.dueDate,
        tcs: calculations.tcsAmt,
        tcsPer: footer.tcsRate,
        roundOff: footer.roundOff,
        totalAdd: calculations.totalAdd,
        totalLess: calculations.totalLess,
        items: validLines.map(i => ({
          itemId: i.itemId,
          lotId: i.lotId || null,
          lotNo: i.lotNo || '',
          desc: i.desc,
          fold: Number(i.fold || 0),
          cut: Number(i.cut || 0),
          pcs: Number(i.pcs || 0),
          mts: Number(i.mts || 0),
          rate: Number(i.saleRate || i.rate || 0),
          unit: i.unit || 'MTRS',
          mrp: Number(i.mrp || 0),
          rdPer: Number(i.rdPer || 0),
          amount: Number(i.amount || 0),
          foldDeductionAmt: Number(i.foldDeductionAmt || 0),
          foldLessAmt: Number(i.foldLessAmt || 0),
          foldAddAmt: Number(i.foldAddAmt || 0),
          dis1Per: Number(i.dis1Per || 0),
          dis1Amt: Number(i.dis1Amt || 0),
          dis2Per: Number(i.dis2Per || 0),
          dis2Amt: Number(i.dis2Amt || 0),
          addAmt: Number(i.addAmt || 0),
          gstPer: Number(i.gstPer || 0),
          gstAmt: Number(i.gstAmt || 0),
          grossKgs: Number(i.grossKgs || 0),
          tareKgs: Number(i.tareKgs || 0),
          netKgs: Number(i.netKgs || 0),
          baleNo: i.baleNo || '',
          pcsDetails: Array.isArray(i.pcsDetails) ? i.pcsDetails : [],
        })),
        taxableAmount: calculations.taxable,
        gstAmount: calculations.gstAmt,
        netAmount: calculations.net,
        gstType: header.type === 'INVOICE OUT OF STATE' ? 'IGST' : 'CGST+SGST',
        cgst: calculations.cgst,
        sgst: calculations.sgst,
        igst: calculations.igst
      };

      let targetId = selectedInvoiceId || initialData?._id || initialData?.id;
      if (!targetId && header.billNo && header.billNo !== 'AUTO') {
        const existingBill = (sales || []).find((s) => String(s.invoiceNo || '').trim() === String(header.billNo || '').trim());
        if (existingBill) {
          targetId = existingBill._id || existingBill.id;
        }
      }
      const isUpdating = !!targetId || mode === 'Edit';

      const saved = isUpdating && targetId
        ? await updateSale(targetId, payload)
        : await addSale(payload);
      const savedId = saved?._id || saved?.id || targetId;
      if (savedId) setSelectedInvoiceId(savedId);

      // Immediately sync saved LR & transport fields into footer state
      if (saved) {
        setFooter((prev) => ({
          ...prev,
          transport: saved.transport ?? prev.transport,
          station: saved.station ?? prev.station,
          lrNo: saved.lrNo ?? prev.lrNo,
          lrDate: saved.lrDate ? String(saved.lrDate).split('T')[0] : prev.lrDate,
          baleNo: saved.baleNo ?? prev.baleNo,
          freight: saved.freight ?? prev.freight,
          weight: saved.weight ?? prev.weight,
        }));
      }

      setSaveNextActions({
        id: savedId,
        invoiceNo: saved?.invoiceNo || header.billNo,
        offlinePending: !!saved?.offlinePending,
        invoice: saved
      });
      setMode('View');
      fetchSales();
    } catch (err) {
      notifyError(err, 'Failed to save sale bill');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const id = initialData?._id || selectedInvoiceId;
    if (!id) return toast.error('Select an invoice to delete');
    if (!(await erpConfirm({
      title: 'Cancel Invoice',
      message: 'Are you sure you want to delete/cancel this invoice?',
      confirmLabel: 'Delete',
      danger: true,
    }))) return;
      try {
        await deleteSale(id);
        toast.success('Invoice deleted/cancelled!');
        handleNew();
        fetchSales();
      } catch (err) {
        toast.error('Failed to delete: ' + (err.response?.data?.message || err.message));
      }
  };

  const handlePrint = () => {
    const id = selectedInvoiceId || initialData?._id || initialData?.id;
    if (!id) return toast.error('Select or save an invoice first');
    
    const fromStore = (sales || []).find((s) => String(s._id || s.id) === String(id));
    
    // Construct composite live invoice from active form state so newly entered LR details are immediately present in print
    const liveInvoice = {
      ...(fromStore || {}),
      _id: id,
      id,
      invoiceNo: header.billNo || fromStore?.invoiceNo,
      date: header.billDate || fromStore?.date,
      customerId: header.party || fromStore?.customerId,
      customerName: parties.find(p => String(p._id || p.id) === String(header.party))?.name || fromStore?.customerName,
      brokerId: header.broker || fromStore?.brokerId,
      brokerName: parties.find(p => String(p._id || p.id) === String(header.broker))?.name || fromStore?.brokerName,
      haste: header.haste || fromStore?.haste,
      transport: footer.transport || fromStore?.transport,
      station: footer.station || fromStore?.station,
      lrNo: footer.lrNo || fromStore?.lrNo,
      lrDate: footer.lrDate || fromStore?.lrDate,
      baleNo: footer.baleNo || fromStore?.baleNo,
      freight: Number(footer.freight || fromStore?.freight || 0),
      weight: Number(footer.weight || fromStore?.weight || 0),
      eway: footer.eway || fromStore?.eway,
      remarks: footer.remarks || fromStore?.remarks,
      orderNo: header.orderNo || fromStore?.orderNo,
      orderDate: header.orderDate || fromStore?.orderDate,
      challanNo: header.challanNo || fromStore?.challanNo,
      chDate: header.chDate || fromStore?.chDate,
      taxableAmount: calculations.taxable,
      gstAmount: calculations.gstAmt,
      netAmount: calculations.net,
      items: (gridItems.filter(r => r.itemId || r.itemName || r.mts > 0)).map(r => ({
        ...r,
        rate: r.saleRate || r.rate || 0,
      }))
    };
    
    setPrintInvoiceData(liveInvoice);
    setPrintInvoiceId(id);
  };

  const openPdfForSaved = () => {
    if (saveNextActions?.id) {
      setPrintInvoiceData(saveNextActions.invoice || null);
      setPrintInvoiceId(saveNextActions.id);
    }
  };

  const shareSavedWhatsApp = async () => {
    const inv = saveNextActions?.invoice || sales.find((s) => s._id === saveNextActions?.id || s.id === saveNextActions?.id);
    if (!inv) return;
    const party = resolveParty(inv.customerId, parties);
    try {
      const res = await shareInvoiceWhatsApp({ type: 'sale', invoice: inv, party });
      if (res.mode === 'api') notifySuccess(res.message || 'WhatsApp sent');
      else notifySuccess('WhatsApp opened — confirm send on your device');
    } catch (err) {
      openWhatsAppShare(buildWhatsAppMessage({ type: 'sale', invoice: inv, party }), party?.phone || party?.mobile);
      notifyError(err, { fallback: 'Opened WhatsApp on this device' });
    }
  };

  const handleCancel = () => {
    const id = selectedInvoiceId || initialData?._id || initialData?.id;
    if (id) {
      const inv = sales.find(s => s._id === id || s.id === id) || initialData;
      if (inv) loadInvoiceData(inv);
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

  // Sales is billed to Customers only — Suppliers/Job Workers/Employees etc. showing up
  // here was the exact confusion this list is meant to prevent.
  const partyOptions = useMemo(
    () =>
      parties
        .filter(isSalesParty)
        .map((p) => {
          let badge = null;
          const bal = Number(p.outstandingReceivable || 0);
          if (bal > 0) {
            badge = { text: `₹${bal.toFixed(0)} Dr`, tone: 'warn' };
          } else if (Number(p.openingBalance || 0) > 0) {
            badge = { text: `₹${Number(p.openingBalance).toFixed(0)} ${p.openingBalanceType || 'Dr'}`, tone: 'default' };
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

  // Type master list (JSM MST_TYPE) for the bill Type dropdown — read straight from the API so the shared
  // subMasters store (used by the master screens) is not narrowed to one type.
  const globalMasterList = useGlobalMasters();
  const [billTypeOptions, setBillTypeOptions] = useState([]);
  useEffect(() => {
    if (!isOpen) return;
    subMastersApi.list({ type: 'Type' })
      .then((rows) => {
        // the company's own Type master plus the types the admin keeps for every company
        const own = (rows || []).filter((r) => !r.isDeleted).map((r) => String(r.name || '').trim()).filter(Boolean);
        const names = [...new Set([...own, ...globalNames(globalMasterList, 'billType')])];
        setBillTypeOptions(names.sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {});
  }, [isOpen, globalMasterList]);

  // JSM shows the party's running outstanding on the bill: pending bills + on-account, as Debtors Outstanding.
  const [partyOs, setPartyOs] = useState(null);
  useEffect(() => {
    const pid = header.party;
    if (!isOpen || !pid) { setPartyOs(null); return undefined; }
    let alive = true;
    setPartyOs({ partyId: pid, loading: true, amount: 0, bills: 0 });
    reportsApi.outstanding({ type: 'receivable', partyIds: String(pid), status: 'Pending', withUnadjust: true, includeLastYear: true })
      .then((rows) => {
        if (!alive) return;
        const list = Array.isArray(rows) ? rows : [];
        const p = list.find((r) => String(r.partyId) === String(pid)) || list[0];
        setPartyOs({
          partyId: pid,
          loading: false,
          amount: Number(p?.totalOutstanding || 0),
          bills: (p?.invoices || []).filter((i) => !i.unadjusted && Number(i.outstanding || 0) !== 0).length,
        });
      })
      .catch(() => { if (alive) setPartyOs(null); });
    return () => { alive = false; };
  }, [isOpen, header.party]);

  const brokerOptions = useMemo(
    () => {
      const list = (parties || [])
        .filter((p) => p.type === 'Broker' || /broker/i.test(p.type || '') || /broker/i.test(p.group || ''))
        .map((p) => ({
          value: p._id || p.id,
          label: p.name,
          meta: p.mobile || p.phone || '',
        }));
      return [
        { value: '', label: '- None (Direct) -' },
        ...list,
      ];
    },
    [parties]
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
    return [...new Set(all.filter(Boolean))]
      .filter((u) => !['MTRS', 'MTS', 'METER', 'METERS', 'ROLL'].includes(u))
      .map((u) => ({ value: u, label: u }));
  }, [items, gridItems, extraUnits]);

  const handleCreateUnit = (name, idx) => {
    const u = String(name || '').trim().toUpperCase();
    if (!u) return;
    setExtraUnits((prev) => (prev.includes(u) ? prev : [...prev, u]));
    patchLine(idx, { unit: u });
    toast.success(`Unit "${u}" added`);
  };

  const onPartySelect = (val, opt) => {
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
      ...(p?.brokerId ? { broker: p.brokerId } : {}),
      ...(autoType ? { type: autoType } : {}),
    });

    const partyDueDays = Number(p?.dueDays || 0);
    const partyTransport = p?.transport || '';
    const partyStation = p?.station || p?.city || '';
    if (partyDueDays > 0 || partyTransport || partyStation) {
      setFooter((prev) => {
        const dDate = new Date(header.billDate || Date.now());
        if (partyDueDays > 0) dDate.setDate(dDate.getDate() + partyDueDays);
        return {
          ...prev,
          dueDays: partyDueDays || prev.dueDays,
          dueDate: partyDueDays > 0 ? dDate.toISOString().split('T')[0] : prev.dueDate,
          transport: partyTransport || prev.transport,
          station: partyStation || prev.station,
        };
      });
    }
  };

  // When party + company states are known, IN/OUT is GSTIN-derived (matches backend).
  const supplyTypeLocked = useMemo(() => {
    const p = parties.find((x) => (x._id || x.id) === header.party);
    return !!resolveInvoiceSupplyType({
      partyGstin: p?.gstin || header.gstin,
      partyStateCode: p?.stateCode || p?.state,
      companyGstin: companySettings?.gstin || companySettings?.GSTIN,
      companyStateCode: companySettings?.stateCode || companySettings?.state,
    });
  }, [header.party, header.gstin, parties, companySettings]);

  const openPcsBreakdown = (idx) => {
    // Infer current calcType from the line's unit
    const unit = String(gridItems[idx]?.unit || '').toUpperCase();
    let ct = 'Mts';
    if (['PCS', 'PC', 'NOS', 'NO'].includes(unit)) ct = 'Pcs';
    else if (unit === 'KGS' || unit === 'KG') ct = 'Kgs';
    else if (unit === 'MTRS' || unit === 'MTS' || unit === 'NETQTY' || unit === 'QTY') ct = 'Mts';
    // Use stored calcType if available
    ct = gridItems[idx]?._calcType || ct;
    setPcsBreakdown({ open: true, lineIdx: idx, calcType: ct });
  };

  /**
   * Called when PcsBreakdownModal hits OK.
   * @param {Array} details - breakdown rows
   * @param {string} calcType - 'Pcs' | 'Mts' | 'Kgs'
   *
   * Logic:
   *   calcType === 'Pcs'  → unit = 'PCS',  qty driver = totalPcs
   *   calcType === 'Mts'  → unit = 'MTRS', qty driver = totalNetQty (mts)
   *   calcType === 'Kgs'  → unit = 'KGS',  qty driver = totalNetQty (kgs)
   *
   *   Amount only calculates when row.unit matches lineQty logic → 0 for mismatched.
   */
  const handlePcsBreakdownSave = (details, calcType = 'Mts') => {
    const idx = pcsBreakdown.lineIdx;
    if (idx < 0) return;
    const { pcs, netQty } = sumPcsDetails(details);

    // Determine unit and mts based on calcType
    let newUnit = gridItems[idx]?.unit || 'MTRS';
    let newMts = gridItems[idx]?.mts || 0;
    let newPcs = pcs > 0 ? pcs : (gridItems[idx]?.pcs || 0);

    if (calcType === 'Pcs') {
      // Amount = NetQty × Rate (NetQty = total pieces)
      // PCS field = totalNetQty (210), MTS = 0
      newUnit = 'PCS';
      newPcs = netQty > 0 ? netQty : pcs;  // 210 pieces in PCS field
      newMts = 0;                            // meter nahi hoga
    } else if (calcType === 'Kgs') {
      // Amount = NetQty (kgs) × Rate
      newUnit = 'KGS';
      newPcs = pcs > 0 ? pcs : (gridItems[idx]?.pcs || 0);  // bundle count
      newMts = netQty > 0 ? netQty : (gridItems[idx]?.mts || 0);  // kgs as mts
    } else {
      // Mts — Amount = NetQty (mts) × Rate
      newUnit = 'MTRS';
      newPcs = pcs > 0 ? pcs : (gridItems[idx]?.pcs || 0);  // bundle count
      newMts = netQty > 0 ? netQty : (gridItems[idx]?.mts || 0);  // total meters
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

    // Focus next field in line item (Qty/Mts or Rate) so user continues smoothly
    setTimeout(() => {
      const grid = modalContainerRef.current?.querySelector('.erp-sales-grid');
      const trs = grid?.querySelectorAll('tbody tr');
      const targetRow = trs?.[idx];
      const nextInput = targetRow?.querySelector('.col-qty input') || targetRow?.querySelector('.col-amt input');
      nextInput?.focus();
      try { nextInput?.select?.(); } catch {}
    }, 60);
  };

  const focusRowItem = (rowIndex, attempt = 0) => {
    const grid = modalContainerRef.current?.querySelector('.erp-sales-grid');
    const trs = grid?.querySelectorAll('tbody tr');
    const targetRow = trs?.[rowIndex];
    if (!targetRow) {
      if (attempt < 15) {
        setTimeout(() => focusRowItem(rowIndex, attempt + 1), 35);
      }
      return;
    }
    const input = targetRow?.querySelector('[data-line-start]')
      || targetRow?.querySelector('[data-erp-combobox-input], input:not([disabled]):not([readonly])');
    if (grid) grid.scrollLeft = 0;
    input?.focus();
    try { input?.select?.(); } catch { /* ignore */ }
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

  const onGridItemSelect = (val, idx) => {
    if (!val) return;
    const item = items.find((i) => (i._id || i.id) === val);
    const gstPer = Number(item?.gstRate ?? gridItems[idx].gstPer ?? 0);
    const unit = String(item?.unit || gridItems[idx].unit || 'MTRS').toUpperCase();
    const cut = Number(item?.cut ?? gridItems[idx].cut ?? 0);
    const matchedLot = (inventoryLots || []).find((lot) => {
      const lotItemId = lot.itemId?._id || lot.itemId || lot.item_id || '';
      if (String(lotItemId) !== String(val)) return false;
      const status = String(lot.status || 'Available').toLowerCase();
      return status !== 'closed' && status !== 'exhausted' && (Number(lot.remainingMtrs ?? lot.mts ?? lot.qty ?? 0) > 0 || Number(lot.remainingPcs ?? lot.pcs ?? 0) > 0);
    });
    patchLine(idx, {
      itemId: val,
      itemName: item?.itemName || item?.name || '',
      saleRate: item?.salesRate || gridItems[idx].saleRate || 0,
      gstPer,
      unit,
      cut,
      lotId: matchedLot?._id || gridItems[idx].lotId || null,
      lotNo: matchedLot?.lotNo || gridItems[idx].lotNo || '',
    }, 'itemId');
    setActiveItemId(val);
  };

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
      <div className="classic-erp-window erp-density erp-sales-bill-compact flex flex-col flex-1 min-h-0 overflow-hidden !max-h-none !h-auto" data-enter-skip={mode === 'View' ? 'true' : undefined} data-erp-bill data-erp-mode={mode}>
        <ErpBusyOverlay show={bootLoading} message="Loading sales bill…" />
        <ErpBusyOverlay show={!bootLoading && saving} message="Saving invoice…" />
        {/* Title Bar */}
        <div className="classic-erp-header shrink-0">
          <span className="erp-window-title truncate flex items-center gap-1.5">
            Sales Invoice [ {header.book} ]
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
          <span className="text-xs font-mono opacity-90 hidden md:inline erp-window-meta">
            T.Sales: <strong>{yearSalesTotal.toFixed(2)}</strong>
            &nbsp;&nbsp;|
            &nbsp;&nbsp;{new Date().toLocaleDateString('en-IN', { weekday: 'long' })}
          </span>
          <ErpWindowControls
            isMaximized={win.isMaximized}
            onMinimize={win.minimize}
            onToggleMax={win.toggleMax}
            onClose={onClose}
          />
        </div>

        {/* Form Body — scrolls inside; action bar stays fixed below */}
        <div ref={modalContainerRef} className="classic-erp-body flex-1 min-h-0 overflow-hidden erp-bill-layout">
          
          {mode === 'View' && (
            <div className="classic-erp-frame flex gap-2 items-center shrink-0">
              <span className="classic-erp-label blue-label font-bold">Find Invoice:</span>
              <button
                type="button"
                className="px-2.5 py-0.5 text-xs font-bold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded cursor-pointer border border-slate-400 transition-colors shrink-0"
                onClick={() => navigateToAdjacentBill(-1)}
                title="Previous Bill (- or PageUp)"
              >
                ◀ Prev (-)
              </button>
              <select className="classic-erp-input flex-1" value={selectedInvoiceId} onChange={handleSelectInvoice}>
                <option value="">- Select Invoice to View/Edit ({bookSales.length} bills) -</option>
                {bookSales.map(s => (
                  <option key={s._id || s.id} value={s._id || s.id}>Invoice #{s.invoiceNo} - {s.customerId?.name || 'Party'} (₹{Number(s.netAmount || 0).toFixed(2)})</option>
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

          {/* Header: Party (left, wider) | Bill+Challan/Order (right, compact) */}
          <div className="classic-erp-frame classic-erp-header-split erp-sales-top shrink-0">
            <div className="classic-erp-stack classic-erp-header-bill">
              <div className="classic-erp-meta-grid erp-sales-bill-meta">
                <div className="classic-erp-field">
                  <span className="classic-erp-label red-label">Bill No *:</span>
                  <input
                    type="text"
                    className="classic-erp-input"
                    value={header.billNo}
                    data-enter-required="true"
                    data-enter-required-message="Bill No is required"
                    onChange={e => setHeader({ ...header, billNo: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !locked && !String(header.billNo || '').trim()) {
                        e.preventDefault();
                        e.stopPropagation();
                        toast.warning('Bill No is required');
                      }
                    }}
                    disabled={locked}
                    autoFocus={!locked}
                  />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Date:</span>
                  <input
                    type="date"
                    className="classic-erp-input"
                    value={header.billDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setHeader((prev) => ({
                        ...prev,
                        billDate: val,
                        chDate: val,
                        orderDate: val,
                      }));
                      setFooter((prev) => {
                        const days = parseInt(prev.dueDays || 0, 10);
                        const d = new Date(val || Date.now());
                        if (!isNaN(days) && days > 0) d.setDate(d.getDate() + days);
                        return {
                          ...prev,
                          lrDate: val,
                          dueDate: !isNaN(days) && days > 0 ? d.toISOString().split('T')[0] : prev.dueDate,
                        };
                      });
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        const val = e.target.value || header.billDate;
                        setHeader((prev) => ({
                          ...prev,
                          billDate: val,
                          chDate: val,
                          orderDate: val,
                        }));
                        setFooter((prev) => ({
                          ...prev,
                          lrDate: val,
                        }));
                      }
                    }}
                    disabled={locked}
                  />
                </div>
              </div>

              <div className="classic-erp-meta-grid erp-sales-ref-meta">
                {showChallan ? (
                  <>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Challan:</span>
                      <input type="text" className="classic-erp-input" value={header.challanNo} onChange={e => setHeader({ ...header, challanNo: e.target.value })} disabled={locked} />
                    </div>
                    <div className="classic-erp-field">
                      <span className="classic-erp-label">Ch Date:</span>
                      <input type="date" className="classic-erp-input" value={header.chDate} onChange={e => setHeader({ ...header, chDate: e.target.value })} disabled={locked} />
                    </div>
                  </>
                ) : null}
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Order No:</span>
                  <input type="text" className="classic-erp-input" value={header.orderNo} onChange={e => setHeader({ ...header, orderNo: e.target.value })} disabled={locked} placeholder="Order Ref" />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Ord Date:</span>
                  <input type="date" className="classic-erp-input" value={header.orderDate} onChange={e => setHeader({ ...header, orderDate: e.target.value })} disabled={locked} />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Due Days:</span>
                  <input
                    type="number"
                    className="classic-erp-input text-right font-bold"
                    value={footer.dueDays || 0}
                    onChange={e => {
                      const days = Math.max(0, parseInt(e.target.value, 10) || 0);
                      const d = new Date(header.billDate || Date.now());
                      d.setDate(d.getDate() + days);
                      setFooter(f => ({ ...f, dueDays: days, dueDate: d.toISOString().split('T')[0] }));
                    }}
                    disabled={locked}
                    placeholder="0"
                  />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Pur. No:</span>
                  <input
                    type="text"
                    className="classic-erp-input"
                    data-sale-purchase-no
                    data-enter-own={purNoPending ? 'true' : undefined}
                    value={purNo}
                    onChange={(e) => { setPurNo(e.target.value); setPurLoaded(''); }}
                    onKeyDown={(e) => {
                      if ((e.key !== 'Enter' && e.key !== 'Tab') || e.shiftKey || e.ctrlKey || e.altKey || !purNoPending) return;
                      e.preventDefault();
                      e.stopPropagation();
                      lookupPurchase();
                    }}
                    disabled={locked || mode !== 'Add'}
                    placeholder="SrNo / Supp. Bill"
                    title="Purchase SrNo or supplier bill no, then Enter: its items fill this bill"
                  />
                </div>
              </div>
            </div>

            <div className="classic-erp-stack classic-erp-header-party">
              <div className="classic-erp-field classic-erp-field--lg">
                <span className="classic-erp-label">Party:</span>
                <div className="classic-erp-control" style={{display:'flex',alignItems:'center',gap:4}}>
                  <ERPCombobox
                    value={header.party}
                    onChange={onPartySelect}
                    options={partyOptions}
                    placeholder="Search party / customer…"
                    disabled={locked}
                    recentKey="sales-party"
                    onCreateNew={!locked ? (q) => handleCreateAccount(q) : undefined}
                    createLabel="Party"
                    inputClassName="border-0 flex-1"
                  />
                  {!locked && (
                    <button type="button" title="Add new party" onClick={() => handleCreateAccount('')}
                      style={{flexShrink:0,display:'inline-flex',alignItems:'center',gap:2,padding:'2px 6px',fontSize:10,fontWeight:700,color:'#fff',background:'#16a34a',border:'none',borderRadius:3,cursor:'pointer',whiteSpace:'nowrap'}}>
                      <Plus size={10}/> Add
                    </button>
                  )}
                </div>
              </div>
              {header.party && partyOs && String(partyOs.partyId) === String(header.party) && (
                <div className="classic-erp-field" data-party-os title="Pending bills of this party (same figures as Debtors Outstanding)">
                  <span className="classic-erp-label">O/S:</span>
                  <span className="classic-erp-input" style={{ fontWeight: 700, color: partyOs.amount > 0 ? '#b91c1c' : '#166534', background: '#fffbe6' }}>
                    {partyOs.loading ? 'Loading…' : `₹${Number(partyOs.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${partyOs.amount < 0 ? 'Cr' : 'Dr'} · ${partyOs.bills} bill${partyOs.bills === 1 ? '' : 's'}`}
                  </span>
                </div>
              )}
              <div className="classic-erp-meta-grid erp-sales-party-meta">
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Gstin:</span>
                  <input type="text" className="classic-erp-input" value={header.gstin} readOnly />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label red-label">City *:</span>
                  <input type="text" className="classic-erp-input" value={header.city} onChange={e => setHeader({ ...header, city: e.target.value })} disabled={locked} />
                </div>
              </div>

              <div className="classic-erp-meta-grid--3 erp-sales-broker-row">
                {showBroker ? (
                  <div className="classic-erp-field">
                    <span className="classic-erp-label">Broker:</span>
                    <div style={{display:'flex',alignItems:'center',gap:4,minWidth:0}}>
                      <ERPCombobox
                        value={header.broker}
                        onChange={(val) => setHeader({ ...header, broker: val })}
                        options={brokerOptions}
                        placeholder="Search broker / None…"
                        disabled={locked}
                        allowClear
                        recentKey="sales-broker"
                        onCreateNew={!locked ? (q) => handleCreateBroker(q) : undefined}
                        createLabel="Broker"
                      />
                      {!locked && (
                        <button type="button" title="Add new broker" onClick={() => handleCreateBroker('')}
                          style={{flexShrink:0,display:'inline-flex',alignItems:'center',gap:2,padding:'2px 6px',fontSize:10,fontWeight:700,color:'#fff',background:'#16a34a',border:'none',borderRadius:3,cursor:'pointer',whiteSpace:'nowrap'}}>
                          <Plus size={10}/> Add
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div />
                )}
                {billFields.header('haste') ? (
                  <div className="classic-erp-field">
                    <span className="classic-erp-label">Haste:</span>
                    <input type="text" className="classic-erp-input" value={header.haste} onChange={e => setHeader({ ...header, haste: e.target.value })} disabled={locked} />
                  </div>
                ) : (
                  <div />
                )}
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Type:</span>
                  {/* Every type of the Type master (JSM MST_TYPE). The tax side (CGST+SGST vs IGST) still follows
                      the party/company state when that is known; otherwise the type name decides it. */}
                  <select
                    className="classic-erp-select"
                    value={header.billType || ''}
                    onChange={(e) => {
                      const billType = e.target.value;
                      const out = billType ? /OUT OF STATE|EXPORT/i.test(billType) : header.type === 'INVOICE OUT OF STATE';
                      setHeader({ ...header, billType, type: supplyTypeLocked ? header.type : (out ? 'INVOICE OUT OF STATE' : 'INVOICE IN STATE') });
                    }}
                    disabled={locked}
                    title={supplyTypeLocked ? `Tax: ${header.type} (auto from party vs company GSTIN/state)` : undefined}
                  >
                    <option value="">{header.type === 'INVOICE OUT OF STATE' ? 'INVOICE (OUT OF STATE)' : 'INVOICE (IN STATE)'}</option>
                    {billTypeOptions.filter((t) => t !== (header.type === 'INVOICE OUT OF STATE' ? 'INVOICE (OUT OF STATE)' : 'INVOICE (IN STATE)')).map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Item Grid Table */}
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
                      onClick={resetSalesCols}
                      className="text-[9px] text-blue-600 hover:underline cursor-pointer"
                    >
                      Reset
                    </button>
                  </div>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.desc} onChange={() => toggleSalesCol('desc')} />
                    <span>Description (Desc)</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.fold} onChange={() => toggleSalesCol('fold')} />
                    <span>Fold Less/Add</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.cut} onChange={() => toggleSalesCol('cut')} />
                    <span>Cut</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.dis1} onChange={() => toggleSalesCol('dis1')} />
                    <span>Discount 1 (%, Amt)</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.dis2} onChange={() => toggleSalesCol('dis2')} />
                    <span>Discount 2 (%, Amt)</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.addAmt} onChange={() => toggleSalesCol('addAmt')} />
                    <span>Add Amount</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.weight} onChange={() => toggleSalesCol('weight')} />
                    <span>Weight (Gross / Tare / Net Kgs)</span>
                  </label>
                  <label className="flex items-center gap-1.5 py-0.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700 px-1 rounded">
                    <input type="checkbox" checked={salesCols.bale} onChange={() => toggleSalesCol('bale')} />
                    <span>Bale No</span>
                  </label>
                </div>
              )}
            </div>
          </div>
          <div className="classic-erp-table-container erp-grid-panel erp-sales-grid">
            <table className="classic-erp-table" data-line-grid>
              <thead>
                <tr>
                  <th className="col-sr text-center font-bold">SrNo</th>
                  <th className="col-item">Item Name *</th>
                  {salesCols.desc && <th className="col-desc">Desc *</th>}
                  {salesCols.fold && <th className="col-num text-center">Fold</th>}
                  {salesCols.cut && <th className="col-num text-center">Cut</th>}
                  {salesCols.weight && (
                    <>
                      <th className="col-num text-center" title="Gross Weight (Kgs)">Gross</th>
                      <th className="col-num text-center" title="Tare / Less Weight (Kgs)">Tare</th>
                      <th className="col-num text-center font-bold" title="Net Weight (Kgs)">Net Kgs</th>
                    </>
                  )}
                  {salesCols.bale && <th className="col-num text-center" title="Bale / Package No">Bale No</th>}
                  <th className="col-num text-center">Pcs *</th>
                  <th className="col-qty text-center" title="Meters (Auto = Cut × Pcs or manual entry)">Mts *</th>
                  <th className="col-qty text-right">Rate *</th>
                  <th className="col-unit text-center">Per/Unit</th>
                  <th className="col-amt text-right">Amount</th>
                  {salesCols.dis1 && (
                    <>
                      <th className="col-pct text-center">DIS1%</th>
                      <th className="col-amt text-right">DISAMT</th>
                    </>
                  )}
                  {salesCols.dis2 && (
                    <>
                      <th className="col-pct text-center">DIS2%</th>
                      <th className="col-amt text-right">DISAMT.</th>
                    </>
                  )}
                  {salesCols.addAmt && <th className="col-amt text-right">AddAmt</th>}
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
                      tabIndex={0}
                      data-line-start
                      title="Sr No — Enter moves to the next field. Delete removes this line"
                      onKeyDown={(e) => {
                        if (e.key === 'Delete') {
                          e.preventDefault();
                          deleteRow(idx);
                        }
                      }}
                    >
                      {idx + 1}
                    </td>
                    <td className="col-item" style={{position:'relative'}}>
                      <div style={{display:'flex',alignItems:'center',gap:2,minWidth:0}}>
                        <ERPCombobox
                          value={row.itemId}
                          onChange={(val) => onGridItemSelect(val, idx)}
                          options={itemOptions}
                          placeholder="Search item…"
                          disabled={locked}
                          recentKey="sales-item"
                          mustFill
                          onCreateNew={!locked ? (q) => handleCreateItem(q, idx) : undefined}
                          createLabel="Item"
                          inputClassName="border-0"
                        />
                        {!locked && (
                          <button type="button" title="Add new item" onClick={() => handleCreateItem('', idx)}
                            style={{flexShrink:0,display:'inline-flex',alignItems:'center',padding:'2px 5px',fontSize:10,fontWeight:700,color:'#16a34a',background:'transparent',border:'1px solid #16a34a',borderRadius:4,cursor:'pointer',whiteSpace:'nowrap'}}>
                            <Plus size={10}/>
                          </button>
                        )}
                      </div>
                    </td>
                    {salesCols.desc && (
                      <td className="col-desc">
                        <input type="text" className="classic-erp-input w-full border-0" value={row.desc} onChange={e => {
                          patchLine(idx, { desc: e.target.value });
                        }} disabled={locked} />
                      </td>
                    )}
                    {salesCols.fold && (
                      <td className="col-num">
                        <input type="number" className="classic-erp-input w-full text-center border-0" value={row.fold || ''} onChange={e => {
                          patchLine(idx, { fold: Number(e.target.value) });
                        }} disabled={locked} />
                        {String(row.unit || '').toUpperCase() !== 'NETQTY' && (row.foldLessAmt || 0) > 0 && (
                          <span
                            className="block text-center font-mono leading-none"
                            style={{ fontSize: 9, color: '#c2410c', paddingTop: 1 }}
                            title={`Fold Less: ${(row.foldLessAmt || 0).toFixed(2)} deducted from Taxable`}
                          >
                            less {(row.foldLessAmt || 0).toFixed(2)}
                          </span>
                        )}
                        {String(row.unit || '').toUpperCase() !== 'NETQTY' && (row.foldAddAmt || 0) > 0 && (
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
                    {salesCols.cut && (
                      <td className="col-num">
                        <input
                          type="number"
                          className="classic-erp-input w-full text-center border-0"
                          value={row.cut || ''}
                          onChange={e => patchLine(idx, { cut: Number(e.target.value) || 0, _mtsManual: false }, 'cut')}
                          disabled={locked}
                          placeholder="0"
                        />
                      </td>
                    )}
                    {salesCols.weight && (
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
                    {salesCols.bale && (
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
                      <input
                        type="number"
                        className="classic-erp-input w-full text-center border-0"
                        value={row.mts > 0 ? row.mts : ''}
                        onChange={e => patchLine(idx, { mts: Number(e.target.value) || 0, _mtsManual: true, _amountManual: false }, 'mts')}
                        disabled={locked}
                        min="0"
                        step="0.001"
                        placeholder="0.000"
                        title="Auto = Cut × Pcs. Type to override."
                      />
                    </td>
                    <td className="col-qty">
                      <input
                        type="number"
                        className="classic-erp-input w-full text-right border-0"
                        value={row.saleRate > 0 ? row.saleRate : ''}
                        onChange={e => patchLine(idx, { saleRate: Number(e.target.value) || 0, _amountManual: false })}
                        disabled={locked}
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                      />
                    </td>
                    <td className="col-unit">
                      <ERPCombobox
                        value={row.unit || 'MTRS'}
                        onChange={(val) => patchLine(idx, { unit: String(val || 'MTRS').toUpperCase(), _amountManual: false })}
                        options={unitOptions}
                        placeholder="Unit…"
                        disabled={locked}
                        openOnEnter
                        onCreateNew={!locked ? (q) => handleCreateUnit(q, idx) : undefined}
                        createLabel="Unit"
                        emptyMessage="No unit — type & Create"
                        inputClassName="border-0 text-center"
                      />
                    </td>
                    <td className="col-amt">
                      <input
                        type="number"
                        step="0.01"
                        className="classic-erp-input w-full text-right border-0 font-mono font-bold bg-yellow-50"
                        value={row.amount > 0 ? row.amount : ''}
                        onChange={e => patchLine(idx, { amount: Number(e.target.value) || 0, _amountManual: true })}
                        disabled={locked}
                        placeholder="auto"
                        title={String(row.unit || '').toUpperCase() === 'NETQTY' && row.foldDeductionAmt > 0
                          ? `Gross: ${(row.amount + row.foldDeductionAmt).toFixed(2)} − Fold(${100 - (row.fold || 0)}%): ${row.foldDeductionAmt.toFixed(2)} = Net: ${row.amount.toFixed(2)}`
                          : 'Auto = Mts × Rate. Type to override.'}
                      />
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
                    {salesCols.dis1 && (
                      <>
                        <td className="col-pct">
                          <input type="number" step="0.01" className="classic-erp-input w-full text-center border-0" value={row.dis1Per || ''} onChange={e => patchLine(idx, { dis1Per: Number(e.target.value) || 0, _dis1Manual: false })} disabled={locked} placeholder="%" />
                        </td>
                        <td className="col-amt">
                          <input type="number" step="0.01" className="classic-erp-input w-full text-right border-0 font-mono text-red-700 font-bold" value={row.dis1Amt || ''} onChange={e => patchLine(idx, { dis1Amt: Number(e.target.value) || 0, _dis1Manual: true })} disabled={locked} />
                        </td>
                      </>
                    )}
                    {salesCols.dis2 && (
                      <>
                        <td className="col-pct">
                          <input type="number" step="0.01" className="classic-erp-input w-full text-center border-0" value={row.dis2Per || ''} onChange={e => patchLine(idx, { dis2Per: Number(e.target.value) || 0, _dis2Manual: false })} disabled={locked} placeholder="%" />
                        </td>
                        <td className="col-amt">
                          <input type="number" step="0.01" className="classic-erp-input w-full text-right border-0 font-mono text-red-700 font-bold" value={row.dis2Amt || ''} onChange={e => patchLine(idx, { dis2Amt: Number(e.target.value) || 0, _dis2Manual: true })} disabled={locked} />
                        </td>
                      </>
                    )}
                    {salesCols.addAmt && (
                      <td className="col-amt">
                        <input type="number" step="0.01" className="classic-erp-input w-full text-right border-0" value={row.addAmt || ''} onChange={e => patchLine(idx, { addAmt: Number(e.target.value) || 0 })} disabled={locked} />
                      </td>
                    )}
                    <td className="col-pct">
                      <input type="number" step="0.01" className="classic-erp-input w-full text-center border-0" value={row.gstPer || ''} onChange={e => {
                        patchLine(idx, { gstPer: Number(e.target.value) });
                      }} onFocus={(e) => e.target.scrollIntoView({ inline: 'nearest', block: 'nearest' })} disabled={locked} />
                    </td>
                    <td className="col-amt">
                      <input
                        type="number"
                        step="0.01"
                        data-enter-action="true"
                        className="classic-erp-input w-full text-right border-0 font-mono font-bold text-blue-800"
                        value={row.gstAmt || ''}
                        onChange={e => {
                          patchLine(idx, { gstAmt: Number(e.target.value) });
                        }}
                        onFocus={(e) => e.target.scrollIntoView({ inline: 'nearest', block: 'nearest' })}
                        disabled={locked}
                        title="Enter adds the next item line"
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || locked) return;
                          e.preventDefault();
                          e.stopPropagation();
                          if (e.shiftKey) {
                            focusPrevField(e.currentTarget);
                            return;
                          }
                          if (idx !== gridItems.length - 1) {
                            focusRowItem(idx + 1);
                            return;
                          }
                          setGridItems((rows) => [...rows, blankLine()]);
                          setTimeout(() => focusRowItem(idx + 1), 40);
                        }}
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

          <div className="erp-sales-totalbar">
            <span className="text-[10px] font-semibold opacity-80">Enter on GST Amt adds next line</span>
            <div className="text-xs font-bold text-black font-mono flex gap-3 flex-wrap items-center">
              {currentItemInfo?.hsn && (
                <span className="text-slate-600">HSN: <span className="text-blue-800">{currentItemInfo.hsn || currentItemInfo.hsnCode}</span></span>
              )}
              <span>TOTAL Pcs: <span className="text-blue-800">{gridItems.reduce((a, b) => a + (Number(b.pcs) || 0), 0)}</span></span>
              <span>/ Qty: <span className="text-blue-800">{gridItems.reduce((a, b) => a + (Number(b.mts) || 0), 0).toFixed(0)}</span></span>
              <span>/ NetQty: <span className="text-blue-800">{Math.max(0, gridItems.reduce((a, b) => a + (Number(b.mts) || 0), 0) - (footer.foldLess && Number(footer.foldLess) > 0 ? (Number(footer.foldLess) / (gridItems.find(i => i.saleRate > 0)?.saleRate || 60)) : 0)).toFixed(0)}</span></span>
              <span>/ Kgs: <span className="text-blue-800">{gridItems.reduce((a, b) => {
                const subKgs = Array.isArray(b.pcsDetails) ? b.pcsDetails.reduce((s, r) => s + (Number(r.netQty || r.kgs) || 0), 0) : 0;
                return a + (subKgs > 0 ? subKgs : (Number(b.mts) || 0));
              }, 0).toFixed(0)}/U:QTY</span></span>
            </div>
          </div>

          {/* Stock bar + Lot history — single panel, no gap line between them */}
          {(currentItemInfo || lotHistory.length > 0) && (
            <div className="classic-erp-table-container erp-sales-history-panel shrink-0">
              {currentItemInfo && (
                <div
                  className="erp-sales-stockbar flex gap-3 items-center text-[10px] font-bold px-2 py-0.5"
                  style={{ background: 'var(--accent-light, #fef3c7)' }}
                >
                  <span style={{ color: 'var(--accent, #b45309)' }}>Stock:</span>
                  <span>Pcs: <span className="text-blue-800">{currentItemStock.pcs}</span></span>
                  <span>Mts: <span className="text-blue-800">{currentItemStock.mts}</span></span>
                  <span>Lots: <span className="text-blue-800">{currentItemStock.lots}</span></span>
                  <span className="ml-auto">HSN: <span className="text-blue-800 font-mono">{currentItemInfo.hsn || currentItemInfo.hsnCode || '-'}</span></span>
                </div>
              )}
              {lotHistory.length > 0 && (
                <table className="classic-erp-table erp-sales-history-table">
                  <thead>
                    <tr>
                      <th>BillNo</th>
                      <th>BillDt</th>
                      <th className="w-12 text-center">Cut</th>
                      <th className="w-12 text-center">Pcs</th>
                      <th className="w-16 text-center">Qty</th>
                      <th className="w-16 text-right">Rate</th>
                      <th className="w-16 text-right">Mrp</th>
                      <th className="w-20 text-right">Amount</th>
                      <th className="w-12 text-center">Fold</th>
                      <th className="w-12 text-center">RD%</th>
                      <th className="w-14 text-center">Dis1%</th>
                      <th className="w-14 text-center">Dis2%</th>
                      <th className="w-18 text-right">Disc1</th>
                      <th className="w-18 text-right">Disc2</th>
                      <th>Party</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lotHistory.map((row, i) => (
                      <tr key={i}>
                        <td className="font-bold">{row.billNo}</td>
                        <td>{row.billDt ? row.billDt.split('T')[0] : ''}</td>
                        <td className="text-center">{row.cut}</td>
                        <td className="text-center">{row.pcs}</td>
                        <td className="text-center">{parseFloat(row.qty || 0).toFixed(2)}</td>
                        <td className="text-right font-mono">{parseFloat(row.rate || 0).toFixed(2)}</td>
                        <td className="text-right font-mono">{parseFloat(row.mrp || 0).toFixed(2)}</td>
                        <td className="text-right font-mono">{parseFloat(row.amount || 0).toFixed(2)}</td>
                        <td className="text-center">{row.fold}</td>
                        <td className="text-center">{row.rdPer}</td>
                        <td className="text-center">{row.dis1Per}</td>
                        <td className="text-center">{row.dis2Per}</td>
                        <td className="text-right font-mono">{parseFloat(row.dis1Amt || 0).toFixed(2)}</td>
                        <td className="text-right font-mono">{parseFloat(row.dis2Amt || 0).toFixed(2)}</td>
                        <td>{row.party}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

        </div>

          {/* Footer sits under the grid so the action bar cannot cover totals */}
          <div className="grid grid-cols-12 gap-1 erp-sales-footer shrink-0" data-enter-footer>
            
            {/* Left Adjustments Column */}
            <div className="col-span-4 classic-erp-frame classic-erp-stack erp-sales-footer-left">
              {[
                { label: 'FOLD LESS', key: 'foldLess', signKey: 'foldLessSign' },
                { label: 'RD AMT', key: 'rdAmt', signKey: 'rdAmtSign' },
                { label: 'DISCOUNT', key: 'discountAmt', signKey: 'discountSign' },
                { label: 'LESS', key: 'lessAmt', signKey: 'lessSign' },
                { label: 'ADD', key: 'addAmt', signKey: 'addSign' }
              ].filter((adj) => billFields.footer(adj.key)).map(adj => (
                <div key={adj.key} className="classic-erp-adj-row">
                  <span className="classic-erp-label">{adj.label}:</span>
                  <select
                    className="classic-erp-select text-center font-bold"
                    value={footer[adj.signKey]}
                    onChange={e => setFooter({ ...footer, [adj.signKey]: e.target.value })}
                    disabled={locked}
                  >
                    <option value="-">-</option>
                    <option value="+">+</option>
                  </select>
                  <input
                    type="number"
                    className="classic-erp-input text-right"
                    value={footer[adj.key] || ''}
                    onChange={e => setFooter({ ...footer, [adj.key]: Number(e.target.value) })}
                    disabled={locked}
                  />
                </div>
              ))}
              
              <div className="classic-erp-meta-grid pt-2 border-t border-[var(--border)]">
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Due Days:</span>
                  <input type="number" className="classic-erp-input text-center" value={footer.dueDays} onChange={e => setFooter({ ...footer, dueDays: Number(e.target.value) })} disabled={locked} />
                </div>
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Due Date:</span>
                  <input type="date" className="classic-erp-input" value={footer.dueDate} readOnly />
                </div>
              </div>
            </div>

            {/* Middle Transport Details Column */}
            {(billFields.footer('transport') || billFields.footer('lrNo') || billFields.footer('bale')) && (
            <div className="col-span-4 classic-erp-frame classic-erp-stack erp-sales-footer-transport">
              <span className="classic-erp-frame-title">Transport Details</span>
              
              {billFields.footer('transport') && (
              <div className="classic-erp-field classic-erp-field--lg">
                <span className="classic-erp-label">Transport:</span>
                <input type="text" className="classic-erp-input" value={footer.transport} onChange={e => setFooter({ ...footer, transport: e.target.value })} disabled={locked} />
              </div>
              )}
              <div className="classic-erp-field classic-erp-field--lg">
                <span className="classic-erp-label">City:</span>
                <input type="text" className="classic-erp-input" value={footer.station} onChange={e => setFooter({ ...footer, station: e.target.value })} disabled={locked} />
              </div>
              <div className="classic-erp-field classic-erp-field--lg">
                <span className="classic-erp-label">Remark:</span>
                <input type="text" className="classic-erp-input" value={footer.remarks} onChange={e => setFooter({ ...footer, remarks: e.target.value })} disabled={locked} />
              </div>
              <div className="classic-erp-meta-grid">
                {billFields.footer('lrNo') && (
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Lr No:</span>
                  <input type="text" className="classic-erp-input" value={footer.lrNo} onChange={e => setFooter({ ...footer, lrNo: e.target.value })} disabled={locked} />
                </div>
                )}
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Lr Dt:</span>
                  <input type="date" className="classic-erp-input" value={footer.lrDate} onChange={e => setFooter({ ...footer, lrDate: e.target.value })} disabled={locked} />
                </div>
                {billFields.footer('bale') && (
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Bale:</span>
                  <input type="text" className="classic-erp-input" value={footer.baleNo} onChange={e => setFooter({ ...footer, baleNo: e.target.value })} disabled={locked} />
                </div>
                )}
                {billFields.footer('weight') && (
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Weight:</span>
                  <input type="number" className="classic-erp-input" value={footer.weight || ''} onChange={e => setFooter({ ...footer, weight: Number(e.target.value) })} disabled={locked} />
                </div>
                )}
                <div className="classic-erp-field">
                  <span className="classic-erp-label">Freight:</span>
                  <input type="number" className="classic-erp-input" value={footer.freight || ''} onChange={e => setFooter({ ...footer, freight: Number(e.target.value) })} disabled={locked} />
                </div>
                <button className="classic-erp-btn btn-red w-full" type="button" disabled>E-Way Bill</button>
              </div>
            </div>
            )}

            {/* Right Totals & GST Summary Column */}
            <div className="col-span-4 classic-erp-frame classic-erp-stack erp-sales-footer-totals bg-[var(--accent-light)]">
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

              <div className="classic-erp-total-row font-bold border-t border-[var(--border)] pt-1">
                <span className="classic-erp-label text-slate-800">Taxable Amt:</span>
                <span className="font-mono text-black shrink-0">₹{calculations.taxable.toFixed(2)}</span>
              </div>

              {header.type === 'INVOICE IN STATE' ? (
                <>
                  <div className="classic-erp-total-row font-bold">
                    <div className="classic-erp-control">
                      <span className="classic-erp-label text-slate-800">CGST</span>
                      <input type="number" className="classic-erp-input w-14 text-center" value={gstRates.cgstRate} onChange={e => setGstRates({ ...gstRates, cgstRate: Number(e.target.value) })} disabled={locked} />
                      <span className="text-[10px]">%</span>
                    </div>
                    <span className="font-mono text-black">₹{calculations.cgst.toFixed(2)}</span>
                  </div>
                  <div className="classic-erp-total-row font-bold">
                    <div className="classic-erp-control">
                      <span className="classic-erp-label text-slate-800">SGST</span>
                      <input type="number" className="classic-erp-input w-14 text-center" value={gstRates.sgstRate} onChange={e => setGstRates({ ...gstRates, sgstRate: Number(e.target.value) })} disabled={locked} />
                      <span className="text-[10px]">%</span>
                    </div>
                    <span className="font-mono text-black">₹{calculations.sgst.toFixed(2)}</span>
                  </div>
                </>
              ) : (
                <div className="classic-erp-total-row font-bold">
                  <div className="classic-erp-control">
                    <span className="classic-erp-label text-slate-800">IGST</span>
                    <input type="number" className="classic-erp-input w-14 text-center" value={gstRates.igstRate} onChange={e => setGstRates({ ...gstRates, igstRate: Number(e.target.value) })} disabled={locked} />
                    <span className="text-[10px]">%</span>
                  </div>
                  <span className="font-mono text-black">₹{calculations.igst.toFixed(2)}</span>
                </div>
              )}

              <div className="classic-erp-total-row font-bold">
                <div className="classic-erp-control">
                  <span className="classic-erp-label text-slate-800">TCS</span>
                  <input type="number" className="classic-erp-input w-14 text-center" value={footer.tcsRate} onChange={e => setFooter({ ...footer, tcsRate: Number(e.target.value) })} disabled={locked} />
                  <span className="text-[10px]">%</span>
                </div>
                <span className="font-mono text-black">₹{calculations.tcsAmt.toFixed(2)}</span>
              </div>

              <div className="classic-erp-total-row font-bold border-t border-[var(--border)] pt-1">
                <span className="classic-erp-label text-slate-800">Total Add:</span>
                <span className="font-mono text-green-700">₹{calculations.totalAdd.toFixed(2)}</span>
              </div>

              <div className="classic-erp-total-row font-bold">
                <span className="classic-erp-label text-slate-800">Total Less:</span>
                <span className="font-mono text-red-700">₹{calculations.totalLess.toFixed(2)}</span>
              </div>

              <div className="classic-erp-total-row font-bold">
                <span className="classic-erp-label text-slate-800">Round Off:</span>
                <input
                  type="number"
                  step="0.01"
                  className="classic-erp-input w-24 text-right font-mono"
                  value={footer.roundOff}
                  onChange={e => setFooter({ ...footer, roundOff: Number(e.target.value), roundOffManual: true })}
                  disabled={locked}
                  title="Auto-rounded to the nearest rupee. Type to override."
                />
              </div>

              <div className="classic-erp-total-row font-bold pt-2 border-t-2 border-[#000] mt-1">
                <span className="classic-erp-label text-blue-900 text-sm">NET AMOUNT:</span>
                <span className="font-mono text-blue-900 text-lg shrink-0">₹{calculations.net.toFixed(2)}</span>
              </div>
            </div>

          </div>
      </div>

        {/* Action bar — outside window so New/Save never clip */}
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
          <ErpKeyboardHintBar items={SALES_KEYBOARD_HINTS} dense className="mr-auto min-w-0 flex-1 max-w-full sm:max-w-[55%]" />
          <button ref={btnNewRef} className="classic-erp-btn" type="button" onClick={handleNew} disabled={readOnly || mode !== 'View' || saving} title="New Bill (Alt+N)">New</button>
          <button className="classic-erp-btn btn-blue" type="button" data-enter-save onClick={handleSave} disabled={locked || saving || bootLoading}>
            <SaveButtonLabel saving={saving} />
          </button>
          <button className="classic-erp-btn" type="button" onClick={handleCancel} disabled={locked || saving}>Cancel</button>
          <button className="classic-erp-btn font-bold bg-amber-100 border-amber-400 text-amber-900" type="button" onClick={handleOpenFindModal} disabled={saving} title="Quick Find Bill No (F3 / Alt+F)">Find (F3)</button>
          <button className="classic-erp-btn" type="button" onClick={() => setMode('Edit')} disabled={readOnly || mode !== 'View' || !selectedInvoiceId || saving} title="Edit Bill (F2 / Alt+E)">Edit</button>
          <button className="classic-erp-btn btn-red" type="button" onClick={handleDelete} disabled={readOnly || locked || saving || !selectedInvoiceId}>Delete</button>
          <button className="classic-erp-btn btn-blue" type="button" onClick={handlePrint} disabled={!selectedInvoiceId && !initialData}>PDF / Print</button>
          <button
            className="classic-erp-btn font-bold bg-[#1a3353] text-white border-[#1a3353] hover:bg-[#243f5c]"
            type="button"
            onClick={() => setLrModalOpen(true)}
            title="Open LR Entry for all pending bills"
          >
            LR Entry
          </button>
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

      {/* Inline Sub Modals */}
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

    {/* Quick Bill Number Find Modal with + / - and Enter -> Edit */}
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
              <h3 className="font-bold text-xs uppercase tracking-wider">Quick Bill Selector</h3>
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
            <span className="text-[11px] font-bold text-slate-600 shrink-0">{filteredBills.length} Bills</span>
          </div>

          {/* Bill Numbers List */}
          <div className="overflow-y-auto p-2 flex-1 space-y-1 max-h-72 bg-slate-50">
            {filteredBills.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-500 font-medium">
                No bills found matching &quot;{findSearch}&quot;
              </div>
            ) : (
              filteredBills.map((b, idx) => {
                const isSelected = idx === findActiveIdx;
                const cleanNo = String(b.invoiceNo || idx + 1);
                return (
                  <div
                    key={b._id || b.id || idx}
                    onClick={() => {
                      loadInvoiceData(b);
                      setMode('View');
                      setShowFindModal(false);
                      toast.success(`Bill #${b.invoiceNo}`);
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
                          {b.customerId?.name || 'Cash Customer'}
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
                  const bill = filteredBills[findActiveIdx];
                  if (bill) {
                    loadInvoiceData(bill);
                    setMode('Edit');
                    setShowFindModal(false);
                    toast.success(`Bill #${bill.invoiceNo} loaded in Edit mode`);
                  }
                }}
                disabled={!filteredBills.length}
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
        title="Sales Invoice Saved"
        invoiceNo={saveNextActions.invoiceNo}
        offlinePending={saveNextActions.offlinePending}
        onPdf={() => {
          openPdfForSaved();
        }}
        onPrint={openPdfForSaved}
        onWhatsApp={shareSavedWhatsApp}
        onNew={() => {
          setSaveNextActions(null);
          handleNew();
        }}
        onClose={() => setSaveNextActions(null)}
      />,
      document.body
    )}

    {typeof document !== 'undefined' && printInvoiceId && createPortal(
      <SalesPrint
        invoiceId={printInvoiceId}
        invoice={printInvoiceData}
        onClose={() => {
          setPrintInvoiceId(null);
          setPrintInvoiceData(null);
        }}
      />,
      document.body
    )}

    <PcsBreakdownModal
      isOpen={pcsBreakdown.open}
      onClose={() => setPcsBreakdown({ open: false, lineIdx: -1, calcType: 'Mts' })}
      rows={pcsBreakdown.lineIdx >= 0 ? gridItems[pcsBreakdown.lineIdx]?.pcsDetails : []}
      onSave={handlePcsBreakdownSave}
      locked={locked}
      initialCalcType={pcsBreakdown.calcType}
      overlayZ={Math.max((win.z || 1200) + 80, 10080)}
    />
    <PurchasePickModal
      list={purPick}
      onPick={fillFromPurchase}
      onClose={() => {
        setPurPick(null);
        modalContainerRef.current?.querySelector('[data-sale-purchase-no]')?.focus();
      }}
      overlayZ={Math.max((win.z || 1200) + 80, 10080)}
    />
    <LrEntryModal
      isOpen={lrModalOpen}
      onClose={() => setLrModalOpen(false)}
      onSaved={async () => {
        await fetchSales();
        const id = selectedInvoiceId || initialData?._id || initialData?.id;
        if (id) {
          try {
            const freshBill = await salesApi.get(id);
            if (freshBill) {
              loadInvoiceData(freshBill);
            }
          } catch {}
        }
      }}
      onOpenBill={(bill) => {
        loadInvoiceData(bill);
        setMode('View');
        setLrModalOpen(false);
      }}
    />
    </>
  );
};

export default SalesModal;
