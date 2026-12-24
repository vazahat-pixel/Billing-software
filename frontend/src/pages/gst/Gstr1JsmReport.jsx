import { workingPeriod } from '../../utils/workingPeriod';
import React, { useMemo, useState, useEffect, useRef } from 'react';
import { monthOptions } from '../../jsm/JsmMonthPicker';
import { openPickerOnEnter, pickedFromList, forgetPicker } from '../../utils/selectEnterPicker';
import Modal from '../../components/ui/Modal';
import useStore from '../../store/useStore';
import { notifyError } from '../../utils/notify';
import { toast } from '../../store/useToastStore';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dmy = (v) => { if (!v) return ''; const t = new Date(v); return Number.isNaN(t.getTime()) ? v : `${String(t.getDate()).padStart(2, '0')}-${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][t.getMonth()]}-${t.getFullYear()}`; };
const n2 = (v) => (Number(v) || 0).toFixed(2);

const TABS = ['B2B','B2CL','B2CS','CDNR','CDNU','HSN','HSN B2C','DOCS','EXP','EXEMP'];

const B2B_COLS = [
  { key: 'gstin',          label: 'GSTIN_NO',    w: 160 },
  { key: 'partyName',      label: 'PARTY',        w: 180 },
  { key: 'invoiceNo',      label: 'NCBILL_NO',    w: 90 },
  { key: 'date',           label: 'BILL_DATE',    w: 100, fmt: dmy },
  { key: 'netAmount',      label: 'NET_TOT',      w: 90,  num: true, fmt: n2 },
  { key: 'stateName',      label: 'STATE_NAME',   w: 120 },
  { key: 'reverseCharge',  label: 'RVRS_YN',      w: 70  },
  { key: 'taxRate',        label: 'A_TAX_RATE',   w: 80,  num: true },
  { key: 'invType',        label: 'INV_TYPE',     w: 110 },
];
const B2CL_COLS = [
  { key: 'invoiceNo',  label: 'BILL_NO',    w: 90 },
  { key: 'date',       label: 'BILL_DATE',  w: 100, fmt: dmy },
  { key: 'stateName',  label: 'POS',        w: 120 },
  { key: 'taxRate',    label: 'TAX_RATE',   w: 80,  num: true },
  { key: 'taxableAmount', label: 'TAXABLE', w: 110, num: true, fmt: n2 },
  { key: 'igst',       label: 'IGST',       w: 100, num: true, fmt: n2 },
  { key: 'netAmount',  label: 'BILL_AMT',   w: 110, num: true, fmt: n2 },
];
const B2CS_COLS = [
  { key: 'typ',       label: 'TYPE',     w: 60  },
  { key: 'pos',       label: 'POS',      w: 120 },
  { key: 'taxRate',   label: 'TAX_RATE', w: 80, num: true },
  { key: 'taxableAmount', label: 'TAXABLE', w: 110, num: true, fmt: n2 },
  { key: 'cgst',     label: 'CGST',     w: 100, num: true, fmt: n2 },
  { key: 'sgst',     label: 'SGST',     w: 100, num: true, fmt: n2 },
  { key: 'igst',     label: 'IGST',     w: 100, num: true, fmt: n2 },
];
const CDNR_COLS = [
  { key: 'gstin',    label: 'GSTIN_NO',  w: 160 },
  { key: 'partyName',label: 'PARTY',     w: 160 },
  { key: 'noteNo',   label: 'NOTE_NO',   w: 80  },
  { key: 'noteDate', label: 'NOTE_DATE', w: 100, fmt: dmy },
  { key: 'noteType', label: 'NOTE_TYPE', w: 80  },
  { key: 'taxRate',  label: 'TAX_RATE',  w: 80, num: true },
  { key: 'taxableAmount', label: 'TAXABLE', w: 110, num: true, fmt: n2 },
  { key: 'cgst',    label: 'CGST',      w: 100, num: true, fmt: n2 },
  { key: 'sgst',    label: 'SGST',      w: 100, num: true, fmt: n2 },
  { key: 'igst',    label: 'IGST',      w: 100, num: true, fmt: n2 },
  { key: 'netAmount',label: 'NOTE_AMT', w: 110, num: true, fmt: n2 },
];
const HSN_COLS = [
  { key: 'hsn_sc', label: 'HSN',       w: 100 },
  { key: 'desc',   label: 'DESCRIPTION', w: 200 },
  { key: 'uqc',   label: 'UQC',        w: 60  },
  { key: 'qty',   label: 'QTY',        w: 80, num: true },
  { key: 'txval', label: 'TAXABLE',    w: 110, num: true, fmt: n2 },
  { key: 'camt',  label: 'CGST',       w: 100, num: true, fmt: n2 },
  { key: 'samt',  label: 'SGST',       w: 100, num: true, fmt: n2 },
  { key: 'iamt',  label: 'IGST',       w: 100, num: true, fmt: n2 },
];
const DOCS_COLS = [
  { key: 'docType', label: 'DOC_TYPE',   w: 200 },
  { key: 'from',    label: 'FROM',       w: 100 },
  { key: 'to',      label: 'TO',         w: 100 },
  { key: 'totnum',  label: 'TOTAL',      w: 80, num: true },
  { key: 'cancel',  label: 'CANCELLED',  w: 80, num: true },
  { key: 'net_issue', label: 'NET_ISSUED', w: 80, num: true },
];
const EXP_COLS = [
  { key: 'exportType', label: 'EXP_TYPE', w: 80  },
  { key: 'invoiceNo',  label: 'BILL_NO',  w: 90  },
  { key: 'date',       label: 'BILL_DATE',w: 100, fmt: dmy },
  { key: 'taxRate',    label: 'TAX_RATE', w: 80, num: true },
  { key: 'taxableAmount', label: 'TAXABLE', w: 110, num: true, fmt: n2 },
  { key: 'igst',       label: 'IGST',    w: 100, num: true, fmt: n2 },
  { key: 'invoiceValue', label: 'BILL_AMT',w: 110, num: true, fmt: n2 },
];
const EXEMP_COLS = [
  { key: 'description', label: 'DESCRIPTION', w: 300 },
  { key: 'nilRated',    label: 'NIL_RATED',   w: 110, num: true, fmt: n2 },
  { key: 'exempted',    label: 'EXEMPTED',     w: 110, num: true, fmt: n2 },
  { key: 'nonGst',      label: 'NON_GST',      w: 110, num: true, fmt: n2 },
];

