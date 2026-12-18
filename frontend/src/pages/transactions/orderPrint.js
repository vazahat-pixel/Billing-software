/** The printed Sales / Purchase Order, laid out as JSM's own (sl_order.pdf). */
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => Number(n || 0).toFixed(2);
const day = (d) => (d ? String(d).split('T')[0].split('-').reverse().join('/') : '');
const addressOf = (p) => [p?.address, p?.address2, p?.city, p?.state].filter(Boolean).join(', ');

export function orderPrintHtml({ copy, type, order, party, broker, company, items, totals }) {
  const name = company?.legalName || company?.companyName || company?.name || '';
  const rows = items.map((l, i) => `<tr><td class="c">${i + 1}</td><td>${esc(l.name)}</td><td>${esc(l.design)}</td><td class="c">${esc(l.hsn)}</td>
<td class="n">${Number(l.cut) ? money(l.cut) : ''}</td><td class="n">${Number(l.pcs) || ''}</td><td class="n">${Number(l.mts) ? money(l.mts) : ''}</td><td class="n">${money(l.rate)}</td><td class="n">${money(l.amount)}</td></tr>`).join('');
  const sums = [
    ['Gross Amt', totals.gross], totals.totalAdd && ['Add', totals.totalAdd], totals.totalLess && ['Less', totals.totalLess],
    totals.roundOff && ['Round off', totals.roundOff], ['Total Amount', totals.net],
  ].filter(Boolean).map(([t, v]) => `<tr><td colspan="8" class="n b">${t}</td><td class="n b">${money(v)}</td></tr>`).join('');
  const line = (t, v) => (v ? `<div>${t} : <b>${esc(v)}</b></div>` : '');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(type)} Order ${esc(order.orderNo)}</title><style>
@page{size:A4 portrait;margin:10mm}body{margin:0;font:10pt Arial,Helvetica,sans-serif;color:#000}
.co{font-size:16pt;font-weight:bold}.c{text-align:center}.n{text-align:right;white-space:nowrap}.b{font-weight:bold}
.box{display:flex;border:.3mm solid #000;border-bottom:0}.box>div{flex:1;padding:2mm;line-height:1.5}.box>div+div{border-left:.3mm solid #000}
table{width:100%;border-collapse:collapse}td,th{border:.3mm solid #000;padding:1mm 1.5mm;vertical-align:top}thead{display:table-header-group}tr{break-inside:avoid}
.ti{border:.3mm solid #000;border-bottom:0;text-align:center;font-weight:bold;padding:1mm;margin-top:2mm}
</style></head><body><div class="c"><div class="co">${esc(name)}</div><div>${esc(addressOf(company))}</div>
<div>${[company?.phone && `Phone : ${esc(company.phone)}`, company?.gstin && `GSTIN : ${esc(company.gstin)}`].filter(Boolean).join(' &nbsp; ')}</div></div>
<div class="ti">${esc(type.toUpperCase())} ORDER${copy ? ` — ${esc(copy)}` : ''}</div>
<div class="box"><div>M/s. <b>${esc(party?.name)}</b><br>${esc(addressOf(party))}${line('GSTIN', party?.gstin)}${line('Delivery', order.deliveryName)}</div>
<div>${line('Order No', order.orderNo)}${line('Date', day(order.date))}${line('Broker', broker)}${line('Haste', order.haste)}${line('Transport', [order.transport, order.city].filter(Boolean).join(', '))}${line('Due Date', day(order.dueDate))}</div></div>
<table><thead><tr><th>NO</th><th>DESCRIPTION</th><th>DESIGN NO</th><th>HSN ACS</th><th>CUT</th><th>PCS</th><th>QTY</th><th>RATE</th><th>AMOUNT</th></tr></thead>
<tbody>${rows}<tr class="b"><td colspan="5">Total</td><td class="n">${totals.pcs}</td><td class="n">${money(totals.mts)}</td><td></td><td class="n">${money(totals.gross)}</td></tr>${sums}</tbody></table>
<p>${[order.remarks, order.remarks2, order.detail].filter(Boolean).map(esc).join('<br>')}</p>
<p class="n" style="margin-top:14mm">For : <b>${esc(name)}</b><br><br><br>Authorised Signatory</p></body></html>`;
}

export function printOrder(data) {
  document.getElementById('erp-order-print')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'erp-order-print';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const back = document.activeElement;
  const win = frame.contentWindow;
  win.document.open();
  win.document.write(orderPrintHtml(data));
  win.document.close();
  win.addEventListener('afterprint', () => { back?.focus?.(); });
  setTimeout(() => { win.focus(); win.print(); }, 150);
}
