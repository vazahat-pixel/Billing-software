'use strict';

/**
 * Builder for JSM's Outstanding family: Debitor O/s (Rpt_Jsm_Os_Sales), Creditor O/s
 * (Rpt_Jsm_Os_Purchase), Process O/s (Rpt_Jsm_Os_Process), Jobwork O/s (Rpt_Jsm_Os_Jobwork) —
 * plus each one's Age Analysis screen. One shared shape: the screen's "Category Wise" combo
 * decides what PARTY is grouped/relabelled as, exactly like registerReport.js's bill registers.
 *
 * The balance, aging and every bill figure come from sources/outstanding.js, which is a thin
 * reshape of reportService.getOutstanding() — nothing here recomputes a figure.
 */
const { loadOutstandingRows, loadOutstandingAgeRows, screenOutstanding, keepOutstanding } = require('./sources/outstanding');
const { orderRows, inList, groupBy, round } = require('./jcEngine');

/**
 * JSM's own Category Wise options, from the decompiled screens (Rpt_Jsm_Os_Sales /
 * _Purchase / _Process / _Jobwork → Genrate_Reports).
 *
 * 1-Normal is NOT a party grouping: JSM selects `'' AS JS_GROUP` for it, i.e. one flat list of
 * bills with no group headers at all, ordered by bill date. Every other category groups on its
 * own column and breaks ties on the party first.
 */
const CATEGORIES = {
  1: { key: null, caption: '', title: 'Outstanding {noun} Report' },
  2: { key: 'PARTY', caption: 'PARTY', head: 'PARTY NAME', title: 'Party Wise ' },
  3: { key: 'BROKER', caption: 'BROKER', head: 'BROKER NAME', order2: 'PARTY', title: 'Broker Wise ' },
  4: { key: 'STATION', caption: 'CITY', head: 'STATION NAME', order2: 'PARTY', title: 'City Wise ' },
  5: { key: 'MAINGROUP', caption: 'MAINGROUP', head: 'MAIN GROUP DETAIL', order2: 'PARTY', title: 'MainGroup Wise ', noQType: true },
};

/**
 * The bill's own number, which JSM holds as an integer — never sorted as text.
 * Q_TYPE (JSM's row kind: the bill itself vs an adjustment booked against it) sorts just before
 * it on every category but Main Group; rows this software builds carry no Q_TYPE, so there it
 * simply leaves the order alone.
 */
const BILL_TAIL = ['BILL_DATE', { field: 'NCBILL_NO', dir: 'asc', numeric: true }, '_billId'];
const tailFor = (cat, spec) => ((cat.noQType && !spec.qtypeInMainGroup) ? BILL_TAIL : ['Q_TYPE', ...BILL_TAIL]);

const LISTS = { parties: 'PARTY', brokers: 'BROKER', stations: 'STATION', books: 'BOOK', hastes: 'HASTE', states: 'STATE', msmeTypes: 'MSME_TYPE', mainGroups: 'MAINGROUP' };

const Q_TYPE_NAMES = { 1: 'LAST YEAR BILL', 2: 'NEW YEAR BILL', 3: 'UNADJUST ENTRY' };
/** "With Address": the lines JSM prints under the party's name (or the broker's, on the Broker listing). */
const PARTY_NOTES = [{ fields: ['PARTY_ADDR1', 'PARTY_CITY'] }, { label: 'Broker Name', fields: ['BROKER', 'BROKER_MOBILE'] }];
const BROKER_NOTES = [{ fields: ['BROKER_ADDR1', 'BROKER_MOBILE'] }];
const AGE_SUM = ['TOT_BALANCE', 'BAL_AMT1', 'BAL_AMT2', 'BAL_AMT3', 'BAL_AMT4', 'BAL_AMT5', 'BAL_UNADJ', 'BAL_AMT9'];

/**
 * JSM's Day 1-4 boxes on the Age Analysis screen. Leaving "Only Before/After Days" unticked fills them
 * 30 / 60 / 90 / 120 (CheckBox_BeforeAfterDays_Leave); ticked, only Day 1 counts and it is 90.
 */
const DEFAULT_AGE_DAYS = [30, 60, 90, 120];
function ageDaysOf(p) {
  if (p.beforeAfter) {
    const d1 = Number(p.ageDay1);
    return [Number.isFinite(d1) && d1 >= 0 ? d1 : 90];
  }
  const days = [p.ageDay1, p.ageDay2, p.ageDay3].map((d) => Number(d));
  if (!days.every((d) => Number.isFinite(d) && d > 0)) return DEFAULT_AGE_DAYS;
  const d4 = Number(p.ageDay4);
  return p.ageDay4 == null || p.ageDay4 === '' ? days : [...days, Number.isFinite(d4) ? d4 : 0];
}