const COLS_MAP = { B2B: B2B_COLS, B2CL: B2CL_COLS, B2CS: B2CS_COLS, CDNR: CDNR_COLS, CDNU: CDNR_COLS, HSN: HSN_COLS, 'HSN B2C': HSN_COLS, DOCS: DOCS_COLS, EXP: EXP_COLS, EXEMP: EXEMP_COLS };

const flat = (data, tab) => {
  const p = data?.payload || data || {};
  switch (tab) {
    case 'B2B': return p.b2bRows || [];
    case 'B2CL': return p.b2clRows || [];
    case 'B2CS': return (p.b2cs || []).map((r) => ({
      ...r,
      pos: r.pos_name || r.pos,
      taxRate: r.rt,
      taxableAmount: r.txval,
      cgst: r.camt,
      sgst: r.samt,
      igst: r.iamt,
    }));
    case 'CDNR': return p.cdnrRows || [];
    case 'CDNU': return p.cdnuRows || [];
    case 'HSN': return p.hsnRows || p.hsn?.data || [];
    case 'HSN B2C': return p.hsnB2cRows || p.hsn?.data || [];
    case 'DOCS': return p.docsRows || [];
    case 'EXP': return p.expRows || [];
    case 'EXEMP': return p.exempRows || [];
    default: return [];
  }
};

