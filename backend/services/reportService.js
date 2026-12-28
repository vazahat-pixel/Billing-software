const mongoose = require('mongoose');
const InventoryLot = require('../models/InventoryLot');
const Sales = require('../models/Sales');
const Purchase = require('../models/Purchase');
const Party = require('../models/Party');
const Item = require('../models/Item');
const Job = require('../models/Job');
const PaymentVoucher = require('../models/PaymentVoucher');
const ReturnInvoice = require('../models/ReturnInvoice');
const Book = require('../models/Book');
const Order = require('../models/Order');
const DeliveryChallan = require('../models/DeliveryChallan');
const DebitCreditNote = require('../models/DebitCreditNote');

const round2 = (n) => Number(Number(n || 0).toFixed(2));

const buildDateQuery = (startDate, endDate, field = 'date') => {
  if (!startDate && !endDate) return {};
  const q = { [field]: {} };
  if (startDate) q[field].$gte = new Date(startDate);
  if (endDate) {
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);
    q[field].$lte = end;
  }
  return q;
};

const paidAgainstDoc = async (companyId, docId) => {
  const vouchers = await PaymentVoucher.find({
    companyId,
    status: 'Posted',
    'againstInvoices.invoiceId': docId
  }).lean();
  return vouchers.reduce((sum, v) => {
    const match = (v.againstInvoices || []).find(
      (i) => String(i.invoiceId) === String(docId)
    );
    return sum + (match ? match.amount : 0);
  }, 0);
};

/** Most recent voucher date that settled any amount against this bill — real "PaidDate" backing. */
const lastPaymentDate = async (companyId, docId) => {
  const vouchers = await PaymentVoucher.find({
    companyId,
    status: 'Posted',
    'againstInvoices.invoiceId': docId,
  }).select('date').sort({ date: -1 }).limit(1).lean();
  return vouchers[0]?.date ? new Date(vouchers[0].date) : null;
};

/**
 * Every settlement fact for a set of bills, in ONE aggregation.
 *
 * Replaces a per-bill lookup that ran inside a per-party loop — on a few hundred parties
 * that was thousands of sequential round-trips for a single report.
 *
 * Splits the two things a voucher does to a bill, because the reference report shows them
 * in separate columns:
 *   paid     the cash actually allocated (Adjust)
 *   addLess  the non-cash deductions that also close the bill — discount, TDS, RG,
 *            claim, RD, interest, oth1/oth2
 * Together they equal what the posting path writes to the bill's own paidAmount.
 */
/** GST notes adjusted against bills (JSM T_JV_GST_BILL, kept on the note as billAdjustments): amount per bill. */
const noteAdjustmentsByBill = async (companyId, billIds, { everyNote = false, before = null } = {}) => {
  const map = {};
  if (!billIds.length) return map;
  const DebitCreditNote = require('../models/DebitCreditNote');
  const rows = await DebitCreditNote.aggregate([
    { $match: { companyId: new mongoose.Types.ObjectId(companyId), isReversed: { $ne: true }, isDeleted: { $ne: true }, status: { $ne: 'Cancelled' }, 'billAdjustments.invoiceId': { $in: billIds } } },
    { $unwind: '$billAdjustments' },
    // a note JSM's outstanding does not take off (last-year purchase / mill / job bill) stays out here too —
    // except on JSM's All-Purchase screen, whose view takes every note off (T_JV_GST_BILL SP_TYPE 1LAST)
    { $match: { 'billAdjustments.invoiceId': { $in: billIds }, ...(everyNote ? {} : { 'billAdjustments.countsInOutstanding': { $ne: false } }) } },
    { $group: { _id: '$billAdjustments.invoiceId', amount: { $sum: { $ifNull: ['$billAdjustments.amount', 0] } },
      ...(before ? { earlier: { $sum: { $cond: [{ $lt: ['$date', before] }, { $ifNull: ['$billAdjustments.amount', 0] }, 0] } } } : {}) } },
  ]);
  // the part made by notes dated before the report's year (asked with `before`), kept apart from the per-bill amounts
  const earlier = {};
  for (const r of rows) { map[String(r._id)] = r.amount; if (r.earlier) earlier[String(r._id)] = r.earlier; }
  Object.defineProperty(map, 'earlier', { value: earlier, enumerable: false });
  return map;
};

const settlementsByBill = async (companyId, billIds) => {
  const map = {};
  if (!billIds.length) return map;

  const rows = await PaymentVoucher.aggregate([
    {
      $match: {
        companyId: new mongoose.Types.ObjectId(companyId),
        status: 'Posted',
        isReversed: { $ne: true },
        'againstInvoices.invoiceId': { $in: billIds },
      },
    },
    { $unwind: '$againstInvoices' },
    { $match: { 'againstInvoices.invoiceId': { $in: billIds } } },
    {
      $group: {
        _id: '$againstInvoices.invoiceId',
        paid: { $sum: { $ifNull: ['$againstInvoices.amount', 0] } },
        addLess: {
          $sum: {
            $add: [
              { $ifNull: ['$againstInvoices.discount', 0] },
              { $ifNull: ['$againstInvoices.tds', 0] },
              { $ifNull: ['$againstInvoices.rg', 0] },
              { $ifNull: ['$againstInvoices.claim', 0] },
              { $ifNull: ['$againstInvoices.rd', 0] },
              { $ifNull: ['$againstInvoices.interest', 0] },
              { $ifNull: ['$againstInvoices.oth1', 0] },
              { $ifNull: ['$againstInvoices.oth2', 0] },
            ],
          },
        },
        // RG is also inside addLess; carried separately so "With RG Pending" has real backing.
        rg: { $sum: { $ifNull: ['$againstInvoices.rg', 0] } },
        lastPaidDate: { $max: '$date' },
        firstPaidDate: { $min: '$date' },
        voucherCount: { $sum: 1 },
      },
    },
  ]);

  for (const r of rows) {
    map[String(r._id)] = {
      paid: round2(r.paid),
      addLess: round2(r.addLess),
      rg: round2(r.rg),
      lastPaidDate: r.lastPaidDate || null,
      firstPaidDate: r.firstPaidDate || null,
      voucherCount: r.voucherCount || 0,
    };
  }
  return map;
};

/**
 * Goods returned against a set of bills, keyed by original invoice number.
 * ReturnInvoice links back by invoice NUMBER (originalInvoiceNo), not by id, so the key
 * is party + number to stop one party's return landing on another's identically-numbered bill.
 */
const returnsByBill = async (companyId, returnType, partyIds, invoiceNos) => {
  const map = {};
  if (!invoiceNos.length) return map;

  const rows = await ReturnInvoice.aggregate([
    {
      $match: {
        companyId: new mongoose.Types.ObjectId(companyId),
        returnType,
        status: { $ne: 'cancelled' },
        partyId: { $in: partyIds },
        originalInvoiceNo: { $in: invoiceNos },
      },
    },
    {
      $group: {
        _id: { partyId: '$partyId', no: '$originalInvoiceNo' },
        goodsRtn: { $sum: { $ifNull: ['$netAmount', 0] } },
      },
    },
  ]);

  for (const r of rows) {
    map[`${r._id.partyId}::${r._id.no}`] = round2(r.goodsRtn);
  }
  return map;
};

class ReportService {
  async getSalesRegister(companyId, startDate, endDate) {
    const sales = await Sales.find({
      companyId,
      status: { $ne: 'cancelled' },
      ...buildDateQuery(startDate, endDate)
    })
      .populate('customerId', 'name gstin mobile station city')
      .populate('brokerId', 'name')
      .populate('items.itemId', 'itemName name')
      .sort({ date: -1 })
      .lean();

    const rows = [];
    for (const s of sales) {
      const total = s.netAmount || s.totals?.total || 0;
      const paid = await paidAgainstDoc(companyId, s._id);
      const tPcs = (s.items || []).reduce((acc, it) => acc + Number(it.pcs || 0), 0);
      const tQty = (s.items || []).reduce((acc, it) => {
        const fold = Number(it.fold || 0);
        const qty = Number(it.mts || 0);
        return acc + (fold > 0 ? qty * (1 - fold / 100) : qty);
      }, 0);

      rows.push({
        _id: s._id,
        invoiceNo: s.invoiceNo,
        date: s.date,
        partyName: s.customerId?.name || '—',
        gstin: s.customerId?.gstin || '',
        city: s.customerId?.station || s.station || '',
        broker: s.brokerId?.name || '',
        taxable: s.taxableAmount || 0,
        cgst: s.cgst || 0,
        sgst: s.sgst || 0,
        igst: s.igst || 0,
        tcs: s.tcsAmt || s.tcs || 0,
        tPcs,
        tQty: Number(tQty.toFixed(2)),
        gstAmount: s.gstAmount || 0,
        netAmount: total,
        paidAmount: paid,
        balance: Math.max(0, total - paid),
        status: s.status || 'active',
        book: s.bookId || 'SALES BOOK',
        haste: s.haste || '',
        transport: s.transport || '',
        itemCount: (s.items || []).length,
        items: (s.items || []).map((it) => {
          const add = Number(it.addAmt || 0);
          const less = Number(it.dis1Amt || 0) + Number(it.dis2Amt || 0) + Number(it.foldLessAmt || it.foldDeductionAmt || 0);
          const amount = Number(it.amount || 0);
          const lineTaxable = amount + add - less;
          const lineNet = s.taxableAmount > 0 && total > 0
            ? (total * (lineTaxable / s.taxableAmount))
            : (lineTaxable + Number(it.gstAmt || 0));
          return {
            name: it.itemId?.itemName || it.itemId?.name || it.desc || '',
            pcs: Number(it.pcs || 0),
            qty: Number(it.mts || 0),
            fold: Number(it.fold || 0),
            rate: Number(it.rate || 0),
            amount,
            addAmt: add,
            lessAmt: less,
            netAmount: Number(lineNet.toFixed(2)),
          };
        }),
      });
    }
    return rows;
  }

