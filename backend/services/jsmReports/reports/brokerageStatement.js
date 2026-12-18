'use strict';

/**
 * JSM: Others Reports › Brokreg Statment › Sales (Rec.Date Wise / Bill Date Wise) and
 * Purchase (Bill Date Wise / Paid Date Wise) — A_BrokregStatment, "Brokreg Statment".
 *
 * Read from Jsm_Winsoft.exe (A_BrokregStatment.Fill_String_For_Condition / OpenReportFormat and
 * A_Class_BrokregStatment.ReportGenerate) and its views JSM_VW_OS_SALES_SUMMARY_BROKREG /
 * JSM_VW_OS_PURCHASE_SUMMARY_BROKREG:
 *
 * One row per bill: this year's bills (Q_TYPE 2, "New Year Bill") and the bills carried from last
 * year (Q_TYPE 1, "Include Lastyear O/s."), with
 *   ADJUST     = SUM(ADJUST) of the bill-wise receipts (payments) against the bill
 *   REC_DATE   = the last of those receipts' dates
 *   TOT_DISC   = ABS(SUM(TOT_DISC)) of those receipts
 *   GOODS_RTN  = SUM(TAXABLE_AMT) of the returns made against the bill
 *   CR_NOTE    = SUM(DR_AMOUNT) of the GST notes (sale credit / purchase debit) on the party and bill no.
 *   PEND       = P while the bill is outstanding, C once cleared
 *   OS_DAYS    = DATEDIFF(day, BILL_DATE, REC_DATE)
 * Bill Date Wise filters BILL_DATE, Rec./Paid Date Wise REC_DATE; Status Pending/Clear/All.
 *
 * Commission per bill (rate = the party's own BRK_COMMI when set, else the screen's %), rounded to 2:
 *   On Bill Amt   (NET_TOT     - GOODS_RTN - CR_NOTE - TOT_DISC) * % / 100
 *   On Taxable    (TAXABLE_AMT - GOODS_RTN - CR_NOTE - TOT_DISC) * % / 100
 *                 — without "With Dalali Unpaid Amt" a bill nothing was received on earns 0
 *   On Paid Amt   ADJUST * % / 100
 * Per broker: GstAmt Less takes 5/105 off the commission; TDS (rounded to rupees) is cut when the
 * commission is above the Tds Limit; the commission prints rounded to rupees.
 */
const { orderRows, inList, inDateRange, round } = require('../jcEngine');

/** The screen's Status box lists All / Clear / Pending (older callers sent 1-Pending / 2-Clear / 3-All). */
function osStatusOf(v) {
  const s = String(v ?? '').trim().toLowerCase().replace(/^\d+\s*-\s*/, '');
  if (s === 'clear' || s === 'paid') return 'Paid';
  if (s === 'all') return 'All';
  return 'Pending';
}

/** .NET Math.Round(decimal, n): half to even. */
function roundEven(v, dec = 2) {
  const f = 10 ** dec;
  const x = Number(v || 0) * f;
  const fl = Math.floor(x);
  const r = Math.abs(x - fl - 0.5) < 1e-7 ? (fl % 2 === 0 ? fl : fl + 1) : Math.round(x);
  return Number((r / f).toFixed(dec));
}

const LISTS = { brokers: 'BROKER', parties: 'PARTY', books: 'BOOK' };
const truthy = (v) => v === true || String(v).toLowerCase() === 'true' || v === 'Y';
const num = (v) => Number(v || 0);
const key = (party, billNo) => `${String(party ?? '').trim().toLowerCase()}|${String(billNo ?? '').trim().toLowerCase()}`;
const dayDiff = (a, b) => {
  if (!a || !b) return 0;
  const d = (x) => { const t = new Date(x); return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); };
  return Math.round((d(b) - d(a)) / 86400000);
};

