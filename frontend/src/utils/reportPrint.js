import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

/**
 * One print model for every report window, used by the on-screen Preview, "Save PDF" and "Print".
 *
 *   { company, address, title, period, filename,
 *     columns: [{ caption, num }],
 *     lines:   [{ type: 'header'|'note'|'detail'|'total'|'grand', level?, cells: [text], bold?: [bool] }],
 *     pageWise?, lining?, recordLines? }
 *
 * The report is fitted to A4: portrait when it is readable there, landscape when it is wider, smaller type
 * after that, and only then are long names wrapped. No column is ever cut off.
 */
const MARGIN = 8;
const PORTRAIT = { w: 210, h: 297 };
const PAD = 1.2; // space left and right of a cell, mm
const PT = 0.3528; // one point in mm

const text = (v) => (v === null || v === undefined ? '' : String(v));
// jsPDF's built-in fonts have no rupee sign
const pdfText = (v) => text(v).replace(/₹\s?/g, 'Rs.').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const isBold = (line, k) => (line.bold ? Boolean(line.bold[k]) : line.type !== 'detail' && line.type !== 'note');
const spansRow = (l) => (l.type === 'header' || l.type === 'note') && !l.bold;
/** "2-PageWise": every first-level group after the first starts a new sheet. */
const startsSheet = (model, l, i) => Boolean(model.pageWise) && i > 0 && l.type === 'header' && (l.level || 1) === 1;

/** Natural column widths (mm) at 1pt; scale by the font size. Group headings span the row and are not counted. */
function naturalWidths(doc, model) {
  doc.setFontSize(10);
  const widths = model.columns.map((c) => {
    doc.setFont('helvetica', 'bold');
    return doc.getTextWidth(pdfText(c.caption)) / 10;
  });
  for (const l of model.lines) {
    l.cells.forEach((v, k) => {
      if (!widths.length || k >= widths.length) return;
      if (spansRow(l) && k === 0) return;
      const t = pdfText(v);
      if (!t) return;
      doc.setFont('helvetica', isBold(l, k) ? 'bold' : 'normal');
      const w = doc.getTextWidth(t) / 10;
      if (w > widths[k]) widths[k] = w;
    });
  }
  return widths;
}

/** Page shape, font size and column widths so that everything fits. */
export function fitReport(model) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const natural = naturalWidths(doc, model);
  const need = (size) => natural.reduce((s, w) => s + w * size + PAD * 2, 0);
  const pick = (avail, sizes) => sizes.find((size) => need(size) <= avail);
  const portraitAvail = PORTRAIT.w - MARGIN * 2;
  const landAvail = PORTRAIT.h - MARGIN * 2;
  let landscape = false;
  let size = pick(portraitAvail, [9, 8.5, 8, 7.5, 7]);
  if (!size) { landscape = true; size = pick(landAvail, [9, 8.5, 8, 7.5, 7, 6.5, 6]); }
  const avail = landscape ? landAvail : portraitAvail;
  let widths;
  if (size) {
    widths = natural.map((w) => w * size + PAD * 2);
    // the spare width goes to the text columns, as the grid itself does
    const spare = avail - widths.reduce((s, w) => s + w, 0);
    const texts = model.columns.map((c, k) => (c.num ? -1 : k)).filter((k) => k >= 0);
    const share = texts.length ? texts : widths.map((_, k) => k);
    share.forEach((k) => { widths[k] += spare / share.length; });
  } else {
    size = 6;
    // figures keep their full width; names share what is left and wrap
    for (; size > 4; size -= 0.5) {
      const nums = natural.reduce((s, w, k) => s + (model.columns[k].num ? w * size + PAD * 2 : 0), 0);
      const texts = model.columns.filter((c) => !c.num).length;
      if (nums + texts * 14 <= avail) break;
    }
    widths = natural.map((w) => w * size + PAD * 2);
    const nums = widths.reduce((s, w, k) => s + (model.columns[k].num ? w : 0), 0);
    let left = avail - nums;
    const texts = model.columns.map((c, k) => (c.num ? -1 : k)).filter((k) => k >= 0).sort((a, b) => widths[a] - widths[b]);
    texts.forEach((k, i) => {
      const fair = left / (texts.length - i);
      widths[k] = Math.min(widths[k], fair);
      left -= widths[k];
    });
    const total = widths.reduce((s, w) => s + w, 0);
    if (total > avail) widths = widths.map((w) => (w * avail) / total);
  }
  return { landscape, size, widths, avail };
}