  async getPurchaseRegister(companyId, startDate, endDate) {
    const purchases = await Purchase.find({
      companyId,
      status: { $ne: 'cancelled' },
      ...buildDateQuery(startDate, endDate)
    })
      .populate('supplierId', 'name gstin mobile station city')
      .populate('brokerId', 'name')
      .populate('items.itemId', 'itemName name')
      .sort({ date: -1 })
      .lean();

    const rows = [];
    for (const p of purchases) {
      const total = p.netAmount || p.totals?.total || p.totalAmount || 0;
      const paid = await paidAgainstDoc(companyId, p._id);
      const tPcs = (p.items || []).reduce((acc, it) => acc + Number(it.pcs || 0), 0);
      const tQty = (p.items || []).reduce((acc, it) => {
        const fold = Number(it.fold || 0);
        const qty = Number(it.mts || 0);
        return acc + (fold > 0 ? qty * (1 - fold / 100) : qty);
      }, 0);

      rows.push({
        _id: p._id,
        invoiceNo: p.invoiceNo || p.billNo,
        billNo: p.invoiceNo || p.billNo,
        suppBill: p.supplierInvoiceNo || '',
        date: p.date,
        partyName: p.supplierId?.name || '—',
        gstin: p.supplierId?.gstin || '',
        city: p.supplierId?.city || p.supplierId?.station || '',
        broker: p.brokerId?.name || '',
        taxable: p.taxableAmount || 0,
        cgst: p.cgst || 0,
        sgst: p.sgst || 0,
        igst: p.igst || 0,
        tcs: p.tcsAmt || p.tcs || 0,
        tPcs,
        tQty: Number(tQty.toFixed(2)),
        gstAmount: p.gstAmount || 0,
        netAmount: total,
        paidAmount: paid,
        balance: Math.max(0, total - paid),
        status: p.status || 'active',
        book: p.bookId || 'PURCHASE BOOK',
        itemCount: (p.items || []).length,
        items: (p.items || []).map((it) => {
          const add = Number(it.addAmt || 0);
          const less = Number(it.dis1Amt || 0) + Number(it.dis2Amt || 0) + Number(it.foldLessAmt || it.foldDeductionAmt || 0);
          const amount = Number(it.amount || 0);
          const lineTaxable = amount + add - less;
          const lineNet = p.taxableAmount > 0 && total > 0
            ? (total * (lineTaxable / p.taxableAmount))
            : (lineTaxable + Number(it.gstAmt || 0));
          return {
            name: it.itemId?.itemName || it.itemId?.name || it.desc || '',
            pcs: Number(it.pcs || 0),
            qty: Number(it.mts || 0),
            fold: Number(it.fold || 0),
            rate: Number(it.rate || 0),
            amount,
            addAmt: add,
            lessAmt: less,
            netAmount: Number(lineNet.toFixed(2)),
          };
        }),
      });
    }
    return rows;
  }

  async getStockReport(companyId) {
    const lots = await InventoryLot.find({ companyId })
      .populate('itemId', 'itemName name group unit hsnCode')
      .sort({ lotId: 1 })
      .lean();

    return lots.map((l) => ({
      _id: l._id,
      lotId: l.lotId,
      itemName: (l.itemId?.itemName || l.itemId?.name || '—').toUpperCase(),
      group: l.itemId?.group || '',
      unit: l.itemId?.unit || 'MTRS',
      hsnCode: l.itemId?.hsnCode || '',
      totalPcs: l.totalPcs || 0,
      remainingPcs: l.remainingPcs || 0,
      totalMtrs: l.totalMtrs || 0,
      remainingMtrs: l.remainingMtrs || 0,
      usedMtrs: (l.totalMtrs || 0) - (l.remainingMtrs || 0),
      status: l.status,
      source: l.source || 'purchase',
      rate: l.rate || 0,
      value: (l.remainingMtrs || 0) * (l.rate || 0)
    }));
  }

  async getStockByItem(companyId) {
    const lots = await this.getStockReport(companyId);
    const map = {};
    lots.forEach((l) => {
      const key = l.itemName;
      if (!map[key]) {
        map[key] = {
          itemName: key,
          group: l.group,
          unit: l.unit,
          hsnCode: l.hsnCode,
          lotCount: 0,
          totalPcs: 0,
          totalMtrs: 0,
          usedMtrs: 0,
          remainingMtrs: 0,
          stockValue: 0
        };
      }
      map[key].lotCount += 1;
      map[key].totalPcs += l.remainingPcs || 0;
      map[key].totalMtrs += l.totalMtrs || 0;
      map[key].usedMtrs += l.usedMtrs || 0;
      map[key].remainingMtrs += l.remainingMtrs || 0;
      map[key].stockValue += l.value || 0;
    });
    return Object.values(map).sort((a, b) => a.itemName.localeCompare(b.itemName));
  }

  async getJobWorkReport(companyId, startDate, endDate) {
    const jobs = await Job.find({
      companyId,
      ...buildDateQuery(startDate, endDate, 'issueDate')
    })
      .populate('workerId', 'name mobile')
      .populate('lotId', 'lotId itemId')
      .sort({ issueDate: -1 })
      .lean();

    return jobs.map((j) => ({
      _id: j._id,
      jobCardNo: j.jobCardNo,
      issueDate: j.issueDate,
      receiveDate: j.receiveDate,
      workerName: j.workerId?.name || '—',
      processType: j.processType,
      lotId: j.lotId?.lotId || '—',
      issuePcs: j.issuePcs || 0,
      issueQty: j.issueQty || 0,
      receivedPcs: j.receivedPcs || 0,
      receivedQty: j.receivedQty || 0,
      // Balance in grey returned (JSM); older receipts without grey use finish as before.
      pendingPcs: Math.max(0, Number(j.issuePcs || 0) - Number(j.receivedGreyPcs ?? j.receivedPcs ?? 0)),
      pendingQty: round2(Math.max(0, Number(j.issueQty || 0) - Number(j.receivedGreyQty ?? j.receivedQty ?? 0))),
      receivedGreyQty: Number(j.receivedGreyQty ?? j.receivedQty ?? 0),
      wastage: j.wastage || 0,
      wastagePct: j.issueQty ? ((j.wastage || 0) / j.issueQty * 100).toFixed(1) : 0,
      challanNo: j.challanNo || '',
      jobRate: j.jobRate || 0,
      processCharges: j.processCharges || 0,
      processGst: j.processGstAmount || 0,
      chargesBill: round2(Number(j.processCharges || 0) + Number(j.processGstAmount || 0)),
      chargesPaid: j.chargesPaidAmount || 0,
      chargesDue: round2(Math.max(0, Number(j.processCharges || 0) + Number(j.processGstAmount || 0) - Number(j.chargesPaidAmount || 0))),
      status: j.status
    }));
  }

