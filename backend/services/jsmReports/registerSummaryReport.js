'use strict';

/**
 * Builder for JSM's Sales / Purchase Summary Report screens — the ones on the main menu path
 * (Reports › Sales › Sales Bill › Sales Summary, Reports › Purchase › Purchase Bill › Purchase
 * Summary), forms Rpt_SalesRegisterSummary_Report / Rpt_PurchaseRegisterSummary_Report.
 *
 * These are NOT the Category Wise registers in registerReport.js. This screen has two Order By
 * combos instead, and groups on both at once:
 *
 *   SELECT <OrderBy1> AS ZGROUP1, <OrderBy2> AS ZGROUP2, SUM(...) ... GROUP BY <both>
 *
 * with "Summary Reports" ticked, or one row per bill with it unticked — exactly as the decompiled
 * form's btn_screen_Click builds it.
 */
const { orderRows, inList, inDateRange, groupBy, round } = require('./jcEngine');

/** JSM's Order By choices -> the column each one groups on. */
const ORDER_FIELDS = {
  Register: 'REGISTER',
  Party: 'PARTY',
  Broker: 'BROKER',
  Station: 'STATION',
  MainGroup: 'MAINGROUP',
  Haste: 'HASTE',
  Transport: 'TRANSPORT',
  Month: 'MONTH',
  MONTH: 'MONTH',
  SalesMan: 'SALESMAN',
  Area: 'AREA',
  Msme_Type: 'MSME_TYPE',
  DateWise: 'BILL_DATE',
  // The GSTIN Return screens offer these three instead of Broker/Haste/Transport.
  State_Code_Nm: 'STATE',
  Type: 'TYPE',
  GstRate: 'GST_RATE',
  // the company the bill is in: one company per report here, so one group under its name
  Company: 'COMPANY',
  // Purchase only: JSM's SUB_BOOK is the book itself (every SCC27 bill), and the bill's ITC eligibility
  SubBook: 'REGISTER',
  ITC_ELIGI: 'ITC_ELIGI',
  None: null,
};

/**
 * Choices JSM offers that this software does not record. Asking for one is refused rather than
 * answered with a different grouping under the chosen heading.
 */
const UNRECORDED = [];

const SUM = ['TO_PCS', 'TO_QTY', 'TO_QTY1', 'SUB_TOT', 'TAXABLE_AMT', 'NET_TOT', 'T_ADD', 'T_LESS',
  'SGST_AMT', 'CGST_AMT', 'IGST_AMT', 'TCS_AMT'];
// One per JSM tab page: Party, Broker, Station, MainGroup, Book, Haste, Transport, SalesMan, Area, MSME Type.
const LISTS = {
  parties: 'PARTY', brokers: 'BROKER', books: 'REGISTER', stations: 'STATION', mainGroups: 'MAINGROUP',
  hastes: 'HASTE', transports: 'TRANSPORT', salesMen: 'SALESMAN', areas: 'AREA', msmeTypes: 'MSME_TYPE',
};

/**
 * The bill-wise list: QTY after fold less under T.QTY, and the gross amount (before Add / Less) beside the
 * taxable one, which JSM's captured layout leaves out (owner, 16/12/2026).
 */
const BILL_COLUMNS = {
  fieldMap: { TO_QTY: 'TO_QTY1' },
  insertColumns: [{ before: ['T_ADD', 'T_LESS', 'TAXABLE_AMT'], field: 'SUB_TOT', caption: 'GROSS.AMT', kind: 'N', dec: 2, total: true, len: 14 }],
};

function fieldOf(choice, which) {
  const name = String(choice ?? '').trim() || (which === 1 ? 'Register' : 'None');
  if (UNRECORDED.includes(name)) {
    const err = new Error(`This software does not record ${name}, so it cannot group by it`);
    err.status = 400;
    throw err;
  }
  if (!(name in ORDER_FIELDS)) {
    const err = new Error(`Unknown Order By: ${name}`);
    err.status = 400;
    throw err;
  }
  return { name, field: ORDER_FIELDS[name] };
}

/**
 * @param {object} spec
 *   load   (companyId) => bill rows
 *   views  { summary, bills } captured layout names
 *   noun   'Sales' | 'Purchase'
 */
