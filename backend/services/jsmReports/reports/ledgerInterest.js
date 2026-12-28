'use strict';

/**
 * JSM: Reports › Fas Reports › Ledger Interest ("Interest Ledger": A_AccountLedgerDoubleSide opened with "INT",
 * report built by A_Class_Interest_AccountLedger.ReportGenerate). Read-only; nothing is posted.
 *
 * Per account, a T-format: debits on the left, credits on the right, each with its days and interest:
 *   opening balance (before From) as one line dated From, on its own side, then every entry From..To
 *   Days     = Interest Date − entry date + 1, less the Grace Days on a sales / purchase bill
 *   Interest = amount × rate ÷ Days of Year ÷ 100 × days
 * and under it:
 *   Closing Bal.  = debits − credits
 *   Interest Amt  = debit interest − credit interest
 *   Tds Less      = Interest × TDS% ÷ 100, only when |Interest| ≥ 2500 (JSM's own limit)
 *   Net Interest  = Interest − Tds, rounded to the rupee
 *   Net Closing   = Closing + Net Interest
 * "Only L.Bal Not Equal Zero" drops an account whose closing balance is nil. Order By Account / HeadWise /
 * IndexWise (schedule code) sorts the accounts as JSM does.
 */
const ledgerEngine = require('../../ledgerEngineService');
const financialReportsService = require('../../financialReportsService');
const { scheduleOf } = require('../scheduleCodes');

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const num = (v, d) => (Number.isFinite(Number(v)) && String(v).trim() !== '' ? Number(v) : d);
const day = (v) => {
  const s = v instanceof Date ? v.toISOString() : String(v || '');
  return Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
};
const dmy = (v) => {
  if (!v) return '';
  const s = v instanceof Date ? v.toISOString() : String(v);
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
};
const isBill = (l) => ['SalesInvoice', 'PurchaseBill', 'Sales', 'Purchase', 'SalesAuto', 'PurchaseAuto']
  .includes(l.refType) || ['SalesInvoice', 'PurchaseBill', 'Sales', 'Purchase'].includes(l.voucherType);

