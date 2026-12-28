'use strict';

/**
 * MERN mill receipts as rows of JSM's JSM_VW_PROCESS_RECEIPT_DETAIL. MERN keeps one receipt total per job
 * (received pcs/qty, receive date, mill bill no., charges), so each received job is one receipt row.
 */
const Job = require('../../../models/Job');
const Book = require('../../../models/Book');
require('../../../models/Party');
require('../../../models/InventoryLot');
require('../../../models/Item');
const { MONTHS, round, ofKind, processBook, itemLabel, billSerial } = require('../jcEngine');

async function loadMillReceiptRows(companyId, bookModule = 'millRec') {
  const [jobs, book] = await Promise.all([
    Job.find({ companyId, status: { $in: ['Received', 'Partial'] } })
      .populate('workerId', 'name')
      .populate('outputItemId', 'name')
      .populate({ path: 'lotId', select: 'lotId itemId', populate: { path: 'itemId', select: 'name' } })
      .lean(),
    Book.findOne({ companyId, module: bookModule }).sort({ createdAt: 1 }).lean(),
  ]);
  const kind = bookModule === 'jobRec' ? 'Job' : 'Mill';

  // Job Receipt and Mill Receipt are separate registers in JSM — each report shows only its own side.
  const mine = ofKind(jobs, kind);

  return mine.map((j) => {
    const date = j.receiveDate ? new Date(j.receiveDate) : (j.issueDate ? new Date(j.issueDate) : null);
    const qty = Number(j.receivedQty || 0);
    const rate = Number(j.jobRate || 0);
    // a receipt saved with its bill footer keeps the taxable (after Add / Less) in processCharges: the line's
    // own amount is its share of the bill's gross
    const bf = j.billFooter && Number(j.billFooter.taxable) > 0 ? j.billFooter : null;
    const amount = bf ? round(Number(j.processCharges || 0) * Number(bf.gross || 0) / Number(bf.taxable))
      : (Number(j.processCharges || 0) || round(qty * rate));
    const bookName = processBook(kind, j.bookName, book);
    const grey = itemLabel(j.lotId?.itemId?.name);
    return {
      CO_ENT_NO: String(j._id),
      ENT_NO: String(j._id),
      BOOK: bookName,
      REGISTER: bookName,
      MILL: j.workerId?.name || '',
      GREYITEM: grey,
      PARTY: j.workerId?.name || '',
      BROKER: '',
      ITEM: grey,
      RECITEM: itemLabel(j.outputItemId?.name) || grey,
      SHORT_PCS: Math.max(0, Number(j.issuePcs || 0) - Number(j.receivedPcs || 0)),
      CONS_PCS: 0,
      PLAIN_PCS: Number(j.receivedPcs || 0),
      SHORT_QTY: round(Number(j.wastage || 0)),
      FINISHITEM: itemLabel(j.outputItemId?.name) || grey,
      SRAL_NO: billSerial(j.serialNo),
      NCBILL_NO: String(j.billGpNo || j.challanNo || ''),
      BILL_DATE: date,
      // The work bill raised against this challan, if one has been — JSM's JOB_BILL_ENTNO, which
      // its Challan Status screen tests against 0 to tell a billed challan from a pending one.
      NCCHLN_NO: String(j.challanNo || ''),
      CHLN_DATE: j.issueDate ? new Date(j.issueDate) : null,
      JOB_BILL_NO: String(j.processBillNo || ''),
      JOB_BILL_DATE: j.processBillDate ? new Date(j.processBillDate) : null,
      MONTH: date ? MONTHS[date.getUTCMonth()] : '',
      REC_PCS: Number(j.receivedPcs || 0),
      // What was sent to the mill, which the Item Wise Summary totals beside what came back.
      SND_QTY: round(Number(j.issueQty || 0)),
      REC_KGS: round(Number(j.receivedKgs || j.receivedGreyKgs || 0)),
      SND_PCS: Number(j.issuePcs || 0),
      REC_QTY: qty,
      IT_RATE: rate,
      IT_AMOUNT: amount,
      IT_DESC1: '',
      TDS_PER: 0,
      TDS_AMT: 0,
      FNL_AMT: round(amount + Number(j.processGstAmount || 0) + Number(j.roundOff || 0)),
      TYPE: 'R',
    };
  });
}

/**
 * Mill / Job receipts as GST bill rows (taxable, SGST/CGST/IGST, net, party GSTIN), for the GST screens
 * (GSTIN Process/JobWork, 3B Inward/Outward, GSTR-9, 2A/2B/4A matching). The rows above carry no tax
 * fields, so those screens showed GST and net as 0. Figures are the ones saved on the receipt.
 * `kind`: 'Mill' | 'Job' (also accepts the book modules 'millRec' / 'jobRec').
 */
async function loadReceiptGstRows(companyId, kind = 'Mill') {
  const { loadMillReceiptSummaryRows } = require('./millReceiptSummary');
  const rows = await loadMillReceiptSummaryRows(companyId, /job/i.test(String(kind)) ? 'jobRec' : 'millRec');
  return rows.map((r) => {
    const gst = Number(r.SGST_AMT || 0) + Number(r.CGST_AMT || 0) + Number(r.IGST_AMT || 0);
    return {
      ...r,
      TAX_RATE: r.TAXABLE_AMT ? round((gst / r.TAXABLE_AMT) * 100) : 0,
      GST_RATE: r.TAXABLE_AMT ? round((gst / r.TAXABLE_AMT) * 100) : 0,
      CHALLAN_NO: r.NCBILL_NO,
      REC_PCS: r.TO_PCS,
      REC_QTY: r.TO_REC_QTY,
    };
  });
}

const loadJobReceiptRows = (companyId) => loadReceiptGstRows(companyId, 'Job');

