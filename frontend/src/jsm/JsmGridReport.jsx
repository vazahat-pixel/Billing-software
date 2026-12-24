import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { buildGridLines, layoutColumns } from './jcGrid';
import { accel } from './winforms';
import { findNextCell } from '../utils/reportFind';
import { printReport, saveReportPdf } from '../utils/reportPrint';
import ReportPreview from '../components/reports/ReportPreview';

/** JSM "Report Control" window (AA_Rpt_GridReport_JC): grid + bottom bar, sizes from its .resources. */
const BUTTONS = [
  { name: 'btn_columnset', text: '&ColumnSet', x: 6, w: 90, back: '#c8c8c8' },
  { name: 'btn_Excel', text: 'Exce&l', x: 495, w: 78 },
  { name: 'btn_screen', text: 'Pre&View', x: 579, w: 78 },
  { name: 'btn_pdf', text: 'Save P&DF', x: 663, w: 90 },
  { name: 'btn_print', text: '&Print', x: 833, w: 78 },
  { name: 'btn_exit', text: '&Exit', x: 918, w: 78 },
];

/**
 * A report can ask for a column JSM's layout lacks (Gross amount beside Taxable) with insertColumns
 * [{ before, field, caption, ... }], and print another field under a column (QTY after fold less) with
 * fieldMap { TO_QTY: 'TO_QTY1' }.
 */
function withExtraColumns(cols, grid) {
  let out = cols.map((c) => {
    const to = grid.fieldMap?.[c.field];
    return to ? { ...c, field: to, caption: grid.captions?.[to] ?? c.caption } : c;
  });
  for (const add of grid.insertColumns || []) {
    if (out.some((c) => c.field === add.field)) continue;
    const col = { total: false, dec: 0, len: 10, mode: 'S', kind: 'C', ...add };
    const before = [].concat(add.before || []);
    const at = out.findIndex((c) => before.includes(c.field));
    out = at < 0 ? [...out, col] : [...out.slice(0, at), col, ...out.slice(at)];
  }
  return out;
}

function Btn({ b, onClick }) {
  const { text, index } = accel(b.text);
  return (
    <button type="button" className="jsmg-button" style={{ left: b.x, width: b.w, background: b.back }} onClick={onClick}>
      {text.slice(0, index)}<u>{text[index]}</u>{text.slice(index + 1)}
    </button>
  );
}

