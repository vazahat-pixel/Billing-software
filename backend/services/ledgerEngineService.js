const mongoose = require('mongoose');
const AccountingEntry = require('../models/AccountingEntry');
const LedgerMaster = require('../models/LedgerMaster');

const round2 = (n) => Number(Number(n || 0).toFixed(2));
/** The import stamps each posting "1PU 9 (migrated)"; that is bookkeeping, not a remark JSM shows. */
const MIGRATED_NOTE = /^\S+ \d+ \(migrated\)$/;

/**
 * JSM lists one day's postings by book (SP_ORDERBY: opening 0, purchase 1, sales 2, job 3, weaving 4,
 * receipt 5, payment 6, JV 7) and then entry number. Imported entries carry that in their entryNo
 * (JSM-<year>-<sp>-<ent>), so they are put back in JSM's order; other entries keep their own order.
 */
const JSM_SP_ORDER = { OP: 0, PU: 1, SL: 2, JB: 3, WK: 4, JV: 7, JVGST: 7 };
function jsmOrderKey(e) {
  const m = /^JSM-.+-\d*([A-Z]+)\d*-(\d+)$/.exec(String(e.entryNo || ''));
  if (!m) return null;
  let sp = JSM_SP_ORDER[m[1]];
  if (m[1] === 'CB') sp = e.voucherType === 'Payment' ? 6 : 5;
  return [sp ?? 7, Number(m[2])];
}
function sortLikeJsm(entries) {
  const day = (e) => new Date(e.entryDate).toISOString().slice(0, 10);
  return entries
    .map((e, i) => ({ e, i, k: jsmOrderKey(e) }))
    .sort((a, b) => {
      const d = day(a.e).localeCompare(day(b.e));
      if (d) return d;
      if (a.k && b.k) return (a.k[0] - b.k[0]) || (a.k[1] - b.k[1]) || (a.i - b.i);
      return a.i - b.i;
    })
    .map((x) => x.e);
}

/** JSM Zoom Ledger labels for settlement-discount / cash-bank contra legs. */
function displayContraName(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'CONTRA A/C';
  const key = raw.toLowerCase();
  if (key === 'discount allowed' || key === 'discount received' || key === 'discount account') {
    return 'DISCOUNT ACCOUNT';
  }
  return raw.toUpperCase();
}

/**
 * The set of journal entries that count as live money.
 *
 * A reversal leaves TWO entries behind: the original (flagged isReversed) and the
 * flipped Reversal entry (which carries reversedFromId). Filtering on `isReversed:false`
 * alone drops the original but keeps the reversal, so a reversed voucher left a phantom
 * one-sided movement in every ledger it touched. Both halves must go, together.
 *
 * Drafts are excluded here too, so opening balance and the statement rows agree.
 */
const LIVE_ENTRY_FILTER = {
  isReversed: false,
  reversedFromId: { $in: [null, undefined] },
  status: { $ne: 'Draft' },
};

// A JSM year's opening entry (several JSM years imported into one company): it sets every account to JSM's opening of
// that year, so it belongs to the opening of a period that starts on its date, never to the period's own transactions.
const YEAR_OPENING_NO = /^JSM-YEAROPEN-/;
/** Date filter for a period's transactions: from..to, a year-opening entry dated on/before "from" left out (it is opening). */
function periodDateMatch(from, to) {
  const m = {};
  if (from || to) {
    m.entryDate = {};
    if (from) m.entryDate.$gte = new Date(from);
    if (to) m.entryDate.$lte = parseEndOfDay(to);
  }
  if (from) m.$nor = [{ entryNo: YEAR_OPENING_NO, entryDate: { $lte: new Date(from) } }];
  return m;
}
/** Date filter for what stands before a period starting at "openingOf" (to = the day before): year-opening entries on "openingOf" count. */
function openingDateMatch(to, openingOf) {
  if (!openingOf || !to) return to ? { entryDate: { $lte: parseEndOfDay(to) } } : {};
  return { $or: [
    ...(to ? [{ entryDate: { $lte: parseEndOfDay(to) } }] : []),
    { entryNo: YEAR_OPENING_NO, entryDate: { $lte: new Date(openingOf) } },
  ] };
}

function parseEndOfDay(dateVal) {
  if (!dateVal) return null;
  if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
    return new Date(dateVal + 'T23:59:59.999Z');
  }
  return new Date(dateVal);
}

