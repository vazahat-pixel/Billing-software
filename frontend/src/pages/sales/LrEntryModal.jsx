import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { salesApi } from '../../api/sales.api';
import useStore from '../../store/useStore';
import { toast } from '../../store/useToastStore';
import SalesPrint from './SalesPrint';
import { addToSyncQueue, generateLocalId, patchOfflineCache } from '../../utils/offlineDB';
import { announce } from '../../utils/syncQueue';
import { isOffline, isNetworkError, canSaveOffline } from '../../utils/offlineHelpers';
import { useLocalApiAsSourceOfTruth } from '../../utils/desktopMode';

/**
 * Save LR details. Without internet (web) they are kept on this device and queued like every other
 * offline entry: the bills show the LR at once and the queue sends the same PUT /sales/lr-bulk when the
 * internet is back. It used to call the server only, so an LR typed offline was never saved.
 */
async function saveLrEntries(entries) {
  const keepOffline = async () => {
    await addToSyncQueue({
      entityType: 'salesLr',
      action: 'create',
      endpoint: '/sales/lr-bulk',
      method: 'put',
      payload: { entries },
      opKey: generateLocalId(),
    });
    for (const { id, ...fields } of entries) {
      await patchOfflineCache('sales', id, { ...fields, offlineLocalEdit: true }).catch(() => {});
    }
    await announce();
    return { offline: true };
  };
  const canQueue = () => !useLocalApiAsSourceOfTruth() && canSaveOffline(useStore.getState);
  if (isOffline() && canQueue()) return keepOffline();
  try {
    await salesApi.bulkUpdateLr(entries);
    return { offline: false };
  } catch (err) {
    if (isNetworkError(err) && canQueue()) return keepOffline();
    throw err;
  }
}

const today = () => new Date().toISOString().split('T')[0];

const EMPTY_LR = {
  lrNo: '',
  lrDate: today(),
  baleNo: '',
  weight: '',
  freight: '',
  transport: '',
  station: '',
  haste: '',
  remarks: '',
  _dirty: false,
  _saved: false,
};

/**
 * LrEntryModal
 * Shows ALL sales bills that have no LR number.
 * User fills LR fields row-by-row and saves in bulk or one by one.
 * After save those bills disappear from the list on next refresh.
 */
