'use strict';

/**
 * JSM: Others Reports › Daily Transaction (Rpt_Daily_TransactionNew, "Daily Transaction Report").
 *
 * The money that moved — every receipt and payment — over a date range, gathered the way the two
 * Order By boxes ask for. JSM reads its own VW_DAILY_TRANS_DATEWISE, built on T_CASH_MN
 * (GetParaMetersNo_From_STP_REPORT1), filters it with
 *
 *   (A.BILL_DATE >='…' AND A.BILL_DATE <='…') AND A.BOOK IN (…) AND A.AC_NAME IN (…)
 *   AND A.TYPE IN (…) AND A.dr_amount<>0        -- the Debit radio; Credit uses cr_amount<>0
 *
 * and then either lists it or totals it (btn_screen_Click):
 *
 *   SELECT <g1> AS ZGROUP1, <g2> AS ZGROUP2, MAX(YEAR_NO), MAX(MONTH_NO),
 *          SUM(CR_AMOUNT), SUM(DR_AMOUNT), SUM(ISS_QTY), SUM(REC_QTY) … GROUP BY …
 *
 * with both Order By boxes choosing from Register, Book, Party, Type, Month, DateWise, Quaterly,
 * Weekly and None. Its column names come from Js_Add_NewColumn_Function: BILL.DATE, PARTY, DR.AMT,
 * CR.AMT, VOU.NO, P.BANK, REM1, REM2, MONTH, GROUP1, GROUP2.
 *
 * A receipt debits the money book and a payment credits it, so DR_AMOUNT is what came in and
 * CR_AMOUNT what went out — the same sides this software's own cash book shows. ISS_QTY and
 * REC_QTY stay at zero here as they do in JSM: they belong to the challan half of the view it
 * shares, and a cash voucher carries no quantity.
 */
const { orderRows, inList, inDateRange, groupBy, round, MONTHS, processBook } = require('../jcEngine');

/** The Order By choices and the column each one gathers on. */
const GROUP_FIELDS = {
  None: null,
  Register: 'BOOK',
  Book: 'BOOK',
  Party: 'AC_NAME',
  Type: 'TYPE',
  Month: 'MONTH_NAME',
  DateWise: 'DATEWISE',
  Quaterly: 'QUATERLY',
  Weekly: 'WEEKLY',
};

const SUM = ['DR_AMOUNT', 'CR_AMOUNT', 'ISS_QTY', 'REC_QTY'];
const LISTS = { parties: 'AC_NAME', books: 'BOOK', types: 'TYPE' };

function fieldOf(choice, fallback) {
  const name = String(choice ?? '').trim() || fallback;
  if (!(name in GROUP_FIELDS)) {
    const err = new Error(`Unknown Order By: ${name}`);
    err.status = 400;
    throw err;
  }
  return { name, field: GROUP_FIELDS[name] };
}

/** dd/MM/yyyy, the week by its Monday ("06-Apr"; JSM's DATEDIFF counts a Sunday into the next week) and the year's quarter ("1st" = Apr-Jun). */
function dateParts(value) {
  const blank = { DATEWISE: '', WEEKLY: '', QUATERLY: '', MONTH_NAME: '', YEAR_NO: 0, MONTH_NO: 0 };
  if (!value) return blank;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return blank;
  const p = (n) => String(n).padStart(2, '0');
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1 - (d.getUTCDay() || 0)));
  return {
    DATEWISE: `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`,
    WEEKLY: `${p(monday.getUTCDate())}-${MONTHS[monday.getUTCMonth()].slice(0, 3)}`,
    QUATERLY: ['4th', '1st', '2nd', '3rd'][Math.floor(d.getUTCMonth() / 3)],
    __WEEK: monday.getTime(),
    MONTH_NAME: MONTHS[d.getUTCMonth()],
    YEAR_NO: d.getUTCFullYear(),
    MONTH_NO: d.getUTCMonth() + 1,
  };
}

/**
 * JSM's VW_DAILY_TRANS_DATEWISE, one row per bill / challan / voucher / journal, with its TYPE:
 *   SALES (CR = net, ISS_QTY = TO_QTY1), PURCHASE (DR = net, REC_QTY = TO_QTY1), PROCESS_REC / WORK_REC (mill and job
 *   work bills: DR = net, REC_QTY = TO_REC_QTY), PROCESS_ISS / WORKS_ISS (challans: ISS_QTY only), CASHBANK_REC
 *   (CR = amount), CASHBANK_PAID (DR = amount), JVENTRY (GST journals: CR = the DR_AMOUNT, book = DR account, party = CR account).
 *   Return bills (T_SL_RETU / T_PU_RETU) are not in JSM's view, so they are not listed here.
 */