/**
 * Ledger Engine — Sprint 3.3
 * All balances derived from journals + master OB (when no Opening journal).
 */
class LedgerEngineService {
  /**
   * Signed balance: positive = Dr, negative = Cr
   */
  signedOpening(ledger) {
    const ob = ledger.openingBalance || 0;
    if (ledger.openingEntryId) return 0; // OB already in journals
    return ledger.openingBalanceType === 'Cr' ? -ob : ob;
  }

  async aggregateByLedger(companyId, { from, to, ledgerIds, openingOf } = {}) {
    const match = {
      companyId: new mongoose.Types.ObjectId(companyId),
      ...LIVE_ENTRY_FILTER,
      // openingOf: the balance before a period that starts that day (to = the day before)
      ...(openingOf && !from ? openingDateMatch(to, openingOf) : periodDateMatch(from, to)),
    };

    const pipeline = [
      { $match: match },
      { $unwind: '$lines' },
    ];
    if (ledgerIds?.length) {
      pipeline.push({
        $match: { 'lines.ledgerId': { $in: ledgerIds.map((id) => new mongoose.Types.ObjectId(id)) } },
      });
    }
    pipeline.push({
      $group: {
        _id: '$lines.ledgerId',
        // A JSM row kept in its own column with a minus (Round Off: Dr -0.85, jsmColumn) counts there as a negative,
        // as JSM's totals do; the balance (Dr - Cr) is the same either way
        totalDr: { $sum: { $cond: [
          { $eq: [{ $ifNull: ['$lines.jsmColumn', '$lines.type'] }, 'Dr'] },
          { $cond: [{ $eq: ['$lines.type', 'Dr'] }, '$lines.amount', { $multiply: ['$lines.amount', -1] }] },
          0,
        ] } },
        totalCr: { $sum: { $cond: [
          { $eq: [{ $ifNull: ['$lines.jsmColumn', '$lines.type'] }, 'Cr'] },
          { $cond: [{ $eq: ['$lines.type', 'Cr'] }, '$lines.amount', { $multiply: ['$lines.amount', -1] }] },
          0,
        ] } },
      },
    });

    const rows = await AccountingEntry.aggregate(pipeline);
    const map = {};
    rows.forEach((r) => { map[r._id.toString()] = r; });
    return map;
  }

  /**
   * Period movement only (no OB) — for P&L.
   * Closing = OB + all movements up to `to`.
   */
  async computeBalances(companyId, { asOn, from, includeOpening = true, openingOf } = {}) {
    const aggMap = await this.aggregateByLedger(companyId, { from, to: asOn, openingOf });
    const ledgers = await LedgerMaster.find({ companyId, isActive: true });

    return ledgers.map((ledger) => {
      const row = aggMap[ledger._id.toString()] || { totalDr: 0, totalCr: 0 };
      let signed = includeOpening ? this.signedOpening(ledger) : 0;
      signed += (row.totalDr - row.totalCr);
      return {
        ledgerId: ledger._id,
        ledger,
        totalDr: round2(row.totalDr),
        totalCr: round2(row.totalCr),
        balance: round2(Math.abs(signed)),
        type: signed >= 0 ? 'Dr' : 'Cr',
        signedBalance: round2(signed),
      };
    });
  }