  /**
   * @param {string|Date|object} asOnOrFilters - back-compat: a plain date value (asOn),
   *   or a filter options object: { asOn, billDateFrom, billDateTo, paidDateFrom, paidDateTo,
   *   partyIds, brokerIds, stations, hastes, bookIds, states, msmeTypes, mainGroups,
   *   remarkSearch, dueDaysMin, onlyFullBill, onlyPartReceived, includeLastYear,
   *   fyStartDate, status ('Pending'|'All') }
   */
  async getOutstanding(companyId, type = 'receivable', asOnOrFilters) {
    const isReceivable = type === 'receivable' || type === 'customer' || type === 'sales';
    const isProcess = type === 'process' || type === 'mill';
    const isJobWork = type === 'jobwork';
    const isJob = isProcess || isJobWork;

    const filters =
      asOnOrFilters && typeof asOnOrFilters === 'object' && !(asOnOrFilters instanceof Date)
        ? asOnOrFilters
        : { asOn: asOnOrFilters };
    const {
      asOn,
      billDateFrom,
      billDateTo,
      paidDateFrom,
      paidDateTo,
      partyIds = [],
      brokerIds = [],
      stations = [],
      hastes = [],
      bookIds = [],
      states = [],
      msmeTypes = [],
      mainGroups = [],
      remarkSearch = '',
      dueDaysMin,
      onlyFullBill = false,
      onlyPartReceived = false,
      includeLastYear = true,
      fyStartDate,
      status = 'Pending',
      /** Bills carrying an RG (rate-gap) adjustment recorded on a voucher allocation. */
      onlyRgPending = false,
      /**
       * Bills that went from open to fully settled in a SINGLE voucher — no part-payment
       * history. That is what "direct close" means against this data; there is no other
       * stored flag for it.
       */
      onlyDirectBillClose = false,
      /** Attach each party's ledger closing balance for side-by-side reconciliation. */
      withLedgerBalance = false,
      /** List on-account (unadjusted) entries under each party, as JSM's "With Unadjust Entry". */
      withUnadjust = false,
      /**
       * JSM's OutStanding PurchaseAll (JSM_VW_OS_ALL_BILLBOOK_PURCHASE): every account's purchase / mill / job
       * bills, expense GST journals (T_JV_GST EXP_INC E) and all last-year bills (T_OS_BILL SPO <> S), with no
       * creditor-head filter, every GST note taken off, and each bill listed even when its party nets to nil.
       */
      allPurchase = false,
      /** JSM's interest screens list every pending bill, even of a party whose bills net to nil. */
      keepNilParties = false,
      /** JSM's interest screens take every account that has a bill, not only those of the Debtors / Creditors head. */
      allHeads = false,
    } = filters;

    let partyTypes = isReceivable ? ['Customer', 'Both'] : ['Supplier', 'Both'];
    if (isProcess) partyTypes = ['Mill', 'Supplier', 'Both'];
    else if (isJobWork) partyTypes = ['JobWorker', 'Supplier', 'Both'];

    const companyGroupService = require('./companyGroupService');
    const masterCompanyId = await companyGroupService.masterId(companyId);
    const partyFilter = { companyId: masterCompanyId, type: { $in: partyTypes } };
    if (partyIds.length) partyFilter._id = { $in: partyIds };
    if (isJob) {
      // mill / job work bills: the parties that have them, whatever their type (a mill is often a creditor in JSM)
      delete partyFilter.type;
      const workers = [...new Set([
        ...(await Job.distinct('workerId', { companyId, status: { $ne: 'Cancelled' } })).map(String),
        // suppliers of last-year mill / job bills carried in from JSM
        ...(await Purchase.distinct('supplierId', { companyId, osType: isJobWork ? 'W' : 'J', isDeleted: { $ne: true } })).map(String),
      ])];
      // JSM also lists every account of the process / job work head that has only on-account entries
      // (COND_JSM_PROCESS_RPT_QRY = GRAC_CODE 38 OR PRIMARY_CD 38; JOBWORK = 48/51/52/54/73/74 OR PRIMARY_CD 48)
      const jsmHeads = isJobWork ? { codes: [48, 51, 52, 54, 73, 74], parent: 48 } : { codes: [38], parent: 38 };
      const ofHead = (await Party.distinct('_id', {
        companyId: masterCompanyId, $or: [{ jsmGracCode: { $in: jsmHeads.codes } }, { jsmPrimaryCd: jsmHeads.parent }],
      })).map(String);
      const all = [...new Set([...workers, ...ofHead])];
      const wanted = partyIds.length ? all.filter((w) => partyIds.map(String).includes(w)) : all;
      partyFilter._id = { $in: wanted };
    } else if (partyIds.length) {
      // the parties picked on the form, whatever their type
      delete partyFilter.type;
    } else {
      // JSM's outstanding lists every account that has a bill, whatever its head (a SUNDRY CREDITORS account can
      // have a sales bill): the usual party types plus anyone with a bill on this side.
      const field = isReceivable ? 'customerId' : 'supplierId';
      const withBills = await (isReceivable ? Sales : Purchase).distinct(field, { companyId, status: { $ne: 'cancelled' }, isDeleted: { $ne: true } });
      if (allPurchase) withBills.push(...await require('../models/DebitCreditNote').distinct('partyId', { companyId, expInc: 'E', isDeleted: { $ne: true } }));
      delete partyFilter.type;
      partyFilter.$or = [{ type: { $in: partyTypes } }, { _id: { $in: withBills } }];
    }
    if (states.length) partyFilter.state = { $in: states };
    if (msmeTypes.length) partyFilter.msmeType = { $in: msmeTypes };
    if (mainGroups.length) partyFilter.mainGroupId = { $in: mainGroups };

    let parties = await Party.find(partyFilter).lean();
    // JSM's Debtors / Creditors Outstanding list only accounts of their own head (JsmWinControl JS_Validation:
    // COND_JSM_DEBITORS_RPT_QRY = GRAC_CODE 42 OR PRIMARY_CD 42, CREDITORS = 35 / PRIMARY_CD 35). A creditor's
    // sales bill or a salary account's on-account payment is not on them. Only accounts imported from JSM carry
    // their head code (jsmGracCode); accounts made in this software are listed as before.
    if (!partyIds.length && !allPurchase && !allHeads) {
      const head = isJobWork ? { codes: [48, 51, 52, 54, 73, 74], parent: 48 }
        : isProcess ? { codes: [38], parent: 38 }
          : isReceivable ? { codes: [42], parent: 42 } : { codes: [35], parent: 35 };
      parties = parties.filter((p) => p.jsmGracCode == null
        || head.codes.includes(Number(p.jsmGracCode)) || Number(p.jsmPrimaryCd) === head.parent);
    }
    if (!parties.length) return [];
    const asOnDate = asOn ? new Date(asOn) : new Date();
    const selectedPartyIds = parties.map((p) => p._id);

    // Broker / Station / Haste picked on the form. A bill is filtered by its own values (below); an unadjusted
    // (on-account) row has no bill, so in JSM it carries the party's own broker, station and haste. Without this
    // check every party's on-account money was listed under whichever broker was picked.
    const upper = (v) => String(v ?? '').trim().toUpperCase();
    const pickedBrokerNames = new Set(brokerIds.length
      ? (await Party.find({ _id: { $in: brokerIds } }).select('name').lean()).map((b) => upper(b.name)).filter(Boolean)
      : []);
    const pickedStations = new Set(stations.map(upper));
    const pickedHastes = new Set(hastes.map(upper));
    const partyInPickedLists = (p) => {
      if (!p) return false;
      if (brokerIds.length && !((p.brokerId && brokerIds.map(String).includes(String(p.brokerId)))
        || (p.broker && pickedBrokerNames.has(upper(p.broker))))) return false;
      if (isReceivable && stations.length && !pickedStations.has(upper(p.city || p.station))) return false;
      if (isReceivable && hastes.length && !pickedHastes.has(upper(p.haste))) return false;
      return true;
    };

    // (JSM process view: ledger rows only, CR-DR; job work view: also T_UNADJUST ACC_BILL A, as the purchase one)
    const unadjParties = new Set();
    const addUnadjusted = async (byParty, { receivable, withOpening = true }) => {
      if (!withUnadjust || !byParty.size) return;
      const sign = receivable ? 1 : -1;
      const inDates = (d) => {
        if (!d) return true;
        const t = new Date(d);
        if (billDateFrom && t < new Date(billDateFrom)) return false;
        if (billDateTo) { const end = new Date(billDateTo); end.setHours(23, 59, 59, 999); if (t > end) return false; }
        return true;
      };
      const LedgerMaster = require('../models/LedgerMaster');
      const AccountingEntry = require('../models/AccountingEntry');
      const OpeningUnadjusted = require('../models/OpeningUnadjusted');
      const partyOids = [...byParty.keys()].map((id) => new mongoose.Types.ObjectId(id));
      const ledgers = await LedgerMaster.find({ companyId, linkedPartyId: { $in: partyOids } }).select('_id linkedPartyId').lean();
      const partyOfLedger = new Map(ledgers.map((l) => [String(l._id), String(l.linkedPartyId)]));
      const addRow = (pid, row) => {
        const bucket = byParty.get(pid);
        if (!bucket || !partyInPickedLists(bucket.party) || Math.abs(row.outstanding) < 0.005) return;
        unadjParties.add(pid);
        bucket.partyTotal = round2(bucket.partyTotal + row.outstanding);
        bucket.invoices.push({
          billType: 'Unadjusted', unadjusted: true, total: 0, paid: 0, goodsRtn: 0, addLess: 0, rg: 0,
          paidDate: null, firstPaidDate: null, paymentCount: 0, ageDays: row.date ? Math.floor((asOnDate - new Date(row.date)) / 86400000) : 0,
          billPaidAmount: 0, broker: null, station: bucket.party?.city || '', transport: '', haste: '', bookId: '', ...row,
        });
      };
      if (ledgers.length) {
        const lines = await AccountingEntry.aggregate([
          { $match: { companyId: new mongoose.Types.ObjectId(companyId), status: 'Posted', isReversed: { $ne: true }, isDeleted: { $ne: true }, 'lines.onAccount': true } },
          { $unwind: '$lines' },
          { $match: { 'lines.onAccount': true, 'lines.ledgerId': { $in: ledgers.map((l) => l._id) } } },
          { $project: { entryDate: 1, entryNo: 1, narration: 1, voucherType: 1, ledgerId: '$lines.ledgerId', type: '$lines.type', amount: '$lines.amount', docNo: '$lines.docNo', contraName: '$lines.contraName' } },
        ]);
        for (const l of lines) {
          if (!inDates(l.entryDate)) continue;
          const dr = l.type === 'Dr' ? Number(l.amount || 0) : 0;
          const cr = l.type === 'Cr' ? Number(l.amount || 0) : 0;
          addRow(partyOfLedger.get(String(l.ledgerId)), {
            docNo: l.docNo || l.entryNo || '', date: l.entryDate, dueDate: null, creditDays: 0,
            // JSM's Bill Amt on an Unadj row is the amount on this side: debit for sales, credit for purchase
            total: round2(receivable ? dr : cr), paid: round2(receivable ? cr : dr), outstanding: round2(sign * (dr - cr)),
            remarks: [l.voucherType, l.contraName].filter(Boolean).join(' · '),
          });
        }
      }
      // JSM: the sales outstanding lists T_UNADJUST rows with STATUS P, the purchase outstanding those with ACC_BILL A
      const opening = !withOpening ? [] : await OpeningUnadjusted.find({ companyId, isDeleted: { $ne: true }, partyId: { $in: partyOids }, ...(receivable ? { status: 'P' } : { accBill: 'A' }) }).lean();
      for (const u of opening) {
        if (!inDates(u.date)) continue;
        addRow(String(u.partyId), {
          docNo: u.voucherNo || '', date: u.date, dueDate: null, creditDays: 0,
          total: 0, paid: round2(u.amount), outstanding: round2(-sign * Number(u.amount || 0)), lastYearUnadjusted: true,
          remarks: ['Last year unadjusted', u.bookName].filter(Boolean).join(' · '),
        });
      }
    };

    // If Job Work or Mill Process, source facts from Job collection
    if (isJob) {
      const jobFilter = { companyId, status: { $ne: 'Cancelled' } };
      jobFilter.workerId = { $in: selectedPartyIds };
      const jobs = await Job.find(jobFilter).lean();
      const dayOf = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

      const byParty = new Map();
      for (const p of parties) {
        byParty.set(String(p._id), {
          party: p,
          invoices: [],
          partyTotal: 0,
          totals: { billAmt: 0, paid: 0, goodsRtn: 0, addLess: 0 },
          aging: { bucket30: 0, bucket60: 0, bucket90: 0, bucket90Plus: 0 }
        });
      }

      for (const j of jobs) {
        const pid = String(j.workerId);
        const bucket = byParty.get(pid);
        if (!bucket) continue;

        // Process = mill challans, JobWork = job work challans; only a challan that carries a bill is outstanding
        const jobWork = j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');
        if (jobWork !== isJobWork) continue;
        // JSM import: one row per mill / job work bill, balance = NET_TOT - TDS_AMT - payments - notes (JSM's
        // process / job outstanding views). A challan whose bill is carried by another challan has no row.
        if (j.jsmBilled) {
          for (const b of j.processBills || []) {
            const billDate = b.billDate || j.receiveDate || j.issueDate;
            if (billDateFrom && dayOf(billDate) < dayOf(billDateFrom)) continue;
            if (billDateTo && dayOf(billDate) > dayOf(billDateTo)) continue;
            const total = round2(b.netAmount || 0);
            const tds = round2(b.tdsAmount || 0);
            const paid = round2((b.paidAmount || 0) + tds);
            const outstanding = round2(total - paid);
            if (status === 'Pending' && Math.abs(outstanding) <= 0.01) continue;
            if (status === 'Paid' && Math.abs(outstanding) > 0.01) continue;
            const ageInDays = Math.max(0, Math.floor((asOnDate - new Date(billDate || Date.now())) / 86400000));
            if (dueDaysMin != null && ageInDays < Number(dueDaysMin)) continue;
            bucket.partyTotal = round2(bucket.partyTotal + outstanding);
            bucket.totals.billAmt = round2(bucket.totals.billAmt + total);
            bucket.totals.paid = round2(bucket.totals.paid + paid);
            if (ageInDays <= 30) bucket.aging.bucket30 = round2(bucket.aging.bucket30 + outstanding);
            else if (ageInDays <= 60) bucket.aging.bucket60 = round2(bucket.aging.bucket60 + outstanding);
            else if (ageInDays <= 90) bucket.aging.bucket90 = round2(bucket.aging.bucket90 + outstanding);
            else bucket.aging.bucket90Plus = round2(bucket.aging.bucket90Plus + outstanding);
            bucket.invoices.push({
              billId: j._id, docNo: b.billNo || j.processBillNo || j.jobCardNo, date: billDate, dueDate: null, creditDays: 0,
              total, paid, paidDate: null, goodsRtn: 0, addLess: 0, tds, outstanding, ageDays: ageInDays, billPaidAmount: paid,
              broker: null, station: bucket.party?.city || bucket.party?.station || '', haste: '', bookId: isProcess ? 'MILL' : 'JOB',
              remarks: j.remark || j.processType || '',
            });
          }
          continue;
        }
        const total = round2((j.processCharges || 0) + (j.processGstAmount || 0) + (j.roundOff || 0));
        if (total <= 0.01) continue;
        const billDate = j.processBillDate || j.receiveDate || j.issueDate || j.createdAt;
        if (billDateFrom && dayOf(billDate) < dayOf(billDateFrom)) continue;
        if (billDateTo && dayOf(billDate) > dayOf(billDateTo)) continue;
        // a receipt posted as a JSM bill (billFooter) also debited its TDS to the party: net - TDS - payments
        const billTds = j.billFooter ? round2(j.receiveTdsAmount || 0) : 0;
        const paid = round2((j.chargesPaidAmount || 0) + billTds);
        const outstanding = round2(total - paid);

        if (status === 'Pending' && outstanding <= 0.01) continue;
        if (status === 'Paid' && outstanding > 0.01) continue;

        const ageInDays = Math.max(0, Math.floor((asOnDate - new Date(billDate || Date.now())) / 86400000));
        if (dueDaysMin != null && ageInDays < Number(dueDaysMin)) continue;

        bucket.partyTotal = round2(bucket.partyTotal + outstanding);
        bucket.totals.billAmt = round2(bucket.totals.billAmt + total);
        bucket.totals.paid = round2(bucket.totals.paid + paid);

        if (ageInDays <= 30) bucket.aging.bucket30 = round2(bucket.aging.bucket30 + outstanding);
        else if (ageInDays <= 60) bucket.aging.bucket60 = round2(bucket.aging.bucket60 + outstanding);
        else if (ageInDays <= 90) bucket.aging.bucket90 = round2(bucket.aging.bucket90 + outstanding);
        else bucket.aging.bucket90Plus = round2(bucket.aging.bucket90Plus + outstanding);

        bucket.invoices.push({
          billId: j._id,
          docNo: j.processBillNo || j.billGpNo || j.challanNo || j.jobCardNo || 'JC',
          date: billDate,
          dueDate: null,
          creditDays: 0,
          total,
          paid,
          paidDate: j.receiveDate || null,
          goodsRtn: 0,
          addLess: round2(j.roundOff || 0),
          ...(billTds ? { tds: billTds } : {}),
          outstanding,
          ageDays: ageInDays,
          billPaidAmount: paid,
          broker: null,
          station: bucket.party?.city || bucket.party?.station || '',
          haste: '',
          bookId: isProcess ? 'MILL' : 'JOB',
          remarks: j.remark || j.processType || '',
        });
      }

      // Last-year mill (J) / job work (W) bills carried in from JSM (T_OS_BILL): JSM's process / job outstanding
      // lists them — balance = bill - paid (last year's REC_AMT / RG_AMT and this year's payments, as imported).
      // (All-Purchase reads every last-year bill on the purchase side, so it does not take them here as well)
      const osBills = allPurchase ? [] : await Purchase.find({ companyId, osType: isJobWork ? 'W' : 'J', status: { $ne: 'cancelled' }, isDeleted: { $ne: true }, supplierId: { $in: selectedPartyIds } }).lean();
      for (const d of osBills) {
        const bucket = byParty.get(String(d.supplierId));
        if (!bucket) continue;
        const billDate = d.date;
        if (billDateFrom && dayOf(billDate) < dayOf(billDateFrom)) continue;
        if (billDateTo && dayOf(billDate) > dayOf(billDateTo)) continue;
        const total = round2(d.netAmount || 0);
        const paid = round2(d.paidAmount || 0);
        const outstanding = round2(total - paid);
        // JSM's own PEND on a last-year bill (T_OS_BILL): a bill it closed by hand is not pending
        const pendingBill = d.jsmPend ? d.jsmPend === 'P' : outstanding > 0.01;
        if (status === 'Pending' && !pendingBill) continue;
        if (status === 'Paid' && pendingBill) continue;
        const ageInDays = Math.max(0, Math.floor((asOnDate - new Date(billDate || Date.now())) / 86400000));
        if (dueDaysMin != null && ageInDays < Number(dueDaysMin)) continue;
        bucket.partyTotal = round2(bucket.partyTotal + outstanding);
        bucket.totals.billAmt = round2(bucket.totals.billAmt + total);
        bucket.totals.paid = round2(bucket.totals.paid + paid);
        if (ageInDays <= 30) bucket.aging.bucket30 = round2(bucket.aging.bucket30 + outstanding);
        else if (ageInDays <= 60) bucket.aging.bucket60 = round2(bucket.aging.bucket60 + outstanding);
        else if (ageInDays <= 90) bucket.aging.bucket90 = round2(bucket.aging.bucket90 + outstanding);
        else bucket.aging.bucket90Plus = round2(bucket.aging.bucket90Plus + outstanding);
        bucket.invoices.push({
          billId: d._id, billType: 'PurchaseBill', docNo: d.jsmBillNo || d.supplierInvoiceNo || d.invoiceNo, date: billDate, dueDate: null, creditDays: 0,
          total, paid, paidDate: null, goodsRtn: 0, addLess: 0, outstanding, ageDays: ageInDays, billPaidAmount: paid,
          broker: null, station: bucket.party?.city || bucket.party?.station || '', haste: '', bookId: isProcess ? 'MILL' : 'JOB', remarks: 'Last year bill', lastYear: true,
        });
      }

      await addUnadjusted(byParty, { receivable: false, withOpening: isJobWork });
      const lines = [];
      for (const { party, invoices, partyTotal, totals, aging } of byParty.values()) {
        if (!invoices.length) continue;
        if (status === 'Pending' && partyTotal <= 0.01 && !unadjParties.has(String(party._id)) && !allPurchase && !keepNilParties) continue;
        lines.push({
          partyId: party._id,
          partyName: party.name,
          phone: party.mobile || party.phone || party.whatsapp || '',
          email: party.email || '',
          address: party.address || '',
          city: party.city || party.station || '',
          state: party.state || '',
          msmeType: party.msmeType || 'None',
          gstin: party.gstin || '',
          brokerId: party.brokerId || '',
          mainGroupId: party.mainGroupId || '',
          salesMan: party.salesMan || '',
          areaName: party.areaName || '',
          headName: party.group || '',
          totalOutstanding: partyTotal,
          totals,
          aging,
          invoices,
        });
      }
      return lines;
    }

    // Every bill for every selected party in ONE query, instead of one query per party.
    const docFilter = { companyId, status: { $ne: 'cancelled' } };
    docFilter[isReceivable ? 'customerId' : 'supplierId'] = { $in: selectedPartyIds };
    if (brokerIds.length) {
      const brokerDocs = await Party.find({ _id: { $in: brokerIds } }).select('name').lean();
      const brokerNames = brokerDocs.map((b) => String(b.name || '').trim()).filter(Boolean);
      const partyById = new Map(parties.map((p) => [String(p._id), p]));
      const brokerPartyIds = parties
        .filter((p) =>
          (p.brokerId && brokerIds.map(String).includes(String(p.brokerId))) ||
          (p.broker && brokerNames.some((bn) => bn.toUpperCase() === String(p.broker).trim().toUpperCase()))
        )
        .map((p) => p._id);
      const brokerOr = [{ brokerId: { $in: brokerIds } }];
      if (brokerNames.length) {
        brokerOr.push({ broker: { $in: brokerNames } });
      }
      if (brokerPartyIds.length) {
        brokerOr.push({
          [isReceivable ? 'customerId' : 'supplierId']: { $in: brokerPartyIds },
          $or: [{ brokerId: null }, { brokerId: { $exists: false } }],
        });
      }
      docFilter.$and = docFilter.$and || [];
      docFilter.$and.push({ $or: brokerOr });
      void partyById;
    }
    if (bookIds.length) docFilter.bookId = { $in: bookIds };
    if (isReceivable && stations.length) docFilter.station = { $in: stations };
    if (isReceivable && hastes.length) docFilter.haste = { $in: hastes };
    const dateQuery = buildDateQuery(billDateFrom, billDateTo);
    if (!includeLastYear && fyStartDate) {
      const fyStart = new Date(fyStartDate);
      dateQuery.date = dateQuery.date || {};
      dateQuery.date.$gte = dateQuery.date.$gte && dateQuery.date.$gte > fyStart
        ? dateQuery.date.$gte
        : fyStart;
    }
    Object.assign(docFilter, dateQuery);
    // JSM's purchase outstanding lists purchase bills only: a last-year mill (J) / job (W) / other (V) bill is not one
    // (JSM's All-Purchase screen lists them all)
    if (!isReceivable && !allPurchase) docFilter.osType = { $nin: ['J', 'W', 'V'] };

    const documents = isReceivable
      ? await Sales.find(docFilter).lean()
      : await Purchase.find(docFilter).lean();
    // All-Purchase: the expense GST journals (JSM 1JVGST, EXP_INC E) are bills on that screen
    const expenseNotes = allPurchase
      ? await require('../models/DebitCreditNote').find({ companyId, expInc: 'E', partyId: { $in: selectedPartyIds }, isReversed: { $ne: true }, isDeleted: { $ne: true }, status: { $ne: 'Cancelled' }, ...dateQuery }).lean()
      : [];
    if (!documents.length && !expenseNotes.length) return [];

    // Two more batched reads and the whole report has its facts — no per-bill round-trips.
    const billIds = documents.map((d) => d._id);
    const invoiceNos = [...new Set(documents.map((d) => d.invoiceNo || d.billNo).filter(Boolean))];
    const [settlements, returns, noteAdj, noteSettlements] = await Promise.all([
      settlementsByBill(companyId, billIds),
      returnsByBill(companyId, isReceivable ? 'Sales' : 'Purchase', selectedPartyIds, invoiceNos),
      noteAdjustmentsByBill(companyId, billIds, { everyNote: allPurchase, before: filters.yearFrom && !Number.isNaN(Date.parse(String(filters.yearFrom).slice(0, 10))) ? new Date(String(filters.yearFrom).slice(0, 10)) : null }),
      expenseNotes.length ? settlementsByBill(companyId, expenseNotes.map((n) => n._id)) : {},
    ]);

    const byParty = new Map();
    for (const p of parties) byParty.set(String(p._id), { party: p, invoices: [], partyTotal: 0,
      totals: { billAmt: 0, paid: 0, goodsRtn: 0, addLess: 0 },
      aging: { bucket30: 0, bucket60: 0, bucket90: 0, bucket90Plus: 0 } });

    for (const doc of documents) {
      const pid = String(isReceivable ? doc.customerId : doc.supplierId);
      const bucket = byParty.get(pid);
      if (!bucket) continue;

      const total = round2(doc.netAmount || doc.totals?.total || doc.totalAmount || 0);
      const s = settlements[String(doc._id)] || { paid: 0, addLess: 0, lastPaidDate: null, voucherCount: 0 };
      const docNo = doc.invoiceNo || doc.billNo || '';
      const goodsRtn = returns[`${pid}::${docNo}`] || 0;

      // Balance = what was billed, less cash received, less non-cash adjustments,
      // less goods sent back. Every term is a stored figure, none of it inferred.
      // A bill carried in from last year (JSM T_OS_BILL) brings what was already received / returned on it
      // then (REC_AMT + RG_AMT) — JSM's balance takes it off: NET - REC_AMT - RG_AMT - this year's adjustments.
      const paid = round2(s.paid + Number(doc.openingPaid || 0));
      // non-cash: discount / TDS / RG ... on vouchers, plus GST notes adjusted against this bill
      const addLess = round2(s.addLess + Number(noteAdj[String(doc._id)] || 0));
      const outstanding = round2(total - paid - addLess - goodsRtn);

      // JSM's Pending is its PEND flag: a bill still open either way (an overpaid one too), unless JSM closed it
      // by hand (a last-year bill carries JSM's own PEND, T_OS_BILL)
      // (JSM's All-Purchase screen also leaves out a bill whose balance is nil: BALANCE <> 0)
      const pendingBill = (doc.jsmPend ? doc.jsmPend === 'P' : Math.abs(outstanding) > 0.01)
        && (!allPurchase || Math.abs(outstanding) > 0.01);
      if (status === 'Pending' && !pendingBill) continue;
      // Settled by any means — cash, adjustment or return.
      if (status === 'Paid' && pendingBill) continue;

      const settledSoFar = round2(paid + addLess + goodsRtn);
      if (onlyFullBill && settledSoFar > 0.01) continue;
      if (onlyPartReceived && (settledSoFar <= 0.01 || outstanding <= 0.01)) continue;
      if (onlyRgPending && round2(s.rg) <= 0.01) continue;
      // Closed outright by one voucher — nothing left open, no part-payment history.
      if (onlyDirectBillClose && !(outstanding <= 0.01 && s.voucherCount === 1)) continue;

      const ageInDays = Math.floor((asOnDate - new Date(doc.date)) / 86400000);
      if (dueDaysMin != null && ageInDays < Number(dueDaysMin)) continue;

      if (paidDateFrom || paidDateTo) {
        const paidOn = s.lastPaidDate ? new Date(s.lastPaidDate) : null;
        if (!paidOn) continue;
        if (paidDateFrom && paidOn < new Date(paidDateFrom)) continue;
        if (paidDateTo) {
          const end = new Date(paidDateTo);
          end.setHours(23, 59, 59, 999);
          if (paidOn > end) continue;
        }
      }

      bucket.partyTotal = round2(bucket.partyTotal + outstanding);
      bucket.totals.billAmt = round2(bucket.totals.billAmt + total);
      bucket.totals.paid = round2(bucket.totals.paid + paid);
      bucket.totals.addLess = round2(bucket.totals.addLess + addLess);
      bucket.totals.goodsRtn = round2(bucket.totals.goodsRtn + goodsRtn);

      if (ageInDays <= 30) bucket.aging.bucket30 = round2(bucket.aging.bucket30 + outstanding);
      else if (ageInDays <= 60) bucket.aging.bucket60 = round2(bucket.aging.bucket60 + outstanding);
      else if (ageInDays <= 90) bucket.aging.bucket90 = round2(bucket.aging.bucket90 + outstanding);
      else bucket.aging.bucket90Plus = round2(bucket.aging.bucket90Plus + outstanding);

      bucket.invoices.push({
        billId: doc._id,
        billType: isReceivable ? 'SalesInvoice' : 'PurchaseBill',
        // the number JSM shows: a purchase by the supplier's bill no., a last-year bill by its own JSM number
        // (All-Purchase prints a last-year bill's own number even when JSM left it blank)
        docNo: allPurchase && doc.osType ? (doc.jsmBillNo || '') : (doc.jsmBillNo || (!isReceivable && doc.supplierInvoiceNo) || docNo),
        date: doc.date,
        dueDate: doc.dueDate || (doc.creditDays ? new Date(new Date(doc.date).getTime() + doc.creditDays * 86400000) : null),
        creditDays: doc.creditDays || 0,
        total,
        paid,
        paidDate: s.lastPaidDate || null,
        firstPaidDate: s.firstPaidDate || null,
        paymentCount: s.voucherCount,
        goodsRtn,
        addLess,
        // the part of addLess that GST notes (JV GST) adjusted — JSM's sales Age view does not take it off
        noteAdjusted: round2(Number(noteAdj[String(doc._id)] || 0)),
        // of that, notes from an earlier year (a bill brought from an earlier year of the same company)
        noteAdjustedEarlier: round2(Number(noteAdj.earlier?.[String(doc._id)] || 0)),
        rg: round2(s.rg),
        outstanding,
        ageDays: ageInDays,
        // The bill's own running figure — shown so a drift between the report and the
        // document itself is visible rather than hidden.
        billPaidAmount: round2(doc.paidAmount || 0),
        broker: doc.brokerId || bucket.party?.brokerId || null,
        // last year's bill (JSM Q_TYPE 1), and one JSM closed by hand with a balance still on it (OPEN_CLOSE C)
        lastYear: Boolean(doc.osType),
        closedByHand: doc.jsmPend === 'C' && Math.abs(outstanding) > 0.01,
        lrNo: doc.lrNo || '',
        pcs: (doc.items || []).reduce((t, it) => t + Number(it.pcs || 0), 0),
        qty: round2((doc.items || []).reduce((t, it) => t + Number(it.mts || 0), 0)),
        station: doc.station || bucket.party?.station || bucket.party?.city || '',
        transport: doc.transport || bucket.party?.transport || '',
        haste: doc.haste || '',
        bookId: doc.bookId || '',
        remarks: doc.remarks || '',
      });
    }

    // All-Purchase: an expense GST journal's balance = NET_AMOUNT - TDS_AMT - what vouchers adjusted against it
    for (const n of expenseNotes) {
      const bucket = byParty.get(String(n.partyId));
      if (!bucket) continue;
      const total = round2(n.netAmount || 0);
      const tds = round2(n.tdsAmount || 0);
      const s = noteSettlements[String(n._id)] || { paid: 0, addLess: 0, lastPaidDate: null, voucherCount: 0 };
      const paid = round2(s.paid);
      const addLess = round2(s.addLess + tds);
      const outstanding = round2(total - paid - addLess);
      const pendingBill = Math.abs(outstanding) > 0.01;
      if (status === 'Pending' && !pendingBill) continue;
      if (status === 'Paid' && pendingBill) continue;
      const ageInDays = Math.floor((asOnDate - new Date(n.date)) / 86400000);
      if (dueDaysMin != null && ageInDays < Number(dueDaysMin)) continue;
      bucket.partyTotal = round2(bucket.partyTotal + outstanding);
      bucket.totals.billAmt = round2(bucket.totals.billAmt + total);
      bucket.totals.paid = round2(bucket.totals.paid + paid);
      bucket.totals.addLess = round2(bucket.totals.addLess + addLess);
      if (ageInDays <= 30) bucket.aging.bucket30 = round2(bucket.aging.bucket30 + outstanding);
      else if (ageInDays <= 60) bucket.aging.bucket60 = round2(bucket.aging.bucket60 + outstanding);
      else if (ageInDays <= 90) bucket.aging.bucket90 = round2(bucket.aging.bucket90 + outstanding);
      else bucket.aging.bucket90Plus = round2(bucket.aging.bucket90Plus + outstanding);
      bucket.invoices.push({
        billId: n._id, billType: 'Journal', docNo: n.billNo || '', date: n.date, dueDate: null, creditDays: 0,
        total, paid, paidDate: s.lastPaidDate || null, firstPaidDate: s.firstPaidDate || null, paymentCount: s.voucherCount,
        goodsRtn: 0, addLess, noteAdjusted: 0, rg: 0, outstanding, ageDays: ageInDays, billPaidAmount: paid,
        broker: null, station: bucket.party?.station || bucket.party?.city || '', transport: '', haste: '',
        bookId: n.jsmDrAccount || 'JV GST', remarks: n.narration || '',
      });
    }

    // "With Unadjust Entry" (JSM default ticked): money posted on account, not against a bill — JSM's
    // ACC_PAY='A' ledger rows (balance DR-CR) and last year's unadjusted receipts/payments (T_UNADJUST, -REC_AMT);
    // the creditor side shows them with the opposite sign, as JSM's purchase outstanding does.
    await addUnadjusted(byParty, { receivable: isReceivable });

    // Ledger balances for the whole company in ONE pass, then mapped by linked party —
    // never a statement call per party. Read-only: Outstanding never writes to the ledger.
    let ledgerByParty = null;
    if (withLedgerBalance) {
      const ledgerEngine = require('./ledgerEngineService');
      const balances = await ledgerEngine.computeBalances(companyId, { asOn });
      ledgerByParty = {};
      for (const b of balances) {
        if (!b.ledger?.linkedPartyId) continue;
        ledgerByParty[String(b.ledger.linkedPartyId)] = {
          ledgerBalance: b.balance,
          ledgerBalanceType: b.type,
        };
      }
    }

    const lines = [];
    for (const { party, invoices, partyTotal, totals, aging } of byParty.values()) {
      if (!invoices.length) continue;
      // a party with an unadjusted (on-account) line is listed as JSM does, even when it nets to nil / advance
      if (status === 'Pending' && Math.abs(partyTotal) <= 0.01 && !unadjParties.has(String(party._id)) && !allPurchase && !keepNilParties) continue;
      const led = ledgerByParty ? ledgerByParty[String(party._id)] : null;
      lines.push({
        ...(led ? {
          ledgerBalance: led.ledgerBalance,
          ledgerBalanceType: led.ledgerBalanceType,
          // Non-zero means bill-wise and ledger disagree — surfaced, never auto-corrected.
          ledgerDiff: round2(led.ledgerBalance - partyTotal),
        } : {}),
        partyId: party._id,
        partyName: party.name,
        phone: party.mobile || party.phone || party.whatsapp || '',
        email: party.email || '',
        address: party.address || '',
        city: party.city || party.station || '',
        state: party.state || '',
        msmeType: party.msmeType || 'None',
        gstin: party.gstin || '',
        mainGroupId: party.mainGroupId || '',
        brokerId: party.brokerId || '',
        salesMan: party.salesMan || '',
        areaName: party.areaName || '',
        headName: party.group || '',
        banks: party.banks || [],
        totalOutstanding: round2(partyTotal),
        // TOTAL-PARTY row of the reference report, summed from the listed bills only.
        partyTotals: totals,
        aging,
        invoices,
        bills: invoices,
      });
    }
    return lines.sort((a, b) => b.totalOutstanding - a.totalOutstanding);
  }

