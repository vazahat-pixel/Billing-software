'use strict';

/**
 * JSM: Reports › Inv Stock Ledger › Finish At Shop Stock (Rpt_Jsm_Stock_Finish_New1, "Finish Stock Report").
 *
 * The finish side of the stock in the unit chosen (Qty / Pcs / Kgs), gathered on Item or Category.
 * Summary gives one line per item (OPENING + what moved − what left = CLOSING, as JSM's
 * RUNTIME_JSM_VW_STOCK_OPENING view builds it); Datewise and Month break the period down, and with
 * those the closing column is dropped, as JSM's column format for those two shows it. Movements are
 * the quantities the books recorded, read from the same sources the registers use; RF (re-finishing)
 * is a flow this software does not record and stays 0.
 */
const { orderRows, inList, groupBy, round, MONTHS } = require('../jcEngine');
const src = require('../sources/billRegister');
const { loadMillIssueRows } = require('../sources/millIssue');
const { loadMillReceiptRows } = require('../sources/millReceipt');
const { loadStockDetailRows, finishColumns, finishClosing, FINISH_COLS } = require('../sources/stockDetail');

const UNITS = { 1: 'QTY', 2: 'PCS', 3: 'KGS' };
const BILL_VALUE = { QTY: 'IT_QTY', PCS: 'IT_PCS', KGS: 'IT_KGS' };
const JOB_REC_VALUE = { QTY: 'REC_QTY', PCS: 'REC_PCS', KGS: 'REC_KGS' };
const JOB_ISS_VALUE = { QTY: 'ISS_QTY', PCS: 'ISS_PCS', KGS: 'ISS_KGS' };
const bad = (m) => Object.assign(new Error(m), { status: 400 });

const isFinish = (category) => String(category || '').toLowerCase() !== 'grey';
const unitOf = (v) => {
  const u = UNITS[Number(String(v ?? '1').split('-')[0])];
  if (!u) throw bad(`Unknown Unit: ${v}`);
  return u;
};
const dayKey = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

// JSM: JSM_VW_STOCK_DETAIL_FINISH over JSM_VW_STOCK_DETAIL — the same movements, read from the books by stockDetail
async function movements(companyId, U) {
  const rows = [];
  for (const r of await loadStockDetailRows(companyId)) {
    const cols = finishColumns(r, U);
    if (!cols) continue;
    rows.push({ ITEM_NAME: r.ITEM_NAME, GRIT_NAME: r.GRIT_NAME, BILLDATE: r.BILLDATE, __opening: r.BK_TYPE === 'OPENING', ...cols });
  }
  return rows;
}

const ALL = FINISH_COLS;

const monthLabel = (d) => {
  const t = new Date(d);
  return `${MONTHS[t.getUTCMonth()].slice(0, 3)}-${t.getUTCFullYear()}`;
};