  /**
   * Batch-load the documents behind a set of journal entries so each statement row can
   * show the Bill/VNo, ChqNo and Remark the operator actually recognises, instead of only
   * the internal journal number. One query per document type — never per row.
   */
  async loadSourceDocs(companyId, entries) {
    const idsByType = {};
    for (const e of entries) {
      if (!e.refId || !e.refType) continue;
      (idsByType[e.refType] = idsByType[e.refType] || []).push(e.refId);
    }
    const map = {};
    const collect = (docs, pick) => {
      for (const d of docs) map[String(d._id)] = pick(d);
    };

    const load = async (refTypes, modelName, pick, fields, populate) => {
      const ids = refTypes.flatMap((t) => idsByType[t] || []);
      if (!ids.length) return;
      const Model = require(`../models/${modelName}`);
      let query = Model.find({ _id: { $in: ids }, companyId }).select(fields);
      if (populate) query = query.populate(populate);
      const docs = await query.lean();
      collect(docs, pick);
    };

    await Promise.all([
      // Bank/Cash voucher: remark names the bank and the bills it settled.
      // The voucher number already sits in Bill/VNo, so it is not repeated here.
      load(['Payment', 'Receipt'], 'PaymentVoucher',
        (d) => {
          const bankName = d.bankLedgerId?.name || d.bookName || '';
          const fromLines = (d.againstInvoices || []).map((x) => x.invoiceNo).filter(Boolean);
          // Bill series is PUR-2026-27-0008 (4-digit year) as well as PR-26-27-0007.
          const fromNote = String(d.narration || d.remark2 || '').match(/[A-Z]{1,6}-\d{2,4}-\d{2}-\d+/gi) || [];
          const ownNo = String(d.voucherNo || '').toUpperCase();
          const billNos = [...new Set([...fromLines, ...fromNote].map((n) => String(n).toUpperCase()))]
            .filter((n) => n && n !== ownNo)
            .join(', ');
          const onAccount = String(d.accBill || '').toUpperCase() === 'A' || !billNos;
          let remarks = bankName;
          if (billNos) remarks = bankName ? `${bankName} · ${billNos}` : billNos;
          else if (onAccount) remarks = bankName ? `${bankName} · On Account` : 'On Account';
          return {
            docNo: d.voucherNo,
            chequeNo: d.chequeNo || '',
            remarks,
            // bankName/billNos kept separately (additive) so a consumer that prints them as JSM
            // does — the voucher's own line, then an indented "Bill No.:X" line — doesn't have to
            // re-parse the combined `remarks` string.
            bankName,
            billNos,
            accBill: d.accBill || 'B',
            scCode: d.scCode || 'SCC',
          };
        },
        'voucherNo chequeNo narration remark2 againstInvoices accBill scCode bookName',
        { path: 'bankLedgerId', select: 'name' }),
      // Sales / Purchase: bill number is already Bill/VNo. Remark only if the operator typed one.
      load(['SalesInvoice'], 'Sales',
        (d) => {
          const note = String(d.narration || d.remarks || '').trim();
          return {
            docNo: d.invoiceNo,
            remarks: note && note !== String(d.invoiceNo || '') ? note : '',
            accBill: 'B',
            scCode: 'SCC',
            isBill: true,
            partyName: d.customerId?.name || '',
            billRemark: 'BlNo.', // JSM sales legs read "BlNo.5"
          };
        },
        'invoiceNo narration remarks customerId', { path: 'customerId', select: 'name' }),
      // JSM prints a purchase under the supplier's bill number (NCBILL_NO), not our own serial.
      load(['PurchaseBill'], 'Purchase',
        (d) => {
          const note = String(d.narration || d.remarks || '').trim();
          const billNo = d.supplierInvoiceNo || d.invoiceNo;
          return {
            docNo: billNo,
            remarks: note && note !== String(d.invoiceNo || '') && note !== String(billNo || '') ? note : '',
            accBill: 'B',
            scCode: 'SCC',
            isBill: true,
            partyName: d.supplierId?.name || '',
            billRemark: `${d.supplierId?.name || ''} BlNo.`, // JSM purchase legs read "J.D.FASHION BlNo.01"
          };
        },
        'invoiceNo supplierInvoiceNo narration remarks supplierId', { path: 'supplierId', select: 'name' }),
      // A return's remark names the original bill it came off.
      load(['SalesReturn', 'PurchaseReturn'], 'ReturnInvoice',
        (d) => ({
          docNo: d.invoiceNo,
          remarks: d.originalInvoiceNo ? `Return of ${d.originalInvoiceNo}` : (d.remarks || ''),
          accBill: 'B',
          scCode: 'SCC',
        }),
        'invoiceNo originalInvoiceNo remarks'),
      load(['DebitNote', 'CreditNote'], 'DebitCreditNote',
        (d) => {
          const against = d.againstInvoiceNo || d.billNo || '';
          return {
            docNo: d.vNo || d.noteNo,
            remarks: against ? `Against ${against}` : (d.reason || ''),
            accBill: 'B',
            scCode: 'SCC',
          };
        },
        'vNo noteNo noteType reason narration billNo againstInvoiceNo'),
      // Job Work / Mill Charges / Receive / Issue: docNo = billGpNo / challanNo / jobCardNo
      load(['JobWorkCharges', 'JobReceive', 'JobIssue'], 'Job',
        (d) => ({
          docNo: d.billGpNo || d.challanNo || d.jobCardNo || '',
          remarks: d.billGpNo ? `GP No.:${d.billGpNo}` : (d.challanNo || d.jobCardNo || d.remark || d.remarks || ''),
          accBill: 'B',
          scCode: 'SCC',
        }),
        'billGpNo challanNo jobCardNo remark remarks processType'),
    ]);

    return map;
  }