/** The bills as rows of JSM_VW_OS_SALES_SUMMARY_BROKREG / JSM_VW_OS_PURCHASE_SUMMARY_BROKREG. */
async function loadBrokregViewRows(companyId, kind) {
  const mongoose = require('mongoose');
  const isSale = kind === 'sales';
  const Bill = require(isSale ? '../../../models/Sales' : '../../../models/Purchase');
  const Party = require('../../../models/Party');
  const PaymentVoucher = require('../../../models/PaymentVoucher');
  const ReturnInvoice = require('../../../models/ReturnInvoice');
  const DebitCreditNote = require('../../../models/DebitCreditNote');
  const Company = require('../../../models/Company');
  const { loadOutstandingRows } = require('../sources/outstanding');

  const filter = { companyId, status: { $ne: 'cancelled' }, isDeleted: { $ne: true } };
  // JSM's purchase side is purchase bills only (not last-year mill / job / other bills)
  if (!isSale) filter.osType = { $nin: ['J', 'W', 'V'] };
  const bills = await Bill.find(filter)
    .select('date invoiceNo supplierInvoiceNo jsmBillNo jsmCoShort jsmRgAmt jsmRgTaxable customerId supplierId brokerId bookId taxableAmount netAmount totalAmount totals type')
    .lean();
  if (!bills.length) return [];
  const ids = bills.map((b) => b._id);
  const partyField = isSale ? 'customerId' : 'supplierId';

  const partyIds = [...new Set(bills.flatMap((b) => [b[partyField], b.brokerId]).filter(Boolean).map(String))];
  const [parties, company, vouchers, returns, notes, osRows] = await Promise.all([
    Party.find({ _id: { $in: partyIds } }).select('name commi').lean(),
    mongoose.isValidObjectId(companyId) ? Company.findById(companyId).select('shortName code name').lean() : null,
    PaymentVoucher.find({
      companyId, voucherType: isSale ? 'Receipt' : 'Payment', accBill: { $ne: 'A' },
      status: { $nin: ['Cancelled', 'Draft'] }, isReversed: { $ne: true }, isDeleted: { $ne: true },
      'againstInvoices.invoiceId': { $in: ids },
    }).select('date againstInvoices').lean(),
    ReturnInvoice.find({
      companyId, returnType: isSale ? 'Sales' : 'Purchase', isDeleted: { $ne: true }, status: { $ne: 'cancelled' },
      $or: [{ [isSale ? 'originalSaleId' : 'originalPurchaseId']: { $in: ids } }, { jsmLastYearBillId: { $in: ids } }],
    }).select('originalSaleId originalPurchaseId jsmLastYearBillId jsmOldNew taxableAmount').lean(),
    DebitCreditNote.find({ companyId, noteSide: isSale ? 'Sales' : 'Purchase', status: { $ne: 'Reversed' }, isReversed: { $ne: true } })
      .select('noteType expInc jsmCrAccount partyName billNo taxableAmount amount').lean(),
    loadOutstandingRows(companyId, kind, { status: 'All', includeLastYear: true }).catch(() => []),
  ]);
  const partyOf = new Map(parties.map((p) => [String(p._id), p]));
  const coShort = String(company?.shortName || company?.code || '').trim();

  const paidOf = new Map();
  for (const v of vouchers) {
    for (const a of v.againstInvoices || []) {
      if (!a.invoiceId) continue;
      const k = String(a.invoiceId);
      const s = paidOf.get(k) || { adjust: 0, disc: 0, int: 0, date: null };
      s.adjust += num(a.amount);
      s.disc += num(a.discount);
      s.int += num(a.jsmPaidInt);
      if (!s.date || new Date(v.date) > new Date(s.date)) s.date = v.date;
      paidOf.set(k, s);
    }
  }
  const rtnOf = new Map();
  for (const r of returns) {
    // OLD_NEW = O: against a last-year bill (T_OS_BILL), never this year's bill of the same entry no.
    const target = r.jsmOldNew === 'O' ? r.jsmLastYearBillId : (isSale ? r.originalSaleId : r.originalPurchaseId);
    if (!target) continue;
    const k = String(target);
    rtnOf.set(k, num(rtnOf.get(k)) + num(r.taxableAmount));
  }
  // sale side: credit notes (EXP_INC C); purchase side: debit notes (EXP_INC D) — on CR_CODE = the bill's party
  const noteKind = isSale ? 'C' : 'D';
  const crOf = new Map();
  for (const n of notes) {
    const ei = String(n.expInc || (n.noteType === 'Credit' ? 'C' : 'D')).toUpperCase();
    if (ei !== noteKind) continue;
    const crName = n.jsmCrAccount != null ? n.jsmCrAccount : (isSale ? n.partyName : '');
    const k = key(crName, n.billNo);
    crOf.set(k, num(crOf.get(k)) + num(n.taxableAmount ?? n.amount));
  }
  const balOf = new Map(osRows.map((r) => [String(r._billId), num(r.TOT_BALANCE)]));

  return bills.map((b) => {
    const id = String(b._id);
    const party = partyOf.get(String(b[partyField])) || {};
    const broker = b.brokerId ? partyOf.get(String(b.brokerId)) : null;
    const billNo = b.jsmBillNo || (isSale ? b.invoiceNo : (b.supplierInvoiceNo || b.invoiceNo)) || '';
    const paid = paidOf.get(id) || { adjust: 0, disc: 0, int: 0, date: null };
    const netTot = round(b.netAmount || b.totals?.total || b.totalAmount || 0);
    const balance = balOf.has(id) ? balOf.get(id) : null;
    const lastYear = b.type === 'Opening Bill';
    return {
      Q_TYPE: lastYear ? '1' : '2',
      PEND: balance === null ? 'P' : (balance > 0.01 ? 'P' : 'C'),
      CO_SHORT: b.jsmCoShort || coShort,
      BILL_DATE: b.date,
      NCBILL_NO: billNo,
      PARTY: party.name || '',
      BROKER: broker?.name || '',
      BOOK: String(b.bookId || '').toUpperCase(),
      TAXABLE_AMT: round(b.taxableAmount || 0),
      NET_TOT: netTot,
      ADJUST: round(paid.adjust),
      REC_DATE: paid.date,
      // ABS(TOT_DISC - PAID_INT); TOT_DISC is stored minus in JSM and kept as discount = -TOT_DISC here
      TOT_TOT_DISC: round(Math.abs(-paid.disc - paid.int)),
      // a last-year bill also carries the goods returned on it last year (T_OS_BILL.RG_AMT)
      GOODS_RTN: round(num(rtnOf.get(id)) + (lastYear ? num(b.jsmRgAmt) : 0)),
      CR_NOTE: round(crOf.get(key(party.name, billNo)) || 0),
      RG_TAXABLE_AMT: lastYear ? round(b.jsmRgTaxable || 0) : 0,
      BRK_COMMI: num(party.commi),
      TOT_BALANCE: balance,
      _billId: id,
    };
  });
}

