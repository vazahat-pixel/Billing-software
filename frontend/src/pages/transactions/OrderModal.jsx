import React, { useEffect, useMemo, useRef, useState } from 'react';
import useStore from '../../store/useStore';
import useConfigStore from '../../store/useConfigStore';
import { ERPCombobox } from '../../components/erp';
import ErpWindowedModal from '../../components/erp/ErpWindowedModal';
import ErpFindOverlay from '../../components/erp/ErpFindOverlay';
import useErpBookKeys from '../../hooks/useErpBookKeys';
import { notifyError, notifySuccess, notifyWarning } from '../../utils/notify';
import { erpConfirmDelete } from '../../utils/confirm';
import { printOrder } from './orderPrint';
import {
  ORDER_UNITS, addLessAmount, computeLine, lineStatus, nextOrderNo, normUnit, orderTotals,
} from './orderCalc';
import './order.css';

/**
 * Sales Order / Purchase Order, laid out as JSM's own forms (I_Tran_Sl_Order1, I_Tran_Pu_Order1).
 * Enter walks Order No → Date → Delivery → Party → Broker → Haste → Type → item lines → Add / Less →
 * Remark → Due Days → Transport → City → Save; a blank item line leaves the grid.
 */
const TYPES = [
  'INVOICE (IN STATE)', 'INVOICE (OUT OF STATE)', 'BILL OF SUPPLY (IN STATE)', 'BILL OF SUPPLY (OUT OF STATE)',
  'COMPOSITION SCHEME', 'EXEMPT AND NIL RATED', 'EXPORTER', 'OGS', 'RD',
  'UNREGISTERED INVOICE(IN STATE)', 'UNREGISTERED INVOICE(OUT OF STATE)', 'URD',
];
const ADD_LESS = [
  { key: 'add1', label: 'Add', sign: '+' }, { key: 'add2', label: 'Add', sign: '+' },
  { key: 'less1', label: 'Less', sign: '-' }, { key: 'less2', label: 'Less', sign: '-' },
  { key: 'cst', label: 'Cst', sign: '+' }, { key: 'vat', label: 'Vat', sign: '+' },
];

// x, y, w, h of each box, from the two JSM forms
const SALES = {
  size: [920, 572], delivery: [70, 9, 424], party: [70, 35, 424], address: [70, 61, 424, 46], broker: [70, 112, 424],
  gstin: [508, 12, 230], oldYear: [745, 12, 160], orderNo: [663, 34, 102], date: [810, 34, 103], day: [815, 60, 98],
  haste: [663, 84, 250], type: [663, 111, 250], grid: [0, 138, 920, 158], totals: [4, 298, 900],
  addLess: { add1: [34, 320], add2: [34, 342], less1: [34, 364], less2: [34, 386], cst: [290, 320], vat: [515, 320] },
  detail: [330, 346, 250, 62], bills: [588, 346, 130, 62], sums: [735, 320, 178],
  dueDays: [80, 416, 45], dueDate: [190, 416, 110], remark: [80, 442, 833], remark2: null,
  transport: [80, 470, 320], city: [470, 470, 200], ordNo: [760, 470], buttons: [4, 502, 912],
};
const PURCHASE = {
  ...SALES,
  size: [920, 548], broker: [70, 106, 424], address: [70, 61, 424, 40], type: [663, 106, 250],
  grid: [0, 133, 920, 158], totals: [4, 293, 900],
  addLess: { add1: [34, 315], add2: [34, 337], less1: [34, 359], less2: [34, 381], cst: [290, 315], vat: [290, 337] },
  detail: null, bills: null, sums: [735, 315, 178],
  dueDays: [593, 359, 45], dueDate: [593, 381, 110], remark: [80, 410, 380], remark2: [540, 410, 373],
  transport: [80, 438, 320], city: [470, 438, 200], ordNo: [760, 438], buttons: [4, 476, 912],
};

const isoOf = (d) => (d ? String(d).split('T')[0] : '');
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0];
};
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + (Number(n) || 0));
  return d.toISOString().split('T')[0];
};
const weekday = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { weekday: 'long' });
};
const fmtDay = (d) => isoOf(d).split('-').reverse().join('/');
const money = (n) => Number(n || 0).toFixed(2);
const idOf = (v) => String(v?._id || v?.id || v || '');
const numOf = (o) => parseInt(String(o.orderNo).replace(/\D/g, ''), 10) || 0;
const isBroker = (p) => /broker/i.test(p.type || '') || /broker/i.test(p.group || '');