/**
 * The bucket headings follow those boxes the way JSM relabels them: 0-30, 31-60, 61-90, 91-120,
 * 121&Above — or "90 Days Before" / "90 Days After". BAL_AMT5 is not on the captured layout, so as in
 * JSM the oldest bucket shows only in BALANCE.
 */
function ageCaptions(days, beforeAfter) {
  const [d1, d2, d3, d4] = days;
  if (beforeAfter) return { BAL_AMT1: `${d1} Days Before`, BAL_AMT2: `${d1} Days After` };
  const fifth = Number.isFinite(d4) && d4 > d3;
  return {
    BAL_AMT1: `0-${d1}`,
    BAL_AMT2: `${d1 + 1}-${d2}`,
    BAL_AMT3: `${d2 + 1}-${d3}`,
    BAL_AMT4: fifth ? `${d3 + 1}-${d4}` : `${d3 + 1}&Above`,
    ...(fifth ? { BAL_AMT5: `${d4 + 1}&Above` } : {}),
  };
}

function categoryOf(raw, offered) {
  const n = Number(String(raw ?? '').trim().split('-')[0]);
  return offered.includes(n) ? n : offered[0];
}

/**
 * @param {object} spec
 *   kind        'sales' | 'purchase' | 'process' | 'jobwork'
 *   view        captured layout name (JSM_VW_OS_SALES, ...)
 *   ageView     captured layout name for the Age Analysis screen
 *   categories  category numbers this register offers, screen order
 *   noun        'Debitor' | 'Creditor' | 'Process' | 'Jobwork'
 */