  /** Real, distinct dimension values for the Outstanding report's filter tabs — no fabricated data. */
  async getOutstandingFilterOptions(companyId, type = 'receivable') {
    const isReceivable = type === 'receivable';
    const isProcess = type === 'process' || type === 'mill';
    const isJobWork = type === 'jobwork';
    const isJob = isProcess || isJobWork;

    let partyTypes = isReceivable ? ['Customer', 'Both'] : ['Supplier', 'Both'];
    if (isProcess) partyTypes = ['Mill', 'Supplier', 'Both'];
    else if (isJobWork) partyTypes = ['JobWorker', 'Supplier', 'Both'];

    const DocModel = isReceivable ? Sales : Purchase;

    const companyGroupService = require('./companyGroupService');
    const masterCompanyId = await companyGroupService.masterId(companyId);
    // mill / job work: the parties that have challans, whatever their type
    // sales / purchase: usual party types PLUS anyone with a bill on this side (matches getOutstanding)
    const billField = isReceivable ? 'customerId' : 'supplierId';
    const partyScope = isJob
      ? { companyId: masterCompanyId, _id: { $in: await Job.distinct('workerId', { companyId, status: { $ne: 'Cancelled' } }) } }
      : {
          companyId: masterCompanyId,
          $or: [
            { type: { $in: partyTypes } },
            { _id: { $in: await DocModel.distinct(billField, { companyId, status: { $ne: 'cancelled' }, isDeleted: { $ne: true } }) } },
          ],
        };
    const [parties, brokers, stations, hastes, bookIds, states, mainGroups] = await Promise.all([
      Party.find(partyScope)
        .select('name address city state msmeType accd')
        .sort({ name: 1 })
        .lean(),
      Party.find({
        companyId: masterCompanyId,
        $or: [
          { type: { $in: ['Broker', 'Both'] } },
          { accountType: 'Broker' },
          { group: /broker/i },
        ],
      })
        .select('name')
        .sort({ name: 1 })
        .lean(),
      Party.distinct('city', { ...partyScope, city: { $nin: [null, ''] } }),
      isReceivable ? DocModel.distinct('haste', { companyId, haste: { $nin: [null, ''] } }) : [],
      isJob ? ['MILL', 'JOB'] : DocModel.distinct('bookId', { companyId, bookId: { $nin: [null, ''] } }),
      Party.distinct('state', { ...partyScope, state: { $nin: [null, ''] } }),
      Party.distinct('mainGroupId', { ...partyScope, mainGroupId: { $nin: [null, ''] } }),
    ]);

    return {
      parties: parties.map((p, idx) => ({ 
        _id: p._id, 
        name: p.name, 
        address: p.address || '', 
        city: p.city || '', 
        state: p.state || '', 
        accd: p.accd != null ? p.accd : (idx + 1) * 2 
      })),
      brokers: brokers.map((b) => ({ _id: b._id, name: b.name })),
      stations: stations.sort(),
      hastes: hastes.sort(),
      books: bookIds.sort(),
      states: states.sort(),
      mainGroups: mainGroups.sort(),
      msmeTypes: ['None', 'Micro', 'Small', 'Medium'],
    };
  }