function bad(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/** One account's T-format lines and its footer. */
function interestSection(acct, stmt, p) {
  const rate = num(p.rate, 12);
  const tdsPer = num(p.tdsPer, 10);
  const grace = num(p.graceDays, 0);
  const year = num(p.daysOfYear, 365) || 365;
  const intDate = day(p.interestDate || p.to);
  const calc = (date, amount, bill) => {
    let days = Math.round((intDate - day(date)) / 86400000) + 1;
    if (bill) days -= grace;
    return { days, interest: ((amount * rate) / year / 100) * days };
  };

  const dr = [];
  const cr = [];
  if (stmt.openingBalance) {
    const side = stmt.openingBalanceType === 'Cr' ? cr : dr;
    side.push({ date: p.from, bill: 'OPENING', amount: Number(stmt.openingBalance), ...calc(p.from, Number(stmt.openingBalance), false) });
  }
  for (const l of stmt.statement || []) {
    const narration = [p.withNarration1 ? l.narration : '', p.withNarration2 ? l.remarks : ''].filter(Boolean).join(' ');
    const bill = String(l.billVoucherNo || '');
    if (Number(l.debit)) dr.push({ date: l.date, bill, narration, amount: Number(l.debit), ...calc(l.date, Number(l.debit), isBill(l)) });
    if (Number(l.credit)) cr.push({ date: l.date, bill, narration, amount: Number(l.credit), ...calc(l.date, Number(l.credit), isBill(l)) });
  }

  const sum = (xs, f) => xs.reduce((s, x) => s + x[f], 0);
  const totDr = sum(dr, 'amount');
  const totCr = sum(cr, 'amount');
  const intDr = sum(dr, 'interest');
  const intCr = sum(cr, 'interest');
  const closing = totDr - totCr;
  const interest = intDr - intCr;
  const tds = Math.abs(interest) >= 2500 ? (interest * tdsPer) / 100 : 0;
  const netInterest = Math.round(interest - tds);
  const netClosing = netInterest + closing;
  const drcr = (v) => (v < 0 ? 'CR' : 'DR');
  const fmt = (v) => `${Math.abs(v).toFixed(2)} ${drcr(v)}`;

  const head = acct.head || '';
  const GROUP1 = `Account : ${acct.name}${acct.address ? ` , ${acct.address}` : ''}    Int.Rate : ${rate.toFixed(2)}  GraceDay : ${grace} DayOfYear : ${year}`;
  const rows = [];
  for (let i = 0; i < Math.max(dr.length, cr.length); i += 1) {
    const d = dr[i];
    const c = cr[i];
    rows.push({
      GROUP1, AC_NAME: acct.name, LEDGER_ID: acct.ledgerId, HEAD: head,
      D_DATE: d ? dmy(d.date) : '', D_BILL: d ? [d.bill, d.narration].filter(Boolean).join(' | ') : '',
      D_AMT: d ? r2(d.amount) : null, D_DAYS: d ? d.days : null, D_INT: d ? r2(d.interest) : null,
      C_DATE: c ? dmy(c.date) : '', C_BILL: c ? [c.bill, c.narration].filter(Boolean).join(' | ') : '',
      C_AMT: c ? r2(c.amount) : null, C_DAYS: c ? c.days : null, C_INT: c ? r2(c.interest) : null,
    });
  }
  const foot = (label, value, extra = {}) => rows.push({ GROUP1, AC_NAME: acct.name, HEAD: head, D_DATE: '', D_BILL: label, C_BILL: value, ...extra, _foot: true });
  foot('Total', '', { D_AMT: r2(totDr), D_INT: r2(intDr), C_AMT: r2(totCr), C_INT: r2(intCr) });
  foot('Closing Bal. :', fmt(closing));
  foot('Interest Amt :', fmt(interest));
  foot('Tds Less     :', Math.abs(tds).toFixed(2));
  foot('Net Interest :', fmt(netInterest));
  foot('Net Closing  :', fmt(netClosing));
  return { rows, closing: r2(closing), interest: r2(interest), tds: r2(tds), netInterest, netClosing: r2(netClosing),
    print: { name: acct.name, head, rate, grace, year, dr, cr, totDr, totCr, intDr, intCr, fmt: { closing: fmt(closing), interest: fmt(interest), tds: Math.abs(tds).toFixed(2), netInterest: fmt(netInterest), netClosing: fmt(netClosing) } } };
}

async function accounts(companyId, to) {
  const all = await financialReportsService._jsmRows(companyId, { asOn: to, includeOpening: true });
  return all.map((r) => ({ name: r.name, head: r.head, ledgerId: r.ledgerId, bal: r2(r.debit - r.credit) }));
}

async function run(companyId, p = {}) {
  if (!p.from || !p.to) throw bad('From and To dates are required');
  let list = await accounts(companyId, p.to);
  const names = new Set((p.ledgers || []).map((n) => String(n).trim().toUpperCase()).filter(Boolean));
  const heads = new Set((p.heads || []).map((n) => String(n).trim().toUpperCase()).filter(Boolean));
  if (!names.size && !heads.size) throw bad('Select at least one account or head');
  list = list.filter((a) => names.has(String(a.name).toUpperCase()) || heads.has(String(a.head).toUpperCase()));
  if (p.notZero) list = list.filter((a) => Math.abs(a.bal) > 0.004);

  const order = String(p.orderBy || 'account');
  const key = (a) => (order === 'head' ? `${a.head}\u0001` : order === 'index' ? `${scheduleOf(a.head)}\u0001` : '') + String(a.name).toUpperCase();
  list.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

  const Party = require('../../../models/Party');
  const LedgerMaster = require('../../../models/LedgerMaster');
  const ledgers = await LedgerMaster.find({ companyId, _id: { $in: list.map((a) => a.ledgerId).filter(Boolean) } }).select('linkedPartyId').lean();
  const partyIds = ledgers.map((l) => l.linkedPartyId).filter(Boolean);
  const parties = await Party.find({ _id: { $in: partyIds } }).select('address city').lean();
  const partyOf = new Map(ledgers.map((l) => [String(l._id), parties.find((x) => String(x._id) === String(l.linkedPartyId))]));

  const rows = [];
  const summary = [];
  const pages = [];
  for (const a of list) {
    const stmt = await ledgerEngine.getStatement(companyId, a.ledgerId || a.name, { from: p.from, to: p.to });
    const party = partyOf.get(String(a.ledgerId));
    a.address = party ? [party.address, party.city].map((s) => String(s || '').trim()).filter(Boolean).join(' , ') : '';
    const s = interestSection(a, stmt, p);
    rows.push(...s.rows);
    summary.push({ name: a.name, ...s, rows: undefined, print: undefined });
    pages.push(s.print);
  }
  const print = await interestPage(companyId, pages, p);

  return {
    rows,
    summary,
    grid: {
      layout: 'JSM_INTEREST_LEDGER',
      variant: 1,
      groupColumns: ['GROUP1'],
      groupDisplays: [''],
      plainHeads: true,
      hideGroupTotals: true,
      hideGrandTotal: true,
      captions: {},
      title: 'Interest Ledger',
      period: `PERIOD : ${dmy(p.from)} To ${dmy(p.to)}   Interest Date : ${dmy(p.interestDate || p.to)}`,
      pageWise: String(p.printout || '').startsWith('2'),
      print: print ? { ...print, autoPreview: true } : print,
    },
  };
}

/** JSM's printed Interest Ledger (typed page): Credit side on the left, Debit on the right, each with Net.Amt. */
async function interestPage(companyId, pages, p) {
  const T = require('../textPrint');
  const co = await T.companyHead(companyId);
  const W = 118;
  const lines = [];
  const L = (text, o = {}) => lines.push({ text, ...o });
  const side = (x) => (x ? `${T.padR(T.ddmmyy(x.date), 9)}${T.padR(x.bill, 9)}${T.padL(T.money(x.amount), 12)}${T.padL(x.days, 5)}${T.padL(T.money(x.interest), 10)}${T.padL(T.money(x.amount + x.interest), 12)}` : ' '.repeat(57));
  pages.forEach((a, i) => {
    L(`${T.padR('', 70)}${new Date().toLocaleString('en-GB', { hour12: false }).replace(',', '')}`, { page: i > 0 && String(p.printout || '').startsWith('2') });
    L(co.name, { bold: true, big: true });
    if (co.address.length) L(co.address.join(' '), { bold: true });
    if (co.gstin) L(`GST NO: ${co.gstin}`);
    L(`Interest Ledger Report      DATE : FROM ${T.dmy(p.from)} TO ${T.dmy(p.to)}   ( INTEREST DT : ${T.dmy(p.interestDate || p.to)} )`, { bold: true });
    L('-'.repeat(W));
    L(` Date     Bii/Vou        Credit Days  Interest     Net.Amt | Date     Bii/Vou         Debit Days  Interest     Net.Amt`);
    L('-'.repeat(W));
    L(`Account : ${a.name}`, { bold: true, big: true });
    L(`${T.padL(a.head || '', W)}`, { bold: true });
    L(`${T.padL(`Int.Rate : ${Number(a.rate)}   GraceDay : ${a.grace}  DayOfYear : ${a.year}`, W)}`);
    L('');
    for (let k = 0; k < Math.max(a.cr.length, a.dr.length); k += 1) L(`${side(a.cr[k])} | ${side(a.dr[k])}`);
    L('-'.repeat(W));
    L(`${T.padR('', 9)}${T.padR('Total', 9)}${T.padL(T.money(a.totCr), 12)}${T.padL('', 5)}${T.padL(T.money(a.intCr), 10)}${T.padL(T.money(a.totCr + a.intCr), 12)} | ${T.padR('', 9)}${T.padR('Total', 9)}${T.padL(T.money(a.totDr), 12)}${T.padL('', 5)}${T.padL(T.money(a.intDr), 10)}${T.padL(T.money(a.totDr + a.intDr), 12)}`, { bold: true });
    L('-'.repeat(W));
    L(`Closing Bal. :  ${T.padL(a.fmt.closing, 16)}`, { bold: true });
    L(`Interest Amt :  ${T.padL(a.fmt.interest, 16)}`);
    L(`Tds Less     :  ${T.padL(a.fmt.tds, 13)}`);
    L(`Net Interest :  ${T.padL(a.fmt.netInterest, 16)}`, { bold: true });
    L(`Net Closing  :  ${T.padL(a.fmt.netClosing, 16)}`, { bold: true });
    L('='.repeat(W));
    L('');
  });
  return { title: 'Interest Ledger Report', filename: 'Interest Ledger', width: W, lines };
}

async function options(companyId) {
  const all = await accounts(companyId);
  const sorted = (xs) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { parties: sorted(all.map((a) => a.name)), heads: sorted(all.map((a) => a.head)) };
}

module.exports = { run, options, interestSection };