function outstandingReport(spec) {
  function toFilters(p) {
    return {
      asOn: p.asOn,
      billDateFrom: p.from,
      billDateTo: p.to,
      paidDateFrom: p.paidFrom,
      paidDateTo: p.paidTo,
      partyIds: p.partyIds,
      brokerIds: p.brokerIds,
      stations: p.stations,
      hastes: p.hastes,
      bookIds: p.books,
      states: p.states,
      msmeTypes: p.msmeTypes,
      mainGroups: p.mainGroups,
      dueDaysMin: p.dueDaysMin,
      onlyFullBill: p.onlyDirectBillClose,
      onlyPartReceived: p.onlyPartReceived,
      includeLastYear: p.includeLastYear !== false,
      status: p.status === '2-Clear' || p.status === 'Clear' ? 'Paid' : (p.status === '3-All' || p.status === 'All' ? 'All' : 'Pending'),
      onlyRgPending: p.onlyRgPending,
      onlyDirectBillClose: p.onlyDirectBillClose,
      withLedgerBalance: false,
    };
  }

  /**
   * JSM's own window titles. Sales words them "<X> Wise Sales Outstanding Report"; Purchase,
   * Process and Jobwork word the same thing "<X> Wise Outstanding <noun> Report". Category
   * 1-Normal is just "Outstanding <noun> Report" on all four.
   */
  function titleFor(cat) {
    const noun = spec.titleNoun || spec.noun;
    if (!cat.key) return `Outstanding ${noun} Report`;
    return spec.titleNounFirst
      ? `${cat.title}${noun} Outstanding Report`
      : `${cat.title}Outstanding ${noun} Report`;
  }

  async function run(companyId, p = {}, deps = {}) {
    const category = categoryOf(p.category, spec.categories);
    const cat = CATEGORIES[category];
    const period = `BILLDATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`;

    let rows;
    if (deps.rows) {
      rows = deps.rows.filter(keepOutstanding(p));
      for (const [param, field] of Object.entries(LISTS)) rows = inList(rows, field, p[param]);
    } else rows = await screenOutstanding(companyId, [spec.kind], p, LISTS);

    // JSM's JS_DETAIL: the party under its broker / city / main group; on the party list the kind of bill, when
    // "With Individual Total(Type)" is ticked
    const second = cat.order2 ? 'PARTY' : (cat.key && p.typeTotals ? 'Q_TYPE' : null);
    const withX = rows.map((r) => ({
      ...r,
      XGROUP: cat.key ? (r[cat.key] || '') : '',
      XGROUP2: second === 'Q_TYPE' ? (Q_TYPE_NAMES[r.Q_TYPE] || '') : (second ? r[second] || '' : ''),
    }));
    let order = tailFor(cat, spec);
    if (cat.key) order = ['XGROUP', cat.order2, ...order].filter(Boolean);
    else if (p.brokerOrder) order = ['BROKER', 'PARTY', ...order];
    const ordered = orderRows(withX, order);
    const partyLevel = cat.key === 'PARTY' ? 1 : 2;

    return {
      rows: ordered,
      grid: {
        layout: spec.view,
        // JSM keeps a column set per Category Wise choice (Set_ParametersNo_In_STP_REPORT)
        variant: category,
        // 1-Normal is a flat list — no group header, no group totals.
        groupColumns: cat.key ? ['XGROUP', second && 'XGROUP2'].filter(Boolean) : [],
        groupDisplays: cat.key ? [cat.head, second && (second === 'PARTY' ? 'PARTY NAME' : 'TYPE')].filter(Boolean) : [],
        groupNotes: p.withAddress && cat.key
          ? { [partyLevel]: PARTY_NOTES, ...(cat.key === 'BROKER' ? { 1: BROKER_NOTES, 2: PARTY_NOTES.slice(0, 1) } : {}) } : undefined,
        ledgerBal: p.withLedgerBalance && cat.key ? { level: partyLevel, field: 'LEDGER_SIGNED' } : undefined,
        lining: Boolean(p.lining),
        primaryDetailColumn: '_billId',
        captions: { Q_UNADJ: 'TYPE', ...(cat.key ? { GROUP2: cat.caption } : {}) },
        title: titleFor(cat),
        period,
        pageWise: p.printout === '2-PageWise',
      },
    };
  }

  async function runAge(companyId, p = {}, deps = {}) {
    // JSM's Age Analysis has only the two listings, "1-Party" and "2-Broker": a row per party, or the
    // same party rows gathered under their broker (`'' AS GROUP1, A.PARTY AS GROUP2` / `A.BROKER AS
    // GROUP1, A.PARTY AS GROUP2 … order by A.GROUP1,A.GROUP2`, JS_GROUP = GROUP1).
    const byBroker = /broker/i.test(String(p.category ?? ''));
    const beforeAfter = Boolean(p.beforeAfter);
    const ageDays = ageDaysOf(p);

    const filters = { ...toFilters(p), yearFrom: p.from, withUnadjust: p.withUnadjust !== false };
    // JSM: with "Include Lastyear O/s." ticked the date condition is only A.BILL_DATE <= To date
    if (filters.includeLastYear) delete filters.billDateFrom;
    let rows = deps.rows || await loadOutstandingAgeRows(companyId, spec.kind, filters, ageDays, { beforeAfter, newYearBill: p.newYearBill, includeLastYear: p.includeLastYear });
    for (const [param, field] of Object.entries(LISTS)) {
      if (field === 'PARTY' || field === 'BROKER') rows = inList(rows, field, p[param]);
    }

    const keyOf = (r) => `${byBroker ? r.BROKER || '' : ''}\u0000${r.PARTY}`;
    const sumFields = AGE_SUM.filter((f) => rows.some((r) => f in r));
    const merged = groupBy(rows.map((r) => ({ ...r, _k: keyOf(r) })), ['_k'], { sum: sumFields }, (first) => {
      const rest = { ...first };
      for (const f of sumFields) delete rest[f];
      return rest;
    });
    rows = merged.map(({ _k, ...r }) => {
      for (const f of AGE_SUM) if (f in r) r[f] = round(r[f]);
      return { ...r, GROUP1: byBroker ? r.BROKER || '' : '', GROUP2: r.PARTY };
    });

    return {
      rows: orderRows(rows, byBroker ? ['GROUP1', 'GROUP2'] : ['GROUP2']),
      grid: {
        layout: spec.ageView,
        variant: byBroker ? 2 : 1,
        groupColumns: byBroker ? ['GROUP1'] : [],
        groupDisplays: byBroker ? ['GROUP1'] : [],
        captions: { GROUP1: 'BROKER', GROUP2: 'PARTY', ...ageCaptions(ageDays, beforeAfter) },
        title: `${spec.noun} Age Analysis`,
        period: `BILLDATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
        pageWise: p.printout === '2-PageWise',
      },
    };
  }

  async function options(companyId, p = {}, deps = {}) {
    const rows = deps.rows || await loadOutstandingRows(companyId, spec.kind, {});
    const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))]
      .sort((a, b) => String(a).localeCompare(String(b)));
    return Object.fromEntries(Object.entries(LISTS).map(([k, f]) => [k, u(f)]));
  }

  return { run, runAge, options, categories: spec.categories };
}

module.exports = { outstandingReport, CATEGORIES };