/** A_Class_BrokregStatment: the commission on one bill. */
function billCommission(r, rate, base, dalali) {
  const less = num(r.GOODS_RTN) + num(r.CR_NOTE) + num(r.TOT_TOT_DISC);
  let c = 0;
  if (base === 'bill') c = (num(r.NET_TOT) - less) * rate / 100;
  else if (base === 'taxable') {
    if (dalali || num(r.ADJUST) !== 0) c = (num(r.TAXABLE_AMT) - less) * rate / 100;
  } else if (num(r.ADJUST) !== 0) c = num(r.ADJUST) * rate / 100;
  return roundEven(c, 2);
}

/** The broker's footer: Commission Amt / Less GstAmt / T.D.S. Less / Net Commission. */
function brokerFooter(commission, { tdsPer = 0, tdsLimit = 0, gstLess = false } = {}) {
  let comm = commission;
  let gst = 0;
  if (gstLess) { gst = roundEven(comm * 5 / 105, 2); comm -= gst; }
  const tds = comm > tdsLimit ? roundEven(comm * tdsPer / 100, 0) : 0;
  const shown = roundEven(comm, 0);
  return { COMMISSION: shown, GST_LESS: gst, TDS: tds, NET: round(shown - tds) };
}

const BASES = ['bill', 'paid', 'taxable'];
function baseOf(choice) {
  const name = String(choice ?? 'bill').trim().toLowerCase();
  if (!BASES.includes(name)) {
    const err = new Error(`Unknown brokerage base: ${choice}`);
    err.status = 400;
    throw err;
  }
  return name;
}