  async getProfitLoss(companyId, startDate, endDate) {
    const dateQ = buildDateQuery(startDate, endDate);
    const [sales, purchases] = await Promise.all([
      Sales.find({ companyId, status: { $ne: 'cancelled' }, ...dateQ }).lean(),
      Purchase.find({ companyId, status: { $ne: 'cancelled' }, ...dateQ }).lean()
    ]);

    const revenue = sales.reduce((a, s) => a + (s.taxableAmount || 0), 0);
    const salesGst = sales.reduce((a, s) => a + (s.gstAmount || 0), 0);
    const salesNet = sales.reduce((a, s) => a + (s.netAmount || 0), 0);
    const cogs = purchases.reduce((a, p) => a + (p.taxableAmount || 0), 0);
    const purchaseGst = purchases.reduce((a, p) => a + (p.gstAmount || 0), 0);
    const purchaseNet = purchases.reduce((a, p) => a + (p.netAmount || 0), 0);

    return {
      period: { startDate, endDate },
      salesCount: sales.length,
      purchaseCount: purchases.length,
      revenue: parseFloat(revenue.toFixed(2)),
      salesGst: parseFloat(salesGst.toFixed(2)),
      salesNet: parseFloat(salesNet.toFixed(2)),
      cogs: parseFloat(cogs.toFixed(2)),
      purchaseGst: parseFloat(purchaseGst.toFixed(2)),
      purchaseNet: parseFloat(purchaseNet.toFixed(2)),
      grossProfit: parseFloat((revenue - cogs).toFixed(2)),
      netProfit: parseFloat((salesNet - purchaseNet).toFixed(2))
    };
  }

