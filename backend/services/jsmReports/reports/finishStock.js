'use strict';

/**
 * JSM: Reports › Inv Stock Ledger › Finish Stock Excel
 * (Rpt_FinishStockReport, titled "Finish Stock Report").
 *
 * The finish side of the stock, book by book. JSM reads JSM_VW_STOCK_DETAIL_FINISH_REPORT, filters
 * it with `(A.BILLDATE >='…' AND A.BILLDATE <='…')` for the period and `A.BILLDATE <'…'` for the
 * opening (Fill_String_For_Condition), and gathers it on Item, Category, DateWise, Item+Date or
 * None. Its columns are the ones Js_Add_NewColumn_Function names:
 *
 *   ITEM, CATEGORY, ENT.DATE, OPENING, PURCHASE, PROCESS, RF.ISSUE, PROCESS.RF, SALES,
 *   SL.RETURN, PU.RETURN, JOB.ISSUE, JOB.REC., CLOSING
 *
 * Every figure is the quantity the book itself recorded, read from the same sources the registers
 * read: purchases and sales from the bill registers, PROCESS from the mill receipts, JOB.ISSUE and
 * JOB.REC. from the job ones. The opening is the item master's own figure plus everything that
 * moved before the period, which is how JSM's second condition builds it.
 *
 * RF.ISSUE and PROCESS.RF stay at zero: re-finishing — sending finished goods back out to be
 * processed again — is a flow this software does not record, so there is nothing to put there.
 */
const { orderRows, inList, inDateRange, groupBy, round } = require('../jcEngine');
const src = require('../sources/billRegister');
const { loadMillIssueRows } = require('../sources/millIssue');
const { loadMillReceiptRows } = require('../sources/millReceipt');
const { loadStockDetailRows, finishColumns } = require('../sources/stockDetail');

/** The Order By choices and the columns each one gathers on. */
const GROUPS = {
  None: ['ITEMNAME'],
  Item: ['ITEMNAME'],
  Category: ['CATEGORY', 'ITEMNAME'],
  DateWise: ['ENTDATE'],
  'Item+Date': ['ITEMNAME', 'ENTDATE'],
};

// JSM's columns and closing for this report: OP + ML_REC + ML_RECRF + FNS_PU - FNS_SL + FNS_SLR - FNS_PUR - ML_RF
// - JB_ISS + JB_REC + JB_RSHRT + JB_RPLN (its own formula — job short is added here, unlike Finish At Shop)
const SUM = ['OP_QTY', 'ML_REC_QTY', 'ML_RECRF_QTY', 'FNS_PU_QTY', 'FNS_SL_QTY', 'FNS_SLR_QTY', 'FNS_PUR_QTY', 'ML_RF_QTY', 'JB_ISS_QTY', 'JB_REC_QTY', 'JB_RSHRT_QTY', 'JB_RPLN_QTY'];
const closingOf = (g) => ['OP_QTY', 'ML_REC_QTY', 'ML_RECRF_QTY', 'FNS_PU_QTY', 'FNS_SLR_QTY', 'JB_REC_QTY', 'JB_RSHRT_QTY', 'JB_RPLN_QTY'].reduce((t, f) => t + Number(g[f] || 0), 0)
  - ['FNS_SL_QTY', 'FNS_PUR_QTY', 'ML_RF_QTY', 'JB_ISS_QTY'].reduce((t, f) => t + Number(g[f] || 0), 0);

const blank = () => Object.fromEntries(SUM.map((f) => [f, 0]));

/** A finish item is one that is not grey — the category the grey/finish flag records. */
const isFinish = (category) => String(category || '').toLowerCase() !== 'grey';

function fieldsOf(choice) {
  const name = String(choice ?? '').trim() || 'None';
  if (!(name in GROUPS)) {
    const err = new Error(`Unknown Order By: ${name}`);
    err.status = 400;
    throw err;
  }
  return { name, keys: GROUPS[name] };
}

/** JSM_VW_STOCK_DETAIL_FINISH rows (from stockDetail, the same movements JSM's stock view has), in this report's columns. */
async function movementRows(companyId) {
  const rows = [];
  for (const r of await loadStockDetailRows(companyId)) {
    const cols = finishColumns(r, 'QTY');
    if (!cols || cols.STK_JV != null || cols.STK_JV_AD != null) continue;
    const row = { ITEMNAME: r.ITEM_NAME, CATEGORY: r.GRIT_NAME, ENTDATE: r.BILLDATE, __opening: r.BK_TYPE === 'OPENING', ...blank() };
    for (const [k, v] of Object.entries(cols)) row[`${k}_QTY`] = round(Number(v || 0));
    rows.push(row);
  }
  return rows;
}

async function run(companyId, p = {}, deps = {}) {
  const by = fieldsOf(p.orderBy1);
  const all = deps.rows || await movementRows(companyId, p);

  // What moved before the period joins the opening; what moved inside it stays in its own column.
  const before = all.filter((r) => r.__opening || (p.from && r.ENTDATE && new Date(r.ENTDATE) < new Date(p.from)));
  const within = inDateRange(all.filter((r) => !r.__opening), 'ENTDATE', p.from, p.to);

  const openingOf = new Map();
  for (const r of before) {
    const key = r.ITEMNAME;
    const moved = closingOf(r);
    const cur = openingOf.get(key) || { net: 0, cat: r.CATEGORY };
    cur.net = round(cur.net + moved);
    openingOf.set(key, cur);
  }

  let rows = within;
  for (const [item, { net: opening, cat }] of openingOf) {
    if (!opening) continue;
    rows = [...rows, {
      ITEMNAME: item,
      CATEGORY: cat || '',
      ENTDATE: p.from ? new Date(p.from) : null,
      ...blank(),
      OP_QTY: opening,
    }];
  }

  rows = inList(rows, 'ITEMNAME', p.items);
  rows = inList(rows, 'CATEGORY', p.categories);

  const grouped = groupBy(rows, by.keys, { sum: SUM }, (first) => ({
    CATEGORY: first.CATEGORY,
    ENTDATE: first.ENTDATE,
    ITEMNAME: first.ITEMNAME,
  }));

  const out = grouped.map((g) => {
    for (const f of SUM) g[f] = round(g[f]);
    return {
      ...g,
      CL_QTY: round(closingOf(g)),
    };
  });

  return {
    rows: orderRows(out, by.keys),
    grid: {
      layout: 'JSM_VW_STOCK_DETAIL_FINISH_REPORT',
      variant: 1,
      groupColumns: by.name === 'Category' ? ['CATEGORY'] : [],
      groupDisplays: by.name === 'Category' ? ['CATEGORY'] : [],
      captions: {},
      title: `${by.name} Wise Finish Stock Report`,
      period: `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
      pageWise: p.printout === '2-PageWise',
    },
  };
}

async function options(companyId) {
  const Item = require('../../../models/Item');
  const items = await Item.find({ companyId }).select('name group category').lean();
  const finish = items.filter((i) => isFinish(i.category || i.group));
  const u = (vals) => [...new Set(vals.filter((v) => String(v ?? '').trim()))]
    .sort((a, b) => String(a).localeCompare(String(b)));
  return {
    items: u(finish.map((i) => i.name)),
    categories: u(finish.map((i) => i.category || i.group)),
  };
}

module.exports = { run, options };
