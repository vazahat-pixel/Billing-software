'use strict';

/**
 * JSM: Others Reports › Outstanding Zoom › Debitors / Creditors / Process / JobWork
 * (Rpt_Outstating_Report, titled "Outstanding").
 *
 * The same outstanding bills as the Normal screens, on JSM's older and richer window: three
 * Group By combos instead of one Category Wise, and a Summary tick that totals each group
 * instead of listing the bills.
 *
 * Every figure comes from sources/outstanding.js — the engine the Normal screens already use and
 * whose output is replayed against JSM — so this screen cannot disagree with them.
 */
const { orderRows, inList, groupBy, round, MONTHS } = require('../jcEngine');
const { loadOutstandingRows, screenOutstanding } = require('../sources/outstanding');

/** JSM's Group By choices -> the column each one groups on. */
const GROUP_FIELDS = {
  None: null,
  Register: 'BOOK',
  Party: 'PARTY',
  Broker: 'BROKER',
  Station: 'STATION',
  MainGroup: 'MAINGROUP',
  Haste: 'HASTE',
  MonthWise: 'MONTH',
  Book: 'BOOK',
  Company: 'COMPANY',
  SalesMan: 'SALESMAN',
  Area: 'AREA',
  State_name: 'STATE',
  Msme_Type: 'MSME_TYPE',
  Party_City: 'STATION',
  Remark_2: 'REMARK_2',
  // JSM's bill DISCOUNT column; this software keeps no discount rate on a bill, so those bills group under a blank
  Discount: 'DISCOUNT',
};

/** Choices JSM offers that this software does not record against a bill. */
const UNRECORDED = [];

const SUM = ['NET_TOT', 'ADJUST', 'GOODS_RTN', 'TOT_DISC', 'TOT_BALANCE'];
const LISTS = {
  parties: 'PARTY', brokers: 'BROKER', stations: 'STATION', books: 'BOOK', hastes: 'HASTE', mainGroups: 'MAINGROUP', heads: 'GRAC_HEAD',
  salesMen: 'SALESMAN', areas: 'AREA', states: 'STATE', remarks: 'REMARK_1', msmeTypes: 'MSME_TYPE',
};
const PARTY_NOTES = (p) => [
  p.withAddress && { fields: ['PARTY_ADDR1', 'PARTY_CITY'] },
  p.withPhone && { label: 'Mobile', fields: ['PARTY_MOBILE'] },
  p.withBroker && { label: 'Broker Name', fields: ['BROKER', 'BROKER_MOBILE'] },
  p.withBrokerAddress && { label: 'Broker Addr', fields: ['BROKER_ADDR1'] },
].filter(Boolean);

function fieldOf(choice, fallback) {
  const name = String(choice ?? '').trim() || fallback;
  if (UNRECORDED.includes(name)) {
    const err = new Error(`This software does not record ${name} against a bill, so it cannot group by it`);
    err.status = 400;
    throw err;
  }
  if (!(name in GROUP_FIELDS)) {
    const err = new Error(`Unknown Group By: ${name}`);
    err.status = 400;
    throw err;
  }
  return { name, field: GROUP_FIELDS[name] };
}

