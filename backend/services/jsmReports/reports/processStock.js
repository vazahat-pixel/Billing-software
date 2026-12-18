'use strict';

/**
 * JSM: Reports › Process Reports › Process Stock (form Rpt_Process_Stock_New_Gst), screen grid JSM_VW_PROCESS_STOCK_DTL.
 * Per challan: issued pcs / qty, every receipt line (grey qty, finish qty, pcs) and the balance still at the mill,
 * grouped by GroupBy 1 / 2 / 3 with group and grand totals (challan columns counted once per challan).
 */
const { loadProcessStockRows } = require('../sources/processStock');
const { orderRows, inList, inDateRange, uniqueKeys } = require('../jcEngine');

const ORDER1 = ['Register', 'Mill', 'Item', 'PuParty', 'Master', 'MainGroup', 'Broker'];
const ORDER2 = ['None', 'Mill', 'Item', 'PuParty', 'Master', 'Broker'];
// layout variant per GroupBy 1 (variant 2 = Mill wise: challan, date, lot, item, issued, received, balance)
const VARIANT = { Register: 1, Mill: 2, Item: 3, PuParty: 4, Master: 5, MainGroup: 2, Broker: 2 };
const X_COLUMN = { Register: 'XREGISTER', Mill: 'XMILL', Item: 'XITEM', PuParty: 'XPUPARTY', Master: 'XMASTER', MainGroup: 'XMAINGROUP', Broker: 'XBROKER' };
const X_SOURCE = { XREGISTER: 'REGISTER', XMILL: 'MILL_NAME', XITEM: 'ITEM_NAME', XPUPARTY: 'PURCHASE_PARTY', XMASTER: 'MASTER_NAME', XMAINGROUP: 'MAINGROUP', XBROKER: 'BROKER' };
const LISTS = { mills: 'MILL_NAME', items: 'ITEM_NAME', purParties: 'PURCHASE_PARTY', masters: 'MASTER_NAME', mainGroups: 'MAINGROUP', brokers: 'BROKER', books: 'REGISTER', transports: 'TRANSPORT' };

const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

/**
 * @param {object} p  from, to (issue date), recTo (receipts up to), includeLastYear, status ('1-Pending'|'2-Clear'|'3-All'),
 *   processType ('1-All'|'2-Finish'|'3-Re-Finish'), chFrom / chTo (challan no. range), orderBy1 / 2 / 3, tick lists, kind ('Mill'|'Job')
 */
async function run(companyId, p = {}, deps = {}) {
  const o1 = pick(p.orderBy1, ORDER1, 'Mill');
  const o2 = pick(p.orderBy2, ORDER2, 'None');
  const o3 = pick(p.orderBy3, ORDER2, 'None');
  const kind = p.kind === 'Job' ? 'Job' : 'Mill';
  let rows = deps.rows || await loadProcessStockRows(companyId, { kind, recTo: p.recTo || '' });

  // issue date window; "Including Last Year" also lists the challans issued before it (goods still at the mill)
  rows = inDateRange(rows, 'CHLN_DATE', p.includeLastYear ? null : p.from, p.to);
  // JSM: Last Year ticked and New Year unticked = only the challans issued before From (A.CHLN_DATE < From)
  if (p.includeLastYear && p.newYear === false && p.from) rows = rows.filter((r) => r.CHLN_DATE && new Date(r.CHLN_DATE).toISOString().slice(0, 10) < p.from);
  const status = String(p.status || '1-Pending');
  if (p.byKgs) {
    // "Kgs" ticked: JSM reads the balance in kgs (A.TOT_BAL_KGS <> 0) in place of the quantity
    const open = (r) => Math.abs(Number(r.TOT_BAL_KGS || 0)) > 0.0005;
    if (status.startsWith('1')) rows = rows.filter(open);
    else if (status.startsWith('2')) rows = rows.filter((r) => !open(r));
  } else if (status.startsWith('1')) rows = rows.filter((r) => r.PENDING === 'PENDING');
  else if (status.startsWith('2')) rows = rows.filter((r) => r.PENDING === 'CLEAR');
  const pt = String(p.processType || '1-All');
  if (pt.startsWith('2')) rows = rows.filter((r) => r.RE_FINISH !== 'R');
  else if (pt.startsWith('3')) rows = rows.filter((r) => r.RE_FINISH === 'R');
  const chFrom = Number(p.chFrom || 0); const chTo = Number(p.chTo || 0);
  if (chFrom || chTo) rows = rows.filter((r) => (!chFrom || r.CHLN_NO >= chFrom) && (!chTo || r.CHLN_NO <= chTo));
  // C- Ml.Lot No: A.LOT_NO >= 'from' AND <= 'to' (text); D- Bill.No: CAST(A.PU_BILLNO AS INT) between
  if (p.lotFrom || p.lotTo) rows = rows.filter((r) => String(r.LOT_NO || '') >= String(p.lotFrom || '') && String(r.LOT_NO || '') <= String(p.lotTo || ''));
  const bFrom = Number(p.billFrom || 0); const bTo = Number(p.billTo || 0);
  if (bFrom || bTo) rows = rows.filter((r) => { const n = parseInt(r.PU_BILLNO, 10) || 0; return n >= bFrom && n <= bTo; });
  for (const [param, field] of Object.entries(LISTS)) rows = inList(rows, field, p[param]);

  // the same column twice (JSM's SQL refuses it) is grouped on once
  const xs = uniqueKeys([X_COLUMN[o1], o2 === 'None' ? null : X_COLUMN[o2], o3 === 'None' ? null : X_COLUMN[o3]], X_SOURCE);
  const shown = [...new Set([o1, o2, o3].filter((o) => o && o !== 'None'))];
  const withX = rows.map((r) => {
    const out = { ...r };
    for (const [x, src] of Object.entries(X_SOURCE)) out[x] = r[src];
    out.XCO_ENT_NO = r.CO_ENT_NO;
    return out;
  });
  const ordered = orderRows(withX, [...xs, 'CHLN_DATE', 'CHLN_NO', 'NCCHLN_NO', 'CO_ENT_NO', 'BILL_DATE', 'SRAL_NO']);
  return {
    rows: ordered,
    grid: {
      layout: 'JSM_VW_PROCESS_STOCK_DTL',
      variant: VARIANT[o1] || 2,
      groupColumns: xs,
      groupDisplays: shown.map((o) => o.toUpperCase()),
      primaryDetailColumn: 'XCO_ENT_NO',
      title: `${o1} Wise ${kind === 'Job' ? 'JobWork' : 'Process'} Stock (Detail) Report`,
      period: `ISSUE DATE : FROM ${p.includeLastYear ? '(Including Last Year)' : (p.fromText || p.from || '')}  TO  ${p.toText || p.to || ''}`,
      pageWise: p.printout === '2-PageWise',
      lining: Boolean(p.lining),
    },
  };
}

async function options(companyId, p = {}) {
  const rows = await loadProcessStockRows(companyId, { kind: p.kind === 'Job' ? 'Job' : 'Mill' });
  const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))].sort((a, b) => String(a).localeCompare(String(b)));
  return Object.fromEntries(Object.entries(LISTS).map(([k, f]) => [k, u(f)]));
}

module.exports = { run, options };