const blankLine = () => ({ key: Math.random().toString(36).slice(2), itemId: '', design: '', fold: '', cut: '', pcs: '', mts: '', rate: '', unit: 'MTRS', amount: 0 });
const blankAddLess = () => Object.fromEntries(ADD_LESS.map((a) => [a.key, { key: a.key, sign: a.sign, per: '', amount: '' }]));
const blankHead = () => ({
  orderNo: '', date: today(), deliveryPartyId: '', partyId: '', brokerId: '', haste: '', gstType: TYPES[0],
  detail: '', remarks: '', remarks2: '', dueDays: '', dueDate: '', transport: '', city: '', lastYear: '',
});

const at = ([x, y, w, h = 22]) => ({ position: 'absolute', left: x, top: y, width: w, height: h });
const Label = ({ box, dx = 62, children }) => (box ? (
  <span className="jsm-order-label" style={{ left: box[0] - dx, top: box[1] + 3, width: dx - 4 }}>{children}</span>
) : null);

export default function OrderModal({ isOpen, onClose, initialType = 'Sales' }) {
  const {
    parties, items, orders, sales, addOrder, updateOrder, deleteOrder, fetchParties, fetchItems, fetchOrders,
  } = useStore();
  const company = useConfigStore((s) => s.companySettings);
  const type = initialType === 'Purchase' ? 'Purchase' : 'Sales';
  const isSales = type === 'Sales';
  const L = isSales ? SALES : PURCHASE;

  const [mode, setMode] = useState('View');
  const [orderId, setOrderId] = useState('');
  const [head, setHead] = useState(blankHead);
  const [lines, setLines] = useState(() => [blankLine()]);
  const [addLess, setAddLess] = useState(blankAddLess);
  const [saving, setSaving] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [findIdx, setFindIdx] = useState(0);
  const formRef = useRef(null);
  const newBtnRef = useRef(null);
  const orderNoRef = useRef(null);
  const afterGridRef = useRef(null);
  const locked = mode === 'View';

  const list = useMemo(() => (orders || [])
    .filter((o) => o.orderType === type)
    .sort((a, b) => numOf(a) - numOf(b) || new Date(a.date) - new Date(b.date)), [orders, type]);
  const current = list.find((o) => idOf(o) === orderId) || null;

  const focusSoon = (get) => setTimeout(() => { const el = get(); el?.focus(); el?.select?.(); }, 60);
  const inForm = (sel) => () => formRef.current?.querySelector(sel);

  const clear = (nextMode, orderNo = '') => {
    setOrderId('');
    setHead({ ...blankHead(), orderNo });
    setLines([blankLine()]);
    setAddLess(blankAddLess());
    setMode(nextMode);
  };

  const load = (o) => {
    if (!o) return;
    setOrderId(idOf(o));
    setHead({
      orderNo: o.orderNo || '', date: isoOf(o.date), deliveryPartyId: idOf(o.deliveryPartyId), partyId: idOf(o.partyId),
      brokerId: idOf(o.brokerId), haste: o.haste || '', gstType: o.gstType || '', detail: o.detail || '', remarks: o.remarks || '',
      remarks2: o.remarks2 || '', dueDays: o.dueDays || '', dueDate: isoOf(o.dueDate), transport: o.transport || '', city: o.city || '',
      lastYear: o.lastYear || '',
    });
    setLines((o.items || []).map((l) => ({
      ...blankLine(),
      ...l,
      itemId: idOf(l.itemId),
      unit: normUnit(l.unit),
      mts: l.mts || l.kgs || '',
      pcs: l.pcs || '',
      cut: l.cut || '',
      fold: l.fold || '',
      rate: l.rate || '',
    })));
    const al = blankAddLess();
    (o.addLess || []).forEach((a) => { if (al[a.key]) al[a.key] = { key: a.key, sign: a.sign, per: a.per || '', amount: a.amount || '' }; });
    // an order saved without the breakdown (imported, or from the old screen) keeps its totals on the first lines
    if (!(o.addLess || []).length) {
      if (o.totalAdd) al.add1.amount = o.totalAdd;
      if (o.totalLess) al.less1.amount = o.totalLess;
    }
    setAddLess(al);
    setMode('View');
  };

  const startNew = () => {
    clear('Add', nextOrderNo(list));
    focusSoon(() => orderNoRef.current);
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    let live = true;
    setFindOpen(false);
    clear('View');
    if (!(parties || []).length) fetchParties();
    if (!(items || []).length) fetchItems();
    // JSM opens on the last order with the cursor on New
    Promise.resolve(fetchOrders()).then((rows) => {
      if (!live) return;
      const own = (rows || []).filter((o) => o.orderType === type);
      if (own.length) load(own.reduce((a, b) => (numOf(b) >= numOf(a) ? b : a)));
      focusSoon(() => newBtnRef.current);
    });
    return () => { live = false; };
  }, [isOpen, type]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map((parties || []).map((p) => [idOf(p), p])), [parties]);
  const optionsOf = (rows) => rows.map((p) => ({ value: idOf(p), label: p.name || '', meta: p.city || '' })).sort((a, b) => a.label.localeCompare(b.label));
  const partyOptions = useMemo(() => optionsOf((parties || []).filter((p) => !isBroker(p))), [parties]);
  const brokerOptions = useMemo(() => optionsOf((parties || []).filter(isBroker)), [parties]);
  const itemOptions = useMemo(() => (items || []).map((i) => ({ value: idOf(i), label: i.name || i.itemName || '', meta: i.hsnCode || '' }))
    .sort((a, b) => a.label.localeCompare(b.label)), [items]);

  const party = byId.get(head.partyId);
  const totals = orderTotals(lines, Object.values(addLess));
  const setVal = (k, v) => setHead((h) => ({ ...h, [k]: v ?? '' }));
  const set = (k) => (e) => setVal(k, e.target.value);
  const setDate = (e) => {
    const v = e.target.value;
    setHead((h) => ({ ...h, date: v, dueDate: Number(h.dueDays) > 0 ? addDays(v, h.dueDays) : h.dueDate }));
  };
  const setDueDays = (e) => {
    const v = e.target.value;
    setHead((h) => ({ ...h, dueDays: v, dueDate: v === '' ? '' : addDays(h.date, v) }));
  };

  const pickParty = (id) => {
    const p = byId.get(String(id));
    setHead((h) => {
      if (String(id || '') === h.partyId) return h;
      const own = String(company?.gstin || '').slice(0, 2);
      const his = String(p?.gstin || '').slice(0, 2);
      const outside = own && /^\d\d$/.test(his) && own !== his;
      const days = Number(p?.dueDays) > 0 ? p.dueDays : '';
      return {
        ...h,
        partyId: id || '',
        brokerId: byId.has(String(p?.brokerId || '')) ? String(p.brokerId) : '',
        haste: p?.haste || '',
        transport: p?.transport || '',
        city: p?.city || '',
        gstType: outside ? 'INVOICE (OUT OF STATE)' : 'INVOICE (IN STATE)',
        ...(days ? { dueDays: days, dueDate: addDays(h.date, days) } : {}),
      };
    });
  };

  const patchLine = (idx, patch, changed) => setLines((ls) => ls.map((l, i) => (i === idx ? computeLine({ ...l, ...patch }, changed) : l)));
  const pickItem = (idx, id) => {
    const it = (items || []).find((i) => idOf(i) === String(id));
    const same = lines[idx]?.itemId === String(id || '');
    patchLine(idx, { itemId: id || '', ...(same ? {} : { unit: normUnit(it?.unit), rate: (isSales ? it?.salesRate : it?.purchaseRate) || '' }) });
  };
  const removeLine = (idx) => {
    if (locked) return;
    setLines((ls) => (ls.length > 1 ? ls.filter((_, i) => i !== idx) : [blankLine()]));
    focusSoon(() => formRef.current?.querySelectorAll('[data-line-grid] tbody tr')[Math.max(0, idx - 1)]?.querySelector('input'));
  };
  // Enter on a blank item: the lines are done, on to Add / Less
  const leaveGrid = () => {
    if (!lines.some((l) => l.itemId)) { notifyWarning('Select an item first'); return; }
    setLines((ls) => ls.filter((l) => l.itemId));
    focusSoon(() => afterGridRef.current);
  };

  // typing an amount replaces the %; typing a % works the amount out
  const setAL = (key, field) => (e) => {
    const v = e.target.value;
    setAddLess((a) => ({
      ...a,
      [key]: { ...a[key], [field]: v, ...(field === 'amount' ? { per: '' } : {}), ...(field === 'per' && !v ? { amount: '' } : {}) },
    }));
  };

  const save = async () => {
    if (locked || saving) return;
    if (!head.partyId) { notifyWarning('Please select the Party'); focusSoon(inForm('[data-box="party"] input')); return; }
    const filled = lines.filter((l) => l.itemId);
    if (!filled.length) { notifyWarning('Please enter at least one item'); focusSoon(inForm('[data-line-grid] tbody input')); return; }
    const payload = {
      orderType: type,
      ...head,
      orderNo: String(head.orderNo || '').trim(),
      deliveryPartyId: head.deliveryPartyId || null,
      deliveryName: byId.get(head.deliveryPartyId)?.name || '',
      brokerId: head.brokerId || null,
      brokerName: byId.get(head.brokerId)?.name || '',
      dueDate: head.dueDate || null,
      items: filled.map((l) => ({
        ...l,
        key: undefined,
        fold: Number(l.fold) || 0,
        cut: Number(l.cut) || 0,
        pcs: Number(l.pcs) || 0,
        mts: Number(l.mts) || 0,
        kgs: l.unit === 'KGS' ? Number(l.mts) || 0 : 0,
        rate: Number(l.rate) || 0,
      })),
      addLess: Object.values(addLess)
        .map((a) => ({ ...a, per: Number(a.per) || 0, amount: addLessAmount(a, totals.gross) }))
        .filter((a) => a.per || a.amount),
      grossAmount: totals.gross,
      totalAdd: totals.totalAdd,
      totalLess: totals.totalLess,
      roundOff: totals.roundOff,
      totalAmount: totals.net,
    };
    setSaving(true);
    try {
      const saved = mode === 'Edit' ? await updateOrder(orderId, payload) : await addOrder(payload);
      notifySuccess(`${type} Order ${saved.orderNo} saved`);
      load(saved);
      focusSoon(() => newBtnRef.current);
    } catch (err) {
      notifyError(err?.response?.data?.message || err?.message || 'Order could not be saved');
    } finally {
      setSaving(false);
    }
  };

  const edit = () => {
    if (!current) return;
    setMode('Edit');
    focusSoon(() => orderNoRef.current);
  };
  const cancel = () => {
    const back = current || list[list.length - 1];
    if (back) load(back); else clear('View');
    focusSoon(() => newBtnRef.current);
  };
  const remove = async () => {
    if (!current || !(await erpConfirmDelete(`${type} Order ${current.orderNo}`))) return;
    try {
      const i = list.indexOf(current);
      const next = list[i + 1] || list[i - 1];
      await deleteOrder(orderId);
      notifySuccess(`${type} Order ${current.orderNo} deleted`);
      if (next) load(next); else clear('View');
    } catch (err) {
      notifyError(err?.response?.data?.message || err?.message || 'Order could not be deleted');
    }
  };
  const go = (to) => {
    const i = list.findIndex((o) => idOf(o) === orderId);
    const last = list.length - 1;
    const target = { first: 0, last, prev: i < 0 ? last : Math.max(0, i - 1), next: i < 0 ? last : Math.min(last, i + 1) }[to];
    load(list[target]);
  };

  const openFind = () => {
    setFindText('');
    setFindIdx(Math.max(0, list.findIndex((o) => idOf(o) === orderId)));
    setFindOpen(true);
  };
  const closeFind = () => { setFindOpen(false); focusSoon(() => newBtnRef.current); };
  const found = useMemo(() => {
    const q = findText.trim().toLowerCase();
    return list.filter((o) => !q || [o.orderNo, o.partyId?.name, o.brokerName, fmtDay(o.date)].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [list, findText]);
  const findKey = (e) => {
    const step = { ArrowDown: 1, '+': 1, PageDown: 10, ArrowUp: -1, '-': -1, PageUp: -10 }[e.key];
    if (!step && e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    if (step) setFindIdx((i) => Math.min(Math.max(0, i + step), Math.max(0, found.length - 1)));
    else if (e.key === 'Escape') closeFind();
    else if (found[findIdx]) { load(found[findIdx]); closeFind(); }
  };

  useErpBookKeys({ isOpen, mode, showFind: findOpen, onFind: openFind, onNew: startNew, onPrev: () => go('prev'), onNext: () => go('next') });

  const print = (copy = '') => {
    if (!current) return;
    printOrder({
      copy,
      type,
      order: current,
      party,
      broker: byId.get(idOf(current.brokerId))?.name || current.brokerName || '',
      company,
      items: lines.filter((l) => l.itemId).map((l) => {
        const it = (items || []).find((i) => idOf(i) === l.itemId);
        return { ...l, name: it?.name || '', hsn: it?.hsnCode || '' };
      }),
      totals,
    });
  };

  if (!isOpen) return null;

  const textBox = (box, field) => (box ? (
    <input type="text" className="classic-erp-input" style={at(box)} value={head[field] || ''} onChange={set(field)} disabled={locked} />
  ) : null);
  const bills = isSales && current ? (sales || []).filter((s) => idOf(s.orderId) === orderId).map((s) => s.invoiceNo) : [];
  const title = `${type} Order`;
  const numCell = (row, idx, f) => (
    <td><input type="number" step="any" className="classic-erp-input is-num" value={row[f] ?? ''} disabled={locked} onChange={(e) => patchLine(idx, { [f]: e.target.value }, f)} /></td>
  );
  const sums = [['Gross Amt', totals.gross], ['Total Add', totals.totalAdd], ['Total Less', totals.totalLess], ['Round off', totals.roundOff], ['Net Amount', totals.net]];
  const btn = (caption, onClick, disabled, extra = {}) => (
    <button type="button" className="classic-erp-btn" onClick={onClick} disabled={disabled} {...extra}>{caption}</button>
  );

  return (
    <>
      <ErpWindowedModal isOpen={isOpen} onClose={onClose} title={title} windowId={`order-${type}`} initialSize={{ w: L.size[0] + 16, h: L.size[1] + 40 }}>
        {({ WindowControls }) => (
          <div className="classic-erp-window jsm-order flex flex-col h-full min-h-0 !max-h-none" data-erp-bill data-erp-mode={mode} data-form-enter-nav ref={formRef}>
            <div className="classic-erp-header shrink-0">
              <span className="erp-window-title truncate">{title} — {mode === 'Add' ? 'New' : mode}</span>
              <WindowControls />
            </div>
            <div className="jsm-order-scroll">
              <div className="jsm-order-form" style={{ width: L.size[0], height: L.size[1] }}>
                <Label box={L.orderNo} dx={72}>Order No.</Label>
                <input ref={orderNoRef} type="text" className="classic-erp-input font-bold" style={at(L.orderNo)} value={head.orderNo} onChange={set('orderNo')} disabled={locked} />
                <Label box={L.date} dx={42}>Date</Label>
                <input type="date" className="classic-erp-input" style={at(L.date)} value={head.date} onChange={setDate} disabled={locked} />
                <span className="jsm-order-label is-left" style={{ left: L.day[0], top: L.day[1], width: L.day[2] }}>{weekday(head.date)}</span>

                <Label box={L.delivery}>Delivery</Label>
                <div style={at(L.delivery)} data-box="delivery">
                  <ERPCombobox value={head.deliveryPartyId} onChange={(v) => setVal('deliveryPartyId', v)} options={partyOptions} disabled={locked} placeholder="" allowClear optional />
                </div>
                <Label box={L.party}>Party</Label>
                <div style={at(L.party)} data-box="party">
                  <ERPCombobox value={head.partyId} onChange={pickParty} options={partyOptions} disabled={locked} placeholder="Search party…" />
                </div>
                <div className="jsm-order-address" style={at(L.address)}>{[party?.address, party?.city, party?.state].filter(Boolean).join(', ')}</div>
                <span className="jsm-order-label is-left" style={{ left: L.gstin[0], top: L.gstin[1], width: L.gstin[2] }}>GSTIN : {party?.gstin || ''}</span>
                <span className="jsm-order-label is-left" style={{ left: L.oldYear[0], top: L.oldYear[1], width: L.oldYear[2] }}>{head.lastYear ? `Old Year : ${head.lastYear}` : ''}</span>
                <Label box={L.broker}>Broker</Label>
                <div style={at(L.broker)} data-box="broker">
                  <ERPCombobox value={head.brokerId} onChange={(v) => setVal('brokerId', v)} options={brokerOptions} disabled={locked} placeholder="" allowClear optional />
                </div>
                <Label box={L.haste}>Haste</Label>
                {textBox(L.haste, 'haste')}
                <Label box={L.type}>Type</Label>
                <select className="classic-erp-select" style={at(L.type)} value={head.gstType} onChange={set('gstType')} disabled={locked}>
                  {(TYPES.includes(head.gstType) ? TYPES : [head.gstType, ...TYPES]).map((t) => <option key={t} value={t}>{t}</option>)}
                </select>

                <div className="jsm-order-grid" style={at(L.grid)}>
                  <table data-line-grid>
                    <thead>
                      <tr>
                        <th style={{ width: 38 }}>SrNo</th>
                        <th>Item Name</th>
                        <th style={{ width: 110 }}>Design</th>
                        {!isSales && <th style={{ width: 52 }}>Fold</th>}
                        {!isSales && <th style={{ width: 58 }}>Cut</th>}
                        <th style={{ width: 66 }}>Pcs</th>
                        <th style={{ width: 80 }}>Qty</th>
                        <th style={{ width: 74 }}>Rate</th>
                        <th style={{ width: 76 }}>Per/Unit</th>
                        <th style={{ width: 98 }}>Amount</th>
                        <th style={{ width: 44 }} title="C = Clear, P = Pending">Stock</th>
                        <th style={{ width: 22 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((row, idx) => (
                        <tr key={row._id || row.key}>
                          <td className="is-center">{idx + 1}</td>
                          <td><ERPCombobox value={row.itemId} onChange={(v) => pickItem(idx, v)} options={itemOptions} disabled={locked} placeholder="" optional onEnterEmpty={leaveGrid} /></td>
                          <td><input type="text" className="classic-erp-input" value={row.design || ''} disabled={locked} onChange={(e) => patchLine(idx, { design: e.target.value })} /></td>
                          {!isSales && numCell(row, idx, 'fold')}
                          {!isSales && numCell(row, idx, 'cut')}
                          {numCell(row, idx, 'pcs')}
                          {numCell(row, idx, 'mts')}
                          {numCell(row, idx, 'rate')}
                          <td>
                            <select className="classic-erp-select" value={row.unit} disabled={locked} onChange={(e) => patchLine(idx, { unit: e.target.value })}>
                              {ORDER_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                            </select>
                          </td>
                          <td className="is-num">{money(row.amount)}</td>
                          <td className="is-center">{row.itemId ? lineStatus(row, mode === 'Add' ? null : current, isSales) : ''}</td>
                          <td className="is-center">
                            {!locked && <button type="button" tabIndex={-1} data-delete-line title="Remove this line (Delete)" onClick={() => removeLine(idx)}>✕</button>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <button type="button" tabIndex={-1} data-add-line hidden disabled={locked} aria-label="Add line" onClick={() => setLines((ls) => [...ls, blankLine()])} />
                </div>
                <div className="jsm-order-total" style={at(L.totals)}>TOTAL PCS : {totals.pcs} / MTS : {totals.mts.toFixed(2)}</div>

                {ADD_LESS.map((a, i) => {
                  const [x, y] = L.addLess[a.key];
                  const v = addLess[a.key];
                  const skip = a.key === 'cst' || a.key === 'vat' ? { 'data-enter-skip': 'true' } : {}; // pre-GST taxes: by mouse or Tab
                  return (
                    <React.Fragment key={a.key}>
                      <span className="jsm-order-label" style={{ left: x - 30, top: y + 2, width: 32 }}>{a.label}</span>
                      <select className="classic-erp-select" aria-label={`${a.label} sign`} data-enter-skip="true" style={at([x + 6, y, 38, 20])} value={v.sign} onChange={setAL(a.key, 'sign')} disabled={locked}>
                        <option value="+">+</option>
                        <option value="-">-</option>
                      </select>
                      <input ref={i === 0 ? afterGridRef : undefined} {...skip} type="number" step="any" aria-label={`${a.label} %`} className="classic-erp-input is-num" style={at([x + 48, y, 56, 20])} value={v.per} onChange={setAL(a.key, 'per')} disabled={locked} placeholder="%" />
                      <input {...skip} type="number" step="any" aria-label={`${a.label} amount`} className="classic-erp-input is-num" style={at([x + 108, y, 100, 20])} value={Number(v.per) > 0 ? addLessAmount(v, totals.gross) : v.amount} onChange={setAL(a.key, 'amount')} disabled={locked} />
                    </React.Fragment>
                  );
                })}
                {sums.map(([t, v], i) => (
                  <div key={t} className={`jsm-order-sum${i === 4 ? ' is-net' : ''}`} style={at([L.sums[0], L.sums[1] + i * 18, L.sums[2], 18])}><span>{t}</span><b>{money(v)}</b></div>
                ))}
                {L.detail && <textarea className="classic-erp-input" aria-label="Detail" data-enter-skip="true" placeholder="Detail" style={{ ...at(L.detail), resize: 'none' }} value={head.detail} onChange={set('detail')} disabled={locked} />}
                {L.bills && <div className="jsm-order-address" style={at(L.bills)}><b>Sales Bill No. List</b><br />{bills.join(', ')}</div>}

                <Label box={L.remark} dx={72}>{isSales ? 'Remark' : 'Remark 1'}</Label>
                {textBox(L.remark, 'remarks')}
                <Label box={L.remark2} dx={72}>Remark 2</Label>
                {textBox(L.remark2, 'remarks2')}
                <Label box={L.dueDays} dx={72}>Due Days</Label>
                <input type="number" min="0" className="classic-erp-input is-num" style={at(L.dueDays)} value={head.dueDays} onChange={setDueDays} disabled={locked} />
                <Label box={L.dueDate} dx={isSales ? 60 : 72}>Due Date</Label>
                <input type="date" className="classic-erp-input" style={at(L.dueDate)} value={head.dueDate} onChange={set('dueDate')} disabled={locked} />
                <Label box={L.transport} dx={76}>Transport</Label>
                {textBox(L.transport, 'transport')}
                <Label box={L.city} dx={50}>City</Label>
                {textBox(L.city, 'city')}
                <span className="jsm-order-label is-left" style={{ left: L.ordNo[0], top: L.ordNo[1] + 3, width: 150 }}>Ord No : <b>{head.orderNo}</b></span>

                <div className="jsm-order-buttons" style={{ left: L.buttons[0], top: L.buttons[1], width: L.buttons[2] }}>
                  <div>
                    {btn('New', startNew, !locked, { ref: newBtnRef })}
                    {btn('Edit', edit, !locked || !current)}
                    {btn(saving ? 'Saving…' : 'Save', save, locked || saving, { 'data-enter-save': true, className: 'classic-erp-btn btn-blue' })}
                    {btn('Cancel', cancel, locked)}
                    {btn('Find', openFind, !locked, { title: 'F3' })}
                    {btn('Delete', remove, !locked || !current, { className: 'classic-erp-btn btn-red' })}
                    {btn('Exit', onClose, false)}
                  </div>
                  <div>
                    {btn('First', () => go('first'), !locked || !list.length)}
                    {btn('Next', () => go('next'), !locked || !list.length)}
                    {btn('Priv', () => go('prev'), !locked || !list.length)}
                    {btn('Last', () => go('last'), !locked || !list.length)}
                    {btn('Print', () => print(), !locked || !current)}
                    {btn('Trans.Copy', () => print('TRANSPORT COPY'), !locked || !current)}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </ErpWindowedModal>
      {findOpen && (
        <ErpFindOverlay
          title={`FIND ${type.toUpperCase()} ORDER`}
          search={findText}
          onSearch={(v) => { setFindText(v); setFindIdx(0); }}
          onKeyDown={findKey}
          countLabel="orders"
          placeholder="Order No, party, broker or date"
          rows={found.map((o) => ({ id: idOf(o), no: o.orderNo, party: o.partyId?.name || '—', meta: fmtDay(o.date), amount: money(o.totalAmount) }))}
          activeIdx={findIdx}
          onSelect={(r) => { load(list.find((o) => idOf(o) === r.id)); closeFind(); }}
          onClose={closeFind}
        />
      )}
    </>
  );
}