function zoomReport(spec) {
  async function run(companyId, p = {}, deps = {}) {
    const by1 = fieldOf(p.groupBy1, 'Party');
    const by2 = fieldOf(p.groupBy2, 'None');
    const by3 = fieldOf(p.groupBy3, 'None');
    const summary = p.summary === true || String(p.summary) === 'true';

    // This window keeps the bill-date range whichever ticks are on (its From opens on 01/04/2000); the "Due Days"
    // box is compared the way its combo says (>= / <= / =); the rest is the Normal screens' own filtering.
    const days = Number(p.dueDays || 0);
    const op = String(p.dueDaysOp || '>=').trim().slice(0, 2);
    const q = { ...p, dueDaysMin: undefined };
    let rows = deps.rows || await screenOutstanding(companyId, spec.kinds || [spec.kind], q, LISTS,
      { billDateFrom: p.from, ...(spec.allPurchase ? { allPurchase: true } : {}) });
    if (deps.rows) for (const [param, field] of Object.entries(LISTS)) rows = inList(rows, field, p[param]);
    if (days) rows = rows.filter((r) => r.OS_DAYS <= -1 || (op === '<=' ? r.OS_DAYS <= days : op === '=' || op === '= ' ? r.OS_DAYS === days : r.OS_DAYS >= days));
    if (p.onlyFullBill) rows = rows.filter((r) => !r.TOT_ADJUST);
    const wantsCompany = [by1, by2, by3].some((b) => b.field === 'COMPANY');
    const companyName = !wantsCompany ? '' : deps.companyName ?? (await require('../../../models/Company').findById(companyId).select('name').lean())?.name ?? '';

    const withMonth = rows.map((r) => ({
      ...r,
      COMPANY: companyName,
      DISCOUNT: '',
      MONTH: r.BILL_DATE ? MONTHS[new Date(r.BILL_DATE).getUTCMonth()] : '',
    }));
    const levelled = withMonth.map((r) => ({
      ...r,
      ZGROUP1: by1.field ? (r[by1.field] || '') : '',
      ZGROUP2: by2.field ? (r[by2.field] || '') : '',
      ZGROUP3: by3.field ? (r[by3.field] || '') : '',
    }));

    const keys = ['ZGROUP1', by2.field ? 'ZGROUP2' : null, by3.field ? 'ZGROUP3' : null].filter(Boolean);
    const title = `${by1.name} Wise Outstanding ${spec.noun} Report`;
    const period = `BILLDATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`;

    if (summary) {
      const grouped = groupBy(levelled, keys, { sum: SUM });
      for (const g of grouped) for (const f of SUM) g[f] = round(g[f]);
      return {
        rows: orderRows(grouped, keys),
        grid: {
          layout: 'JSM_VW_OS_ZOOM_SUMMARY',
          variant: 1,
          groupColumns: [],
          groupDisplays: [],
          captions: { ZGROUP1: by1.name, ZGROUP2: by2.name === 'None' ? '' : by2.name },
          title: `${title} [Summary]`,
          period,
          pageWise: p.printout === '2-PageWise',
        },
      };
    }

    return {
      rows: orderRows(levelled, [...keys, 'BILL_DATE', { field: 'NCBILL_NO', dir: 'asc', numeric: true }, '_billId']),
      grid: {
        layout: 'JSM_VW_OS_ZOOM',
        variant: 1,
        groupColumns: keys,
        groupDisplays: [by1.name, by2.field && by2.name, by3.field && by3.name].filter(Boolean),
        groupNotes: (() => {
          const level = [by1, by2, by3].findIndex((b) => b.field === 'PARTY') + 1;
          const notes = PARTY_NOTES(p);
          return level && notes.length ? { [level]: notes } : undefined;
        })(),
        ledgerBal: p.withLedgerBalance && [by1, by2, by3].some((b) => b.field === 'PARTY')
          ? { level: [by1, by2, by3].findIndex((b) => b.field === 'PARTY') + 1, field: 'LEDGER_SIGNED' } : undefined,
        lining: Boolean(p.lining),
        recordLines: Boolean(p.recordLines),
        primaryDetailColumn: '_billId',
        captions: {},
        title,
        period,
        pageWise: p.printout === '2-PageWise',
      },
    };
  }

  async function options(companyId) {
    const rows = (await Promise.all((spec.kinds || [spec.kind]).map((k) => loadOutstandingRows(companyId, k, spec.allPurchase ? { allPurchase: true } : {})))).flat();
    const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))]
      .sort((a, b) => String(a).localeCompare(String(b)));
    return Object.fromEntries(Object.entries(LISTS).map(([k, f]) => [k, u(f)]));
  }

  return { run, options };
}

module.exports = {
  sales: zoomReport({ kind: 'sales', noun: 'Sales' }),
  purchase: zoomReport({ kind: 'purchase', noun: 'Purchase' }),
  process: zoomReport({ kind: 'process', noun: 'Process' }),
  jobwork: zoomReport({ kind: 'jobwork', noun: 'Jobwork' }),
  // JSM: OutStanding PurchaseAll (Rpt_OutstatingAllPurchase_Report) — purchase, process and job work bills together
  purchaseAll: zoomReport({ kinds: ['purchase', 'process', 'jobwork'], noun: 'Purchase', allPurchase: true }),
};