/** The report as a jsPDF document. */
/**
 * A typed page (model.textDoc = { width, lines: [{ text, bold, big, page }] }): fixed-width Courier lines, as JSM prints its
 * Interest Ledger and Confirmation letter. The font is sized so that `width` characters fill the sheet.
 */
export function buildTextPdf(model) {
  const t = model.textDoc;
  const W = Number(t.width) || 100;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const avail = PORTRAIT.w - MARGIN * 2;
  const size = Math.min(10, avail / (W * 0.6 * PT));
  const top = MARGIN + 2;
  const bottom = PORTRAIT.h - MARGIN;
  let y = top;
  for (const l of t.lines || []) {
    const s = l.big ? size * 1.35 : size;
    const h = s * PT * 1.28;
    if ((l.page && y > top) || y + h > bottom) { doc.addPage(); y = top; }
    doc.setFont('courier', l.bold ? 'bold' : 'normal');
    doc.setFontSize(s);
    const txt = pdfText(l.text || '');
    if (txt.trim()) doc.text(txt, MARGIN, y + h * 0.78);
    y += h;
  }
  return doc;
}

export function buildReportPdf(model) {
  if (model.textDoc) return buildTextPdf(model);
  const { landscape, size, widths, avail } = fitReport(model);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: landscape ? 'landscape' : 'portrait' });
  const pageW = landscape ? PORTRAIT.h : PORTRAIT.w;
  const pageH = landscape ? PORTRAIT.w : PORTRAIT.h;
  const bottom = pageH - MARGIN - 5;
  const lineH = size * PT * 1.25;
  const xs = widths.reduce((a, w) => [...a, a[a.length - 1] + w], [MARGIN]);
  let y = 0;

  const rule = (at, w = 0.2) => { doc.setLineWidth(w); doc.line(MARGIN, at, MARGIN + avail, at); };
  const font = (bold, s = size) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(s); };

  const pageHead = () => {
    y = MARGIN + 4;
    if (model.company) {
      font(true, 13);
      doc.text(pdfText(model.company), pageW / 2, y, { align: 'center' });
      y += 5;
    }
    if (model.address) {
      font(false, 8);
      for (const t of doc.splitTextToSize(pdfText(model.address), avail)) { doc.text(t, pageW / 2, y, { align: 'center' }); y += 3.6; }
    }
    font(true, 9);
    const period = pdfText(model.period);
    const title = pdfText(model.title);
    const sameLine = doc.getTextWidth(title) + doc.getTextWidth(period) + 6 <= avail;
    if (title) doc.text(title, MARGIN, y);
    if (period) {
      if (title && !sameLine) y += 4;
      const pl = doc.splitTextToSize(period, avail);
      if (sameLine) doc.text(pl[0], MARGIN + avail, y, { align: 'right' });
      else pl.forEach((t, i) => { if (i) y += 4; doc.text(t, MARGIN, y); });
    }
    y += 1.8;
    rule(y, 0.3);
    font(true);
    const caps = model.columns.map((c, k) => doc.splitTextToSize(pdfText(c.caption), Math.max(4, widths[k] - PAD * 2)));
    const rowsN = Math.max(1, ...caps.map((c) => c.length));
    caps.forEach((c, k) => c.forEach((t, i) => {
      const at = y + lineH * (i + 0.95);
      if (model.columns[k].num) doc.text(t, xs[k + 1] - PAD, at, { align: 'right' });
      else doc.text(t, xs[k] + PAD, at);
    }));
    y += lineH * rowsN + 1;
    rule(y, 0.3);
    y += 0.8;
  };

  pageHead();
  for (const [at0, l] of model.lines.entries()) {
    const spans = spansRow(l);
    const cells = model.columns.map((c, k) => {
      const t = pdfText(l.cells[k]);
      if (!t) return [];
      font(isBold(l, k));
      if (spans && k === 0) return doc.splitTextToSize(t, avail - PAD * 2);
      const room = widths[k] - PAD * 2;
      return doc.getTextWidth(t) <= room + 0.05 || c.num ? [t] : doc.splitTextToSize(t, room);
    });
    const rowsN = Math.max(1, ...cells.map((c) => c.length));
    const h = lineH * rowsN;
    const ruled = l.type === 'total' || l.type === 'grand';
    // a group heading never stands alone at the foot of a page
    const needed = h + (spans ? lineH * 2 : 0) + (ruled ? 0.8 : 0);
    if (y + needed > bottom || startsSheet(model, l, at0)) { doc.addPage(); pageHead(); }
    if (ruled && !l.bold) { rule(y + 0.2, l.type === 'grand' ? 0.3 : 0.1); y += 0.6; }
    cells.forEach((c, k) => {
      if (!c.length) return;
      font(isBold(l, k));
      c.forEach((t, i) => {
        const at = y + lineH * (i + 0.82);
        if (model.columns[k].num) doc.text(t, xs[k + 1] - PAD, at, { align: 'right' });
        else doc.text(t, xs[k] + PAD, at);
      });
    });
    y += h;
    if ((l.type === 'grand' || (model.lining && l.type === 'total')) && !l.bold) { rule(y + 0.2, l.type === 'grand' ? 0.3 : 0.1); y += 0.6; }
    if (model.recordLines && l.type === 'detail') { rule(y + 0.1, 0.05); y += 0.3; }
  }

  const pages = doc.getNumberOfPages();
  const stamp = new Date().toLocaleString('en-GB', { hour12: false }).replace(',', '');
  for (let i = 1; i <= pages; i += 1) {
    doc.setPage(i);
    font(false, 7);
    doc.text(stamp, MARGIN, pageH - MARGIN + 1);
    doc.text(`Page ${i} of ${pages}`, MARGIN + avail, pageH - MARGIN + 1, { align: 'right' });
  }
  return doc;
}