const SALES_TABS = new Set(['B2B', 'B2CL', 'B2CS']);

/**
 * JSM DataGridView: one current cell, moved with the keyboard — Up / Down / Left / Right, Home / End (row start / end),
 * Ctrl+Home / Ctrl+End (first / last row), PageUp / PageDown; Enter on a sales row opens its bill. A click selects the cell.
 */
const Grid = React.forwardRef(({ cols, rows, tab, onOpenInvoice }, ref) => {
  const th = 'px-1.5 py-[2px] border border-[#888] text-left text-[11px] font-bold whitespace-nowrap bg-[#e0e0e0] text-black';
  const td = (num) => `px-1.5 py-[1px] border border-[#ccc] text-[11px] whitespace-nowrap${num ? ' text-right tabular-nums' : ''}`;
  const [cur, setCur] = useState({ r: 0, c: 0 });
  const boxRef = useRef(null);
  React.useImperativeHandle(ref, () => ({ focus: () => boxRef.current?.focus() }), []);
  // a new tab / new data starts again on the first cell, as JSM's grid does
  useEffect(() => { setCur({ r: 0, c: 0 }); }, [rows, tab]);
  // keep the current cell in view (below the sticky header)
  useEffect(() => {
    const box = boxRef.current;
    const cell = box?.querySelector(`[data-g1-cell="${cur.r}-${cur.c}"]`);
    if (!box || !cell) return;
    const head = box.querySelector('thead')?.getBoundingClientRect().height || 0;
    const b = box.getBoundingClientRect(); const x = cell.getBoundingClientRect();
    if (x.top < b.top + head) box.scrollTop -= (b.top + head) - x.top;
    else if (x.bottom > b.bottom) box.scrollTop += x.bottom - b.bottom;
    if (x.left < b.left) box.scrollLeft -= b.left - x.left;
    else if (x.right > b.right) box.scrollLeft += x.right - b.right;
  }, [cur]);
  if (!rows.length) return <div className="p-4 text-[12px] text-[#555]">No records found.</div>;
  const clickable = onOpenInvoice && SALES_TABS.has(tab);
  const lastR = rows.length - 1;
  const lastC = cols.length - 1;
  const pageRows = () => {
    const box = boxRef.current; const tr = box?.querySelector('tbody tr');
    return Math.max(1, Math.floor(((box?.clientHeight || 400) - 24) / (tr?.getBoundingClientRect().height || 22)) - 1);
  };
  const onKeyDown = (e) => {
    const clampR = (r) => Math.max(0, Math.min(lastR, r));
    const clampC = (c) => Math.max(0, Math.min(lastC, c));
    let next = null;
    switch (e.key) {
      case 'ArrowDown': next = { r: clampR(cur.r + 1), c: cur.c }; break;
      case 'ArrowUp': next = { r: clampR(cur.r - 1), c: cur.c }; break;
      case 'ArrowRight': next = { r: cur.r, c: clampC(cur.c + 1) }; break;
      case 'ArrowLeft': next = { r: cur.r, c: clampC(cur.c - 1) }; break;
      case 'Home': next = e.ctrlKey ? { r: 0, c: cur.c } : { r: cur.r, c: 0 }; break;
      case 'End': next = e.ctrlKey ? { r: lastR, c: cur.c } : { r: cur.r, c: lastC }; break;
      case 'PageDown': next = { r: clampR(cur.r + pageRows()), c: cur.c }; break;
      case 'PageUp': next = { r: clampR(cur.r - pageRows()), c: cur.c }; break;
      case 'Enter': {
        const row = rows[cur.r];
        if (clickable && row?.invoiceNo) { e.preventDefault(); e.stopPropagation(); onOpenInvoice(row.invoiceNo); }
        return;
      }
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    setCur(next);
  };
  return (
    <div
      ref={boxRef}
      tabIndex={0}
      data-enter-nav="off"
      data-g1-grid=""
      onKeyDown={onKeyDown}
      className="overflow-auto flex-1 min-h-0 outline-none focus-visible:ring-1 focus-visible:ring-[#000080]"
    >
      <table className="border-collapse w-max min-w-full">
        <thead className="sticky top-0 z-10">
          <tr>{cols.map((c) => <th key={c.key} className={th} style={{ minWidth: c.w }}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={i}
              className={`${i === cur.r ? 'bg-[#cce4ff]' : (i % 2 === 0 ? 'bg-white' : 'bg-[#f7f7f7]')}${clickable && r.invoiceNo ? ' cursor-pointer hover:bg-blue-50' : ''}`}
              onClick={clickable && r.invoiceNo ? () => onOpenInvoice(r.invoiceNo) : undefined}
            >
              {cols.map((c, ci) => {
                const v = r[c.key];
                const disp = c.fmt ? c.fmt(v) : (v ?? '');
                const on = i === cur.r && ci === cur.c;
                return (
                  <td
                    key={c.key}
                    data-g1-cell={`${i}-${ci}`}
                    className={`${td(c.num)}${on ? ' !bg-[#000080] !text-white' : ''}`}
                    onMouseDown={() => setCur({ r: i, c: ci })}
                  >
                    {String(disp)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});
Grid.displayName = 'Gstr1Grid';

/** JSM-style GSTR-1 window: header bar + B2B/B2CL/… tabs + JSM column names + Generate Excel / Exit */
export { COLS_MAP as GSTR1_COLS_MAP, flat as flatGstr1 };
const Gstr1JsmReport = ({ isOpen, onClose, onOpenInvoice }) => {
  const { fetchGstr1 } = useStore();
  const [from, setFrom] = useState(() => workingPeriod().from);
  const [to, setTo] = useState(() => workingPeriod().to);
  const [tab, setTab] = useState('B2B');
  const [gstSlab, setGstSlab] = useState(true);
  const [hsnDesc, setHsnDesc] = useState(false);
  const [ecomm, setEcomm] = useState(false);
  const [printType, setPrintType] = useState('Regular');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => { if (isOpen) { const p = workingPeriod(); setFrom(p.from); setTo(p.to); } else setData(null); }, [isOpen]);

  // Month box (JSM's "None" combo): None = the dates as typed; a month / the full year fills From / To.
  const months = useMemo(() => {
    const d = new Date(`${from}T00:00:00`);
    const y = Number.isNaN(d.getTime()) ? workingPeriod().year : (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
    return monthOptions(y);
  }, [from]);
  const monthKey = months.find((o) => o.from === from && o.to === to)?.key || '';

  // Keyboard, as in JSM: Enter goes box to box (a radio group is one stop) and ends on LoadData, where
  // Enter loads; Left / Right also move box to box (typing a date fills dd, mm, yyyy by itself).
  const barRef = useRef(null);
  const stops = () => {
    const all = [...(barRef.current?.querySelectorAll('[data-g1-stop]') || [])].filter((el) => !el.disabled);
    const seen = new Set();
    return all.filter((el) => {
      if (el.type !== 'radio') return true;
      if (seen.has(el.name)) return false;
      seen.add(el.name);
      return el.checked || !all.some((x) => x.type === 'radio' && x.name === el.name && x.checked);
    });
  };
  useEffect(() => {
    if (!isOpen) return undefined;
    const t = setTimeout(() => stops()[0]?.focus(), 80);
    return () => clearTimeout(t);
  }, [isOpen]);
  const onBarKeyDown = (e) => {
    const el = e.target;
    if (!el.matches?.('[data-g1-stop]') || e.ctrlKey || e.altKey) return;
    const list = stops();
    const rep = el.type === 'radio' ? list.find((x) => x.type === 'radio' && x.name === el.name) : el;
    const i = list.indexOf(rep);
    if (i < 0) return;
    const go = (j) => { const n = list[Math.max(0, Math.min(list.length - 1, j))]; if (n) { e.preventDefault(); e.stopPropagation(); n.focus(); } };
    if (e.key === 'Enter') {
      if (el.tagName === 'BUTTON') return; // LoadData: Enter presses it
      if (openPickerOnEnter(e)) return; // a dropdown: Enter opens its list first
      go(e.shiftKey ? i - 1 : i + 1);
      return;
    }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      go(e.key === 'ArrowRight' ? i + 1 : i - 1);
    }
  };

  // An item picked from a dropdown's list (opened by Enter): move on to the next box.
  const onBarChange = (e) => {
    const el = e.target;
    if (!pickedFromList(el)) return;
    setTimeout(() => {
      const list = stops();
      const i = list.indexOf(el);
      if (i > -1 && list[i + 1]) list[i + 1].focus();
    }, 0);
  };

  const gridRef = useRef(null);
  const load = async () => {
    setLoading(true);
    try {
      setData(await fetchGstr1(from, to));
      // JSM: once loaded, the keyboard is in the grid (arrows move cell by cell)
      setTimeout(() => gridRef.current?.focus(), 60);
    }
    catch (err) { notifyError(err, 'GSTR-1 load failed'); }
    finally { setLoading(false); }
  };

  const rows = useMemo(() => (data ? flat(data, tab) : []), [data, tab]);
  const cols = COLS_MAP[tab] || B2B_COLS;

  const genExcel = () => {
    if (!data) { toast.info('Click LoadData first'); return; }
    const header = cols.map((c) => c.label).join('\t');
    const body = rows.map((r) => cols.map((c) => { const v = r[c.key]; return c.fmt ? c.fmt(v) : (v ?? ''); }).join('\t')).join('\n');
    const tsv = `${header}\n${body}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([tsv], { type: 'text/tab-separated-values' }));
    a.download = `GSTR1_${tab}_${from}_${to}.xls`; a.click();
    toast.success('Excel file downloaded');
  };

  const hdr = 'px-3 py-[1px] border border-[#777] text-[11px] font-bold cursor-pointer select-none';
  const activeHdr = `${hdr} bg-[#fff] text-[#000] border-b-0 relative z-10 -mb-px`;
  const inactiveHdr = `${hdr} bg-[#c8c8c8] text-[#333] border-b border-[#777]`;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="GSTR1_V3_2_2" className="max-w-[1300px] w-full h-[min(92vh,840px)] p-0">
      <div className="flex flex-col h-full min-h-0 bg-[#f0f0f0] text-black text-[11px]">
        {/* JSM-style top filter bar */}
        <div ref={barRef} onKeyDown={onBarKeyDown} onChange={onBarChange} onBlur={(e) => forgetPicker(e.target)} data-enter-nav="off" className="shrink-0 flex flex-wrap items-center gap-2 px-2 py-1 bg-[#d4d0c8] border-b border-[#888]">
          <select
            data-g1-stop
            title="Month: fills From / To (None = type the dates)"
            className="h-6 border border-[#999] bg-white px-1 text-[11px]"
            value={monthKey}
            onChange={(e) => { const o = months.find((x) => x.key === e.target.value); if (o) { setFrom(o.from); setTo(o.to); } }}
          >
            <option value="">None</option>
            {months.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
          </select>
          <label className="font-bold">From</label>
          <input data-g1-stop type="date" className="h-6 border border-[#999] bg-white px-1 text-[11px]" value={from} onChange={(e) => setFrom(e.target.value)} />
          <label className="font-bold">To</label>
          <input data-g1-stop type="date" className="h-6 border border-[#999] bg-white px-1 text-[11px]" value={to} onChange={(e) => setTo(e.target.value)} />
          <label className="flex items-center gap-1 font-bold text-[#003399]"><input data-g1-stop type="checkbox" checked={gstSlab} onChange={(e) => setGstSlab(e.target.checked)} /> Gst Slab Wise</label>
          <label className="flex items-center gap-1"><input data-g1-stop type="checkbox" checked={hsnDesc} onChange={(e) => setHsnDesc(e.target.checked)} /> HsnDescriptionWise</label>
          <div className="flex items-center gap-1 ml-2">
            {['Regular','Pcs','Qty','Kgs'].map((v) => <label key={v} className="flex items-center gap-0.5"><input data-g1-stop type="radio" name="qty_type" checked={printType === v} onChange={() => setPrintType(v)} />{v}</label>)}
          </div>
          <label className="flex items-center gap-1 ml-2 text-white bg-[#000080] px-2 py-0.5 border border-[#000]"><input data-g1-stop type="checkbox" checked={ecomm} onChange={(e) => setEcomm(e.target.checked)} className="accent-white" /> E-COMM</label>
          <div className="flex items-center gap-1 ml-2">
            <label className="font-bold">Report Type</label>
            <select data-g1-stop className="h-6 border border-[#999] bg-white px-1 text-[11px]"><option>GSTR-1</option></select>
          </div>
          <button data-g1-stop type="button" onClick={load} disabled={loading} className="h-6 px-3 border border-[#666] bg-[#d4d0c8] font-bold text-[11px] hover:bg-[#e8e8e8] active:bg-[#c0c0c0] focus:outline focus:outline-2 focus:outline-[#000080] focus:bg-[#fffde6]">
            {loading ? 'Loading…' : 'LoadData'}
          </button>
        </div>

        {/* Tab bar */}
        <div className="shrink-0 flex items-end px-2 pt-1 border-b border-[#777] bg-[#d4d0c8]">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => { setTab(t); setTimeout(() => gridRef.current?.focus(), 30); }} className={tab === t ? activeHdr : inactiveHdr}>
              {t}
            </button>
          ))}
        </div>

        {/* Grid area */}
        <div className="flex-1 min-h-0 bg-white flex flex-col overflow-hidden">
          {!data ? (
            <div className="flex items-center justify-center flex-1 text-[13px] text-[#555]">
              {loading ? 'Loading data…' : 'Press LoadData to fetch GSTR-1 data'}
            </div>
          ) : (
            <Grid ref={gridRef} cols={cols} rows={rows} tab={tab} onOpenInvoice={onOpenInvoice} />
          )}
        </div>

        {/* Bottom bar */}
        <div className="shrink-0 flex items-center gap-2 px-2 py-1 bg-[#d4d0c8] border-t border-[#888]">
          <button type="button" className="h-6 px-3 border border-[#666] bg-[#d4d0c8] text-[11px] hover:bg-[#e8e8e8]" onClick={() => toast.info('Email not configured')}>Email Send</button>
          <div className="flex items-center gap-1 mx-2">
            <label className="flex items-center gap-0.5"><input type="radio" name="xl_type" defaultChecked /> Regular</label>
            <label className="flex items-center gap-0.5"><input type="radio" name="xl_type" /> EPPlus</label>
          </div>
          <button type="button" className="h-6 px-3 border border-[#666] bg-[#d4d0c8] text-[11px] hover:bg-[#e8e8e8]" onClick={() => toast.info('No Excel process running')}>Kill Excel Process</button>
          <div className="flex-1" />
          <button type="button" onClick={genExcel} disabled={!data} className="h-6 px-4 border border-[#666] bg-[#d4d0c8] font-bold text-[11px] hover:bg-[#e8e8e8] disabled:opacity-50">Generate Excel</button>
          <button type="button" onClick={onClose} className="h-6 px-4 border border-[#666] bg-[#d4d0c8] text-[11px] hover:bg-[#e8e8e8]">Exit</button>
        </div>
      </div>
    </Modal>
  );
};

export default Gstr1JsmReport;