  async getDailyTransactions(companyId, startDate, endDate) {
    const AccountingEntry = require('../models/AccountingEntry');
    const dateQ = buildDateQuery(startDate, endDate);
    const [sales, purchases, vouchers, notes, returns, jobs, journals] = await Promise.all([
      Sales.find({ companyId, isDeleted: { $ne: true }, status: { $ne: 'cancelled' }, ...dateQ }).populate('customerId', 'name').lean(),
      Purchase.find({ companyId, isDeleted: { $ne: true }, status: { $ne: 'cancelled' }, ...dateQ }).populate('supplierId', 'name').lean(),
      PaymentVoucher.find({ companyId, isDeleted: { $ne: true }, status: 'Posted', ...dateQ }).lean(),
      DebitCreditNote.find({ companyId, isDeleted: { $ne: true }, ...dateQ }).lean(),
      ReturnInvoice.find({ companyId, isDeleted: { $ne: true }, status: { $ne: 'cancelled' }, ...dateQ }).populate('partyId', 'name').lean(),
      Job.find({ companyId, isDeleted: { $ne: true }, status: { $ne: 'Cancelled' }, jsmCarried: { $ne: true }, ...buildDateQuery(startDate, endDate, 'issueDate') }).populate('workerId', 'name').lean(),
      AccountingEntry.find({
        companyId,
        isDeleted: { $ne: true },
        status: 'Posted',
        voucherType: 'Journal',
        ...buildDateQuery(startDate, endDate, 'entryDate'),
      }).lean(),
    ]);

    const rows = [];
    sales.forEach((s) => rows.push({
      date: s.date,
      type: 'Sales',
      docNo: s.invoiceNo,
      party: s.customerId?.name || '—',
      debit: 0,
      credit: s.netAmount || 0,
      amount: s.netAmount || 0
    }));
    purchases.forEach((p) => rows.push({
      date: p.date,
      type: 'Purchase',
      docNo: p.invoiceNo,
      party: p.supplierId?.name || '—',
      debit: p.netAmount || 0,
      credit: 0,
      amount: p.netAmount || 0
    }));
    vouchers.forEach((v) => rows.push({
      date: v.date,
      type: v.voucherType || 'Voucher',
      docNo: v.voucherNo || v._id,
      party: v.partyName || '—',
      debit: v.voucherType === 'Payment' ? v.amount : 0,
      credit: v.voucherType === 'Receipt' ? v.amount : 0,
      amount: v.amount || 0
    }));
    notes.forEach((n) => {
      const amt = Number(n.taxableAmount ?? n.amount ?? 0);
      rows.push({
        date: n.date,
        type: n.noteType || 'Note',
        docNo: n.vNo || n.noteNo || n._id,
        party: n.jsmCrAccount || n.partyName || n.accountHeadName || '—',
        debit: 0,
        credit: amt,
        amount: amt
      });
    });
    returns.forEach((rt) => {
      const isSales = String(rt.returnType || '').toLowerCase() === 'sales';
      const amt = Number(rt.netAmount || 0);
      rows.push({
        date: rt.date,
        type: isSales ? 'Sales Return' : 'Purchase Return',
        docNo: rt.invoiceNo || rt._id,
        party: rt.partyId?.name || '—',
        debit: isSales ? amt : 0,
        credit: isSales ? 0 : amt,
        amount: amt
      });
    });
    jobs.forEach((j) => {
      const isJob = j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');
      rows.push({
        date: j.issueDate,
        type: isJob ? 'Job Issue' : 'Mill Issue',
        docNo: j.challanNo || j.jobCardNo || j._id,
        party: j.workerId?.name || '—',
        debit: 0,
        credit: 0,
        amount: 0 // a challan carries metres, not rupees
      });
    });
    journals.forEach((jv) => rows.push({
      date: jv.entryDate,
      type: 'Journal',
      docNo: jv.entryNo || jv._id,
      party: (jv.lines || []).map((l) => l.ledgerName).filter(Boolean).slice(0, 2).join(' / ') || 'Journal',
      debit: Number(jv.totalDebit || 0),
      credit: Number(jv.totalCredit || 0),
      amount: Number(jv.totalDebit || jv.totalCredit || 0)
    }));

    return rows.sort((a, b) => new Date(a.date) - new Date(b.date) || String(a.docNo || '').localeCompare(String(b.docNo || ''), undefined, { numeric: true }));
  }

