'use strict';

/**
 * MERN mill receipts as bill rows of JSM's JSM_VW_PROCESS_RECEIPT_SUMMARY. MERN keeps one receipt total per
 * job, so each received job is one receipt bill. Read-only.
 */
const Job = require('../../../models/Job');
const Book = require('../../../models/Book');
require('../../../models/Party');
const { MONTHS, round, ofKind, processBook, billSerial } = require('../jcEngine');

async function loadMillReceiptSummaryRows(companyId, bookModule = 'millRec') {
  const [jobs, book] = await Promise.all([
    Job.find({ companyId, status: { $in: ['Received', 'Partial'] } })
      .populate('workerId', 'name msmeType gstin mobile')
      .lean(),
    Book.findOne({ companyId, module: bookModule }).sort({ createdAt: 1 }).lean(),
  ]);
  const kind = bookModule === 'jobRec' ? 'Job' : 'Mill';

  // Job Receipt and Mill Receipt are separate registers in JSM — each report shows only its own side.
  const mine = ofKind(jobs, kind);

  // JSM import: one row per mill / job work bill (I_MILL_GP / I_JOB_RECEIPT), as JSM lists them — a challan can
  // carry several bills and a bill several challans; pcs / qty come from the receipts booked on that bill.
  const recByBill = new Map();
  for (const j of mine) {
    if (!j.jsmBilled) continue;
    for (const r of j.receipts || []) {
      const k = `${String(j.workerId?._id || j.workerId)}|${r.billNo}`;
      const t = recByBill.get(k) || { pcs: 0, qty: 0, grey: 0, fold: 0 };
      t.pcs += Number(r.pcs || 0); t.qty = round(t.qty + Number(r.finishQty || 0)); t.grey = round(t.grey + Number(r.greyQty || 0)); t.fold = round(t.fold + Number(r.foldQty || 0));
      recByBill.set(k, t);
    }
  }
  const units = [];
  for (const j of mine) {
    if (!j.jsmBilled) { units.push({ j }); continue; }
    (j.processBills || []).forEach((b, i) => units.push({ j, b, i, rec: recByBill.get(`${String(j.workerId?._id || j.workerId)}|${b.billNo}`) || { pcs: 0, qty: 0, grey: 0 } }));
  }

  return units.map(({ j, b, i, rec }) => {
    const bookName = processBook(kind, b?.jsm?.bookName || j.bookName, book);
    if (b) {
      const date = b.billDate ? new Date(b.billDate) : null;
      const gross = round(Number(b.taxable || 0));
      const tds = round(Number(b.tdsAmount || 0));
      return {
        CO_ENT_NO: `${j._id}-${i}`, ENT_NO: `${j._id}-${i}`, BOOK: bookName, REGISTER: bookName,
        MILL: j.workerId?.name || '', PARTY: j.workerId?.name || '', MSME_TYPE: j.workerId?.msmeType || '', GSTIN_NO: j.workerId?.gstin || '', PARTY_MOBILE: j.workerId?.mobile || '',
        SRAL_NO: billSerial(b.jsm?.serialNo), NCBILL_NO: String(b.billNo || ''), A2_BILLNO: String(b.portalBillNo || ''), BILL_DATE: date, DATEWISE: date,
        MONTH: date ? MONTHS[date.getUTCMonth()] : '', MONTH_NO: date ? date.getUTCMonth() + 1 : null, YEAR_NO: date ? date.getUTCFullYear() : null,
        SGC: '1', TO_PCS: rec.pcs, TO_REC_QTY: rec.qty, TO_SND_QTY: rec.grey, TO_SND_KGS: 0, TO_REC_KGS: 0,
        SUB_TOT: b.subTot != null ? round(b.subTot) : gross, T_ADDLESS: b.subTot != null ? round(gross - b.subTot) : 0, TAXABLE_AMT: gross, TO_FOLD_QTY: rec.fold || 0,
        SGST_AMT: round(Number(b.sgst || 0)), CGST_AMT: round(Number(b.cgst || 0)), IGST_AMT: round(Number(b.igst || 0)),
        TDS_PER: b.jsm?.tdsPer != null ? round(Number(b.jsm.tdsPer)) : (gross ? round((tds / gross) * 100) : 0), TDS_AMT: tds, NET_TOT: round(Number(b.netAmount || 0)), FNL_AMT: round(Number(b.netAmount || 0) - tds),
      };
    }
    const date = j.receiveDate ? new Date(j.receiveDate) : (j.issueDate ? new Date(j.issueDate) : null);
    const qty = Number(j.receivedQty || 0);
    const gross = Number(j.processCharges || 0) || round(qty * Number(j.jobRate || 0));
    const gst = Number(j.processGstAmount || 0);
    const igst = /IGST/i.test(j.gstType || '') ? gst : 0;
    const half = igst ? 0 : round(gst / 2);
    const net = round(gross + gst + Number(j.roundOff || 0));
    // saved with its bill footer: processCharges is the taxable; the sub total, add/less and TDS come from the bill
    const bf = j.billFooter && Number(j.billFooter.taxable) > 0 ? j.billFooter : null;
    const subTot = bf ? round(gross * Number(bf.gross || 0) / Number(bf.taxable)) : gross;
    const tdsAmt = bf ? round(Number(j.receiveTdsAmount || 0)) : 0;
    return {
      CO_ENT_NO: String(j._id),
      ENT_NO: String(j._id),
      BOOK: bookName,
      REGISTER: bookName,
      MILL: j.workerId?.name || '',
      PARTY: j.workerId?.name || '',
      MSME_TYPE: j.workerId?.msmeType || '',
      GSTIN_NO: j.workerId?.gstin || '',
      PARTY_MOBILE: j.workerId?.mobile || '',
      SRAL_NO: billSerial(j.serialNo),
      NCBILL_NO: String(j.billGpNo || j.challanNo || ''),
      BILL_DATE: date,
      DATEWISE: date,
      MONTH: date ? MONTHS[date.getUTCMonth()] : '',
      MONTH_NO: date ? date.getUTCMonth() + 1 : null,
      YEAR_NO: date ? date.getUTCFullYear() : null,
      SGC: '1',
      TO_PCS: Number(j.receivedPcs || 0),
      TO_REC_QTY: qty,
      TO_SND_QTY: Number(j.issueQty || 0),
      TO_FOLD_QTY: 0,
      TO_SND_KGS: 0,
      TO_REC_KGS: 0,
      SUB_TOT: subTot,
      T_ADDLESS: round(gross - subTot),
      TAXABLE_AMT: gross,
      SGST_AMT: half,
      CGST_AMT: half,
      IGST_AMT: igst,
      TDS_PER: tdsAmt ? round(Number(bf.tdsPercent || j.receiveTdsPercent || 0)) : 0,
      TDS_AMT: tdsAmt,
      NET_TOT: net,
      FNL_AMT: round(net - tdsAmt),
    };
  });
}

module.exports = { loadMillReceiptSummaryRows };
