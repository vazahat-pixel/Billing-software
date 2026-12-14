import React, { useState, useEffect, useMemo, useRef } from 'react';
import useStore from '../../store/useStore';
import Modal from '../../components/ui/Modal';
import MasterFindOverlay from '../../components/erp/MasterFindOverlay';
import { ERPSelect } from '../../components/forms/FormElements';
import { notifySuccess, notifyError, notifyWarning } from '../../utils/notify';
import { erpConfirm } from '../../utils/confirm';
import { normalizeGstStateCode, stateNameFromCode } from '../../utils/gstStateCodes';
import { ErpBusyOverlay, SaveButtonLabel, InlineLoader } from '../../components/ui/loaders';

const emptyForm = (module = 'sales') => ({
  code: '',
  name: '',
  bookType: module === 'sales' ? 'SALES BOOK' : module === 'purchase' ? 'PURCHASE BOOK' : module === 'receipt' || module === 'payment' ? 'CASH/BANK BOOK' : 'GENERAL BOOK',
  groupHead: module === 'sales' ? 'TRADING INCOME' : module === 'receipt' || module === 'payment' ? 'BANK BALANCE' : 'TRADING EXPENSE',
  opBalance: 0,
  opBalanceType: 'DR',
  accountNo: '',
  gstinNo: '',
  stateCode: '0',
  stateName: '',
  gstType: '',
  retailTax: '',
  detailJobWork: 'D',
  rowFinishMaterial: 'F',
  incExcVat: '',
  effectOnStock: 'N',
  address1: '',
  address2: '',
  dist: '',
  state: '',
  head1: 'Pcs',
  head2: 'Qty',
  createDate: new Date().toISOString().split('T')[0],
  notes: '',
  jobWorkBook: false,
  tdsHead: '',
  tdsCode: 0,
  crystal: '',
  ref2: '',
  ref3: '',
  ref4: '',
  roundOff: '',
  vatCalculation: '',
  getDataFromChallan: '',
  factoryAddress1: '',
  factoryAddress2: '',
  factoryCity: '',
  bank1Name: '',
  bank1AccountNo: '',
  bank2Name: '',
  bank2AccountNo: '',
  indexCd: '',
  dhara: '',
});

const toFormDate = (v) => {
  if (!v) return new Date().toISOString().split('T')[0];
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v).slice(0, 10);
  return d.toISOString().split('T')[0];
};

const MODULES = [
  { key: 'sales', label: 'Sales Billing' },
  { key: 'purchase', label: 'Purchase Billing' },
  { key: 'receipt', label: 'Bank/Cash Receipt' },
  { key: 'payment', label: 'Bank/Cash Payment' },
  { key: 'millIssue', label: 'Mill Issue (Grey)' },
  { key: 'millRec', label: 'Mill Receive (Finished)' },
  { key: 'jobIssue', label: 'Job Work Issue' },
  { key: 'jobRec', label: 'Job Work Receive' },
  { key: 'ledger', label: 'General Ledger' },
];

const FlagCell = ({ label, value, onChange, locked, title }) => (
  <div className="bm-flag">
    <span className="bm-flag-label" title={title || label}>{label}</span>
    <input
      type="text"
      maxLength={1}
      className="classic-erp-input bm-flag-input"
      value={value}
      onChange={onChange}
      disabled={locked}
    />
  </div>
);

const BookMasterModal = ({ isOpen, onClose, readOnly = false }) => {
  const { fetchBooksByModule, createBook, updateBook, deleteBook } = useStore();

  const [selectedModule, setSelectedModule] = useState('sales');
  const codeInputRef = useRef(null);
  const nameInputRef = useRef(null);
  const newBtnRef = useRef(null);
  const [activeTab, setActiveTab] = useState('Book');
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedBookId, setSelectedBookId] = useState('');
  const [findOpen, setFindOpen] = useState(false); // F3 list
  const [mode, setMode] = useState('View');
  // read by loadBooks when its requests come back: a New / Edit started meanwhile must keep its form
  const modeRef = useRef('View');
  useEffect(() => { modeRef.current = mode; }, [mode]);
  const [error, setError] = useState('');
  const [formData, setFormData] = useState(emptyForm('sales'));
  const [findCode, setFindCode] = useState('');

  const locked = readOnly || mode === 'View';

  const bookOptions = useMemo(
    () => books.map((b) => ({ value: b._id || b.id, label: `${b.name} (${b.code})` })),
    [books]
  );

  const moduleOptions = useMemo(
    () => MODULES.map((m) => ({ value: m.key, label: m.label })),
    []
  );

  const mapBookToForm = (book) => ({
    ...emptyForm(selectedModule),
    ...book,
    createDate: toFormDate(book.createDate || book.createdAt),
    opBalanceType: book.opBalanceType === 'CR' ? 'CR' : 'DR',
    stateCode: book.stateCode != null ? String(book.stateCode) : '0',
  });