  async getMasterSummary(companyId) {
    const [accounts, items, books] = await Promise.all([
      Party.find({ companyId }).select('name type group station mobile gstin').lean(),
      Item.find({ companyId }).select('itemName name group unit hsnCode salesRate purRate').lean(),
      Book.find({ companyId }).select('name module prefix isDefault').lean()
    ]);
    return {
      accounts: accounts.map((a) => ({
        name: a.name,
        type: a.type,
        group: a.group,
        city: a.station,
        mobile: a.mobile,
        gstin: a.gstin || ''
      })),
      items: items.map((i) => ({
        itemName: i.itemName || i.name,
        group: i.group,
        unit: i.unit,
        hsnCode: i.hsnCode,
        salesRate: i.salesRate || 0,
        purRate: i.purRate || i.purchaseRate || 0
      })),
      books: books.map((b) => ({
        name: b.name,
        module: b.module,
        prefix: b.prefix,
        isDefault: b.isDefault
      }))
    };
  }

  /** Item-wise roll-up from sales invoice lines */
  async getSalesItemWise(companyId, startDate, endDate) {
    const sales = await Sales.find({
      companyId,
      status: { $ne: 'cancelled' },
      ...buildDateQuery(startDate, endDate),
    })
      .populate('customerId', 'name')
      .populate('items.itemId', 'itemName name hsnCode group unit')
      .lean();

    const map = {};
    for (const s of sales) {
      for (const line of s.items || []) {
        const itemName = (
          line.itemId?.itemName ||
          line.itemId?.name ||
          line.desc ||
          'UNKNOWN'
        ).toUpperCase();
        if (!map[itemName]) {
          map[itemName] = {
            itemName,
            hsnCode: line.itemId?.hsnCode || '',
            group: line.itemId?.group || '',
            unit: line.unit || line.itemId?.unit || 'MTRS',
            bills: 0,
            pcs: 0,
            mts: 0,
            amount: 0,
            parties: new Set(),
          };
        }
        const row = map[itemName];
        row.bills += 1;
        row.pcs += Number(line.pcs) || 0;
        row.mts += Number(line.mts) || 0;
        row.amount += Number(line.amount) || 0;
        if (s.customerId?.name) row.parties.add(s.customerId.name);
      }
    }
    return Object.values(map)
      .map((r) => ({
        ...r,
        partyCount: r.parties.size,
        parties: undefined,
        amount: round2(r.amount),
        mts: round2(r.mts),
      }))
      .sort((a, b) => a.itemName.localeCompare(b.itemName));
  }

  async getPurchaseItemWise(companyId, startDate, endDate) {
    const purchases = await Purchase.find({
      companyId,
      status: { $ne: 'cancelled' },
      ...buildDateQuery(startDate, endDate),
    })
      .populate('supplierId', 'name')
      .populate('items.itemId', 'itemName name hsnCode group unit')
      .lean();

    const map = {};
    for (const p of purchases) {
      for (const line of p.items || []) {
        const itemName = (
          line.itemId?.itemName ||
          line.itemId?.name ||
          line.desc ||
          'UNKNOWN'
        ).toUpperCase();
        if (!map[itemName]) {
          map[itemName] = {
            itemName,
            hsnCode: line.itemId?.hsnCode || '',
            group: line.itemId?.group || '',
            unit: line.unit || line.itemId?.unit || 'MTRS',
            bills: 0,
            pcs: 0,
            mts: 0,
            amount: 0,
            parties: new Set(),
          };
        }
        const row = map[itemName];
        row.bills += 1;
        row.pcs += Number(line.pcs) || 0;
        row.mts += Number(line.mts) || 0;
        row.amount += Number(line.amount) || 0;
        if (p.supplierId?.name) row.parties.add(p.supplierId.name);
      }
    }
    return Object.values(map)
      .map((r) => ({
        ...r,
        partyCount: r.parties.size,
        parties: undefined,
        amount: round2(r.amount),
        mts: round2(r.mts),
      }))
      .sort((a, b) => a.itemName.localeCompare(b.itemName));
  }

  /** Haste / Transport register from sales bills */
  async getSalesHasteTransport(companyId, startDate, endDate) {
    const sales = await Sales.find({
      companyId,
      status: { $ne: 'cancelled' },
      ...buildDateQuery(startDate, endDate),
    })
      .populate('customerId', 'name station')
      .sort({ date: -1 })
      .lean();

    return sales.map((s) => ({
      _id: s._id,
      invoiceNo: s.invoiceNo,
      date: s.date,
      partyName: s.customerId?.name || '—',
      haste: s.haste || '',
      transport: s.transport || '',
      station: s.station || s.customerId?.station || '',
      lrNo: s.lrNo || '',
      lrDate: s.lrDate || null,
      baleNo: s.baleNo || '',
      freight: s.freight || 0,
      weight: s.weight || 0,
      netAmount: s.netAmount || 0,
    }));
  }

  async getOrderRegister(companyId, orderType, startDate, endDate) {
    const orders = await Order.find({
      companyId,
      orderType,
      ...buildDateQuery(startDate, endDate),
    })
      .populate('partyId', 'name gstin station')
      .populate('items.itemId', 'itemName name')
      .sort({ date: -1 })
      .lean();

    return orders.map((o) => {
      const qty = (o.items || []).reduce((a, i) => a + (Number(i.mts) || 0), 0);
      const amount = (o.items || []).reduce((a, i) => a + (Number(i.amount) || 0), 0);
      return {
        _id: o._id,
        orderNo: o.orderNo,
        date: o.date,
        expectedDate: o.expectedDate,
        partyName: o.partyId?.name || '—',
        gstin: o.partyId?.gstin || '',
        city: o.partyId?.station || '',
        transport: o.transport || '',
        status: o.status || o.packingStatus || 'Open',
        itemCount: (o.items || []).length,
        qty: round2(qty),
        amount: round2(amount),
        remarks: o.remarks || '',
      };
    });
  }

  async getDeliveryChallanRegister(companyId, startDate, endDate) {
    const rows = await DeliveryChallan.find({
      companyId,
      status: { $ne: 'Cancelled' },
      ...buildDateQuery(startDate, endDate),
    })
      .populate('customerId', 'name station')
      .sort({ date: -1 })
      .lean();

    return rows.map((c) => ({
      _id: c._id,
      challanNo: c.challanNo,
      date: c.date,
      partyName: c.customerId?.name || '—',
      station: c.station || c.customerId?.station || '',
      transport: c.transport || '',
      lrNo: c.lrNo || '',
      eway: c.eway || '',
      status: c.status,
      invoiceNo: c.invoiceNo || '',
      itemCount: (c.items || []).length,
      qty: round2((c.items || []).reduce((a, i) => a + (Number(i.mts) || 0), 0)),
      amount: round2((c.items || []).reduce((a, i) => a + (Number(i.amount) || 0), 0)),
    }));
  }