function statementReport(spec) {
  async function run(companyId, p = {}, deps = {}) {
    const base = baseOf(p.base);
    const commissionPer = Number(p.commissionPer ?? 2) || 0;
    const tdsPer = Number(p.tdsPer ?? 0) || 0;
    const tdsLimit = Number(p.tdsLimit ?? 0) || 0;
    const byParty = p.order === 'Party';
    const summary = truthy(p.summary);
    const dalali = truthy(p.dalali);
    const gstLess = truthy(p.gstLess);
    // JSM: A.Q_TYPE IN ('' [,'2' New Year Bill] [,'1' Include Lastyear O/s.])
    const newYear = p.newYear === undefined ? true : truthy(p.newYear);
    const lastYear = p.includeLastYear === undefined ? false : truthy(p.includeLastYear);
    const status = osStatusOf(p.status);

    let rows = deps.viewRows || await loadBrokregViewRows(companyId, spec.kind);
    rows = rows.filter((r) => (r.Q_TYPE === '2' && newYear) || (r.Q_TYPE === '1' && lastYear));
    if (status === 'Pending') rows = rows.filter((r) => r.PEND === 'P');
    else if (status === 'Paid') rows = rows.filter((r) => r.PEND === 'C');
    rows = spec.byRecDate ? inDateRange(rows, 'REC_DATE', p.from, p.to) : inDateRange(rows, 'BILL_DATE', p.from, p.to);
    for (const [param, field] of Object.entries(LISTS)) rows = inList(rows, field, p[param]);

    const priced = rows.map((r) => {
      const rate = num(r.BRK_COMMI) > 0 ? num(r.BRK_COMMI) : commissionPer;
      return {
        BROKER: r.BROKER || '',
        PARTY: r.PARTY || '',
        BOOK: r.BOOK || '',
        CO_SHORT: r.CO_SHORT || '',
        NCBILL_NO: r.NCBILL_NO || '',
        BILL_DATE: r.BILL_DATE,
        BILL_AMT: round(r.NET_TOT),
        TAXABLE_AMT: round(r.TAXABLE_AMT),
        PAID_AMT: round(r.ADJUST),
        BROKREG_AMT: billCommission(r, rate, base, dalali),
        RG_AMT: round(num(r.RG_TAXABLE_AMT) !== 0 && base === 'taxable' ? r.RG_TAXABLE_AMT : r.GOODS_RTN),
        REC_DATE: r.REC_DATE || null,
        CR_NOTE: round(num(r.CR_NOTE) + num(r.TOT_TOT_DISC)),
        OS_DAYS: r.REC_DATE ? dayDiff(r.BILL_DATE, r.REC_DATE) : 0,
        BRK_COMMI: rate,
        _billId: r._billId,
      };
    });

    // per broker footer (JSM prints it under each broker)
    const footers = new Map();
    for (const r of priced) footers.set(r.BROKER, num(footers.get(r.BROKER)) + r.BROKREG_AMT);
    const footerOf = new Map([...footers].map(([b, c]) => [b, brokerFooter(c, { tdsPer, tdsLimit, gstLess })]));

    const period = `${spec.dateCaption}DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`;
    const title = `Brokreg Statment (${spec.noun}) + ${spec.wise}`;
    const notice = [...footerOf].map(([b, f]) => `${b || '(no broker)'}: Commission Amt ${f.COMMISSION.toFixed(2)}`
      + (gstLess ? ` | Less GstAmt ${f.GST_LESS.toFixed(2)}` : '')
      + ` | T.D.S. Less ${tdsPer.toFixed(2)}% ${f.TDS.toFixed(2)} | Net Commission ${f.NET.toFixed(2)}`).join('   ·   ');

    if (summary) {
      // A_Class_BrokregStatment_Smry: the view summed per BROKER, PARTY; commission on the party's totals
      // (no Dalali / GstAmt Less / Tds Limit there); TDS only on a broker commission above 15000.
      const byKey = new Map();
      for (const r of rows) {
        const k = `${r.BROKER || ''}\u0000${r.PARTY || ''}`;
        const g = byKey.get(k) || { BROKER: r.BROKER || '', PARTY: r.PARTY || '', NET_TOT: 0, TAXABLE_AMT: 0, ADJUST: 0, GOODS_RTN: 0, CR_NOTE: 0, TOT_TOT_DISC: 0, BRK_COMMI: 0 };
        for (const f of ['NET_TOT', 'TAXABLE_AMT', 'ADJUST', 'GOODS_RTN', 'CR_NOTE']) g[f] += num(r[f]);
        g.TOT_TOT_DISC += Math.abs(num(r.TOT_TOT_DISC));
        g.BRK_COMMI = Math.max(g.BRK_COMMI, num(r.BRK_COMMI));
        byKey.set(k, g);
      }
      const out = [...byKey.values()].map((g) => {
        const rate = g.BRK_COMMI > 0 ? g.BRK_COMMI : commissionPer;
        // summary: On Taxable has no Dalali check — the party's totals always earn
        return {
          BROKER: g.BROKER,
          PARTY: g.PARTY,
          BILL_AMT: round(g.NET_TOT),
          TAXABLE_AMT: round(g.TAXABLE_AMT),
          PAID_AMT: round(g.ADJUST),
          BROKREG_AMT: billCommission(g, rate, base, true),
          RG_AMT: round(g.GOODS_RTN),
          PAID_INT: 0,
          CR_NOTE: round(g.CR_NOTE + g.TOT_TOT_DISC),
          BRK_COMMI: rate,
        };
      });
      const brokerComm = new Map();
      for (const r of out) brokerComm.set(r.BROKER, num(brokerComm.get(r.BROKER)) + r.BROKREG_AMT);
      const smryFooter = new Map([...brokerComm].map(([b, c]) => {
        const tds = c > 15000 ? c * tdsPer / 100 : 0;
        return [b, { COMMISSION: roundEven(c, 0), GST_LESS: 0, TDS: roundEven(tds, 0), NET: roundEven(c - tds, 0) }];
      }));
      return {
        rows: orderRows(out, ['BROKER', 'PARTY']),
        footers: Object.fromEntries(smryFooter),
        grid: {
          layout: base === 'taxable' ? 'JSM_VW_BROKREG_STATEMENT_SUMMARY' : 'JSM_VW_BROKREG_STATEMENT_SUMMARY_BILLAMT',
          variant: 1,
          groupColumns: ['BROKER'],
          groupDisplays: ['BROKER'],
          captions: {},
          title,
          period,
          notice: [...smryFooter].map(([b, f]) => `${b || '(no broker)'}: Commission Amt ${f.COMMISSION.toFixed(2)}`
            + ` | T.D.S. Less ${tdsPer.toFixed(2)}% ${f.TDS.toFixed(2)} | Net Commission ${f.NET.toFixed(2)}`).join('   ·   ') || undefined,
          pageWise: p.printout === '2-PageWise',
        },
      };
    }

    return {
      rows: orderRows(priced, [
        'BROKER',
        byParty ? 'PARTY' : null,
        'BILL_DATE',
        { field: 'NCBILL_NO', dir: 'asc', numeric: true },
      ].filter(Boolean)),
      footers: Object.fromEntries(footerOf),
      grid: {
        // On Taxable prints TaxableAmt; On Bill / On Paid print Bill Amt in that column
        layout: base === 'taxable' ? 'JSM_VW_BROKREG_STATEMENT' : 'JSM_VW_BROKREG_STATEMENT_BILLAMT',
        variant: 1,
        groupColumns: ['BROKER'],
        groupDisplays: ['BROKER'],
        primaryDetailColumn: '_billId',
        captions: {},
        title,
        period,
        notice: notice || undefined,
        pageWise: p.printout === '2-PageWise',
      },
    };
  }

  async function options(companyId) {
    const Book = require('../../../models/Book');
    const { DEFAULT_BOOKS } = require('../../../controllers/bookController');
    const [rows, masterBooks] = await Promise.all([
      loadBrokregViewRows(companyId, spec.kind),
      Book.find({ $or: [{ companyId }, { companyId: null }], module: spec.kind }).select('name').lean(),
    ]);
    const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))]
      .sort((a, b) => String(a).localeCompare(String(b)));
    const defaults = (DEFAULT_BOOKS?.[spec.kind] || []).map((b) => String(b.name || '').trim());
    const books = [...new Set([...u('BOOK'), ...masterBooks.map((b) => String(b.name || '').trim()), ...defaults].filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    return { brokers: u('BROKER'), parties: u('PARTY'), books };
  }

  return { run, options };
}

module.exports = {
  osStatusOf,
  roundEven,
  billCommission,
  brokerFooter,
  loadBrokregViewRows,
  salesBillDate: statementReport({ kind: 'sales', noun: 'Sales', wise: '(BILL DATE WISE)', dateCaption: 'BILL ' }),
  salesRecDate: statementReport({ kind: 'sales', noun: 'Sales', wise: '(REC.DATE WISE)', dateCaption: 'REC. ', byRecDate: true }),
  purchaseBillDate: statementReport({ kind: 'purchase', noun: 'Purchase', wise: '(BILL DATE WISE)', dateCaption: 'BILL ' }),
  purchasePaidDate: statementReport({ kind: 'purchase', noun: 'Purchase', wise: '(PAID DATE WISE)', dateCaption: 'PAID ', byRecDate: true }),
};