const bookTypeToModule = (bt = '') => {
  const s = String(bt).toUpperCase();
  if (s.includes('SALE')) return 'sales';
  if (s.includes('PURCHASE')) return 'purchase';
  if (s.includes('CASH') || s.includes('BANK') || s.includes('RECEIPT')) return 'receipt';
  if (s.includes('PAYMENT')) return 'payment';
  if (s.includes('MILL') || s.includes('PROCESS')) return 'millIssue';
  if (s.includes('JOB')) return 'jobIssue';
  return 'ledger';
};

  const loadBooks = async ({ startNew = false } = {}) => {
    setLoading(true);
    try {
      const results = await Promise.all(MODULES.map((m) => fetchBooksByModule(m.key).catch(() => [])));
      const byId = new Map();
      results.flat().forEach((b) => {
        const id = b?._id || b?.id;
        if (id && !byId.has(String(id))) byId.set(String(id), b);
      });
      const data = [...byId.values()].sort((a, b) => (Number(a.code) || 0) - (Number(b.code) || 0));
      setBooks(data);
      // the list arrived after the operator pressed New / Edit: keep what is being typed, only the list changes
      if (!startNew && modeRef.current !== 'View') return;
      if (startNew) {
        // JSM: a New book opens empty with the cursor in Book Name
        setSelectedBookId('');
        setFormData(emptyForm(selectedModule));
        setTimeout(() => { nameInputRef.current?.focus(); }, 80);
      } else if (data && data.length > 0) {
        const recent = data[data.length - 1];
        setSelectedBookId(recent._id || recent.id);
        setFormData(mapBookToForm(recent));
        requestAnimationFrame(() => newBtnRef.current?.focus());
      } else {
        setSelectedBookId('');
        setFormData(emptyForm(selectedModule));
        requestAnimationFrame(() => newBtnRef.current?.focus());
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadBooks({ startNew: false });
      setActiveTab('Book');
      setMode('View');
    }
  }, [isOpen, selectedModule, readOnly]);

  const currentIndex = useMemo(() => {
    if (!selectedBookId || !books.length) return -1;
    return books.findIndex((b) => (b._id || b.id) === selectedBookId);
  }, [selectedBookId, books]);

  const navigateTo = (index) => {
    if (!books.length) return;
    const bounded = Math.max(0, Math.min(index, books.length - 1));
    const target = books[bounded];
    if (target) {
      setSelectedBookId(target._id || target.id);
      setFormData(mapBookToForm(target));
      setMode('View');
    }
  };

  const handleFirst = () => navigateTo(0);
  const handlePrev = () => navigateTo(currentIndex <= 0 ? 0 : currentIndex - 1);
  const handleNext = () => navigateTo(currentIndex >= books.length - 1 ? books.length - 1 : (currentIndex < 0 ? 0 : currentIndex + 1));
  const handleLast = () => navigateTo(books.length - 1);

  const handleSelectBook = (e) => {
    const id = e.target.value;
    setSelectedBookId(id);
    if (id) {
      const book = books.find((b) => b._id === id || b.id === id);
      if (book) {
        setFormData(mapBookToForm(book));
        setMode('View');
      }
    }
  };

  const handleNew = () => {
    setSelectedBookId('');
    setFormData(emptyForm(selectedModule));
    setMode('Add');
    setError('');
    setActiveTab('Book');
    setTimeout(() => {
      codeInputRef.current?.focus();
      codeInputRef.current?.select?.();
    }, 40);
  };

  const handleEdit = () => {
    if (!selectedBookId) return notifyWarning('Select a book first');
    const book = books.find((b) => b._id === selectedBookId || b.id === selectedBookId);
    if (book && !book.companyId) {
      return notifyWarning('Cannot edit system default books');
    }
    setMode('Edit');
    setTimeout(() => {
      codeInputRef.current?.focus();
      codeInputRef.current?.select?.();
    }, 40);
  };

  const handleFind = () => {
    const q = (findCode || '').trim().toLowerCase();
    if (!q) return notifyWarning('Enter Book Id / Name to find');
    const book = books.find(
      (b) =>
        String(b.code || '').toLowerCase() === q ||
        String(b.name || '').toLowerCase().includes(q)
    );
    if (!book) return notifyWarning('Book not found');
    setSelectedBookId(book._id || book.id);
    setFormData(mapBookToForm(book));
    setMode('View');
  };

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (saving || locked) return;
    // JSM leaves Book Id blank on New; a new book with no Id takes the next number of this module
    const autoCode = mode !== 'Edit' && !String(formData.code || '').trim()
      ? String(books.reduce((max, b) => Math.max(max, Number(b.code) || 0), 0) + 1)
      : null;
    const form = autoCode ? { ...formData, code: autoCode } : formData;
    if (!form.name || !form.code) {
      setError('Name and Code are required');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const payload = {
        ...form,
        name: form.name.toUpperCase(),
        module: form.module || bookTypeToModule(form.bookType) || selectedModule,
        opBalance: Number(formData.opBalance || 0),
        tdsCode: Number(formData.tdsCode || 0),
      };
      if (mode === 'Edit' && selectedBookId) {
        await updateBook(selectedBookId, payload);
        notifySuccess('Book updated successfully!');
      } else {
        // a new book is never sent with the id of the book that was on screen before New
        delete payload._id;
        delete payload.id;
        const created = await createBook(payload);
        setSelectedBookId(created._id || created.id);
        notifySuccess('Book saved successfully!');
      }
      setMode('View');
      await loadBooks();
    } catch (err) {
      notifyError(err, 'Failed to save book');
      setError(err.response?.data?.message || err.message || 'Failed to save book');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedBookId) return notifyWarning('Select a book first');
    const book = books.find((b) => b._id === selectedBookId || b.id === selectedBookId);
    if (!book?.companyId) {
      return notifyWarning('Cannot delete system default books');
    }
    if (!(await erpConfirm({
      title: 'Delete Book',
      message: 'Are you sure you want to delete this custom book?',
      confirmLabel: 'Delete',
      danger: true,
    }))) return;
    try {
      await deleteBook(selectedBookId);
      notifySuccess('Book deleted!');
      loadBooks();
    } catch (err) {
      notifyError(err, 'Failed to delete book');
    }
  };

  const handleCancel = () => {
    if (selectedBookId) {
      const book = books.find((b) => b._id === selectedBookId || b.id === selectedBookId);
      if (book) setFormData(mapBookToForm(book));
    } else {
      setFormData(emptyForm(selectedModule));
    }
    setMode('View');
    setError('');
  };

  const setField = (key) => (e) => {
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;

    if (key === 'stateCode') {
      const digits = String(val).replace(/\D/g, '').slice(0, 2);
      const name = digits.length === 2 ? stateNameFromCode(digits) : '';
      setFormData({
        ...formData,
        stateCode: digits,
        stateName: name,
        ...(name ? { state: name } : {}),
      });
      return;
    }

    if (key === 'gstinNo') {
      const gstin = String(val).toUpperCase();
      const fromGstin = gstin.length >= 2 ? gstin.slice(0, 2) : '';
      const name = stateNameFromCode(fromGstin);
      setFormData({
        ...formData,
        gstinNo: gstin,
        ...(fromGstin
          ? {
              stateCode: normalizeGstStateCode(fromGstin) || fromGstin,
              stateName: name || formData.stateName,
              state: name || formData.state,
            }
          : {}),
      });
      return;
    }

    setFormData({ ...formData, [key]: val });
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} bare className="max-w-[780px]">
            <div
        className="classic-erp-window flex flex-col h-full max-h-[90vh]"
        data-form-enter-nav="true"
        onKeyDown={(e) => {
          const inBtn = Boolean(e.target?.closest?.('button'));
          if (e.key === 'F3' || (mode === 'View' && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'f' && !e.target.closest('input:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), select:not([disabled])'))) {
            e.preventDefault();
            setFindOpen(true);
          } else if (e.key === 'F2') {
            e.preventDefault();
            if (mode === 'View' && selectedBookId) {
              handleEdit();
              setTimeout(() => nameInputRef.current?.focus(), 60);
            } else if (mode === 'View') {
              handleNew();
            }
          } else if (e.key === 'Enter' && mode === 'View' && !inBtn) {
            e.preventDefault();
            handleNew();
          } else if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && mode === 'View' && !inBtn) {
            e.preventDefault();
            handlePrev();
          } else if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && mode === 'View' && !inBtn) {
            e.preventDefault();
            handleNext();
          } else if ((e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract' || e.code === 'Minus') && !e.ctrlKey && !e.altKey && mode === 'View') {
            if (!e.target.closest('input:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), select:not([disabled])')) {
              e.preventDefault();
              handlePrev();
            }
          } else if ((e.key === '+' || e.key === '=' || e.code === 'NumpadAdd' || e.code === 'Equal') && !e.ctrlKey && !e.altKey && mode === 'View') {
            if (!e.target.closest('input:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), select:not([disabled])')) {
              e.preventDefault();
              handleNext();
            }
          }
        }}
      >
        <ErpBusyOverlay show={loading} message="Loading books…" />
        <ErpBusyOverlay show={!loading && saving} message="Saving book…" />
        <div className="classic-erp-header">
          <span>Book Master</span>
          <button type="button" className="classic-erp-close-btn" onClick={onClose}>X</button>
        </div>

        <div className="classic-erp-tabs">
          {['Book', 'Book Detail'].map((tab) => (
            <button
              key={tab}
              type="button"
              className={`classic-erp-tab-button ${activeTab === tab ? 'active' : ''}`}
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </div>

        <div className="classic-erp-body bm-body flex-1 overflow-y-auto" style={{ padding: '6px 8px', gap: 6 }}>
          {activeTab === 'Book' ? (
            <>
              {/* Top 2-column JSM Book Master block */}
              <div className="bm-section" style={{ padding: '6px 8px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 12, alignItems: 'start' }}>
                  {/* Left Column: Book Id + Accd, Book Name + Ref, Book Type, Group Head, Op. Balance */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '86px 100px 1fr', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label bm-label--req">Book Id</span>
                      <input ref={codeInputRef} type="text" className="classic-erp-input" value={formData.code} onChange={setField('code')} disabled={locked} />
                      <span style={{ fontSize: 11, color: '#334155', textAlign: 'right', paddingRight: 4, fontWeight: 600 }}>
                        Accd: {formData.accd || formData.code || '—'}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '86px 1fr 44px', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label bm-label--req">Book Name</span>
                      <input
                        ref={nameInputRef}
                        type="text"
                        className="classic-erp-input bm-name-input"
                        value={formData.name}
                        onChange={setField('name')}
                        disabled={locked}
                      />
                      <input
                        type="text"
                        className="classic-erp-input text-center"
                        value={formData.tdsCode || 0}
                        onChange={setField('tdsCode')}
                        disabled={locked}
                        title="Ref / Code"
                      />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '86px 1fr', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label">Book Type</span>
                      <select className="classic-erp-select" value={formData.bookType} onChange={setField('bookType')} disabled={locked}>
                        <option value="SALES BOOK">SALES BOOK</option>
                        <option value="PURCHASE BOOK">PURCHASE BOOK</option>
                        <option value="CASH/BANK BOOK">CASH/BANK BOOK</option>
                        <option value="CASH BOOK">CASH BOOK</option>
                        <option value="BANK BOOK">BANK BOOK</option>
                        <option value="GENERAL LEDGER">GENERAL LEDGER</option>
                        <option value="JOB WORK BOOK">JOB WORK BOOK</option>
                      </select>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '86px 1fr', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label">Group Head</span>
                      <select className="classic-erp-select" value={formData.groupHead} onChange={setField('groupHead')} disabled={locked}>
                        <option value="TRADING INCOME">TRADING INCOME</option>
                        <option value="TRADING EXPENSE">TRADING EXPENSE</option>
                        <option value="BANK BALANCE">BANK BALANCE</option>
                        <option value="CASH BALANCE">CASH BALANCE</option>
                        <option value="INDIRECT INCOME">INDIRECT INCOME</option>
                        <option value="INDIRECT EXPENSE">INDIRECT EXPENSE</option>
                      </select>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '86px 115px 60px', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label">Op. Balance</span>
                      <input type="number" className="classic-erp-input text-right" value={formData.opBalance} onChange={setField('opBalance')} disabled={locked} />
                      <select className="classic-erp-select" value={formData.opBalanceType} onChange={setField('opBalanceType')} disabled={locked}>
                        <option value="DR">DR</option>
                        <option value="CR">CR</option>
                      </select>
                    </div>
                  </div>

                  {/* Right Column: A/c No. + Boxed GSTIN/State/GstType */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label" style={{ textAlign: 'right' }}>A/c No.</span>
                      <input type="text" className="classic-erp-input" value={formData.accountNo} onChange={setField('accountNo')} disabled={locked} />
                    </div>
                    <div style={{ border: '1px solid #94a3b8', padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 4, background: '#f8fafc' }}>
                      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', alignItems: 'center', gap: 6 }}>
                        <span className="bm-label">GstinNo</span>
                        <input type="text" className="classic-erp-input" value={formData.gstinNo} onChange={setField('gstinNo')} disabled={locked} />
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '72px 52px', alignItems: 'center', gap: 6 }}>
                        <span className="bm-label">StateCode</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={2}
                          className="classic-erp-input text-center"
                          value={formData.stateCode}
                          onChange={setField('stateCode')}
                          disabled={locked}
                          title="Enter GST state code (e.g. 24 = Gujarat)"
                        />
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', alignItems: 'center', gap: 6 }}>
                        <span className="bm-label">StateName</span>
                        <input type="text" className="classic-erp-input" value={formData.stateName} readOnly disabled={locked} placeholder="Auto from StateCode" />
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '72px 1fr', alignItems: 'center', gap: 6 }}>
                        <span className="bm-label">GstType</span>
                        <select className="classic-erp-select" value={formData.gstType} onChange={setField('gstType')} disabled={locked}>
                          <option value="">—</option>
                          <option value="REGISTERED">REGISTERED</option>
                          <option value="UNREGISTERED">UNREGISTERED</option>
                          <option value="COMPOSITION">COMPOSITION</option>
                          <option value="SEZ">SEZ</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Flags — exact JSM 2-row + right strip */}
              <div className="bm-section" style={{ padding: '6px 8px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.25fr 0.9fr', gap: 8, alignItems: 'center' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="bm-label">Retail / Tax [ R/T ]</span>
                      <input type="text" maxLength={1} className="classic-erp-input text-center" style={{ width: 28 }} value={formData.retailTax} onChange={setField('retailTax')} disabled={locked} />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="bm-label">Detail [D]</span>
                      <input type="text" maxLength={1} className="classic-erp-input text-center" style={{ width: 28 }} value={formData.detailJobWork} onChange={setField('detailJobWork')} disabled={locked} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="bm-label">Row / Finish Material [ R/F ]</span>
                      <input type="text" maxLength={1} className="classic-erp-input text-center" style={{ width: 28 }} value={formData.rowFinishMaterial} onChange={setField('rowFinishMaterial')} disabled={locked} />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                      <span className="bm-label">Including / Excluding Vat [ I/E ]</span>
                      <input type="text" maxLength={1} className="classic-erp-input text-center" style={{ width: 28 }} value={formData.incExcVat} onChange={setField('incExcVat')} disabled={locked} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
                    <span className="bm-label" style={{ fontWeight: 700 }}>Effect On Stock Y/N</span>
                    <input type="text" maxLength={1} className="classic-erp-input text-center" style={{ width: 28 }} value={formData.effectOnStock} onChange={setField('effectOnStock')} disabled={locked} />
                  </div>
                </div>
              </div>

              {/* Address + Head[1]/[2] + Dist/State/CreateDate */}
              <div className="bm-section" style={{ padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1.35fr 1fr', gap: 12, alignItems: 'start' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 6, alignItems: 'start' }}>
                    <span className="bm-label" style={{ paddingTop: 4 }}>Address</span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <input type="text" className="classic-erp-input" value={formData.address1} onChange={setField('address1')} disabled={locked} />
                      <input type="text" className="classic-erp-input" value={formData.address2} onChange={setField('address2')} disabled={locked} />
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label">Head[1]</span>
                      <input type="text" className="classic-erp-input" value={formData.head1} onChange={setField('head1')} disabled={locked} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '64px 1fr', alignItems: 'center', gap: 6 }}>
                      <span className="bm-label">Head[2]</span>
                      <input type="text" className="classic-erp-input" value={formData.head2} onChange={setField('head2')} disabled={locked} />
                    </div>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '64px 110px 44px 110px 1fr 78px 115px', alignItems: 'center', gap: 6 }}>
                  <span className="bm-label">Dist</span>
                  <input type="text" className="classic-erp-input" value={formData.dist} onChange={setField('dist')} disabled={locked} />
                  <span className="bm-label" style={{ textAlign: 'right' }}>State</span>
                  <input type="text" className="classic-erp-input" value={formData.state} onChange={setField('state')} disabled={locked} />
                  <span />
                  <span className="bm-label" style={{ textAlign: 'right' }}>CreateDate</span>
                  <input type="date" className="classic-erp-input" value={formData.createDate} onChange={setField('createDate')} disabled={locked} />
                </div>
              </div>

              <div className="bm-section bm-notes" style={{ padding: 4 }}>
                <textarea
                  data-enter-next="true"
                  className="classic-erp-input"
                  style={{ minHeight: 72 }}
                  placeholder="Notes / Description"
                  value={formData.notes || ''}
                  onChange={setField('notes')}
                  disabled={locked}
                />
              </div>
            </>
          ) : (
            <div className="bm-section bm-detail-tab">
              <div className="bm-field">
                <span className="bm-label">JobWork Book</span>
                <label className="bm-check">
                  <input type="checkbox" checked={!!formData.jobWorkBook} onChange={setField('jobWorkBook')} disabled={locked} />
                  <span>Yes</span>
                </label>
              </div>
              <div className="bm-field">
                <span className="bm-label">Tds Head</span>
                <input type="text" className="classic-erp-input" value={formData.tdsHead} onChange={setField('tdsHead')} disabled={locked} />
              </div>
              <div className="bm-field">
                <span className="bm-label">Tds Code</span>
                <input type="number" className="classic-erp-input bm-ref-input" value={formData.tdsCode} onChange={setField('tdsCode')} disabled={locked} />
              </div>
              {/* JSM BookDetail tab (Mst_BookMast TabPage2) */}
              <div className="bm-field">
                <span className="bm-label">Bank 1 Name</span>
                <input type="text" className="classic-erp-input uppercase" value={formData.bank1Name || ''} onChange={setField('bank1Name')} disabled={locked} placeholder="Bank 1 Name" />
              </div>
              <div className="bm-field">
                <span className="bm-label">Bank 1 A/c No</span>
                <input type="text" className="classic-erp-input font-mono" value={formData.bank1AccountNo || ''} onChange={setField('bank1AccountNo')} disabled={locked} placeholder="Bank 1 Account Number" />
              </div>
              <div className="bm-field">
                <span className="bm-label">Bank 2 Name</span>
                <input type="text" className="classic-erp-input uppercase" value={formData.bank2Name || ''} onChange={setField('bank2Name')} disabled={locked} placeholder="Bank 2 Name" />
              </div>
              <div className="bm-field">
                <span className="bm-label">Bank 2 A/c No</span>
                <input type="text" className="classic-erp-input font-mono" value={formData.bank2AccountNo || ''} onChange={setField('bank2AccountNo')} disabled={locked} placeholder="Bank 2 Account Number" />
              </div>
              <div className="bm-field bm-field--addr">
                <span className="bm-label">Factory Address</span>
                <div className="bm-addr-stack">
                  <input type="text" className="classic-erp-input" value={formData.factoryAddress1 || ''} onChange={setField('factoryAddress1')} disabled={locked} placeholder="Factory Address line 1" />
                  <input type="text" className="classic-erp-input" value={formData.factoryAddress2 || ''} onChange={setField('factoryAddress2')} disabled={locked} placeholder="Factory Address line 2" />
                  <input type="text" className="classic-erp-input uppercase" value={formData.factoryCity || ''} onChange={setField('factoryCity')} disabled={locked} placeholder="Factory City" />
                </div>
              </div>
              <div className="bm-field">
                <span className="bm-label">Round Off</span>
                <input type="text" className="classic-erp-input bm-ref-input" value={formData.roundOff || ''} onChange={setField('roundOff')} disabled={locked} />
              </div>
              <div className="bm-field">
                <span className="bm-label">Vat Calculation</span>
                <input type="text" className="classic-erp-input bm-ref-input" value={formData.vatCalculation || ''} onChange={setField('vatCalculation')} disabled={locked} />
              </div>
              <div className="bm-field">
                <span className="bm-label" title="For Sales (Get Data From Challan/Slip)">Get From Challan</span>
                <input type="text" className="classic-erp-input bm-ref-input" maxLength={1} value={formData.getDataFromChallan || ''} onChange={setField('getDataFromChallan')} disabled={locked} placeholder="Y/N" />
              </div>
              <div className="bm-field bm-field--addr">
                <span className="bm-label">Notes</span>
                <textarea className="classic-erp-input" style={{ minHeight: 90 }} value={formData.notes || ''} onChange={setField('notes')} disabled={locked} />
              </div>
            </div>
          )}

          {error && <p className="bm-error">{error}</p>}
        </div>

        <div className="classic-erp-form-footer select-none flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button className="classic-erp-btn" type="button" onClick={handleFirst} disabled={saving || !books.length} title="First Record (<)">&lt;</button>
            <button className="classic-erp-btn" type="button" onClick={handlePrev} disabled={saving || !books.length} title="Previous Record (<<)">&lt;&lt;</button>
            <button className="classic-erp-btn" type="button" onClick={handleNext} disabled={saving || !books.length} title="Next Record (>>)">	&gt;&gt;</button>
            <button className="classic-erp-btn" type="button" onClick={handleLast} disabled={saving || !books.length} title="Last Record (>)">&gt;</button>
            {currentIndex >= 0 && (
              <span className="text-[11px] font-mono text-gray-600 px-1">
                {currentIndex + 1} / {books.length}
              </span>
            )}
          </div>
          <div
            className="flex items-center gap-1"
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              const btns = Array.from(e.currentTarget.querySelectorAll('button:not([disabled])'));
              const idx = btns.indexOf(document.activeElement);
              if (idx < 0 || !btns.length) return;
              e.preventDefault();
              e.stopPropagation();
              const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length;
              btns[next]?.focus();
            }}
          >
            <button
              ref={newBtnRef}
              className={`classic-erp-btn ${mode === 'View' ? 'bg-[#0000d0] text-white font-bold' : ''}`}
              type="button"
              data-action="new"
              data-autofocus="true"
              onClick={handleNew}
              disabled={readOnly || mode === 'Add' || mode === 'Edit'}
            >
              New
            </button>
            <button className="classic-erp-btn" type="button" data-action="edit" onClick={handleEdit} disabled={readOnly || mode !== 'View' || !selectedBookId}>Edit</button>
            <button className="classic-erp-btn btn-blue" type="button" data-action="save" data-enter-save="true" onClick={handleSave} disabled={locked || saving || loading}>
              <SaveButtonLabel saving={saving} />
            </button>
            <button className="classic-erp-btn" type="button" data-action="cancel" onClick={handleCancel} disabled={locked}>Cancel</button>
            <button className="classic-erp-btn" type="button" data-action="find" data-master-find="true" onClick={() => setFindOpen(true)} title="Find (F3 / F)">Find</button>
            <button className="classic-erp-btn btn-red" type="button" data-action="delete" onClick={handleDelete} disabled={readOnly || !selectedBookId}>Delete</button>
            <button className="classic-erp-btn" type="button" data-action="exit" onClick={onClose}>Exit</button>
          </div>
        </div>
      </div>
      <MasterFindOverlay
        open={findOpen}
        title="FIND BOOK"
        rows={books.map((b) => ({ id: b._id || b.id, no: b.code || '', name: b.name, meta: [b.bookType, b.module].filter(Boolean).join(' · ') }))}
        onPick={(id) => {
          setFindOpen(false);
          handleSelectBook({ target: { value: id } });
          requestAnimationFrame(() => {
            document.querySelector('[data-action="edit"]:not([disabled])')?.focus();
          });
        }}
        onClose={() => setFindOpen(false)}
      />
    </Modal>
  );
};

export default BookMasterModal;
