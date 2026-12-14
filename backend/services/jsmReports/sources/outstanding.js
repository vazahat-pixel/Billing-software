'use strict';

/**
 * JSM's Outstanding family (Debitor/Creditor/Process/Jobwork O/s, their Age Analysis and Detail
 * screens) as rows of JSM_VW_OS_SALES / JSM_VW_OS_PURCHASE / JSM_VW_OS_PROCESS / JSM_VW_OS_JOBWORK.
 *
 * This is a presentation layer only — the outstanding BALANCE itself is never recomputed here.
 * It comes from reportService.getOutstanding(), the same engine that already powers the existing
 * (non-JSM) Outstanding report: BillSettlement for Sales/Purchase, Job.processCharges/
 * chargesPaidAmount for Process/JobWork. That function's own comment already calls a bill's
 * invoice fields "TOTAL-PARTY row of the reference report" — it was built to match this exact
 * screen, so reproducing JSM's column names here is a rename, not new arithmetic.
 *
 * Verified against JSM's own JSM_VW_OS_SALES_RUNTIME view (read from the owner's JSM, 03/11/2026):
 * BALANCE = NET_TOT - TDS_AMT - REC_AMT - RG_AMT - (voucher adjustments) + (voucher add/less)
 *           - (goods returns) - (journal/GST adjustments)
 * which is the same bill-amount-less-payments-less-returns-less-adjustments shape
 * reportService.getOutstanding already computes per bill.
 */
const { round } = require('../jcEngine');

const TYPE_OF = { sales: 'receivable', purchase: 'payable', process: 'process', jobwork: 'jobwork' };

