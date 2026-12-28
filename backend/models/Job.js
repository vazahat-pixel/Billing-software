const mongoose = require('mongoose');

const JobSchema = new mongoose.Schema({
  jobCardNo: {
    type: String,
    required: true,
    index: true
  },
  lotId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'InventoryLot',
    required: true,
    index: true
  },
  workerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Party',
    required: true
  },
  processType: {
    type: String,
    required: true
  },
  processId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SubMaster',
    default: null,
  },
  outputItemId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Item',
    default: null,
  },
  parentJobId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Job',
    default: null,
  },
  chainTemplateId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ProcessChainTemplate',
    default: null,
  },
  productionType: {
    type: String,
    enum: ['Internal', 'External'],
    default: 'External',
  },
  currentStepIndex: { type: Number, default: 0, min: 0 },
  toleranceWastagePct: { type: Number, default: 3, min: 0 },
  processCharges: { type: Number, default: 0, min: 0 },
  processGstAmount: { type: Number, default: 0, min: 0 },
  // a mill / job work bill's own GST split, date and number (set by the JSM import; GSTR-3B ITC reads them)
  processCgst: { type: Number, default: 0 },
  processSgst: { type: Number, default: 0 },
  processIgst: { type: Number, default: 0 },
  processBillDate: { type: Date, default: null },
  processBillNo: { type: String, default: '' },
  roundOff: { type: Number, default: 0 },
  /** Bill-wise settlement of Job Work Charges via Payment voucher (mirrors Purchase.paidAmount). */
  chargesPaidAmount: { type: Number, default: 0, min: 0 },
  finishedLotId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'InventoryLot',
    default: null,
  },
  /** Configurable multi-step process chain (Sprint 2.4) */
  steps: [{
    sequence: { type: Number, required: true },
    processId: { type: mongoose.Schema.Types.ObjectId, ref: 'SubMaster', default: null },
    processName: { type: String, required: true },
    status: {
      type: String,
      enum: ['Pending', 'In-Process', 'QC-Pending', 'QC-Pass', 'Completed', 'Skipped'],
      default: 'Pending',
    },
    workerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Party', default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    issueQty: { type: Number, default: 0 },
    receivedQty: { type: Number, default: 0 },
    wastage: { type: Number, default: 0 },
    charges: { type: Number, default: 0 },
    qcPassed: { type: Boolean, default: null },
    qcNotes: { type: String, default: '' },
  }],
  issuePcs: {
    type: Number,
    default: 0
  },
  issueQty: {
    type: Number,
    required: true
  },
  /** Process-charge / textile challan extras (optional — UI form fields) */
  challanNo: { type: String, default: '' },
  weaver: { type: String, default: '' },
  purchaseBillNo: { type: String, default: '' },
  billGpNo: { type: String, default: '' },
  serialNo: { type: String, default: '', index: true },
  purchaseRate: { type: Number, default: 0, min: 0 },
  jobRate: { type: Number, default: 0, min: 0 },
  finish: { type: String, default: '' },
  gstPer: { type: Number, default: 0, min: 0 },
  gstType: { type: String, default: 'CGST+SGST' },
  remark: { type: String, default: '' },
  /** The book the challan was entered in (JSM TR_CODE's account, e.g. PROCESS CHARGE); the reports' BOOK column. */
  bookName: { type: String, trim: true, default: undefined },
  // Mill Issue header fields as in JSM I_Tran_Inv_Proc_Issue (the screen already sent transport /
  // lrNo / markaNo / hsnCode, but without schema fields they were dropped on save).
  broker: { type: String, trim: true, default: '' },
  issueKgs: { type: Number, default: 0, min: 0 },
  // Cut as typed on the Job Issue line (JSM keeps it as entered; it is not worked out from Qty / Pcs)
  issueCut: { type: Number },
  // invoice type of the receipt bill (TAX INVOICE (IN STATE) ...): set on receive, it was dropped before
  billType: { type: String, trim: true, default: undefined },
  // Job Receive bill footer as typed (Add / Less / Other Less with %, TDS, round off, remark, HSN ...),
  // so the receipt reopens as it was entered (JSM I_JOB_RECEIPT keeps these on the bill)
  billFooter: { type: mongoose.Schema.Types.Mixed, default: undefined },
  masterName: { type: String, trim: true, default: '' },
  transport: { type: String, trim: true, default: '' },
  lrNo: { type: String, trim: true, default: '' },
  markaNo: { type: String, trim: true, default: '' },
  hsnCode: { type: String, trim: true, default: '' },
  receivedPcs: {
    type: Number,
    default: 0
  },
  receivedQty: {
    type: Number,
    default: 0
  },
  wastage: {
    type: Number,
    default: 0
  },
  /**
   * Grey returned against this challan (JSM Mill Receipt Grey.Mts / G.Pcs). As in JSM, the
   * challan balance and wastage are counted in grey; receivedQty / receivedPcs stay the finished
   * output that goes into stock. null = receipts saved before grey was recorded separately —
   * then grey is taken as equal to finish, exactly as those receipts were calculated.
   */
  receivedGreyQty: { type: Number, default: null },
  receivedGreyPcs: { type: Number, default: null },
  receivedFinalQty: { type: Number, default: 0 }, // Final.Mts (after fold)
  receivedGreyKgs: { type: Number, default: 0 }, // Gry.Kgs
  receivedKgs: { type: Number, default: 0 }, // Rec.Kgs
  // Job amount basis (JSM P/Q/K): Q finish mts, P pcs, K rec kgs, G grey kgs, F final mts.
  // '' on older receipts (screen then reproduces their old amount).
  jobUnit: { type: String, default: '' },
  perKgs: { type: Number, default: 0 },
  receiveDesc1: { type: String, trim: true, default: '' },
  receiveDesc2: { type: String, trim: true, default: '' },
  /** TDS deducted on this receipt's bill (JSM T_TDS_BOOK): base, %, amount. Held on the bill's first line; the TDS reports read it. */
  receiveTdsBase: { type: Number, default: 0 },
  receiveTdsPercent: { type: Number, default: 0 },
  receiveTdsAmount: { type: Number, default: 0 },
  /** JSM challan lot number (free text) and 'LAST' for a challan carried in from an earlier year. */
  lotNo: { type: String, trim: true, default: '' },
  lastYear: { type: String, trim: true, default: '' },
  /** 'Mill' (Mill Issue) or 'Job' (Job Issue). '' on challans saved before it was kept: counted as mill. */
  workKind: { type: String, enum: ['', 'Mill', 'Job'], default: '' },
  /**
   * Each receipt against this challan as JSM lists it in Process Stock (date, mill bill, grey / finish qty, pcs).
   * Filled by the JSM import; challans without it show their received totals as one line.
   */
  receipts: [{
    _id: false,
    date: Date,
    billNo: { type: String, default: '' },
    serialNo: { type: String, default: '' },
    greyQty: { type: Number, default: 0 },
    finishQty: { type: Number, default: 0 },
    pcs: { type: Number, default: 0 },
    kgs: { type: Number, default: 0 },
    shortQty: { type: Number, default: 0 },
    rate: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
    // JSM import (JSM_VW_STOCK_DETAIL): the received item and every quantity JSM's stock reports read
    itemId: { type: mongoose.Schema.Types.ObjectId, ref: 'Item' },
    itemCode: Number, gpCode: Number, recQty: Number, foldQty: Number, sndQty: Number, shortOnly: Number,
    plainQty: Number, plainPcs: Number, shortPcs: Number, gpPcs: Number, itPcs: Number, recKgs: Number, gpTp: Number, consQty: Number, consPcs: Number, shTg: Number,
    sgc: String, lineSgc: String, procType: String, bookAbwml: String,
  }],
  /** JSM import: the challan book's ABWML_TYPE (N / X = left out of stock reports) and the issued item's JSM code. */
  bookAbwml: { type: String },
  jsmIssueItemCode: { type: Number },
  /** JSM import: an earlier-year challan the import added for its receipts (JSM stock leaves those receipts out). */
  jsmCarried: { type: Boolean },
  /** Excel migration: such a challan, whose receipts do count in stock. */
  xlCarried: { type: Boolean },
  /** JSM import: the challan row's own stored figures (I_MILL_CH / I_JOB_ISSUE REC_ / BAL_ / PU_AMOUNT) its issue registers print. */
  jsmChallan: { recQty: Number, recPcs: Number, puAmount: Number, balQty: Number, balPcs: Number, recKgs: Number, balKgs: Number },
  /**
   * JSM mill / job work bills this challan carries (set by the JSM import on the bill's first challan). The
   * process / job work outstanding lists one row per bill as JSM does: NET_TOT - TDS_AMT - payments - notes.
   * jsmBilled marks every imported challan that was received against a bill, so a challan whose bill sits on
   * another challan is not listed a second time.
   */
  jsmBilled: { type: Boolean, default: undefined },
  processBills: [{
    _id: false,
    billNo: { type: String, default: '' },
    /** the mill's bill number as filed on the GST portal (JSM A2_BILLNO), when it differs */
    portalBillNo: { type: String, default: '' },
    billDate: Date,
    netAmount: { type: Number, default: 0 },
    tdsAmount: { type: Number, default: 0 },
    paidAmount: { type: Number, default: 0 },
    // the bill's own taxable value and GST (GSTR-3B ITC takes each bill in its own month)
    taxable: { type: Number, default: 0 },
    subTot: { type: Number },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    /** JSM import: the bill header as JSM stored it (serial, Add / Less %, TDS %, round off, remarks) — display only. */
    jsm: { type: mongoose.Schema.Types.Mixed, default: undefined },
  }],
  status: {
    type: String,
    /**
     * 'Partial' — some, but not all, of issueQty/issuePcs has come back across one or
     * more receive events; the job stays open for further receives until the full
     * issued quantity is banked, at which point it becomes 'Received'.
     */
    enum: ['Issued', 'In-Process', 'Received', 'Partial', 'Cancelled'],
    default: 'Issued'
  },
  issueDate: {
    type: Date,
    default: Date.now
  },
  receiveDate: Date,
  receiveReversalEntryId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'AccountingEntry',
    default: null,
  },
  receiveReversedAt: {
    type: Date,
    default: null,
  },
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Company',
    required: true,
    index: true
  },
  /**
   * Hybrid sync idempotency key — set by the desktop client before creating offline.
   * Central side uses this to guarantee exactly-once processing via ProcessedOperation.
   * Mirrors Sales.operationId and Purchase.operationId. Additive — null for pre-hybrid records.
   */
  operationId: {
    type: String,
    default: null,
    index: true,
    sparse: true,
  },
  lastReceiveOperationId: {
    type: String,
    default: null,
    index: true,
    sparse: true,
  },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

JobSchema.index({ jobCardNo: 1, companyId: 1 }, { unique: true });
JobSchema.index({ companyId: 1, status: 1, issueDate: -1 });

/** Grey returned so far (falls back to finish for receipts saved before grey was recorded). */
JobSchema.virtual('greyReceivedQty').get(function greyReceivedQty() {
  return Number(this.receivedGreyQty ?? this.receivedQty ?? 0);
});

/** What's left to receive against this job, in grey as in JSM — the Receive screen pre-fills from this. */
JobSchema.virtual('pendingQty').get(function pendingQty() {
  const back = Number(this.receivedGreyQty ?? this.receivedQty ?? 0);
  return Math.max(0, Number((Number(this.issueQty || 0) - back).toFixed(4)));
});
JobSchema.virtual('pendingPcs').get(function pendingPcs() {
  const back = Number(this.receivedGreyPcs ?? this.receivedPcs ?? 0);
  return Math.max(0, Number(this.issuePcs || 0) - back);
});

const { enterpriseIntegrityPlugin } = require('./mixins/enterpriseMetaSchema');
JobSchema.plugin(enterpriseIntegrityPlugin);

module.exports = mongoose.model('Job', JobSchema);