async function transactionRows(companyId, p) {
  const src = require('../sources/billRegister');
  const { loadMillReceiptSummaryRows } = require('../sources/millReceiptSummary');
  const PaymentVoucher = require('../../../models/PaymentVoucher');
  const Job = require('../../../models/Job');
  const Book = require('../../../models/Book');
  const DebitCreditNote = require('../../../models/DebitCreditNote');
  require('../../../models/Party');
  const day = (d) => (d ? new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10) : '');
  const inside = (d) => (!p.from || day(d) >= p.from) && (!p.to || day(d) <= p.to);
  const [sales, purchases, millBills, jobBills, vouchers, challans, notes, books] = await Promise.all([
    src.loadSalesRegisterRows(companyId), src.loadPurchaseRegisterRows(companyId),
    loadMillReceiptSummaryRows(companyId, 'millRec'), loadMillReceiptSummaryRows(companyId, 'jobRec'),
    PaymentVoucher.find({ companyId, status: 'Posted' }).select('voucherNo jsmSralNo date voucherType partyName amount bookName partyBank narration remark2 chequeNo').lean(),
    Job.find({ companyId, status: { $ne: 'Cancelled' }, jsmCarried: { $ne: true } }).select('workKind processType challanNo jobCardNo issueDate issueQty workerId remark bookName').populate('workerId', 'name').lean(),
    DebitCreditNote.find({ companyId, isDeleted: { $ne: true } }).select('vNo noteNo date taxableAmount amount partyName accountHeadName jsmDrAccount jsmCrAccount narration remark2').lean(),
    Book.find({ companyId, module: { $in: ['millIssue', 'jobIssue'] } }).select('name module').lean(),
  ]);
  const bookOf = (j, job) => processBook(job ? 'Job' : 'Mill', j.bookName, books.find((x) => x.module === (job ? 'jobIssue' : 'millIssue')));
  const rows = [];
  const push = (o) => { if (inside(o.BILL_DATE)) rows.push({ CR_AMOUNT: 0, DR_AMOUNT: 0, ISS_QTY: 0, REC_QTY: 0, PARTY_BANK: '', CHQ_NO: '', REMARK_1: '', REMARK_2: '', ...o, ...dateParts(o.BILL_DATE) }); };
  for (const b of sales) push({ TYPE: 'SALES', BILL_DATE: b.BILL_DATE, SRAL_NO: b.NCBILL_NO || b.SRAL_NO, BOOK: b.BOOK, AC_NAME: b.PARTY, CR_AMOUNT: round(b.NET_TOT), ISS_QTY: round(b.TO_QTY1 ?? b.TO_QTY), REMARK_1: b.REMARK_1 || '', REMARK_2: b.REMARK_2 || '' });
  for (const b of purchases) push({ TYPE: 'PURCHASE', BILL_DATE: b.BILL_DATE, SRAL_NO: b.SRAL_NO, BOOK: b.BOOK, AC_NAME: b.PARTY, DR_AMOUNT: round(b.NET_TOT), REC_QTY: round(b.TO_QTY1 ?? b.TO_QTY) });
  for (const [list, type] of [[millBills, 'PROCESS_REC'], [jobBills, 'WORK_REC']]) {
    for (const b of list) push({ TYPE: type, BILL_DATE: b.BILL_DATE, SRAL_NO: b.SRAL_NO || b.NCBILL_NO, BOOK: b.BOOK, AC_NAME: b.MILL || b.PARTY, DR_AMOUNT: round(b.NET_TOT), REC_QTY: round(b.TO_REC_QTY) });
  }
  for (const j of challans) {
    const job = j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');
    const [remark1 = '', remark2 = ''] = String(j.remark || '').split(/\r?\n/);
    push({ TYPE: job ? 'WORKS_ISS' : 'PROCESS_ISS', BILL_DATE: j.issueDate, SRAL_NO: j.challanNo || j.jobCardNo, BOOK: bookOf(j, job),
      AC_NAME: j.workerId?.name || '', ISS_QTY: round(j.issueQty), REMARK_1: remark1, REMARK_2: remark2 });
  }
  for (const v of vouchers) {
    const amount = round(Number(v.amount || 0));
    const rec = v.voucherType === 'Receipt';
    push({ TYPE: rec ? 'CASHBANK_REC' : 'CASHBANK_PAID', BILL_DATE: v.date, SRAL_NO: v.jsmSralNo && String(v.voucherNo).startsWith(`${v.jsmSralNo}/`) ? v.jsmSralNo : (v.voucherNo || ''), BOOK: v.bookName || '', AC_NAME: v.partyName || '',
      PARTY_BANK: v.partyBank || '', CHQ_NO: v.chequeNo || '', CR_AMOUNT: rec ? amount : 0, DR_AMOUNT: rec ? 0 : amount, REMARK_1: v.narration || '', REMARK_2: v.remark2 || '' });
  }
  for (const n of notes) {
    push({ TYPE: 'JVENTRY', BILL_DATE: n.date, SRAL_NO: n.vNo || n.noteNo, BOOK: n.jsmDrAccount || n.accountHeadName || '', AC_NAME: n.jsmCrAccount || n.partyName || '',
      CR_AMOUNT: round(n.taxableAmount ?? n.amount), REMARK_1: n.narration || '', REMARK_2: n.remark2 || '' });
  }
  return rows;
}

