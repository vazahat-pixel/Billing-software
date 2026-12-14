'use strict';

/**
 * JSM: Reports › Acc Stock Reports › Stock With Value Report (Rpt_Stk_Acc_Finish_Summary_Value,
 * "Summary - Stock Reports", With Value).
 *
 * The finish stock per item (or category): OP.STOCK, PROCESS (mill receipts), PURCHASE, SALES, SALES RETURN,
 * PURCHASE RETURN and CLOSING, in Qty or Pcs, valued at the item master's PU_RATE: VALUE = CLOSING × PU_RATE
 * ("/100" divides it by 100). JSM prints it from a Crystal template; here the same figures as a grid. The
 * stock-journal cut add/less columns are not recorded here and stay 0.
 */
const { orderRows, groupBy, round } = require('../jcEngine');
const finish = require('./stockFinishNew');
const { loadStockValueRows } = require('../sources/stockDetail');

async function run(companyId, p = {}, deps = {}) {
  // JSM's own view (TMP_VW_STK_AMOUNT): CLOSING = OP.STOCK + PROCESS + PURCHASE - SALES + SALES RETURN - PURCHASE RETURN
  const base = deps.valueRows || await loadStockValueRows(companyId, { pcs: Boolean(p.pcs), from: p.from, to: p.to });
  const divisor = p.div100 ? 100 : 1;
  const want = (list, v) => !Array.isArray(list) || !list.length || list.includes(v);
  let rows = base.filter((r) => want(p.items, r.ITEM_NAME) && want(p.categories, r.GRIT_NAME)).map((r) => {
    const o = { ...r };
    for (const f of ['OP_STOCK', 'PROCESS', 'FNS_PU', 'FNS_SL', 'SL_RTN', 'FNS_RTN']) o[f] = round(o[f]);
    o.CL_STOCK = round(o.OP_STOCK + o.PROCESS + o.FNS_PU - o.FNS_SL + o.SL_RTN - o.FNS_RTN);
    o.PU_RATE = round(o.PU_RATE);
    o.STOCK_VALUE = round((o.CL_STOCK * o.PU_RATE) / divisor);
    return o;
  }).filter((r) => [r.OP_STOCK, r.PROCESS, r.FNS_PU, r.FNS_SL, r.SL_RTN, r.FNS_RTN].some((v) => v !== 0));

  if (p.byCategory) {
    rows = groupBy(rows, ['GRIT_NAME'], { sum: ['OP_STOCK', 'PROCESS', 'FNS_PU', 'FNS_SL', 'SL_RTN', 'FNS_RTN', 'CL_STOCK', 'STOCK_VALUE'] })
      .map((g) => ({ ...g, ITEM_NAME: g.GRIT_NAME, PU_RATE: 0 }));
  }
  return {
    rows: orderRows(rows, [p.byCategory ? 'GRIT_NAME' : 'ITEM_NAME']),
    grid: {
      layout: 'RPT_STOCK_WITH_VALUE',
      variant: 1,
      groupColumns: [],
      groupDisplays: [],
      captions: {},
      title: 'Stock Summary Report - With Value',
      period: `PERIOD : From ${p.fromText || p.from || ''}  To  ${p.toText || p.to || ''}`,
      pageWise: false,
    },
  };
}

async function options(companyId) {
  return finish.options(companyId).then(async () => {
    const Item = require('../../../models/Item');
    const items = await Item.find({ companyId }).select('name group category').lean();
    const fin = items.filter((i) => String(i.category || i.group || '').toLowerCase() !== 'grey');
    const u = (v) => [...new Set(v.filter((x) => String(x ?? '').trim()))].sort((a, b) => String(a).localeCompare(String(b)));
    return { items: u(fin.map((i) => i.name)), categories: u(fin.map((i) => i.category || i.group)) };
  });
}

module.exports = { run, options };
