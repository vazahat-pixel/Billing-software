'use strict';

/**
 * JSM: Reports › Inv Stock Ledger › Grey At Mill Stock - Format 1 (Rpt_Jsm_Stock_Grey_At_Mill).
 *
 * Grey goods lying at the mills. Per item (or category): OPENING + GREY ISS. − REC.QTY − SHORTAGE
 * − RTN QTY = CLOSING, as JSM's RUNTIME_JSM_VW_STOCK_OPENING builds it: what moved before the
 * period is rolled into the opening, what moved inside it stays in its own column. Summary
 * Reports gives one line per item; without it the period is listed Item + Date wise, with no
 * closing column. Quantities come from the mill challans (issued) and their receipt lines (grey
 * consumed and shortage). Re-finish (RF) columns stay 0 — that flow is not recorded here.
 */
const { orderRows, groupBy, round, inList } = require('../jcEngine');
const { loadStockDetailRows } = require('../sources/stockDetail');

const dayKey = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const FIELDS = ['OP_QTY', 'ML_ISS_QTY', 'ML_ISSRF_QTY', 'ML_REC_QTY', 'ML_RECRF_QTY', 'ML_SHRT_QTY', 'ML_RTN_QTY', 'ML_NET_QTY'];
const closing = (g) => round(g.OP_QTY + g.ML_ISS_QTY + g.ML_ISSRF_QTY - g.ML_REC_QTY - g.ML_RECRF_QTY - g.ML_SHRT_QTY - g.ML_RTN_QTY);

// JSM_VW_STOCK_DETAIL_MILL over the stock view (stockDetail): MILL_OPENING, ML_ISS, ML_REC (REC_QTY), ML_REC_SHRT and
// GRY_ML_RTN; JSM's view fills the re-finish and net columns with 0
const MILL_COL = { MILL_OPENING: 'OP_QTY', ML_ISS: 'ML_ISS_QTY', ML_REC: 'ML_REC_QTY', ML_REC_SHRT: 'ML_SHRT_QTY', GRY_ML_RTN: 'ML_RTN_QTY' };
async function movements(companyId, deps) {
  const rows = deps.stockRows || await loadStockDetailRows(companyId);
  const out = [];
  for (const r of rows) {
    const col = MILL_COL[r.BK_TYPE];
    if (!col) continue;
    out.push({ ITEM_NAME: r.ITEM_NAME, GRIT_NAME: r.GRIT_NAME, BILLDATE: r.BILLDATE, __opening: r.BK_TYPE === 'MILL_OPENING', [col]: Number(r.IT_QTY || 0) });
  }
  return out;
}

async function run(companyId, p = {}, deps = {}) {
  const byCategory = /^2/.test(String(p.category || '1'));
  const all = await movements(companyId, deps);
  const before = all.filter((r) => r.__opening || (p.from && dayKey(r.BILLDATE) < p.from));
  const within = all.filter((r) => !r.__opening && (!p.from || dayKey(r.BILLDATE) >= p.from) && (!p.to || dayKey(r.BILLDATE) <= p.to));

  const net = (r) => (r.OP_QTY || 0) + (r.ML_ISS_QTY || 0) - (r.ML_REC_QTY || 0) - (r.ML_SHRT_QTY || 0) - (r.ML_RTN_QTY || 0);
  const opening = new Map();
  for (const r of before) {
    const cur = opening.get(r.ITEM_NAME) || { net: 0, cat: r.GRIT_NAME };
    cur.net += net(r);
    opening.set(r.ITEM_NAME, cur);
  }
  let rows = within.map((r) => ({ ...r, __day: dayKey(r.BILLDATE) }));
  for (const [item, o] of opening) {
    if (round(o.net) !== 0) rows.push({ ITEM_NAME: item, GRIT_NAME: o.cat, BILLDATE: p.from, __day: p.summary ? '' : p.from, OP_QTY: round(o.net) });
  }
  rows = inList(rows, 'ITEM_NAME', p.items);
  rows = inList(rows, 'GRIT_NAME', p.categories);

  const keys = byCategory ? (p.summary ? ['GRIT_NAME', 'ITEM_NAME'] : ['GRIT_NAME']) : ['ITEM_NAME'];
  if (!p.summary) keys.push('__day');
  const grouped = groupBy(rows, keys, { sum: FIELDS }, (first) => ({ ITEM_NAME: first.ITEM_NAME, GRIT_NAME: first.GRIT_NAME }))
    .map((g) => {
      const displayItem = byCategory && !p.summary ? g.GRIT_NAME : g.ITEM_NAME;
      const o = {
        ITEM_NAME: displayItem,
        GRIT_NAME: g.GRIT_NAME,
        BILLDATE: p.summary ? null : g.__day,
        GROUP1: p.summary ? (byCategory ? g.GRIT_NAME : '') : displayItem,
        GROUP2: p.summary ? g.ITEM_NAME : String(g.__day || '').slice(0, 10).split('-').reverse().join('/'),
      };
      for (const f of FIELDS) o[f] = round(g[f] || 0);
      o.ML_NET_QTY = 0; // JSM_VW_STOCK_DETAIL_MILL: CASE ... THEN 0 ELSE 0 — always 0
      o.CL_QTY = closing(o);
      return o;
    })
    .filter((r) => !p.summary || FIELDS.some((f) => r[f] !== 0) || r.CL_QTY !== 0);

  const noun = byCategory ? 'Category' : 'Item';
  const groupColumns = p.summary ? (byCategory ? ['GROUP1'] : []) : ['GROUP1'];
  const groupDisplays = p.summary ? (byCategory ? ['CATEGORY'] : []) : [byCategory ? 'CATEGORY' : 'ITEM NAME'];
  const order = byCategory ? ['GRIT_NAME', 'ITEM_NAME', ...(p.summary ? [] : ['BILLDATE'])] : ['ITEM_NAME', ...(p.summary ? [] : ['BILLDATE'])];
  return {
    rows: orderRows(grouped, order),
    grid: {
      layout: 'JSM_VW_STOCK_MILL',
      variant: p.summary ? (byCategory ? 2 : 1) : 3,
      groupColumns,
      groupDisplays,
      captions: { GROUP2: p.summary ? 'ITEM NAME' : 'B.DATE' },
      title: p.summary ? `${noun} Wise Grey At Mill Stock Reports` : `${noun} + Date Wise Grey At Mill Stock Reports`,
      period: `PERIOD : From ${p.fromText || p.from || ''}  To  ${p.toText || p.to || ''}`,
      pageWise: false,
    },
  };
}

async function options(companyId, deps = {}) {
  const Item = deps.Item || require('../../../models/Item');
  const items = await Item.find({ companyId }).select('name category categoryLabel group').lean();
  const u = (vals) => [...new Set(vals.filter((v) => String(v ?? '').trim()))].sort((a, b) => String(a).localeCompare(String(b)));
  return {
    items: u(items.map((i) => i.name)),
    categories: u(items.map((i) => i.categoryLabel || i.category || i.group)),
  };
}

module.exports = { run, options };
