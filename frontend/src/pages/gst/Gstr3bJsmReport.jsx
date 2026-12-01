import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MonthSelect } from '../../jsm/JsmMonthPicker';
import Modal from '../../components/ui/Modal';
import { stage4Api } from '../../api/stage4.api';
import useConfigStore from '../../store/useConfigStore';
import { notifyError } from '../../utils/notify';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dmy = (d) => { const t = new Date(d); return `${String(t.getDate()).padStart(2, '0')}/${String(t.getMonth() + 1).padStart(2, '0')}/${t.getFullYear()}`; };
const fyStart = (d) => new Date(d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1, 3, 1);
const num = (n) => (Number(n) || 0).toFixed(2);
const W = { name: 34, c: 13 };
const pad = (s, n) => String(s).slice(0, n).padEnd(n);
const rpad = (s, n) => String(s).padStart(n);
const row = (name, a, b, c, d) => `${pad(name, W.name)}${[a, b, c, d].map((v) => (v === undefined || v === '' ? ' '.repeat(W.c) : rpad(typeof v === 'number' ? num(v) : v, W.c))).join('')}`;
const line = '-'.repeat(W.name + W.c * 4);

/** The GSTR-3B text return as JSM prints it (BOOK / TAXABLE VALUE / IGST / CGST / SGST), built from the books. */
/**
 * JSM's own print, line for line (Gstr_3B_TextNew_Monthly: OutWard_Registred, OutWard_InOutState,
 * SalesReturn…, IncomeCreditNote…, Inward_Rcm_All, Inward_Purchase_All_With_Gst, Inward_DcNote_Purt,
 * Print_Total_Receivable, Print_Net_Pay_Rec), from the server's `jsm.detail` lines.
 */
function buildJsmDetailText({ company, gstin, from, to, kind, d }) {
  const out = [];
  const eq = '='.repeat(W.name + W.c * 4);
  const t4 = (x) => (x ? [x.taxable, x.igst, x.cgst, x.sgst] : ['', '', '', '']);
  const zeros = [0, 0, 0, 0];
  const stateBlock = (rows) => {
    let last = '';
    rows.forEach((r) => {
      if (r.type !== last) { out.push(r.type); last = r.type; }
      out.push(row(r.state, ...t4(r)));
    });
  };
  out.push(`${pad(company, 60)}PAGE NO. 1`);
  out.push(`${kind} DATE : FROM ${dmy(from)}  TO  ${dmy(to)}`);
  out.push(`GSTIN : ${gstin || ''}`);
  out.push(`${' '.repeat(34)}GSTR-3B MONTHLY RETURN`);
  out.push(line);
  out.push(row('BOOK', 'TAXABLE.VALUE', 'IGST', 'CGST', 'SGST'));
  out.push(row('', '', 'PAYABLE', 'PAYABLE', 'PAYABLE'));
  out.push(line);
  d.salesRows.forEach((r) => out.push(row('SALES (Outward taxable supplies)', ...t4(r))));
  d.nilRows.forEach((r) => out.push(row('SALES (Nil rated, exempted)', ...t4(r))));
  out.push(line);
  out.push('STATEWISE - UNREGISTERED AND COMPOSITION');
  out.push(line);
  stateBlock(d.unregRows);
  out.push(line);
  out.push(row('TOTAL SALES :', ...t4(d.totalSales)));
  out.push(line);
  out.push(d.salesReturn ? row('SALES RETURN ( - )', ...t4(d.salesReturn)) : row('SALES RETURN', ...zeros));
  out.push('SALES RETURN UN-REGISTRED( - )');
  if (d.salesReturnUnreg.length) stateBlock(d.salesReturnUnreg); else out.push(row('SALES RETURN UN', ...zeros));
  out.push(row('CREDIT NOTE ( - )', ...t4(d.creditNote)));
  out.push('CREDIT NOTE UN-REGISTRED( - )');
  stateBlock(d.creditUnreg);
  out.push(row('DEBIT NOTE ( + )', ...t4(d.debitNote)));
  out.push('DEBIT NOTE UN-REGISTRED( + )');
  stateBlock(d.debitUnreg);
  if (d.otherIncome.length) d.otherIncome.forEach((r) => out.push(row(`${r.book} ( + )`, ...t4(r))));
  else out.push(row('OTHER INCOME', ...zeros));
  out.push(line);
  out.push(row('TOTAL PAYABLE', ...t4(d.totalPayable)));
  out.push(eq);
  out.push('RCM PURCHASE BOOK');
  d.rcmRows.forEach((r) => out.push(row(r.book, ...t4(r))));
  out.push(line);
  out.push(row('RCM PURCHASE BOOK ( TOTAL )', ...t4(d.rcmTotal)));
  out.push(line);
  out.push('PURCHASE (ALL)');
  out.push(line);
  out.push(row('BOOK', 'TAXABLE.VALUE', 'IGST', 'CGST', 'SGST'));
  out.push(row('', '', 'RECEIVABLE', 'RECEIVABLE', 'RECEIVABLE'));
  out.push(line);
  d.purchaseRows.forEach((r) => out.push(row(r.book, ...t4(r))));
  out.push(line);
  out.push(row('TOTAL PURCHASE :', ...t4(d.totalPurchase)));
  out.push(line);
  d.purchaseReturnRows.forEach((r) => out.push(row(r.book, ...t4(r))));
  out.push(row('DEBIT NOTE ( - )', ...t4(d.purchaseDebit)));
  out.push(row('CREDIT NOTE ( + )', ...t4(d.purchaseCredit)));
  out.push(line);
  out.push(row('TOTAL RECEIVABLE', ...t4(d.totalReceivable)));
  out.push(eq);
  out.push(row('NET PAYBLE/RECEIVABLE :-', ...t4(d.net)));
  out.push(eq);
  out.push(`BALANCE :- ${num(d.balance)}`);
  return out.join('\n');
}