  async getReturnRegister(companyId, returnType, startDate, endDate) {
    const list = await ReturnInvoice.find({
      companyId,
      returnType,
      ...buildDateQuery(startDate, endDate),
    })
      .populate('partyId', 'name gstin station')
      .populate('items.itemId', 'itemName name')
      .sort({ date: -1 })
      .lean();

    return list.map((r) => ({
      _id: r._id,
      invoiceNo: r.invoiceNo,
      originalInvoiceNo: r.originalInvoiceNo || '',
      date: r.date,
      partyName: r.partyId?.name || '—',
      gstin: r.partyId?.gstin || '',
      city: r.city || r.partyId?.station || '',
      transport: r.transport || '',
      taxable: r.taxableAmount || 0,
      gstAmount: r.gstAmount || 0,
      netAmount: r.netAmount || 0,
      itemCount: (r.items || []).length,
      remarks: r.remarks || '',
    }));
  }

  /** Process = mill / job cards (send vs receipt views) */
  async getProcessReport(companyId, startDate, endDate, mode = 'all') {
    const jobs = await this.getJobWorkReport(companyId, startDate, endDate);
    if (mode === 'send') {
      return jobs.filter((j) => {
        const st = String(j.status || '').toLowerCase();
        return st === 'issued' || st === 'in-process' || st === 'in process' || !j.receiveDate;
      });
    }
    if (mode === 'receipt') {
      return jobs.filter((j) => {
        const st = String(j.status || '').toLowerCase();
        return st === 'received' || st === 'completed' || !!j.receiveDate;
      });
    }
    return jobs;
  }

  async getTdsRegister(companyId, startDate, endDate) {
    const dateQ = buildDateQuery(startDate, endDate);
    const [purchases, notes] = await Promise.all([
      Purchase.find({ companyId, status: { $ne: 'cancelled' }, tdsAmount: { $gt: 0 }, ...dateQ })
        .populate('supplierId', 'name gstin address city')
        .lean(),
      DebitCreditNote.find({ companyId, tdsAmount: { $gt: 0 }, ...dateQ })
        .populate('partyId', 'name gstin')
        .lean()
        .catch(() => []),
    ]);

    const rows = [];
    purchases.forEach((p) => {
      rows.push({
        _id: p._id,
        date: p.date,
        docType: 'Purchase',
        docNo: p.invoiceNo || p.billNo,
        partyName: p.supplierId?.name || '—',
        gstin: p.supplierId?.gstin || '',
        address: [p.supplierId?.address, p.supplierId?.city].filter(Boolean).join(', '),
        month: p.date ? new Date(p.date).toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '',
        taxable: p.taxableAmount || 0,
        tdsAmount: p.tdsAmount || 0,
        netAmount: p.netAmount || 0,
      });
    });
    (notes || []).forEach((n) => {
      rows.push({
        date: n.date,
        docType: n.noteType || 'Note',
        docNo: n.noteNo || n.invoiceNo || '',
        partyName: n.partyId?.name || '—',
        gstin: n.partyId?.gstin || '',
        address: '',
        month: n.date ? new Date(n.date).toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '',
        taxable: n.taxableAmount || n.netAmount || 0,
        tdsAmount: n.tdsAmount || 0,
        netAmount: n.finalAmount || n.netAmount || 0,
      });
    });
    return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  async getTcsRegister(companyId, startDate, endDate) {
    const sales = await Sales.find({
      companyId,
      status: { $ne: 'cancelled' },
      tcsAmount: { $gt: 0 },
      ...buildDateQuery(startDate, endDate),
    })
      .populate('customerId', 'name gstin')
      .lean();

    return sales
      .map((s) => ({
        _id: s._id,
        date: s.date,
        docType: 'Sales',
        docNo: s.invoiceNo,
        partyName: s.customerId?.name || '—',
        gstin: s.customerId?.gstin || '',
        month: s.date ? new Date(s.date).toLocaleString('en-IN', { month: 'short', year: 'numeric' }) : '',
        taxable: s.taxableAmount || 0,
        tcsAmount: s.tcsAmount || 0,
        netAmount: s.netAmount || 0,
      }))
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  /** Lightweight balance-sheet style snapshot from stock + outstanding */
  async getBalanceSheet(companyId, asOnDate) {
    const [stock, receivable, payable] = await Promise.all([
      this.getStockReport(companyId),
      this.getOutstanding(companyId, 'receivable', asOnDate),
      this.getOutstanding(companyId, 'payable', asOnDate),
    ]);
    const stockValue = stock.reduce((a, l) => a + (l.value || 0), 0);
    const recv = receivable.reduce((a, r) => a + (r.totalOutstanding || 0), 0);
    const pay = payable.reduce((a, r) => a + (r.totalOutstanding || 0), 0);
    const assets = round2(stockValue + recv);
    const liabilities = round2(pay);
    return {
      asOn: asOnDate,
      rows: [
        { side: 'Asset', particular: 'Closing Stock', amount: round2(stockValue) },
        { side: 'Asset', particular: 'Sundry Debtors (Receivable)', amount: round2(recv) },
        { side: 'Asset', particular: 'Total Assets', amount: assets, isTotal: true },
        { side: 'Liability', particular: 'Sundry Creditors (Payable)', amount: round2(pay) },
        { side: 'Liability', particular: 'Capital / Balancing Figure', amount: round2(assets - liabilities) },
        { side: 'Liability', particular: 'Total Liabilities', amount: assets, isTotal: true },
      ],
      totals: { assets, liabilities, stockValue, receivable: recv, payable: pay },
    };
  }

  async getReportBundle(companyId, startDate, endDate) {
    const [
      salesRegister,
      purchaseRegister,
      stockReport,
      stockByItem,
      jobWorkReport,
      outstandingReceivable,
      outstandingPayable,
      profitLoss,
      dailyTransactions,
      masterSummary,
      salesItemWise,
      purchaseItemWise,
      salesHaste,
      salesOrders,
      purchaseOrders,
      salesChallans,
      salesReturns,
      purchaseReturns,
      processSend,
      processReceipt,
      tdsRegister,
      tcsRegister,
      balanceSheet,
    ] = await Promise.all([
      this.getSalesRegister(companyId, startDate, endDate),
      this.getPurchaseRegister(companyId, startDate, endDate),
      this.getStockReport(companyId),
      this.getStockByItem(companyId),
      this.getJobWorkReport(companyId, startDate, endDate),
      this.getOutstanding(companyId, 'receivable', endDate),
      this.getOutstanding(companyId, 'payable', endDate),
      this.getProfitLoss(companyId, startDate, endDate),
      this.getDailyTransactions(companyId, startDate, endDate),
      this.getMasterSummary(companyId),
      this.getSalesItemWise(companyId, startDate, endDate),
      this.getPurchaseItemWise(companyId, startDate, endDate),
      this.getSalesHasteTransport(companyId, startDate, endDate),
      this.getOrderRegister(companyId, 'Sales', startDate, endDate),
      this.getOrderRegister(companyId, 'Purchase', startDate, endDate),
      this.getDeliveryChallanRegister(companyId, startDate, endDate),
      this.getReturnRegister(companyId, 'Sales', startDate, endDate),
      this.getReturnRegister(companyId, 'Purchase', startDate, endDate),
      this.getProcessReport(companyId, startDate, endDate, 'send'),
      this.getProcessReport(companyId, startDate, endDate, 'receipt'),
      this.getTdsRegister(companyId, startDate, endDate),
      this.getTcsRegister(companyId, startDate, endDate),
      this.getBalanceSheet(companyId, endDate),
    ]);

    const summary = {
      salesCount: salesRegister.length,
      salesTotal: salesRegister.reduce((a, r) => a + r.netAmount, 0),
      salesBalance: salesRegister.reduce((a, r) => a + r.balance, 0),
      purchaseCount: purchaseRegister.length,
      purchaseTotal: purchaseRegister.reduce((a, r) => a + r.netAmount, 0),
      purchaseBalance: purchaseRegister.reduce((a, r) => a + r.balance, 0),
      stockLots: stockReport.filter((l) => l.remainingMtrs > 0).length,
      stockMtrs: stockReport.reduce((a, l) => a + (l.remainingMtrs || 0), 0),
      stockPcs: stockReport.reduce((a, l) => a + (l.remainingPcs || 0), 0),
      stockValue: stockReport.reduce((a, l) => a + (l.value || 0), 0),
      jobIssued: jobWorkReport.filter((j) => j.status === 'Issued' || j.status === 'In-Process').length,
      jobReceived: jobWorkReport.filter((j) => j.status === 'Received').length,
      receivable: outstandingReceivable.reduce((a, r) => a + r.totalOutstanding, 0),
      payable: outstandingPayable.reduce((a, r) => a + r.totalOutstanding, 0),
      accountCount: masterSummary.accounts.length,
      itemCount: masterSummary.items.length,
      salesReturnCount: salesReturns.length,
      purchaseReturnCount: purchaseReturns.length,
    };

    Object.keys(summary).forEach((k) => {
      if (typeof summary[k] === 'number') summary[k] = parseFloat(summary[k].toFixed(2));
    });

    return {
      generatedAt: new Date().toISOString(),
      period: { startDate, endDate },
      summary,
      salesRegister,
      purchaseRegister,
      stockReport,
      stockByItem,
      jobWorkReport,
      outstandingReceivable,
      outstandingPayable,
      profitLoss,
      dailyTransactions,
      masterSummary,
      salesItemWise,
      purchaseItemWise,
      salesHaste,
      salesOrders,
      purchaseOrders,
      salesChallans,
      salesReturns,
      purchaseReturns,
      processSend,
      processReceipt,
      tdsRegister,
      tcsRegister,
      balanceSheet,
    };
  }
}

module.exports = new ReportService();