function registerSummaryReport(spec) {
  async function run(companyId, p = {}, deps = {}) {
    const by1 = fieldOf(p.orderBy1, 1);
    const by2 = fieldOf(p.orderBy2, 2);
    const summary = p.summaryReports === undefined || p.summaryReports === null
      || p.summaryReports === true || String(p.summaryReports) === 'true';

    let rows = inDateRange(deps.rows || await spec.load(companyId), 'BILL_DATE', p.from, p.to);
    for (const [param, field] of Object.entries(LISTS)) rows = inList(rows, field, p[param]);
    rows = rows.filter(screenFilter(p));
    if (by1.field === 'COMPANY' || by2.field === 'COMPANY') {
      const name = deps.companyName ?? (await require('../../models/Company').findById(companyId).select('name').lean())?.name ?? '';
      rows = rows.map((r) => ({ ...r, COMPANY: name }));
    }

    const period = `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`;
    const title = `${by1.name} Wise ${spec.noun} Summary Report`;
    const pageWise = p.printout === '2-PageWise';

    if (!summary) {
      // One row per bill, under the first Order By as the group header.
      // BILLNO column of JSM's bill list reads BILL_NO: the bill's own number (NCBILL_NO on our rows)
      const out = rows.map((r) => ({ ...r, BILL_NO: r.BILL_NO ?? r.NCBILL_NO ?? '', _lines: undefined, ZGROUP1: by1.field ? (r[by1.field] ?? '') : '' }));
      return {
        // JSM's Order By: Date = ,XBILL_DATE,XSRAL_NO; SralNo = ,XSRAL_NO,XBILL_DATE
        rows: orderRows(out, /^sral/i.test(String(p.billOrder || ''))
          ? ['ZGROUP1', { field: 'SRAL_NO', dir: 'asc', numeric: true }, 'BILL_DATE']
          : ['ZGROUP1', 'BILL_DATE', { field: 'SRAL_NO', dir: 'asc', numeric: true }]),
        grid: {
          layout: spec.views.bills,
          variant: p.variant ? Number(p.variant) : (by1.name === 'Party' ? 4 : 3),
          groupColumns: ['ZGROUP1'],
          groupDisplays: [by1.name],
          captions: {},
          title,
          period,
          pageWise,
          ...BILL_COLUMNS,
        },
      };
    }

    const flat = rows.map((r) => ({
      ...r,
      ZGROUP1: by1.field ? (r[by1.field] ?? '') : '',
      ZGROUP2: by2.field ? (r[by2.field] ?? '') : '',
    }));
    const keys = by2.field ? ['ZGROUP1', 'ZGROUP2'] : ['ZGROUP1'];
    const grouped = groupBy(flat, keys, { sum: SUM }, (first) => ({
      YEAR_NO: first.YEAR_NO, MONTH_NO: first.MONTH_NO,
    }));
    for (const g of grouped) {
      for (const f of SUM) g[f] = round(g[f]);
      // The summary layout prints the totals under its own column names.
      g.TPCS = g.TO_PCS;
      // QTY after fold less (TO_QTY1) for every grouping: JSM's register-wise layout prints it, and the owner
      // asked for it on the Month / Party summaries too (16/12/2026). TO_QTY stays on the row for Excel.
      g.TQTY = g.TO_QTY1;
      g.BILLAMT = g.NET_TOT;
      g.GROUP1 = g.ZGROUP1;
      g.GROUP2 = g.ZGROUP2 ?? '';
      // JSM draws the one-level summary under a blank group: "REGISTER - ." … "REGISTER-TOTAL"
      g.ZHEAD = '.';
    }

    return {
      rows: orderRows(grouped, sortKeys(by1, by2, p)),
      grid: {
        layout: spec.views.summary,
        variant: 1,
        groupColumns: by2.field ? [] : ['ZHEAD'],
        groupDisplays: by2.field ? [] : [by1.name],
        captions: { GROUP1: by1.name, GROUP2: by2.name === 'None' ? '' : by2.name },
        // JSM draws no second group column when GroupBy 2 is None
        omitColumns: by2.field ? [] : ['GROUP2'],
        title,
        period,
        pageWise,
      },
    };
  }

  return { run, options: spec.options };
}

const OPS = {
  '>': (a, b) => a > b, '<': (a, b) => a < b, '=': (a, b) => Math.abs(a - b) < 0.005,
  '<=': (a, b) => a <= b + 0.005, '>=': (a, b) => a >= b - 0.005,
};

/**
 * The screen's own conditions (Fill_String_For_Condition):
 *   cbo_operater / txt_amount_op   A.NET_TOT <op> amount, except "= 0" which JSM reads as no condition
 *   CheckBox_TdsOnly               A.T_TDS_AMT <> 0
 *   Cbo_ProductType                Finish: SGC = 'F'; Gray: SGC <> 'F'; All: no condition
 */
function screenFilter(p) {
  const op = String(p.amountOp ?? '').trim();
  const amount = Number(String(p.amount ?? '').replace(/,/g, '')) || 0;
  const byAmount = OPS[op] && !(op === '=' && amount === 0);
  const product = String(p.productType || 'All');
  return (r) => {
    if (byAmount && !OPS[op](Number(r.NET_TOT || 0), amount)) return false;
    if (p.tdsOnly && !Number(r.TDS_AMT || 0)) return false;
    if (product !== 'All') {
      const finish = String(r.SGC || (r._lines || []).find((l) => l.SGC)?.SGC || '').toUpperCase() === 'F';
      if (product === 'Finish' ? !finish : finish) return false;
    }
    return true;
  };
}

/**
 * JSM's own ORDER BY for the grouped summary:
 *   Amt Asc / Amt Desc   ZGROUP1, NET_TOT asc|desc, ZGROUP2
 *   OrderBy1 = Month     YEAR_NO, MONTH_NO, ZGROUP1
 *   OrderBy2 = Month     ZGROUP1, YEAR_NO, MONTH_NO, ZGROUP2
 *   otherwise            ZGROUP1, ZGROUP2, YEAR_NO, MONTH_NO
 */
function sortKeys(by1, by2, p) {
  const sort = String(p.sort ?? '').toLowerCase();
  if (sort === 'asc' || sort === 'desc') {
    return ['ZGROUP1', { field: 'NET_TOT', dir: sort }, 'ZGROUP2'];
  }
  if (by1.name === 'Month') return ['YEAR_NO', 'MONTH_NO', 'ZGROUP1'];
  if (by2.name === 'Month') return ['ZGROUP1', 'YEAR_NO', 'MONTH_NO', 'ZGROUP2'];
  return ['ZGROUP1', 'ZGROUP2', 'YEAR_NO', 'MONTH_NO'];
}

module.exports = { registerSummaryReport, ORDER_FIELDS, UNRECORDED };