async function run(companyId, p = {}, deps = {}) {
  const by1 = fieldOf(p.orderBy1, 'DateWise');
  const by2 = fieldOf(p.orderBy2, 'None');

  let rows = deps.rows || await transactionRows(companyId, p);
  rows = inDateRange(rows, 'BILL_DATE', p.from, p.to);
  for (const [param, field] of Object.entries(LISTS)) rows = inList(rows, field, p[param]);

  // JSM's Debit / Credit / Both radio, which drops the rows whose side is empty.
  const side = String(p.side ?? 'Both').trim();
  if (side === 'Debit') rows = rows.filter((r) => Number(r.DR_AMOUNT || 0) !== 0);
  if (side === 'Credit') rows = rows.filter((r) => Number(r.CR_AMOUNT || 0) !== 0);

  // The screen's amount box and its operator, which JSM appends as ` and A.NET_TOT <op> <value>`.
  // A cash row's own amount is whichever side it moved, so that is what is compared.
  const limit = Number(p.amount ?? 0);
  const op = String(p.amountOp ?? '').trim();
  if (op && Number.isFinite(limit) && limit !== 0) {
    const amountOf = (r) => Number(r.DR_AMOUNT || 0) + Number(r.CR_AMOUNT || 0);
    const test = {
      '>': (v) => v > limit,
      '>=': (v) => v >= limit,
      '<': (v) => v < limit,
      '<=': (v) => v <= limit,
      '=': (v) => Math.abs(v - limit) < 0.005,
      '<>': (v) => Math.abs(v - limit) >= 0.005,
    }[op];
    if (!test) {
      const err = new Error(`Unknown amount operator: ${op}`);
      err.status = 400;
      throw err;
    }
    rows = rows.filter((r) => test(amountOf(r)));
  }

  const levelled = rows.map((r) => ({
    ...r,
    ZGROUP1: by1.field ? (r[by1.field] || '') : '',
    ZGROUP2: by2.field ? (r[by2.field] || '') : '',
  }));

  const period = `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`;
  // JSM heads this window `<Order By 1> Wise Sales Summary Report` — its Fill_String_For_Period
  // carries the Sales Summary wording, the screen this one was copied from. Kept as JSM prints it.
  const title = `${by1.name} Wise Sales Summary Report`;

  // Both boxes on None is JSM's own listing; any other choice — or the Summary tick, which asks
  // for the totals of whatever is gathered — totals the rows instead.
  const summary = p.summary === true || String(p.summary) === 'true';
  if (!by1.field && !by2.field && !summary) {
    return {
      rows: orderRows(levelled, [
        'BILL_DATE',
        { field: 'SRAL_NO', dir: 'asc', numeric: true },
      ]),
      grid: {
        layout: 'JSM_VW_DAILY_TRANS',
        variant: 1,
        groupColumns: [],
        groupDisplays: [],
        captions: {},
        title,
        period,
        pageWise: p.printout === '2-PageWise',
      },
    };
  }

  const keys = ['ZGROUP1', by2.field ? 'ZGROUP2' : null].filter(Boolean);
  const grouped = groupBy(levelled, keys, { sum: SUM, max: ['YEAR_NO', 'MONTH_NO', '__WEEK'] });
  for (const g of grouped) for (const f of SUM) g[f] = round(g[f]);

  return {
    // A month or a date gathers in calendar order; everything else in its own name's order.
    rows: orderRows(grouped, ['Month', 'DateWise', 'Quaterly', 'Weekly'].includes(by1.name)
      ? [{ field: 'YEAR_NO', dir: 'asc', numeric: true }, { field: 'MONTH_NO', dir: 'asc', numeric: true }, ...(by1.name === 'Weekly' ? [{ field: '__WEEK', dir: 'asc', numeric: true }] : []), ...keys]
      : keys),
    grid: {
      layout: 'JSM_VW_DAILY_TRANS_SUMMARY',
      variant: 1,
      groupColumns: [],
      groupDisplays: [],
      captions: { ZGROUP1: by1.name, ZGROUP2: by2.name === 'None' ? '' : by2.name },
      title,
      period,
      pageWise: p.printout === '2-PageWise',
    },
  };
}

async function options(companyId) {
  const rows = await transactionRows(companyId, {});
  const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))]
    .sort((a, b) => String(a).localeCompare(String(b)));
  return { parties: u('AC_NAME'), books: u('BOOK'), types: u('TYPE') };
}

module.exports = { run, options, dateParts };