async function resolveBrokerNames(companyId, invoices, parties = []) {
  const ids = [...new Set([...invoices.map((i) => i.broker), ...parties.map((p) => p.brokerId)].filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const Party = require('../../../models/Party');
  const rows = await Party.find({ _id: { $in: ids } }).select('name').lean();
  return new Map(rows.map((p) => [String(p._id), p.name]));
}

/**
 * @param {string} kind  'sales' | 'purchase' | 'process' | 'jobwork'
 * @param {object} filters  passed straight through to reportService.getOutstanding
 */
async function loadOutstandingRows(companyId, kind, filters = {}) {
  const reportService = require('../../reportService');
  const parties = await reportService.getOutstanding(companyId, TYPE_OF[kind], filters);

  const allInvoices = parties.flatMap((p) => p.invoices);
  const brokerNames = await resolveBrokerNames(companyId, allInvoices, parties);

  const rows = [];
  for (const p of parties) {
    for (const inv of p.invoices) {
      rows.push({
        PARTY: p.partyName,
        BROKER: inv.broker ? (brokerNames.get(String(inv.broker)) || '') : (p.brokerId ? (brokerNames.get(String(p.brokerId)) || '') : ''),
        STATION: p.city || '',
        MAINGROUP: p.mainGroupId || '',
        PARTY_MOBILE: p.phone || '',
        STATE: p.state || '',
        MSME_TYPE: p.msmeType || '',
        BOOK: String(inv.bookId || '').toUpperCase() || (kind === 'process' ? 'MILL' : kind === 'jobwork' ? 'JOB' : ''),
        HASTE: inv.haste || '',

        BILL_DATE: inv.date,
        NCBILL_NO: inv.docNo,
        NET_TOT: round(inv.total),
        PAID_DATE: inv.paidDate,
        ADJUST: round(inv.paid),
        GOODS_RTN: round(inv.goodsRtn || 0),
        TOT_DISC: round(inv.addLess || 0),
        IT_DISC1: round(inv.addLess || 0),
        Q_UNADJ: inv.rg ? 'Y' : '',
        // The return goods promised on the bill's receipt, which the Rg Pending screen compares
        // against the returns that have actually come back.
        RG_AMT: round(inv.rg || 0),
        // The same figures under the names JSM's outstanding layouts print them by
        // (SLR_AMT / PUR_AMT "RG.AMT", TOT_ADJUST "TOT REC", PAY_DATE "PAY.DATE")
        SLR_AMT: round(inv.rg || 0),
        PUR_AMT: round(inv.rg || 0),
        TOT_SLR_AMT: round(inv.rg || 0),
        TOT_PUR_AMT: round(inv.rg || 0),
        TOT_ADJUST: round(inv.paid),
        PAY_DATE: inv.paidDate,
        TOT_BALANCE: round(inv.outstanding),
        OS_DAYS: inv.ageDays,

        // Ledger reconciliation, only present when withLedgerBalance was asked for.
        LEDGER_BAL: p.ledgerBalance,
        LEDGER_DIFF: p.ledgerDiff,

        _partyId: String(p.partyId),
        _billId: String(inv.billId),
      });
    }
  }
  return rows;
}

/** JSM's Day 1 / Day 2 / Day 3 / Day 4 boxes, which its screen opens on. */


/**
 * Age Analysis rows: one per party.
 *
 * JSM buckets each bill by its own OS_DAYS against the Day 1–4 boxes on the screen
 * (`UPDATE … SET BAL_AMT2=TOT_BALANCE WHERE OS_DAYS > <day1> AND OS_DAYS <= <day2>` and so on),
 * so the boundaries are the operator's, not fixed. While they are left at JSM's own defaults the
 * totals are taken straight from the aging getOutstanding already worked out bill by bill; only
 * when the operator moves a boundary are the same bills re-bucketed here, against the same
 * per-bill balances — no figure is recomputed either way.
 */
async function loadOutstandingAgeRows(companyId, kind, filters = {}, ageDays, options = {}) {
  const reportService = require('../../reportService');
  const parties = await reportService.getOutstanding(companyId, TYPE_OF[kind], filters);
  const given = Array.isArray(ageDays) ? ageDays.map(Number) : [];
  const days = given.length >= 3 && given.slice(0, 3).every((d) => Number.isFinite(d)) ? given : [30, 60, 90];
  // JSM's Day 4 box opens a fifth bucket (Genrate_Reports: BAL_AMT4 = d3+1..d4, BAL_AMT5 = d4+1 & above);
  // with no fourth boundary the fourth bucket runs on to the end, as it always has here
  const fifth = Number.isFinite(days[3]) && days[3] > days[2];

  // JSM counts a bill's age to the report's To date: DATEDIFF(day, A.BILL_DATE, <To date>)
  const asOnRaw = filters.asOn || filters.billDateTo;
  const asOn = asOnRaw ? new Date(String(asOnRaw).slice(0, 10)) : new Date();
  const dayNo = (d) => Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000);
  const ageOf = (inv) => (inv.date ? dayNo(asOn) - dayNo(new Date(inv.date)) : Number(inv.ageDays || 0));

  /**
   * One party's bills into JSM's columns: an unadjusted entry (Q_TYPE 3) only ever in UNADJUST; the bills
   * by age — 0-d1, d1+1-d2, d2+1-d3, d3+1-d4, d4+1&Above — or, with "Only Before/After Days", d1 or less
   * against more than d1.
   */
  // JSM_VW_OS_SALES_SUMMARY_SHORT_AGE (the sales Age screen) takes this year's unadjusted entries only, not the
  // T_UNADJUST rows carried from last year that the Outstanding screen lists — so neither bucket nor BALANCE has them
  const skipsLastYearUnadj = kind === 'sales';
  // and it takes off cash receipts and returns only: a bill's GST-note (JV GST) adjustment stays in its balance
  const lastYearUnadjOf = (p) => (skipsLastYearUnadj ? p.invoices.reduce((t, i) => t + (i.lastYearUnadjusted ? Number(i.outstanding || 0) : -Number(i.noteAdjusted || 0)), 0) : 0);
  const bucketsOf = (p) => {
    const b = [0, 0, 0, 0, 0];
    let unadj = 0;
    for (const inv of p.invoices) {
      const amount = Number(inv.outstanding || 0) + (skipsLastYearUnadj ? Number(inv.noteAdjusted || 0) : 0);
      if (skipsLastYearUnadj && inv.lastYearUnadjusted) continue;
      if (inv.unadjusted) { unadj += amount; continue; }
      const age = ageOf(inv);
      let i;
      if (options.beforeAfter) i = age <= days[0] ? 0 : 1;
      else if (age <= days[0]) i = 0;
      else if (age <= days[1]) i = 1;
      else if (age <= days[2]) i = 2;
      else if (!fifth || age <= days[3]) i = 3;
      else i = 4;
      b[i] += amount;
    }
    return [...b.map(round), round(unadj)];
  };

  const allInvoices = parties.flatMap((p) => p.invoices);
  const brokerNames = await resolveBrokerNames(companyId, allInvoices, parties);
  const brokerOf = (p) => {
    const first = p.invoices.find((i) => i.broker);
    return first ? (brokerNames.get(String(first.broker)) || '') : (p.brokerId ? (brokerNames.get(String(p.brokerId)) || '') : '');
  };

  return parties.map((p) => {
    const [b1, b2, b3, b4, b5, unadj] = bucketsOf(p);
    return {
      PARTY: p.partyName,
      BROKER: brokerOf(p),
      STATION: p.city || '',
      MAINGROUP: p.mainGroupId || '',
      TOT_BALANCE: round(p.totalOutstanding - lastYearUnadjOf(p)),
      BAL_AMT1: b1,
      BAL_AMT2: b2,
      BAL_AMT3: b3,
      BAL_AMT4: b4,
      BAL_AMT5: b5,
      BAL_UNADJ: unadj,
      BAL_AMT9: round(b1 + b2 + b3 + b4 + b5 + unadj),
      _partyId: String(p.partyId),
    };
  });
}

module.exports = { loadOutstandingRows, loadOutstandingAgeRows, TYPE_OF };