  /**
   * Correct statement: opening = master OB + movements before `from`.
   */
  async getStatement(companyId, ledgerId, { from, to } = {}) {
    let ledger = null;
    const cleanId = String(ledgerId || '').replace(/^party:/, '');

    if (mongoose.Types.ObjectId.isValid(cleanId)) {
      ledger = await LedgerMaster.findOne({ _id: cleanId, companyId });
    }
    if (!ledger && mongoose.Types.ObjectId.isValid(cleanId)) {
      ledger = await LedgerMaster.findOne({ companyId, linkedPartyId: cleanId });
    }
    if (!ledger) {
      const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const safeClean = escapeRegex(cleanId);
      const Party = require('../models/Party');
      const party = await Party.findOne({
        companyId,
        $or: [
          ...(mongoose.Types.ObjectId.isValid(cleanId) ? [{ _id: cleanId }] : []),
          { name: { $regex: new RegExp('^' + safeClean + '$', 'i') } }
        ]
      });
      if (party) {
        const accountingService = require('./accountingService');
        try {
          ledger = await accountingService.getOrCreatePartyLedger(companyId, party._id);
        } catch (e) {
          // a ledger of that name already exists unlinked (a bank account that is also in the party master):
          // its statement is that ledger's, found by name below; nothing is created or linked here
          if (e?.code !== 11000) throw e;
        }
      }
    }
    if (!ledger && cleanId) {
      const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const safeClean = escapeRegex(cleanId);
      ledger = await LedgerMaster.findOne({
        companyId,
        name: { $regex: new RegExp('^' + safeClean + '$', 'i') }
      });
    }
    if (!ledger) throw Object.assign(new Error('Ledger not found'), { status: 400 });

    const relatedIds = [ledger._id];
    if (ledger.linkedPartyId) {
      if (mongoose.Types.ObjectId.isValid(ledger.linkedPartyId)) {
        relatedIds.push(new mongoose.Types.ObjectId(ledger.linkedPartyId));
      }
      const otherLedgers = await LedgerMaster.find({
        companyId,
        linkedPartyId: ledger.linkedPartyId,
      }).select('_id').lean();
      otherLedgers.forEach((ol) => {
        if (!relatedIds.some((rid) => rid.toString() === ol._id.toString())) {
          relatedIds.push(ol._id);
        }
      });
    }

    let openingSigned = this.signedOpening(ledger);

    if (from) {
      const priorTo = new Date(new Date(from).getTime() - 1);
      const prior = await this.aggregateByLedger(companyId, {
        to: priorTo,
        ledgerIds: relatedIds,
        openingOf: from,
      });
      let priorDr = 0;
      let priorCr = 0;
      relatedIds.forEach((rid) => {
        const row = prior[rid.toString()];
        if (row) {
          priorDr += row.totalDr || 0;
          priorCr += row.totalCr || 0;
        }
      });
      openingSigned += (priorDr - priorCr);
    }

    const entryFilter = {
      companyId,
      ...LIVE_ENTRY_FILTER,
      'lines.ledgerId': { $in: relatedIds },
    };
    Object.assign(entryFilter, periodDateMatch(from, to));

    // _id breaks ties so entries of one day keep their entry order (JSM: date, entry no, serial) instead of shuffling
    const entries = sortLikeJsm(await AccountingEntry.find(entryFilter).sort({ entryDate: 1, createdAt: 1, _id: 1 }));
    const sourceMap = await this.loadSourceDocs(companyId, entries);
    let current = openingSigned;
    const statement = [];

    for (const entry of entries) {
      const src = sourceMap[String(entry.refId)] || {};
      const isRelated = (l) => relatedIds.some((rid) => rid.toString() === (l.ledgerId || '').toString());
      const relatedCount = entry.lines.filter(isRelated).length;
      const usedOpposite = new Set();

      for (const line of entry.lines) {
        if (!isRelated(line)) continue;

        // Find all opposite (contra) lines in this journal entry that are on the opposite side (Dr vs Cr)
        const oppositeLines = entry.lines.filter(
          (l) => l.ledgerId && !relatedIds.some((rid) => rid.toString() === l.ledgerId.toString()) && l.type !== line.type
        );
        const allOtherLines = entry.lines.filter(
          (l) => l.ledgerId && !relatedIds.some((rid) => rid.toString() === l.ledgerId.toString())
        );
        const effectiveOppositeLines = oppositeLines.length > 0 ? oppositeLines : allOtherLines;

        // The account on the other side of this very line: as JSM recorded it (imported lines carry it), or — when
        // the party has several lines in one voucher (bank part, discount part) — the opposite line of the same amount.
        let pairedName = line.contraName || '';
        if (!pairedName && relatedCount > 1) {
          const twin = effectiveOppositeLines.find((o) => !usedOpposite.has(o) && Math.abs((Number(o.amount) || 0) - (Number(line.amount) || 0)) < 0.005);
          if (twin) { usedOpposite.add(twin); pairedName = twin.ledgerName || ''; }
        }

        // If it's a Payment/Receipt/Journal with multiple contra legs (e.g. Bank + Discount),
        // split into separate rows for each contra leg so user sees Bank and Discount lines separately!
        if (!pairedName && effectiveOppositeLines.length > 1 && ['Payment', 'Receipt', 'Journal'].includes(entry.voucherType)) {
          const totalOppositeAmt = effectiveOppositeLines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);

          for (const opp of effectiveOppositeLines) {
            const oppAmt = Number(opp.amount) || 0;
            const portion = totalOppositeAmt > 0
              ? round2((line.amount * oppAmt) / totalOppositeAmt)
              : oppAmt;

            if (line.type === 'Dr') current += portion;
            else current -= portion;

            statement.push({
              _id: `${entry._id}_${opp.ledgerId}`,
              date: entry.entryDate,
              voucherNo: entry.entryNo,
              billVoucherNo: src.docNo || entry.entryNo,
              chequeNo: src.chequeNo || '',
              remarks: src.remarks || opp.narration || '',
              bankName: src.bankName || '',
              billNos: src.billNos || '',
              accBill: src.accBill || (['SalesInvoice', 'PurchaseBill', 'Sales', 'Purchase'].includes(entry.voucherType || entry.refType) ? 'B' : (entry.voucherType === 'Contra' ? 'A' : 'B')),
              cp: src.scCode || 'SCC',
              contraShortCode: src.scCode || 'SCC',
              voucherType: entry.voucherType,
              narration: opp.narration || line.narration || (MIGRATED_NOTE.test(entry.narration || '') ? '' : (entry.narration || '')),
              particulars: displayContraName(opp.ledgerName || 'CONTRA A/C'),
              contraAccount: displayContraName(opp.ledgerName || ''),
              debit: line.type === 'Dr' ? portion : 0,
              credit: line.type === 'Cr' ? portion : 0,
              runningBalance: round2(Math.abs(current)),
              balanceType: current >= 0 ? 'Dr' : 'Cr',
              refType: entry.refType,
              refId: entry.refId,
              journalLines: entry.lines.map((l) => ({
                ledgerId: l.ledgerId,
                ledgerName: l.ledgerName,
                type: l.type,
                amount: round2(l.amount),
                narration: l.narration || '',
              })),
              entryNarration: entry.narration || '',
            });
          }
        } else {
          // Single contra line or Sales/Purchase bill — single row
          if (line.type === 'Dr') current += line.amount;
          else current -= line.amount;

          // Description (particulars): match reference software naming exactly.
          // Prefer refType for auto-posted books (SalesAuto/PurchaseAuto) so Zoom Ledger
          // shows SALES BOOK / PURCHASE BOOK instead of the internal Sales A/c ledger name.
          const vt = entry.voucherType || '';
          const rt = entry.refType || '';
          let particulars;
          if (line.contraName && (src.isBill || MIGRATED_NOTE.test(entry.narration || ''))) {
            // imported bill row: JSM names the account on the other side (party, CGST A/C, PURCHASE ACCOUNT ...)
            particulars = displayContraName(line.contraName);
          } else if (['SalesInvoice', 'Sales', 'SalesAuto'].includes(vt) || rt === 'SalesInvoice') {
            particulars = 'SALES BOOK';
          } else if (['PurchaseBill', 'Purchase', 'PurchaseAuto'].includes(vt) || rt === 'PurchaseBill') {
            particulars = 'PURCHASE BOOK';
          } else if (['JobWorkCharges', 'JobWork', 'JobWorkAuto'].includes(vt) || rt === 'JobWorkCharges') {
            particulars = 'JOB WORK CHARGES';
          } else {
            // For Journal/Payment/Receipt with single contra — use the actual contra ledger name
            const mainContra = effectiveOppositeLines[0];
            particulars = displayContraName(
              pairedName
                || mainContra?.ledgerName
                || effectiveOppositeLines.map((l) => l.ledgerName).filter(Boolean).join(', ')
                || vt
                || rt
                || 'CONTRA A/C'
            );
          }

          statement.push({
            _id: entry._id,
            date: entry.entryDate,
            voucherNo: entry.entryNo,
            billVoucherNo: src.docNo || entry.entryNo,
            chequeNo: src.chequeNo || '',
            remarks: src.remarks || '',
            bankName: src.bankName || '',
            billNos: src.billNos || '',
            accBill: src.accBill || (['SalesInvoice', 'PurchaseBill', 'Sales', 'Purchase'].includes(entry.voucherType || entry.refType) ? 'B' : (entry.voucherType === 'Contra' ? 'A' : 'B')),
            cp: src.scCode || 'SCC',
            contraShortCode: src.scCode || 'SCC',
            voucherType: entry.voucherType,
            narration: line.narration || (src.isBill && MIGRATED_NOTE.test(entry.narration || '')
              // JSM: the party's own row carries no remark, every other leg says "<PARTY> BlNo.<bill>"
              ? (src.partyName && line.ledgerName !== src.partyName && line.contraName !== src.partyName ? `${src.billRemark || ''}${src.docNo || ''}` : '')
              : (MIGRATED_NOTE.test(entry.narration || '') ? '' : (entry.narration || ''))),
            particulars,
            contraAccount: particulars,
            // a JSM-imported row JSM printed with a minus in the other column (Round Off Dr -0.85) prints as JSM did;
            // the running balance is the same either way
            debit: line.jsmColumn && line.jsmColumn !== line.type ? (line.jsmColumn === 'Dr' ? -round2(line.amount) : 0) : (line.type === 'Dr' ? round2(line.amount) : 0),
            credit: line.jsmColumn && line.jsmColumn !== line.type ? (line.jsmColumn === 'Cr' ? -round2(line.amount) : 0) : (line.type === 'Cr' ? round2(line.amount) : 0),
            runningBalance: round2(Math.abs(current)),
            balanceType: current >= 0 ? 'Dr' : 'Cr',
            refType: entry.refType,
            refId: entry.refId,
            journalLines: entry.lines.map((l) => ({
              ledgerId: l.ledgerId,
              ledgerName: l.ledgerName,
              type: l.type,
              amount: round2(l.amount),
              narration: l.narration || '',
            })),
          });
        }
      }
    }

    return {
      ledger,
      ledgerName: ledger.name,
      openingBalance: round2(Math.abs(openingSigned)),
      openingBalanceType: openingSigned >= 0 ? 'Dr' : 'Cr',
      closingBalance: round2(Math.abs(current)),
      closingBalanceType: current >= 0 ? 'Dr' : 'Cr',
      statement,
    };
  }

  async partyLedger(companyId, partyId, opts) {
    const ledger = await LedgerMaster.findOne({ companyId, linkedPartyId: partyId });
    if (!ledger) throw new Error('Party ledger not found');
    return this.getStatement(companyId, ledger._id, opts);
  }

  async listByType(companyId, accountType) {
    return LedgerMaster.find({ companyId, accountType, isActive: true }).sort({ name: 1 }).lean();
  }
}

module.exports = new LedgerEngineService();
/** Reused by every report so "what counts as live money" is defined in exactly one place. */
module.exports.LIVE_ENTRY_FILTER = LIVE_ENTRY_FILTER;
module.exports.YEAR_OPENING_NO = YEAR_OPENING_NO;
module.exports.periodDateMatch = periodDateMatch;