module.exports = { loadMillReceiptRows, loadReceiptGstRows, loadJobReceiptRows };

/**
 * JSM_VW_PROCESS_RECEIPT_DETAIL / JSM_VW_JOBWORK_RECEIPT_DETAIL: one row per receipt LINE, with the bill's header
 * figures (TO_*, SUB_TOT, TAXABLE, GST, NET_TOT, TDS, FNL_AMT = NET_TOT - TDS) repeated on each of its lines, as JSM's
 * views do. Challans the JSM import brought carry their lines; challans made here keep loadMillReceiptRows' one row.
 */
async function loadMillReceiptLineRows(companyId, bookModule = 'millRec') {
  const base = await loadMillReceiptRows(companyId, bookModule);
  const ids = base.map((r) => r.ENT_NO);
  const jobs = await Job.find({ _id: { $in: ids } }).select('jsmBilled receipts processBills workerId jobCardNo challanNo issueDate issuePcs issueQty lotId weaver')
    .populate({ path: 'lotId', select: 'itemId', populate: { path: 'itemId', select: 'name' } }).lean();
  const Item = require('../../../models/Item');
  const itemIds = [...new Set(jobs.flatMap((j) => (j.receipts || []).map((r) => String(r.itemId || ''))).filter(Boolean))];
  const itemName = new Map((await Item.find({ _id: { $in: itemIds } }).select('name').lean()).map((i) => [String(i._id), itemLabel(i.name)]));
  // the bill's header (it may sit on another challan of the same mill): worker | bill no -> processBills entry
  const allBilled = await Job.find({ companyId, jsmBilled: true, 'processBills.0': { $exists: true } }).select('workerId processBills').lean();
  const billOf = new Map();
  for (const j of allBilled) for (const b of j.processBills || []) billOf.set(`${j.workerId}|${b.billNo}`, b);
  const byId = new Map(jobs.map((j) => [String(j._id), j]));
  const out = [];
  for (const row of base) {
    const j = byId.get(String(row.ENT_NO));
    const lines = (j?.receipts || []).filter((r) => r.recQty != null);
    // JSM's PU_PARTY: the purchase party (weaver) the grey came from, as the issue challan names it
    if (!j || !j.jsmBilled || !lines.length) { out.push({ ...row, PU_PARTY: j?.weaver || '' }); continue; }
    lines.forEach((r, i) => {
      const b = billOf.get(`${j.workerId}|${r.billNo}`) || {};
      const date = r.date ? new Date(r.date) : row.BILL_DATE;
      const job = bookModule === 'jobRec';
      out.push({
        ...row,
        CO_ENT_NO: `${row.CO_ENT_NO}-${i}`, ENT_NO: `${row.ENT_NO}-${i}`, PU_PARTY: j.weaver || '',
        NCBILL_NO: String(r.billNo || ''), SRAL_NO: String(r.serialNo || ''), BILL_DATE: date,
        MONTH: date ? MONTHS[date.getUTCMonth()] : '',
        FINISHITEM: itemName.get(String(r.itemId)) ?? row.FINISHITEM,
        // JSM's job work RECITEM is the line's GP_CODE item alone: blank when the line names none
        RECITEM: job && r.gpCode === 0 ? '' : (itemName.get(String(r.itemId)) ?? row.RECITEM),
        ...(b.jsm?.bookName ? { BOOK: b.jsm.bookName, REGISTER: b.jsm.bookName } : {}),
        // line figures
        REC_PCS: Number((job ? r.gpPcs : r.itPcs) || 0), GP_PCS: Number(r.gpPcs || 0), SND_QTY: round(Number(r.sndQty || 0)), SND_PCS: Number(r.itPcs || 0),
        REC_QTY: round(Number(r.recQty || 0)), SH_TG: round(Number(r.shTg || 0)), SHORT_QTY: round(Number(r.shortOnly || 0)),
        FOLD_QTY: round(Number(r.foldQty || 0)), FINAL_QTY: round(Number(r.foldQty || 0) || Number(r.recQty || 0)), REC_KGS: round(Number(r.recKgs || 0)),
        PLAIN_PCS: Number(r.plainPcs || 0), PLAIN_QTY: round(Number(r.plainQty || 0)), SHORT_PCS: Number(r.shortPcs || 0),
        CONS_PCS: Number(r.consPcs || 0), CONS_QTY: round(Number(r.consQty || 0)),
        IT_RATE: Number(r.rate || 0), IT_AMOUNT: round(Number(r.amount || 0)),
        // JSM's own line keys, read by the cutting screens (I_MILL_IT.SR_NO / LOTNO / CUT_PEND)
        SR_NO: r.srNo ?? null, LOTNO: r.lotNo ?? '', _gpCode: r.gpCode, CUT_PEND: r.cutPend ?? null, _workerId: String(j.workerId || ''),
        // the bill's header, on every line (JSM's view joins it in)
        TAXABLE_AMT: round(Number(b.taxable || 0)), SGST_AMT: round(Number(b.sgst || 0)), CGST_AMT: round(Number(b.cgst || 0)), IGST_AMT: round(Number(b.igst || 0)),
        NET_TOT: round(Number(b.netAmount || 0)), TDS_AMT: round(Number(b.tdsAmount || 0)),
        TDS_PER: b.jsm?.tdsPer != null ? round(Number(b.jsm.tdsPer)) : (Number(b.taxable) ? round((Number(b.tdsAmount || 0) / Number(b.taxable)) * 100) : 0), FNL_AMT: round(Number(b.netAmount || 0) - Number(b.tdsAmount || 0)),
      });
    });
  }
  return out;
}

module.exports.loadMillReceiptLineRows = loadMillReceiptLineRows;
