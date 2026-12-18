import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { buildReportPdf, printReport, reportFileName } from '../../utils/reportPrint';

const loadPdfjs = async () => {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
};

/** One sheet, drawn when it is scrolled near (a 60-page register does not draw 60 pages at once). */
function Sheet({ pdf, number, scale, size, root }) {
  const holder = useRef(null);
  const canvas = useRef(null);
  const [near, setNear] = useState(number <= 2);
  useEffect(() => {
    if (near || !holder.current) return undefined;
    const seen = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setNear(true); }, { root: root.current, rootMargin: '800px' });
    seen.observe(holder.current);
    return () => seen.disconnect();
  }, [near, root]);
  useEffect(() => {
    if (!near) return undefined;
    let task; let live = true;
    pdf.getPage(number).then((page) => {
      if (!live || !canvas.current) return;
      const sharp = Math.max(1.5, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: scale * sharp });
      canvas.current.width = viewport.width;
      canvas.current.height = viewport.height;
      task = page.render({ canvasContext: canvas.current.getContext('2d'), viewport });
      task.promise.catch(() => {});
    });
    return () => { live = false; task?.cancel(); };
  }, [near, pdf, number, scale]);
  return (
    <div ref={holder} data-preview-page={number} style={{ width: size.w * scale, height: size.h * scale, background: '#fff', boxShadow: '0 2px 10px rgba(0,0,0,.35)', margin: '0 auto 14px' }}>
      <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>
  );
}

const bar = { height: 30, padding: '0 14px', border: '1px solid #adadad', background: 'ghostwhite', font: '9pt Tahoma, sans-serif', cursor: 'pointer' };

/** The report as it will print: Save PDF, Print, zoom. Esc goes back to the report. */
export default function ReportPreview({ model, onClose }) {
  const doc = useMemo(() => buildReportPdf(model), [model]);
  const [pdf, setPdf] = useState(null);
  const [size, setSize] = useState({ w: 595, h: 842 });
  const [scale, setScale] = useState(null);
  const [error, setError] = useState('');
  const box = useRef(null);
  const saveRef = useRef(null);
  const back = useRef(document.activeElement);

  useEffect(() => {
    let live = true; let opened;
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        opened = await pdfjs.getDocument({ data: doc.output('arraybuffer') }).promise;
        const first = (await opened.getPage(1)).getViewport({ scale: 1 });
        if (!live) return;
        setSize({ w: first.width, h: first.height });
        setScale(Math.min(1.6, Math.max(0.6, ((box.current?.clientWidth || 900) - 60) / first.width)));
        setPdf(opened);
      } catch (e) {
        if (live) setError(e?.message || 'Preview could not be drawn');
      }
    })();
    return () => { live = false; opened?.destroy?.(); };
  }, [doc]);

  useEffect(() => {
    saveRef.current?.focus();
    const from = back.current;
    return () => { if (from?.isConnected) from.focus?.(); };
  }, []);

  const save = useCallback(() => doc.save(reportFileName(model)), [doc, model]);
  const print = useCallback(() => printReport(model), [model]);
  const zoom = (by) => setScale((s) => Math.min(3, Math.max(0.4, (s || 1) * by)));

  // This window sits on top of the report: its keys must not reach the report behind it.
  useEffect(() => {
    const onKey = (e) => {
      const k = e.key.toLowerCase();
      const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (k === 'escape') { take(); onClose(); return; }
      if (e.ctrlKey && k === 's') { take(); save(); return; }
      if ((e.ctrlKey || e.altKey) && k === 'p') { take(); print(); return; }
      if (e.altKey && k === 's') { take(); save(); return; }
      if (k === '+' || k === '=') { take(); zoom(1.15); return; }
      if (k === '-') { take(); zoom(1 / 1.15); return; }
      const el = box.current;
      const move = { arrowdown: 60, arrowup: -60, pagedown: (el?.clientHeight || 0) * 0.9, pageup: -(el?.clientHeight || 0) * 0.9, home: -1e9, end: 1e9 }[k];
      if (move) { take(); el?.scrollBy({ top: move }); return; }
      if (k === 'arrowleft' || k === 'arrowright') {
        take();
        const bs = [...document.querySelectorAll('[data-report-preview] button')];
        const i = bs.indexOf(document.activeElement);
        bs[(i + (k === 'arrowright' ? 1 : bs.length - 1)) % bs.length]?.focus();
        return;
      }
      if (k !== 'enter' && k !== ' ' && k !== 'tab') e.stopImmediatePropagation();
      else e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, save, print]);

  // Enter / Space are kept from the report behind, so press the button here
  const press = (fn) => ({ type: 'button', style: bar, onClick: fn, onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } } });

  return createPortal(
    <div data-report-preview data-erp-top-layer data-enter-nav="off" role="dialog" aria-label="Report preview" style={{ position: 'fixed', inset: 0, zIndex: 6000, background: '#6b7280', display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', background: 'lightgray', borderBottom: '1px solid #888', font: '9pt Tahoma, sans-serif' }}>
        <button ref={saveRef} {...press(save)} style={{ ...bar, background: '#0b5ed7', color: '#fff', fontWeight: 700 }}><u>S</u>ave PDF</button>
        <button {...press(print)}><u>P</u>rint</button>
        <button {...press(() => zoom(1 / 1.15))} aria-label="Zoom out">−</button>
        <span style={{ minWidth: 42, textAlign: 'center' }}>{scale ? `${Math.round(scale * 100)}%` : ''}</span>
        <button {...press(() => zoom(1.15))} aria-label="Zoom in">+</button>
        <span style={{ flex: 1, textAlign: 'center', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{String(model.title || 'Report')}</span>
        <span>{doc.getNumberOfPages()} page{doc.getNumberOfPages() > 1 ? 's' : ''}</span>
        <button {...press(onClose)}>Close (Esc)</button>
      </div>
      <div ref={box} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: 16 }}>
        {error && <div style={{ background: '#fff', padding: 12, color: '#b91c1c' }}>{error} — Save PDF and Print still work.</div>}
        {!pdf && !error && <div style={{ color: '#fff', textAlign: 'center', paddingTop: 40 }}>Preparing preview…</div>}
        {pdf && scale && Array.from({ length: pdf.numPages }, (_, i) => <Sheet key={i} pdf={pdf} number={i + 1} scale={scale} size={size} root={box} />)}
      </div>
    </div>,
    document.body,
  );
}