export const reportFileName = (model, ext = 'pdf') => `${text(model.filename || model.title || 'Report').replace(/^report\s*:\s*/i, '').replace(/[^\w ()-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Report'}.${ext}`;

export function saveReportExcel(model) {
  const aoa = [
    ...[model.company, model.address, model.title, model.period].filter(Boolean).map((t) => [t]),
    model.columns.map((c) => c.caption),
    ...model.lines.map((l) => l.cells.map((v, k) => {
      const n = model.columns[k]?.num && v !== '' ? Number(String(v).replace(/,/g, '')) : NaN;
      return Number.isFinite(n) ? n : v;
    })),
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Report');
  XLSX.writeFile(wb, reportFileName(model, 'xlsx'));
}

export function saveReportPdf(model) {
  buildReportPdf(model).save(reportFileName(model));
}

const esc = (v) => text(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** The same layout as a stand-alone page, for the printer: column headings repeat on every sheet. */
export function reportPrintHtml(model) {
  const { landscape, size, widths, avail } = fitReport(model);
  const n = model.columns.length;
  const cls = (k) => (model.columns[k].num ? ' class="n"' : '');
  const head = [
    model.company ? `<div class="co">${esc(model.company)}</div>` : '',
    model.address ? `<div class="ad">${esc(model.address)}</div>` : '',
    `<div class="ti"><span>${esc(model.title)}</span><span>${esc(model.period)}</span></div>`,
  ].join('');
  const body = model.lines.map((l, i) => {
    if (spansRow(l)) {
      const rest = l.cells.slice(1).some((v) => text(v) !== '');
      if (!rest) return `<tr class="${l.type}${startsSheet(model, l, i) ? ' sheet' : ''}"><td colspan="${n}">${esc(l.cells[0])}</td></tr>`;
    }
    const tds = model.columns.map((c, k) => {
      const t = esc(l.cells[k]);
      return `<td${cls(k)}>${isBold(l, k) ? `<b>${t}</b>` : t}</td>`;
    }).join('');
    return `<tr class="${l.bold ? '' : l.type}">${tds}</tr>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(model.title || 'Report')}</title><style>
@page{size:A4 ${landscape ? 'landscape' : 'portrait'};margin:${MARGIN}mm}
*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#000}
table{border-collapse:collapse;table-layout:fixed;width:100%;font-size:${size}pt;line-height:1.25}
thead{display:table-header-group}tr{break-inside:avoid}
td,th{padding:0 ${PAD}mm;vertical-align:top;text-align:left;overflow-wrap:anywhere}
td.n,th.n{text-align:right;white-space:nowrap;overflow-wrap:normal}
th.top{padding:0;font-weight:normal}.co{font-size:13pt;font-weight:bold;text-align:center}.ad{font-size:8pt;text-align:center}
.ti{display:flex;justify-content:space-between;gap:6mm;font-size:9pt;font-weight:bold;padding:1mm 0}
tr.cap th{border-top:.3mm solid #000;border-bottom:.3mm solid #000;padding-top:.5mm;padding-bottom:.5mm}
tr.header td{font-weight:bold;break-after:avoid}tr.note td{break-after:avoid}tr.sheet{break-before:page}${model.lining ? 'tr.total td{border-bottom:.1mm solid #000}' : ''}${model.recordLines ? 'tr.detail td{border-bottom:.05mm solid #777}' : ''}tr.total td{border-top:.1mm solid #000}
tr.grand td{border-top:.3mm solid #000;border-bottom:.3mm solid #000}
</style></head><body><table><colgroup>${widths.map((w) => `<col style="width:${((w * 100) / avail).toFixed(3)}%">`).join('')}</colgroup>
<thead><tr><th class="top" colspan="${n}">${head}</th></tr><tr class="cap">${model.columns.map((c, k) => `<th${cls(k)}>${esc(c.caption)}</th>`).join('')}</tr></thead>
<tbody>${body}</tbody></table></body></html>`;
}

/** Send the report to the printer, from a page of its own (the app's windows would cut it). */
export function printReport(model) {
  document.getElementById('erp-report-print')?.remove();
  if (model.textDoc) {
    // a typed page prints from its own PDF, exactly as previewed
    const url = URL.createObjectURL(buildTextPdf(model).output('blob'));
    const f = document.createElement('iframe');
    f.id = 'erp-report-print';
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    f.src = url;
    f.onload = () => setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch { window.open(url); } }, 200);
    document.body.appendChild(f);
    return;
  }
  const frame = document.createElement('iframe');
  frame.id = 'erp-report-print';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const back = document.activeElement;
  const win = frame.contentWindow;
  win.document.open();
  win.document.write(reportPrintHtml(model));
  win.document.close();
  win.addEventListener('afterprint', () => { back?.focus?.(); });
  setTimeout(() => { win.focus(); win.print(); }, 150);
}

/** JSM's side-by-side window (Liabilities | Assets, Credit | Debit) as one four-column table. */
export function twoSideModel({ left, right, ...rest }, formatAmount) {
  const isFoot = (l) => l.type === 'grand';
  const split = (side) => {
    const lines = side.lines || [];
    let at = lines.length;
    while (at > 0 && isFoot(lines[at - 1])) at -= 1;
    return { body: lines.slice(0, at), foot: lines.slice(at) };
  };
  const L = split(left);
  const R = split(right);
  const cell = (l) => (l ? [l.type === 'detail' ? `   ${l.label ?? ''}` : l.label, l.value === undefined || l.value === null ? '' : formatAmount(l.value)] : ['', '']);
  const join = (a, b) => ({
    type: 'detail',
    cells: [...cell(a), ...cell(b)],
    bold: [a, a, b, b].map((l) => Boolean(l) && l.type !== 'detail'),
  });
  const zip = (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => join(a[i], b[i]));
  const foot = zip(L.foot, R.foot);
  return {
    ...rest,
    columns: [
      { caption: left.title }, { caption: left.amountTitle || 'RS', num: true },
      { caption: right.title }, { caption: right.amountTitle || 'RS', num: true },
    ],
    lines: [
      ...zip(L.body, R.body),
      ...foot.map((l) => ({ type: 'grand', cells: l.cells })),
    ],
  };
}