export function build3bText({ company, gstin, from, to, kind, data }) {
  const j = data?.payload?.jsm;
  if (!j) return 'No data for the period.';
  if (j.detail) return buildJsmDetailText({ company, gstin, from, to, kind, d: j.detail });
  const out = [];
  const t4 = (x) => [x.taxable, x.igst, x.cgst, x.sgst];
  // JSM lists only the bills that carry GST in the purchase section
  const taxed = (s) => ({ ...s, taxable: s.taxedTaxable ?? s.taxable });
  const sales = j.sales;
  const payable = {
    taxable: sales.taxable - j.salesReturn.taxable - j.salesCredit.taxable + j.salesDebit.taxable,
    igst: sales.igst - j.salesReturn.igst - j.salesCredit.igst + j.salesDebit.igst,
    cgst: sales.cgst - j.salesReturn.cgst - j.salesCredit.cgst + j.salesDebit.cgst,
    sgst: sales.sgst - j.salesReturn.sgst - j.salesCredit.sgst + j.salesDebit.sgst,
  };
  out.push(`${pad(company, 60)}PAGE NO. : 1`);
  out.push(`${kind} DATE : FROM ${dmy(from)}  TO  ${dmy(to)}`);
  out.push(`GSTIN : ${gstin || ''}`);
  out.push(`${' '.repeat(34)}GSTR-3B MONTHLY RETURN`);
  out.push(line);
  out.push(row('BOOK', 'TAXABLE VALUE', 'IGST', 'CGST', 'SGST'));
  out.push(row('', '', 'PAYABLE', 'PAYABLE', 'PAYABLE'));
  out.push(line);
  out.push(row('SALES (Outward taxable supplies)', ...t4(sales)));
  out.push(line);
  out.push(row('TOTAL SALES :', ...t4(sales)));
  out.push(line);
  out.push(row('SALES RETURN ( - )', ...t4(j.salesReturn)));
  out.push(row('CREDIT NOTE ( - )', ...t4(j.salesCredit)));
  out.push(row('DEBIT NOTE ( + )', ...t4(j.salesDebit)));
  out.push(line);
  out.push(row('TOTAL PAYABLE', ...t4(payable)));
  out.push(line);
  out.push('RCM PURCHASE BOOK');
  out.push(row('RCM PURCHASE BOOK ( TOTAL )', ...t4(j.rcm)));
  out.push(line);
  out.push('PURCHASE (ALL)');
  out.push(row('BOOK', 'TAXABLE VALUE', 'IGST', 'CGST', 'SGST'));
  out.push(row('', '', 'RECEIVABLE', 'RECEIVABLE', 'RECEIVABLE'));
  const names = { Mill: 'MILL', Purchase: 'PURCHASE ACCOUNT', JobWork: 'WORK', Expense: 'EXPENSE' };
  const src = (data.payload.itcBySource || []).map(taxed).filter((s) => s.taxable || s.igst || s.cgst || s.sgst);
  src.forEach((s) => out.push(row(names[s.source] || s.source, ...t4(s))));
  const pur = src.reduce((a, s) => ({ taxable: a.taxable + s.taxable, igst: a.igst + s.igst, cgst: a.cgst + s.cgst, sgst: a.sgst + s.sgst }), { taxable: 0, igst: 0, cgst: 0, sgst: 0 });
  out.push(line);
  out.push(row('TOTAL PURCHASE :', ...t4(pur)));
  out.push(line);
  out.push(row('DEBIT NOTE ( - )', ...t4(j.purchaseDebit)));
  out.push(row('CREDIT NOTE ( + )', ...t4(j.purchaseCredit)));
  out.push(line);
  const rec = {
    taxable: pur.taxable - j.purchaseDebit.taxable + j.purchaseCredit.taxable,
    igst: pur.igst - j.purchaseDebit.igst + j.purchaseCredit.igst,
    cgst: pur.cgst - j.purchaseDebit.cgst + j.purchaseCredit.cgst,
    sgst: pur.sgst - j.purchaseDebit.sgst + j.purchaseCredit.sgst,
  };
  out.push(row('TOTAL RECEIVABLE', ...t4(rec)));
  out.push(line);
  const net = { taxable: payable.taxable - rec.taxable, igst: payable.igst + j.rcm.igst - rec.igst, cgst: payable.cgst + j.rcm.cgst - rec.cgst, sgst: payable.sgst + j.rcm.sgst - rec.sgst };
  out.push(row('NET PAYBLE/RECEIVABLE :-', net.taxable, net.igst, net.cgst, net.sgst));
  out.push(line);
  out.push(`BALANCE :- ${num(-(net.igst + net.cgst + net.sgst))}`);
  return out.join('\n');
}