export default function JsmGridReport({ result, layouts, fallbackColumns, companyName, companyAddress, onClose, onOpenRow, onOpenLedger, onExcel, view = {}, autoAction, onAutoDone }) {
  const { rows = [], grid = {} } = result || {};
  const allColumns = useMemo(
    () => withExtraColumns(layoutColumns(layouts, grid.layout, grid.variant, {
      captions: grid.captions, fallback: fallbackColumns?.[grid.layout],
    }), grid).concat((grid.appendColumns || []).map((c, i) => ({ total: false, dec: 0, len: 10, mode: 'S', order: 100 + i, ...c }))),
    [layouts, grid, fallbackColumns]
  );
  const [hidden, setHidden] = useState(() => new Set(view.hidden || []));
  const [setOpen, setSetOpen] = useState(false);
  const [selected, setSelected] = useState(() => (Number.isInteger(view.selected) ? view.selected : -1));
  const [preview, setPreview] = useState(null);
  // a report can drop a column its own options leave empty (Sales Summary's GROUP2 with GroupBy 2 = None)
  const columns = allColumns.filter((c) => !hidden.has(c.field) && !(grid.omitColumns || []).includes(c.field));
  // JSM's Find box: typing on the grid opens it; Enter puts the cursor on the next cell (downwards) that has the
  // text, the box stays for the next Enter; rows are never filtered out (see utils/reportFind).
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const searchRef = useRef(null);
  const lines = useMemo(() => buildGridLines(rows, columns, grid), [rows, columns, grid]);
  const findNext = () => {
    const next = findNextCell(lines.map((l) => l.cells), query, hit);
    if (next) { setHit(next); setSelected(next.row); setNotFound(false); } else { setHit(null); setNotFound(true); }
  };

  // the same report for Preview / Save PDF / Print: JSM's printed heading, then the grid's own lines
  const printModel = () => ({
    company: String(companyName || '').toUpperCase(),
    address: companyAddress || '',
    title: grid.title ? (/^report\s*:/i.test(grid.title) ? grid.title : `REPORT : ${grid.title}`) : 'REPORT',
    period: grid.period || '',
    filename: grid.title || 'Report',
    columns: columns.map((c) => ({ caption: c.caption, num: c.kind === 'N' })),
    lines: lines.map((l) => ({ type: l.type, level: l.level, cells: l.cells })),
    // "2-PageWise" starts every group on a new sheet; the two lining ticks rule the totals / every line
    pageWise: Boolean(grid.pageWise),
    lining: Boolean(grid.lining),
    recordLines: Boolean(grid.recordLines),
    // a report JSM prints as a typed page (Interest Ledger, Confirmation letter) sends that page itself
    ...(grid.print ? { textDoc: grid.print, title: grid.print.title || grid.title, filename: grid.print.filename || grid.title } : {}),
  });
  const openPreview = () => setPreview(printModel());
  const print = () => printReport(printModel());
  const savePdf = () => saveReportPdf(printModel());
  // A row opens its voucher; a row of accounts (Trial Balance) opens the account's ledger.
  const canOpen = (l) => l?.type === 'detail' && ((onOpenRow && l.row?.ENT_NO) || (onOpenLedger && l.row?.LEDGER_ID));
  const openLine = (l) => {
    if (onOpenRow && l.row?.ENT_NO) onOpenRow(l.row);
    else if (onOpenLedger && l.row?.LEDGER_ID) onOpenLedger({ ledgerId: l.row.LEDGER_ID, name: l.row.AC_NAME || l.row.ACC_NAME || '' });
  };

  // Remember where the user is, for when this window comes back (a ledger opened from it docks it).
  useEffect(() => { view.selected = selected; }, [view, selected]);
  useEffect(() => { view.hidden = [...hidden]; }, [view, hidden]);
  useLayoutEffect(() => {
    if (gridRef.current && view.scrollTop) gridRef.current.scrollTop = view.scrollTop;
    if (gridRef.current && view.scrollLeft) gridRef.current.scrollLeft = view.scrollLeft;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Print / File pressed on the parameter screen
  useEffect(() => {
    if (!autoAction) return undefined;
    const t = setTimeout(() => { if (autoAction === 'print') print(); else if (autoAction === 'pdf') savePdf(); else if (autoAction === 'excel') exportExcel(); else if (autoAction === 'columns') setSetOpen(true); onAutoDone?.(); }, 200);
    return () => clearTimeout(t);
  }, [autoAction]); // eslint-disable-line react-hooks/exhaustive-deps

  // A report JSM shows only as its typed page (Interest Ledger) opens straight in the preview; closing the
  // preview closes the report, back to its options, as JSM does.
  const autoPreviewRef = useRef(false);
  useEffect(() => {
    if (!grid.print?.autoPreview || autoAction) return;
    autoPreviewRef.current = true;
    setPreview(printModel());
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportExcel = () => {
    if (typeof onExcel === 'function' && onExcel(result) !== false) return;
    const aoa = [columns.map((c) => c.caption), ...lines.map((l) => l.cells)];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Report');
    XLSX.writeFile(wb, `${(grid.title || 'Report').replace(/[^\w ]+/g, '')}.xlsx`);
  };

  // The grid holds the keyboard as soon as the report opens: Up/Down (PgUp/PgDn, Home/End) walk the rows,
  // Left/Right slide the columns, Enter opens the row's voucher, Tab reaches the buttons (Left/Right there).
  const winRef = useRef(null);
  const gridRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => winRef.current?.focus(), 50);
  return () => clearTimeout(t);
  }, []);
  const isTopmostWin = (win) => {
    const mine = win?.closest?.('[data-erp-modal-z], [data-erp-dialog], [role="dialog"], .erp-windowed-modal');
    if (!mine) return true;
    const all = Array.from(document.querySelectorAll('[data-erp-modal-z], [data-erp-dialog], [role="dialog"], .erp-windowed-modal'))
      .filter((d) => !mine.contains(d) || d === mine);
    if (!all.length) return true;
    const zOf = (d) => Number(d.getAttribute('data-erp-modal-z')) || parseFloat(getComputedStyle(d).zIndex) || 0;
    const maxZ = all.reduce((m, d) => Math.max(m, zOf(d)), -Infinity);
    const atMax = all.filter((d) => zOf(d) === maxZ);
    return atMax.includes(mine);
  };
  const onKey = (e) => {
    if (!isTopmostWin(winRef.current)) return;
    if (e.target === searchRef.current) {
      // Esc closes the Find box (JSM) and leaves the cursor where the last Enter put it
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation?.(); setQuery(''); setHit(null); setNotFound(false); winRef.current?.focus(); return; }
      if (e.key === 'Enter') { e.preventDefault(); findNext(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); if (selected < 0 && lines.length) setSelected(0); winRef.current?.focus(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation?.(); onClose?.(); return; }
    const onGrid = winRef.current && (e.target === winRef.current || !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes((e.target?.tagName || '').toUpperCase()));
    // Typing a letter or digit on the grid starts a search (Ctrl+F also opens it).
    if (onGrid && ((e.key.length === 1 && !e.altKey && !e.ctrlKey && e.key !== ' ') || (e.ctrlKey && e.key.toLowerCase() === 'f'))) {
      e.preventDefault();
      if (e.key.length === 1 && !e.ctrlKey) setQuery((q) => q + e.key);
      setTimeout(() => searchRef.current?.focus(), 0);
      return;
    }
    if (onGrid && !e.altKey && !e.ctrlKey) {
      const last = lines.length - 1;
      const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 20, PageUp: -20 }[e.key];
      if (step) { e.preventDefault(); setSelected((s) => Math.max(0, Math.min(last, (s < 0 ? -1 : s) + step))); return; }
      if (e.key === 'Home') { e.preventDefault(); setSelected(0); return; }
      if (e.key === 'End') { e.preventDefault(); setSelected(last); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        gridRef.current?.scrollBy({ left: e.key === 'ArrowRight' ? 120 : -120 });
        return;
      }
      if (e.key === 'Enter' && selected > -1) {
        const l = lines[selected];
        if (canOpen(l)) { e.preventDefault(); openLine(l); }
        return;
      }
    }
    if (e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 'e') onClose?.();
      if (k === 'l') exportExcel();
      if (k === 'p') { e.preventDefault(); print(); }
      if (k === 'v') { e.preventDefault(); openPreview(); }
      if (k === 'd') { e.preventDefault(); savePdf(); }
      if (k === 'c') setSetOpen((o) => !o);
    }
  };

  const onKeyRef = useRef(null);
  onKeyRef.current = onKey;
  useEffect(() => {
    const handler = (e) => {
      const win = winRef.current;
      if (!win || win.contains(e.target)) return;
      const tag = (e.target?.tagName || '').toUpperCase();
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
      if (!isTopmostWin(win)) return;
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'].includes(e.key)) {
        onKeyRef.current?.(e);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  return (
    <div className="jsmg-window" tabIndex={0} onKeyDown={onKey} ref={winRef} data-window-focus>
      <div className="jsmg-print-head">
        {/* JSM's printed heading: company, its address, "REPORT : <title>", then the period line */}
        <div className="jsmg-print-company">{String(companyName || '').toUpperCase()}</div>
        {companyAddress ? <div>{companyAddress}</div> : null}
        {grid.title ? <div>{/^report\s*:/i.test(grid.title) ? grid.title : `REPORT : ${grid.title}`}</div> : null}
        <div>{grid.period}</div>
      </div>
      {grid.notice && (
        <div style={{ padding: '4px 10px', fontSize: 12, background: '#fff8e1', borderBottom: '1px solid #f0d78c', color: '#7a5800' }}>
          {grid.notice}
        </div>
      )}
      <style>{'@media print{.jsmg-search{display:none!important}}'}</style>
      <div className="jsmg-search" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 8px', background: query ? '#fff7d6' : '#eef2f7', borderBottom: '1px solid #cbd5e1', fontSize: 12 }}>
        <span>🔍</span>
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setHit(null); setNotFound(false); }}
          aria-label="Find in report"
          data-enter-nav="off"
          placeholder="Find: type, Enter = next match below (just start typing)"
          style={{ flex: 1, maxWidth: 360, height: 22, padding: '0 6px', border: '1px solid #94a3b8', borderRadius: 3, fontSize: 12 }}
        />
        {notFound ? <span style={{ color: '#b91c1c', fontWeight: 600 }}>Not found below — Enter searches again from the top</span>
          : query ? <span>Enter = next · Esc closes</span> : null}
      </div>
      <div className="jsmg-grid" ref={gridRef} onScroll={(e) => { view.scrollTop = e.currentTarget.scrollTop; view.scrollLeft = e.currentTarget.scrollLeft; }}>
        <table>
          <colgroup>
            <col style={{ width: 22 }} />
            {columns.map((c, i) => <col key={c.field} style={{ width: i === 0 ? 200 : 100 }} />)}
          </colgroup>
          <thead>
            <tr>
              <th />
              {columns.map((c) => <th key={c.field} className={c.kind === 'N' ? 'is-num' : ''}>{c.caption}</th>)}
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr
                key={i}
                className={`${l.type}${i === selected ? ' is-selected' : ''}${canOpen(l) ? ' jsmg-row--clickable' : ''}`}
                style={l.style}
                ref={i === selected ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                onClick={() => {
                  setSelected(i);
                  if (canOpen(l)) openLine(l);
                }}
              >
                <td className="jsmg-rowhead">{i === selected ? '▶' : ''}</td>
                {(l.type === 'header' || l.type === 'note') && !l.cells.slice(1).some((v) => v !== '') ? (
                  <td colSpan={columns.length} style={{ ...l.firstCellStyle, ...(hit && hit.row === i ? { outline: '2px solid #2563eb', outlineOffset: -2, background: '#fff3a8' } : null) }}>{l.cells[0]}</td>
                ) : l.cells.map((v, k) => (
                  <td
                    key={k}
                    className={columns[k]?.kind === 'N' ? 'is-num' : ''}
                    style={{ ...(k === 0 ? l.firstCellStyle : null), ...(hit && hit.row === i && hit.col === k ? { outline: '2px solid #2563eb', outlineOffset: -2, background: '#fff3a8' } : null) }}
                  >
                    {v}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="jsmg-bar">
        <Btn b={BUTTONS[0]} onClick={() => setSetOpen((o) => !o)} />
        <div className="jsmg-progress"><div style={{ width: '100%' }} /></div>
        <span className="jsmg-length">Total Lenth</span>
        <Btn b={BUTTONS[1]} onClick={exportExcel} />
        <Btn b={BUTTONS[2]} onClick={openPreview} />
        <Btn b={BUTTONS[3]} onClick={savePdf} />
        <Btn b={BUTTONS[4]} onClick={print} />
        <Btn b={BUTTONS[5]} onClick={onClose} />
      </div>
      {preview && <ReportPreview model={preview} onClose={() => { setPreview(null); if (autoPreviewRef.current) { autoPreviewRef.current = false; onClose?.(); return; } setTimeout(() => winRef.current?.focus(), 0); }} />}
      {setOpen && (
        <div className="jsmg-columnset">
          {allColumns.map((c) => (
            <label key={c.field}>
              <input
                type="checkbox"
                checked={!hidden.has(c.field)}
                onChange={(e) => {
                  const next = new Set(hidden);
                  if (e.target.checked) next.delete(c.field); else next.add(c.field);
                  setHidden(next);
                }}
              />
              {c.caption}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