async function run(companyId, p = {}, deps = {}) {
  const U = unitOf(p.unit);
  const mode = p.mode || 'summary';
  if (!['summary', 'month', 'datewise', 'datewiseMix'].includes(mode)) throw bad(`Unknown report mode: ${mode}`);
  const byCategory = /^2/.test(String(p.category || '1'));
  const all = deps.rows || await movements(companyId, U);

  // Opening: the item master's figure plus everything dated before the period.
  const before = all.filter((r) => r.__opening || (p.from && r.BILLDATE && dayKey(r.BILLDATE) < p.from));
  const within = all.filter((r) => !r.__opening && r.BILLDATE && (!p.from || dayKey(r.BILLDATE) >= p.from) && (!p.to || dayKey(r.BILLDATE) <= p.to));
  const openingOf = new Map();
  for (const r of before) {
    const net = finishClosing(r, U);
    const k = r.ITEM_NAME;
    const cur = openingOf.get(k) || { net: 0, cat: r.GRIT_NAME };
    cur.net += net;
    if (!cur.cat) cur.cat = r.GRIT_NAME;
    openingOf.set(k, cur);
  }

  let rows = within.map((r) => ({ ...r, __period: mode === 'month' ? monthLabel(r.BILLDATE) : dayKey(r.BILLDATE) }));
  for (const [item, o] of openingOf) rows.push({ ITEM_NAME: item, GRIT_NAME: o.cat, BILLDATE: p.from ? new Date(p.from) : null, __period: mode === 'summary' ? '' : (mode === 'month' ? monthLabel(p.from) : p.from), OP: round(o.net) });
  rows = inList(rows, 'ITEM_NAME', p.items);
  rows = inList(rows, 'GRIT_NAME', p.categories);

  const keys = [];
  if (byCategory) keys.push('GRIT_NAME');
  if (!byCategory || mode !== 'summary') keys.push('ITEM_NAME');
  if (mode !== 'summary') keys.push('__period');
  const grouped = groupBy(rows, keys, { sum: ALL }, (first) => ({ GRIT_NAME: first.GRIT_NAME, ITEM_NAME: first.ITEM_NAME, BILLDATE: first.BILLDATE }))
    .map((g) => {
      for (const f of ALL) g[f] = round(g[f] || 0);
      const cl = round(finishClosing(g, U));
      const out = { ITEM_NAME: byCategory && mode === 'summary' ? g.GRIT_NAME : g.ITEM_NAME, GRIT_NAME: g.GRIT_NAME, BILLDATE: mode === 'summary' ? null : (g.__period ?? g.BILLDATE), [`CL_${U}`]: cl };
      for (const f of ALL) out[`${f}_${U}`] = g[f];
      if (mode !== 'summary') out.BILLDATE = g.__period;
      // JSM's first column is GROUP2: the item (or category) on the summary, the day or month under each item otherwise
      out.GROUP1 = mode === 'summary' ? '' : g.ITEM_NAME;
      out.GROUP2 = mode === 'summary' ? out.ITEM_NAME : (mode === 'month' ? g.__period : String(g.__period || '').slice(0, 10).split('-').reverse().join('/'));
      return out;
    })
    .filter((r) => p.closingZero || mode !== 'summary' || r[`CL_${U}`] !== 0 || ALL.some((f) => r[`${f}_${U}`] !== 0));

  const order = [...(byCategory ? ['GRIT_NAME'] : []), 'ITEM_NAME', ...(mode === 'summary' ? [] : ['BILLDATE'])];
  const layout = { QTY: 'JSM_VW_STOCK_FINISH', PCS: 'JSM_VW_STOCK_FINISH_PCS', KGS: 'JSM_VW_STOCK_FINISH__KGS' }[U];
  const variant = mode === 'summary' ? (byCategory ? 2 : 1) : (mode === 'month' ? 4 : 3);
  return {
    rows: orderRows(grouped, order),
    grid: {
      layout,
      variant,
      groupColumns: mode === 'summary' ? [] : ['ITEM_NAME'],
      groupDisplays: mode === 'summary' ? [] : ['ITEM NAME'],
      captions: { GROUP2: mode === 'summary' ? (byCategory ? 'CATEGORY' : 'ITEM NAME') : (mode === 'month' ? 'MONTH' : 'B.DATE') },
      title: `${byCategory ? 'Category' : 'Item'} Wise Finish Stock Report`,
      period: `PERIOD : From ${p.fromText || p.from || ''}  To  ${p.toText || p.to || ''}`,
      pageWise: false,
    },
  };
}

/** The Item / Category tick lists JSM's Category Wise opens (MST_ITEM / MST_ITG). */
async function options(companyId) {
  const Item = require('../../../models/Item');
  const masterCompanyId = await require('../../companyGroupService').masterId(companyId);
  const items = await Item.find({ companyId: { $in: [companyId, masterCompanyId] }, isDeleted: { $ne: true } }).select('name category categoryLabel group').lean();
  const u = (vals) => [...new Set(vals.filter((v) => String(v ?? '').trim()))].sort((a, b) => String(a).localeCompare(String(b)));
  return { items: u(items.map((i) => i.name)), categories: u(items.map((i) => i.categoryLabel || i.category || i.group)) };
}

module.exports = { run, options };