/** JSM's "GSTR-3B MONTHLY RETURN" window: type, From/To, With Rcm, Excel / Mail / Screen / Print / Exit. */
const Gstr3bJsmReport = ({ isOpen, onClose }) => {
  const today = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(() => iso(fyStart(today)));
  const [to, setTo] = useState(() => iso(today));
  const [kind, setKind] = useState('Regular');
  const [withRcm, setWithRcm] = useState(false);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const company = useConfigStore((s) => s.companySettings?.legalName || s.company?.name || '');
  const gstin = useConfigStore((s) => s.companySettings?.gstin || '');
  const pre = useRef(null);
  const screenBtn = useRef(null);
  const [showReport, setShowReport] = useState(false);

  useEffect(() => { if (!isOpen) { setText(''); setShowReport(false); } }, [isOpen]);

  const run = async () => {
    setLoading(true);
    try {
      const data = await stage4Api.gstr3b({ period: from.slice(0, 7), from, to });
      setText(build3bText({ company: String(company).toUpperCase(), gstin, from, to, kind, data }));
      setShowReport(true);
    } catch (err) { notifyError(err, 'Could not load GSTR-3B'); } finally { setLoading(false); }
  };
  const print = () => {
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return;
    w.document.write(`<pre style="font:11px 'Courier New',monospace">${text.replace(/</g, '&lt;')}</pre>`);
    w.document.close(); w.focus(); w.print();
  };
  const excel = () => {
    const csv = text.split('\n').filter((l) => !/^-+$/.test(l)).map((l) => `"${l.replace(/"/g, '""')}"`).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `GSTR3B_${from}_${to}.csv`; a.click();
  };

  const closeReport = () => {
    setShowReport(false);
    requestAnimationFrame(() => screenBtn.current?.focus());
  };

  return (
    <>
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      enableEscape={!showReport}
      title="GSTR-3B MONTHLY RETURN"
      className="w-[640px] max-w-[96vw] p-0"
    >
      {/* JSM's small window: Month · Type · DATE from TO to / With Rcm / Excel Mail Screen Print Exit */}
      <div className="p-3 bg-[var(--bg-base)] flex flex-col gap-2 min-h-0 h-full text-[12px]">
        <div className="shrink-0 flex items-center gap-2">
          <MonthSelect autoFocus className="erp-input h-7 !w-[120px] shrink-0" aria-label="Month" from={from} to={to} onPick={(f, t) => { setFrom(f); setTo(t); }} />
          <select className="erp-input h-7 !w-[130px] shrink-0" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Return type">
            <option>Regular</option><option>Composition</option>
          </select>
          <label className="font-semibold text-amber-600 shrink-0">DATE</label>
          <input type="date" aria-label="From date" className="erp-input h-7 !w-[130px] shrink-0" value={from} onChange={(e) => setFrom(e.target.value)} />
          <label className="font-semibold text-amber-600 shrink-0">TO</label>
          <input type="date" aria-label="To date" className="erp-input h-7 !w-[130px] shrink-0" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <label className="shrink-0 flex items-center gap-1 w-fit">
          <input type="checkbox" data-enter-include checked={withRcm} onChange={(e) => setWithRcm(e.target.checked)} /> With Rcm
        </label>
        <div className="shrink-0 flex flex-wrap gap-2">
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" disabled={!text} onClick={excel}>Excel</button>
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" disabled={!text} onClick={() => { window.location.href = `mailto:?subject=GSTR-3B&body=${encodeURIComponent(text.slice(0, 1800))}`; }}>Mail</button>
          <button type="button" ref={screenBtn} data-enter-run className="erp-btn erp-btn-primary h-7 px-3 text-[11px] focus:outline focus:outline-2 focus:outline-offset-2 focus:outline-blue-600" disabled={loading} onClick={run}>{loading ? 'Loading…' : 'Screen'}</button>
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" disabled={!text} onClick={print}>Print</button>
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" onClick={onClose}>Exit</button>
        </div>
      </div>
    </Modal>
    {/* JSM shows the return in its own preview window over the form; Esc / Exit comes back to the form */}
    <Modal
      isOpen={isOpen && showReport && Boolean(text)}
      onClose={closeReport}
      title={`GSTR-3B MONTHLY RETURN — ${dmy(from)} TO ${dmy(to)}`}
      className="max-w-[1100px] w-[96vw] h-[94vh] p-0"
    >
      <div className="flex flex-col h-full min-h-0 bg-[var(--bg-base)]">
        <div className="shrink-0 flex items-center gap-2 px-3 py-2 border-b border-[var(--border)]">
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" onClick={print}>Print</button>
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" onClick={excel}>Excel</button>
          <button type="button" className="erp-btn erp-btn-secondary h-7 px-3 text-[11px]" onClick={closeReport}>Exit</button>
          <span className="ml-auto text-[11px] text-[var(--text-muted)]">↑ ↓ PgUp PgDn scroll · Esc back to the form</span>
        </div>
        <pre
          ref={pre}
          tabIndex={0}
          data-autofocus
          className="flex-1 min-h-0 overflow-auto bg-white text-black m-3 border border-[var(--border)] p-4 text-[12px] leading-[1.4] outline-none focus:ring-2 focus:ring-blue-500"
          style={{ fontFamily: "'Courier New', ui-monospace, monospace" }}
        >
          {text}
        </pre>
      </div>
    </Modal>
    </>
  );
};

export default Gstr3bJsmReport;