const LrEntryModal = ({ isOpen, onClose, onSaved, onOpenBill, defaultFy }) => {
  const { sales, parties, fetchSales } = useStore();
  const [pendingBills, setPendingBills] = useState([]);
  const [lrData, setLrData] = useState({});
  const [saving, setSaving] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [printId, setPrintId] = useState(null);
  const cellRefs = useRef({});
  const saveBtnRefs = useRef({});
  const viewBtnRefs = useRef({});
  const printBtnRefs = useRef({});
  const savedKeep = useRef(new Map());

  const currentFy = useMemo(() => {
    const d = new Date();
    const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
    return `${y}-${y + 1}`;
  }, []);

  const [selectedFy, setSelectedFy] = useState(defaultFy || currentFy);
  const [statusFilter, setStatusFilter] = useState('pending'); // 'pending' | 'done' | 'all'

  const fyOf = useCallback((b) => {
    const d = new Date(b?.date || 0);
    if (isNaN(d.getTime())) return '';
    const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
    return `${y}-${y + 1}`;
  }, []);

  const partyInfo = useCallback((bill) => {
    const raw = bill?.customerId;
    const embedded = raw && typeof raw === 'object' ? raw : null;
    const id = embedded ? (embedded._id || embedded.id) : raw;
    const party = (parties || []).find((p) => String(p._id || p.id) === String(id || ''));
    const brokerId = bill?.brokerId?._id || bill?.brokerId || party?.brokerId;
    const brokerObj = brokerId ? (parties || []).find((p) => String(p._id || p.id) === String(brokerId)) : null;
    return {
      name: party?.name || embedded?.name || bill?.customerName || bill?.partyName || '',
      city: bill?.station || party?.city || party?.station || embedded?.city || embedded?.station || bill?.city || '',
      transport: bill?.transport || party?.transport || embedded?.transport || '',
      broker: brokerObj?.name || bill?.brokerName || '',
    };
  }, [parties]);

  const availableFys = useMemo(() => {
    const fys = new Set();
    (sales || []).forEach((s) => {
      const fy = fyOf(s);
      if (fy) fys.add(fy);
    });
    if (!fys.has(currentFy)) fys.add(currentFy);
    return Array.from(fys).sort().reverse();
  }, [sales, currentFy, fyOf]);

  const fyCounts = useMemo(() => {
    const relevant = (sales || []).filter((s) => {
      if (s.status === 'cancelled') return false;
      return selectedFy === 'ALL' || fyOf(s) === selectedFy;
    });
    const pending = relevant.filter((s) => !s.lrNo || !String(s.lrNo).trim()).length;
    const done = relevant.length - pending;
    return { pending, done, total: relevant.length };
  }, [sales, selectedFy, fyOf]);

  useEffect(() => {
    if (!isOpen) {
      savedKeep.current = new Map();
      setPrintId(null);
      return;
    }
    const relevant = (sales || []).filter((s) => {
      if (s.status === 'cancelled') return false;
      if (selectedFy !== 'ALL' && fyOf(s) !== selectedFy) return false;
      const hasLr = Boolean(s.lrNo && String(s.lrNo).trim());
      if (statusFilter === 'pending') return !hasLr;
      if (statusFilter === 'done') return hasLr;
      return true; // 'all'
    });
    const kept = [...savedKeep.current.values()].filter(
      (b) => !relevant.some((p) => String(p._id || p.id) === String(b._id || b.id))
    );
    const billNum = (b) => parseInt(String(b.invoiceNo || '').match(/\d+/)?.[0] ?? '', 10);
    const list = [...kept, ...relevant].sort((a, b) => {
      if (selectedFy === 'ALL') {
        const fyDiff = (parseInt(fyOf(b), 10) || 0) - (parseInt(fyOf(a), 10) || 0);
        if (fyDiff !== 0) return fyDiff; // newest FY first when all years selected
      }
      return ((billNum(a) || 0) - (billNum(b) || 0))
        || (new Date(a.date || 0) - new Date(b.date || 0));
    });
    setPendingBills(list);
    setLrData((prev) => {
      const next = { ...prev };
      list.forEach((b) => {
        const id = b._id || b.id;
        if (!next[id] || !next[id]._dirty) {
          const info = partyInfo(b);
          next[id] = {
            ...EMPTY_LR,
            lrNo: b.lrNo || next[id]?.lrNo || '',
            lrDate: b.lrDate ? String(b.lrDate).split('T')[0] : (next[id]?.lrDate || today()),
            baleNo: b.baleNo || '',
            weight: b.weight || '',
            freight: b.freight || '',
            transport: b.transport || info.transport || '',
            station: b.station || info.city || '',
            haste: b.haste || '',
            remarks: b.remarks || '',
            _saved: Boolean(savedKeep.current.has(String(id)) || next[id]?._saved),
          };
        }
      });
      return next;
    });
  }, [isOpen, sales, partyInfo, selectedFy, statusFilter, fyOf]);

  const filtered = pendingBills.filter((b) => {
    if (!filterText) return true;
    const q = filterText.toLowerCase();
    const party = partyInfo(b);
    return (
      String(b.invoiceNo || '').toLowerCase().includes(q) ||
      party.name.toLowerCase().includes(q) ||
      party.city.toLowerCase().includes(q)
    );
  });

  const setCell = (id, field, value) => {
    setLrData((prev) => ({
      ...prev,
      [id]: { ...prev[id], [field]: value, _dirty: true, _saved: false },
    }));
  };

  const buildEntry = (id, lr) => ({
    id,
    lrNo: lr.lrNo.trim(),
    lrDate: lr.lrDate || null,
    baleNo: lr.baleNo || '',
    weight: Number(lr.weight) || 0,
    freight: Number(lr.freight) || 0,
    transport: lr.transport || '',
    station: lr.station || '',
    haste: lr.haste || '',
    remarks: lr.remarks || '',
  });

  const handleSaveAll = useCallback(async () => {
    const entries = Object.entries(lrData)
      .filter(([, lr]) => lr._dirty && lr.lrNo?.trim())
      .map(([id, lr]) => buildEntry(id, lr));

    if (entries.length === 0) {
      toast.warn('Koi LR number nahi dala. Pehle LR No. bharo.');
      return;
    }
    setSaving(true);
    try {
      const res = await saveLrEntries(entries);
      toast.success(`${entries.length} bill(s) ka LR save ho gaya!${res.offline ? ' (offline — internet aate hi upload hoga)' : ''}`);
      const savedIds = new Set(entries.map((e) => String(e.id)));
      entries.forEach((entry) => {
        const bill = pendingBills.find((b) => String(b._id || b.id) === String(entry.id));
        if (bill) {
          savedKeep.current.set(String(entry.id), { ...bill, ...entry, lrNo: entry.lrNo });
        }
      });
      // Synchronously update Zustand store so sales has the LR info immediately
      useStore.setState((state) => ({
        sales: (state.sales || []).map((s) => {
          const entry = entries.find((e) => String(e.id) === String(s._id || s.id));
          return entry ? { ...s, ...entry } : s;
        }),
      }));
      await fetchSales();
      setLrData((prev) => {
        const next = { ...prev };
        savedIds.forEach((id) => {
          const key = Object.keys(next).find((k) => String(k) === id) || id;
          if (next[key]) next[key] = { ...next[key], _saved: true, _dirty: false };
        });
        return next;
      });
      if (onSaved) onSaved(entries.length);
    } catch (err) {
      toast.error(err?.message || 'Save karte waqt error aaya');
    } finally {
      setSaving(false);
    }
  }, [lrData, fetchSales, onSaved, pendingBills]);

  const handleSaveRow = useCallback(async (bill) => {
    const id = bill._id || bill.id;
    const lr = lrData[id];
    if (!lr?.lrNo?.trim()) {
      toast.warn('LR Number required');
      return;
    }
    setSaving(true);
    try {
      const res = await saveLrEntries([buildEntry(id, lr)]);
      toast.success(`Bill #${bill.invoiceNo} ka LR save!${res.offline ? ' (offline — internet aate hi upload hoga)' : ''}`);
      const updatedRow = { ...bill, ...buildEntry(id, lr) };
      savedKeep.current.set(String(id), updatedRow);
      // Synchronously update Zustand store so sales has the LR info immediately
      useStore.setState((state) => ({
        sales: (state.sales || []).map((s) =>
          String(s._id || s.id) === String(id) ? { ...s, ...buildEntry(id, lr) } : s
        ),
      }));
      await fetchSales();
      setLrData((prev) => ({
        ...prev,
        [id]: { ...prev[id], _saved: true, _dirty: false },
      }));
      if (onSaved) onSaved(1);
      setTimeout(() => {
        viewBtnRefs.current[id]?.focus();
      }, 40);
    } catch (err) {
      toast.error(err?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }, [lrData, fetchSales, onSaved]);

  const COLS = [
    // Only LR No is editable; Transport and LR Date are read-only display.
    { key: 'transport', label: 'Transport', type: 'text',   width: '24%', readOnly: true },
    { key: 'lrDate',    label: 'LR Date',   type: 'date',   width: '12%', readOnly: true },
    { key: 'lrNo',      label: 'LR No.',    type: 'text',   width: '14%', required: true },
  ];

  const focusCell = (rowIdx, colIdx = 2) => {
    const el = cellRefs.current[`${rowIdx}-${colIdx}`];
    if (!el || el.disabled) return false;
    el.focus();
    if (typeof el.select === 'function' && el.type !== 'date') {
      try { el.select(); } catch { /* date inputs */ }
    }
    return true;
  };

  const handleCellKeyDown = (e, rowIdx, colIdx) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose?.();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    // arrows: up / down change bill, left / right change column once the cursor is at the edge of the text
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const row = rowIdx + (e.key === 'ArrowDown' ? 1 : -1);
      if (row >= 0 && row < filtered.length) { e.preventDefault(); e.stopPropagation(); focusCell(row, colIdx); }
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const el = e.target;
      const len = String(el.value ?? '').length;
      const caretless = el.selectionStart == null || (el.selectionStart === 0 && el.selectionEnd === len);
      const atEdge = caretless || (e.key === 'ArrowLeft' ? el.selectionStart === 0 : el.selectionEnd === len);
      const col = colIdx + (e.key === 'ArrowRight' ? 1 : -1);
      if (atEdge && col >= 0 && col < COLS.length) { e.preventDefault(); e.stopPropagation(); focusCell(rowIdx, col); }
      return;
    }
    if (e.key !== 'Enter' && e.key !== 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    const backward = e.shiftKey;
    if (backward) {
      if (rowIdx > 0) focusCell(rowIdx - 1, 2);
      return;
    }
    const bill = filtered[rowIdx];
    const bid = bill?._id || bill?.id;
    const isSavedRow = Boolean(lrData[bid]?._saved);
    if (!isSavedRow && saveBtnRefs.current[bid] && !saveBtnRefs.current[bid].disabled) {
      saveBtnRefs.current[bid].focus();
      return;
    }
    if (viewBtnRefs.current[bid]) {
      viewBtnRefs.current[bid].focus();
      return;
    }
    if (rowIdx < filtered.length - 1) {
      focusCell(rowIdx + 1, 2);
      return;
    }
    document.querySelector('[data-lr-save-all]')?.focus();
  };

  const didFocusRef = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      didFocusRef.current = false;
      return undefined;
    }
    if (didFocusRef.current || filtered.length === 0) return undefined;
    didFocusRef.current = true;
    const t = setTimeout(() => focusCell(0, 0), 40);
    return () => clearTimeout(t);
  }, [isOpen, filtered.length]);

  const dirtyCount = Object.values(lrData).filter((v) => v._dirty && v.lrNo?.trim()).length;

  if (!isOpen) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[10060] flex items-center justify-center bg-black/60 p-2"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-lg shadow-2xl border-2 border-[#1a3353] flex flex-col overflow-hidden"
        style={{ width: '98vw', maxWidth: '1380px', maxHeight: '90vh' }}
        data-erp-dialog
        data-enter-nav="off"
        role="dialog"
        aria-label="LR Entry"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose?.();
          }
        }}
      >
        {/* Header */}
        <div className="bg-[#1a3353] text-white px-4 py-2.5 flex items-center justify-between shrink-0 gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <span className="bg-amber-400 text-slate-900 font-black px-2 py-0.5 rounded text-[11px] tracking-wide uppercase">
              LR ENTRY
            </span>
            <h2 className="font-bold text-sm uppercase tracking-widest hidden sm:inline">
              LR Registry
            </h2>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-300 text-xs font-semibold">FY:</span>
              <select
                value={selectedFy}
                onChange={(e) => setSelectedFy(e.target.value)}
                className="bg-[#243f5c] border border-slate-500 text-amber-300 font-bold text-xs rounded px-2 py-1 focus:outline-none focus:border-amber-400 cursor-pointer"
                title="Select Financial Year"
              >
                {availableFys.map((fy) => (
                  <option key={fy} value={fy}>
                    FY {fy} {fy === currentFy ? '(Current)' : ''}
                  </option>
                ))}
                <option value="ALL">All Financial Years</option>
              </select>
            </div>
            {/* Status pills: Pending, Done, All */}
            <div className="flex items-center bg-[#13263d] rounded p-0.5 border border-slate-600">
              <button
                type="button"
                onClick={() => setStatusFilter('pending')}
                className={`px-2.5 py-0.5 rounded text-[10px] font-bold uppercase transition-colors ${
                  statusFilter === 'pending'
                    ? 'bg-amber-400 text-slate-900 shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Pending ({fyCounts.pending})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('done')}
                className={`px-2.5 py-0.5 rounded text-[10px] font-bold uppercase transition-colors ${
                  statusFilter === 'done'
                    ? 'bg-emerald-500 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Done ({fyCounts.done})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-2.5 py-0.5 rounded text-[10px] font-bold uppercase transition-colors ${
                  statusFilter === 'all'
                    ? 'bg-blue-600 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                All ({fyCounts.total})
              </button>
            </div>
            <span className="text-slate-400 text-xs">
              ({filtered.length} showing)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Search party / bill..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  e.stopPropagation();
                  focusCell(0, 0);
                }
              }}
              className="px-2.5 py-1 rounded text-xs bg-[#243f5c] border border-slate-500 text-white placeholder-slate-400 focus:outline-none focus:border-amber-400 w-48"
            />
            <button
              onClick={onClose}
              className="text-slate-300 hover:text-white px-2 py-1 rounded text-lg font-bold"
              title="Close (Esc)"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-slate-400">
              <span className="text-5xl mb-4">{statusFilter === 'pending' ? '✅' : '📄'}</span>
              <p className="text-base font-semibold">
                {statusFilter === 'pending'
                  ? `FY ${selectedFy === 'ALL' ? 'me sabhi' : selectedFy} bills ka LR entry ho chuka hai!`
                  : statusFilter === 'done'
                  ? `FY ${selectedFy === 'ALL' ? '' : selectedFy} me koi LR entered bill nahi mila.`
                  : `FY ${selectedFy === 'ALL' ? '' : selectedFy} me koi bill nahi mila.`}
              </p>
              <p className="text-xs mt-1">
                {statusFilter === 'pending'
                  ? 'Koi pending bill nahi mila. Dusre FY ya "All" tab me check karein.'
                  : 'Filter change karke check karein.'}
              </p>
            </div>
          ) : (
            <table className="w-full text-left border-collapse" style={{ fontSize: '11.5px' }}>
              <thead className="sticky top-0 z-10">
                <tr className="bg-[#e8ecf1] border-b-2 border-[#1a3353]">
                  <th className="px-2 py-2 font-bold text-[10px] uppercase text-slate-600 w-6 text-center">#</th>
                  <th className="px-2 py-2 font-bold text-[10px] uppercase text-slate-600" style={{ width: '9%' }}>Date</th>
                  <th className="px-2 py-2 font-bold text-[10px] uppercase text-slate-600" style={{ width: '20%' }}>Party</th>
                  {COLS.map((c) => (
                    <th key={c.key} className="px-1 py-2 font-bold text-[10px] uppercase text-slate-600" style={{ width: c.width }}>
                      {c.label}{c.required ? <span className="text-red-500">*</span> : ''}
                    </th>
                  ))}
                  <th className="px-2 py-2 font-bold text-[10px] uppercase text-slate-600 text-center" style={{ width: '5%' }}>Save</th>
                  <th className="px-2 py-2 font-bold text-[10px] uppercase text-slate-600 text-center" style={{ width: '5%' }}>View</th>
                  <th className="px-2 py-2 font-bold text-[10px] uppercase text-slate-600 text-center" style={{ width: '5%' }}>Print</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((bill, rowIdx) => {
                  const id = bill._id || bill.id;
                  const lr = lrData[id] || { ...EMPTY_LR };
                  const party = partyInfo(bill);
                  const isSaved = lr._saved;
                  const isDirty = lr._dirty;
                  const openBill = () => onOpenBill?.(bill);

                  return (
                    <tr
                      key={id}
                      className={`border-b transition-colors ${
                        isSaved
                          ? 'bg-green-50 border-green-200'
                          : isDirty
                          ? 'bg-amber-50 border-amber-200'
                          : rowIdx % 2 === 0
                          ? 'bg-white hover:bg-slate-50'
                          : 'bg-[#f7f9fc] hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-2 py-1 text-center text-slate-400 font-mono text-[10px]">{rowIdx + 1}</td>
                      <td className="px-2 py-1 text-slate-600 text-[11px]">
                        {bill.date ? new Date(bill.date).toLocaleDateString('en-IN') : '—'}
                        <div className="text-[9px] font-mono text-slate-400" title="Bill No">{bill.invoiceNo}</div>
                      </td>
                      <td className="px-2 py-1 font-semibold text-slate-800 truncate max-w-[160px]" title={party.name}>
                        <button type="button" className="text-left hover:underline" onClick={openBill}>
                          {party.name || '—'}
                        </button>
                        {party.broker && (
                          <div className="text-[9px] font-normal text-emerald-700 truncate" title={`Broker: ${party.broker}`}>
                            BRK: {party.broker}
                          </div>
                        )}
                      </td>

                      {COLS.map((col, colIdx) => (
                        <td key={col.key} className="px-1 py-1">
                          {col.readOnly ? (
                            <span className="block px-1.5 py-1 text-[11px] font-mono text-slate-600 truncate">
                              {lr[col.key] || '—'}
                            </span>
                          ) : (
                            <input
                              ref={(el) => { cellRefs.current[`${rowIdx}-${colIdx}`] = el; }}
                              type={col.type}
                              value={lr[col.key] ?? ''}
                              disabled={isSaved || saving}
                              step={col.type === 'number' ? '0.01' : undefined}
                              onChange={(e) => setCell(id, col.key, e.target.value)}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, colIdx)}
                              className={[
                                'w-full px-1.5 py-1 border rounded text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-blue-500',
                                isSaved
                                  ? 'bg-green-100 border-green-300 text-green-800 cursor-default'
                                  : col.required && !lr[col.key] && isDirty
                                  ? 'border-red-400 bg-white'
                                  : 'border-slate-300 bg-white',
                              ].join(' ')}
                              placeholder={col.required ? col.label : ''}
                            />
                          )}
                        </td>
                      ))}

                      <td className="px-1 py-1 text-center whitespace-nowrap">
                        {isSaved ? (
                          <span className="text-[10px] font-bold text-emerald-700">Saved ✓</span>
                        ) : (
                          <button
                            ref={(el) => { saveBtnRefs.current[id] = el; }}
                            onClick={() => handleSaveRow(bill)}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
                                e.preventDefault();
                                viewBtnRefs.current[id]?.focus();
                              } else if (e.key === 'ArrowDown' && rowIdx < filtered.length - 1) {
                                e.preventDefault();
                                focusCell(rowIdx + 1, 2);
                              }
                            }}
                            disabled={saving || !lr.lrNo?.trim()}
                            className="px-2 py-1 bg-blue-600 text-white text-[10px] font-bold rounded hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            Save
                          </button>
                        )}
                      </td>
                      <td className="px-1 py-1 text-center">
                        <button
                          ref={(el) => { viewBtnRefs.current[id] = el; }}
                          type="button"
                          onClick={openBill}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
                              e.preventDefault();
                              printBtnRefs.current[id]?.focus();
                            } else if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              if (rowIdx < filtered.length - 1) focusCell(rowIdx + 1, 2);
                            } else if (e.key === 'ArrowLeft') {
                              e.preventDefault();
                              if (!isSaved) saveBtnRefs.current[id]?.focus();
                            }
                          }}
                          className="px-2 py-1 bg-slate-600 text-white text-[10px] font-bold rounded hover:bg-slate-700"
                          title="Open this sale bill (Right/Tab -> Print, Down -> Next LR No)"
                        >
                          View
                        </button>
                      </td>
                      <td className="px-1 py-1 text-center">
                        <button
                          ref={(el) => { printBtnRefs.current[id] = el; }}
                          type="button"
                          onClick={() => setPrintId(id)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
                              e.preventDefault();
                              if (rowIdx < filtered.length - 1) focusCell(rowIdx + 1, 2);
                            } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
                              e.preventDefault();
                              viewBtnRefs.current[id]?.focus();
                            }
                          }}
                          className="px-2 py-1 bg-emerald-700 text-white text-[10px] font-bold rounded hover:bg-emerald-800"
                          title="Print this sale bill (Right/Down/Tab -> Next LR No)"
                        >
                          Print
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 bg-[#e8ecf1] border-t-2 border-[#1a3353] px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span>
              <span className="inline-block w-3 h-3 bg-amber-100 border border-amber-300 rounded mr-1" />
              Modified
            </span>
            <span>
              <span className="inline-block w-3 h-3 bg-green-100 border border-green-300 rounded mr-1" />
              Saved
            </span>
            <span className="text-slate-500">Enter next · Shift+Enter back · Tab same · Ctrl+Enter save · Esc close</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-600 font-semibold">
              {dirtyCount} bill{dirtyCount !== 1 ? 's' : ''} ready
            </span>
            <button
              onClick={onClose}
              className="px-4 py-1.5 bg-white border border-slate-400 rounded text-xs font-semibold hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              data-lr-save-all
              data-enter-save
              onClick={handleSaveAll}
              disabled={saving || dirtyCount === 0}
              className="px-6 py-1.5 bg-[#1a3353] text-white text-xs font-bold rounded hover:bg-[#243f5c] disabled:opacity-40 disabled:cursor-not-allowed shadow"
            >
              {saving ? 'Saving...' : `Save All (${dirtyCount})`}
            </button>
          </div>
        </div>
      </div>
      {printId && (
        <SalesPrint
          invoiceId={printId}
          invoice={
            savedKeep.current.get(String(printId)) ||
            (sales || []).find((s) => String(s._id || s.id) === String(printId))
          }
          onClose={() => setPrintId(null)}
        />
      )}
    </div>,
    document.body
  );
};

export default LrEntryModal;
