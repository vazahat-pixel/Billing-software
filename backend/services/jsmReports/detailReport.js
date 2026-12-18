'use strict';

/**
 * Builder for JSM "detail register" reports that hand AA_Rpt_GridReport_JC a view filtered by date and
 * ticked tab lists, ordered by X<GroupBy1>[, X<GroupBy2>] then the report's tie-break columns.
 */
const { orderRows, inList, inDateRange, uniqueKeys } = require('./jcEngine');

function detailReport(spec) {
  async function run(companyId, p = {}, deps = {}) {
    const order1 = spec.groupBy1.includes(p.orderBy1) ? p.orderBy1 : spec.groupBy1[0];
    const order2 = spec.groupBy2.includes(p.orderBy2) ? p.orderBy2 : 'None';
    let rows = deps.rows || await spec.load(companyId);
    rows = inDateRange(rows, spec.dateField, p.from, p.to);
    for (const [param, field] of Object.entries(spec.filters)) rows = inList(rows, field, p[param]);
    if (spec.extraFilter) rows = spec.extraFilter(rows, p);
    // The screen's From / To Rate: A.IT_RATE >= from AND A.IT_RATE <= to, when From is not 0
    const rateFrom = Number(String(p.rateFrom ?? '').replace(/,/g, '')) || 0;
    if (rateFrom !== 0) {
      const rateTo = Number(String(p.rateTo ?? '').replace(/,/g, '')) || 0;
      rows = rows.filter((r) => Number(r.IT_RATE || 0) >= rateFrom && Number(r.IT_RATE || 0) <= rateTo);
    }
    // Receipt screens' 2- G / 3- K radios: A.SHORT_QTY >= 0 / A.SHORT_QTY < 0
    if (p.shortType === 'gain') rows = rows.filter((r) => Number(r.SHORT_QTY || 0) >= 0);
    if (p.shortType === 'short') rows = rows.filter((r) => Number(r.SHORT_QTY || 0) < 0);

    const x1 = spec.xColumns[order1];
    const x2 = order2 === 'None' ? null : spec.xColumns[order2];
    const orderCols = uniqueKeys((spec.orderColumns ? spec.orderColumns(order1, order2, x1, x2) : [x1, x2]).concat(spec.tieBreak), spec.xSource);
    const withFix = rows.map((r) => {
      const out = { ...r };
      for (const [x, src] of Object.entries(spec.xSource)) out[x] = r[src];
      return out;
    });
    if (spec.summary && p.summary) return summaryOf(spec, withFix, p, order1, order2, x1, x2);
    return {
      rows: orderRows(withFix, orderCols),
      grid: {
        layout: spec.layout,
        variant: spec.variant[order1] || 1,
        groupColumns: [x1, x2 === x1 ? null : x2].filter(Boolean),
        groupDisplays: [order1.toUpperCase(), order2 === 'None' || x2 === x1 ? '' : order2.toUpperCase()].filter(Boolean),
        primaryDetailColumn: spec.primary || 'XCO_ENT_NO',
        title: `${order1} ${spec.titleSuffix}`,
        period: `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
        pageWise: p.printout === '2-PageWise',
      },
    };
  }
  return { run, options: spec.options };
}

/**
 * "Summary Reports" on the receipt screens (JSM_VW_…_RECEIPT_SUM_REPORT): one line per group. With Order By 2
 * None JSM groups on Order By 1 alone and prints it as ZGROUP2 (ZGROUP blank); otherwise ZGROUP / ZGROUP2.
 * TOT_* / SND / SH_TG / SHORT / FOLD are sums, AVG_RATE the average rate, RN_SHTG = SHORT*100/SND.
 */
function summaryOf(spec, rows, p, order1, order2, x1, x2) {
  const two = Boolean(x2) && x2 !== x1;
  const key = (r) => (two ? `${r[x1]}\u0001${r[x2]}` : String(r[x1] ?? ''));
  const groups = new Map();
  for (const r of rows) {
    const k = key(r);
    let g = groups.get(k);
    if (!g) {
      g = { REGISTER: 'SUMMARY', ZGROUP: two ? r[x1] ?? '' : '', ZGROUP2: two ? r[x2] ?? '' : r[x1] ?? '', YEAR_NO: r.YEAR_NO, MONTH_NO: r.MONTH_NO,
        TOT_PCS: 0, TOT_QTY: 0, TOT_KGS: 0, TOT_AMOUNT: 0, SND_QTY: 0, SH_TG: 0, SHORT_QTY: 0, FOLD_QTY: 0, __rate: 0, __n: 0 };
      groups.set(k, g);
    }
    g.TOT_PCS += Number(r.REC_PCS || 0);
    g.TOT_QTY += Number(r.REC_QTY || 0);
    g.TOT_KGS += Number(r.REC_KGS || 0);
    g.TOT_AMOUNT += Number(r.IT_AMOUNT || 0);
    g.SND_QTY += Number(r.SND_QTY || 0);
    g.SH_TG += Number(r.SH_TG || 0);
    g.SHORT_QTY += Number(r.SHORT_QTY || 0);
    g.FOLD_QTY += Number(r.FOLD_QTY || 0);
    g.__rate += Number(r.IT_RATE || 0);
    g.__n += 1;
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  const out = [...groups.values()].map(({ __rate, __n, ...g }) => {
    for (const f of ['TOT_QTY', 'TOT_KGS', 'TOT_AMOUNT', 'SND_QTY', 'SH_TG', 'SHORT_QTY', 'FOLD_QTY']) g[f] = r2(g[f]);
    g.AVG_RATE = __n ? r2(__rate / __n) : 0;
    g.RN_SHTG = g.SND_QTY ? r2((g.SHORT_QTY * 100) / g.SND_QTY) : 0;
    return g;
  });
  return {
    rows: orderRows(out, ['ZGROUP', 'ZGROUP2']),
    grid: {
      layout: spec.summary.layout,
      variant: 1,
      groupColumns: two ? ['ZGROUP'] : [],
      groupDisplays: two ? [order1.toUpperCase()] : [],
      captions: { ZGROUP2: (two ? order2 : order1).toUpperCase() },
      title: `${order1} ${spec.titleSuffix}`,
      period: `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
      pageWise: p.printout === '2-PageWise',
    },
  };
}

module.exports = { detailReport };
