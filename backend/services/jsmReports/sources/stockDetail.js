'use strict';

/**
 * MERN books as rows of JSM's JSM_VW_STOCK_DETAIL — the one view every JSM stock report (Grey / Finish At Shop,
 * Finish Stock, Stock Mts, Stock Ledger, Item Stock ...) sums. One row per stock movement, with JSM's BK_TYPE:
 *
 *   OPENING / GRY_OPENING / MILL_OPENING   the item master's three openings (finish OP_, grey G_OP_, at mill M_OP_)
 *   GRY_PU / FNS_PU, GRY_PU_RTN / FNS_PU_RTN, GRY_SL / FNS_SL, GRY_SL_RTN / FNS_SL_RTN
 *                                          bill lines, grey or finish by the line's SGC (F = finish)
 *   ML_ISS / ML_RF_ISS                     mill issue challans (RE_FINISH R = re-finish)
 *   ML_REC / ML_RF_REC, ML_REC_SHRT        mill receipt lines (received item, REC / FOLD qty) and their short
 *   FNS_ML_RTN / GRY_ML_RTN                goods taken back from the mill (bill SGC 2)
 *   JOB_ISS / JOB_REC / JOB_REC1           job work issue, receipt and its plain part
 *
 * with JSM's own conditions: books whose ABWML_TYPE is N (job issue: N or X) are out, last-year challans are out
 * of the issues, a grey purchase counts when its SRAL_NO is 1 or more, a sales return when its SRAL_NOSR is 0.
 * Documents the JSM import brought carry the JSM fields these need (line sgc / itQty / kgs, bookAbwml, the receipt
 * quantities); documents made here fall back to what MERN keeps (grey / finish by the item's category).
 * Stock journals (I_STK_JV_*) and cut details are not kept in MERN, so STK_JV / STK_JV_ADD rows never appear.
 */
const { itemLabel } = require('../jcEngine');
const Item = require('../../../models/Item');
const Sales = require('../../../models/Sales');
const Purchase = require('../../../models/Purchase');
const ReturnInvoice = require('../../../models/ReturnInvoice');
const Job = require('../../../models/Job');
const InventoryLot = require('../../../models/InventoryLot');

const n = (v) => Number(v) || 0;
/** Several JSM years imported: the items' JSM opening stands at the last year's start (jsmOpening.asOf); null otherwise. */
const openingAsOf = (items) => {
  const t = Math.max(0, ...items.map((i) => (i.jsmOpening && i.jsmOpening.asOf ? +new Date(i.jsmOpening.asOf) : 0)));
  return t ? new Date(t) : null;
};
/** Rows dated before that opening are already inside it (undated rows are the openings themselves). */
const sinceOpening = (rows, asOf, field) => (asOf ? rows.filter((r) => !r[field] || new Date(r[field]) >= asOf) : rows);
const live = { isDeleted: { $ne: true } };

async function loadStockDetailRows(companyId) {
  const [items, sales, purchases, returns, jobs, cuts] = await Promise.all([
    Item.find({ companyId, ...live }).select('name category categoryLabel group openingQty openingPcs jsmOpening purchaseRate').lean(),
    Sales.find({ companyId, ...live, status: { $ne: 'cancelled' } }).select('date invoiceNo customerId bookAbwml items').lean(),
    Purchase.find({ companyId, ...live, status: { $ne: 'cancelled' }, osType: { $in: [null, ''] } }).select('date supplierInvoiceNo invoiceNo supplierId bookAbwml jsmSralNo items type').lean(),
    ReturnInvoice.find({ companyId, ...live }).select('date invoiceNo partyId returnType bookAbwml jsmSralNoSr items').lean(),
    Job.find({ companyId, status: { $ne: 'Cancelled' } }).select('workKind processType issueDate issueQty issuePcs issueKgs challanNo jobCardNo workerId lotId finish lastYear bookAbwml jsmCarried xlCarried jsmIssueItemCode receipts purchaseRate')
      .populate({ path: 'lotId', select: 'itemId' }).lean(),
    InventoryLot.find({ companyId, source: 'cutting', isDeleted: { $ne: true } }).select('itemId totalPcs totalMtrs createdAt jsmCut lotId').lean(),
  ]);
  const itemById = new Map(items.map((i) => [String(i._id), i]));
  const itemByCode = new Map(items.filter((i) => i.jsmOpening && i.jsmOpening.itemCode != null).map((i) => [n(i.jsmOpening.itemCode), i]));
  const isGreyItem = (i) => /^gr[ae]y$/i.test(String(i?.category || ''));
  const rows = [];
  const push = (bk, it, o) => {
    if (!it) return;
    rows.push({
      BK_TYPE: bk, ITEM_ID: String(it._id), ITEM_NAME: itemLabel(it.name), GRIT_NAME: it.categoryLabel || it.category || '',
      BILLDATE: o.date || null, NCBILLNO: o.no || '', ACCODE: o.party ? String(o.party) : '',
      IT_PCS: n(o.pcs), IT_QTY: n(o.qty), IT_QTY1: n(o.qty1 ?? o.qty), IT_QTY_E1: n(o.e1), IT_QTY_E2: n(o.e2), IT_PCS_E1: n(o.pcsE1),
      IT_KGS: n(o.kgs), IT_RATE: n(o.rate), IT_AMOUNT: n(o.amount), SGC: o.sgc || '',
    });
  };

  // ---- openings: the item master's three
  for (const it of items) {
    const j = it.jsmOpening;
    if (j && (j.qty != null || j.greyQty != null || j.millQty != null)) {
      push('OPENING', it, { qty: j.qty, pcs: j.pcs, kgs: j.kgs, rate: it.purchaseRate });
      push('GRY_OPENING', it, { qty: j.greyQty, pcs: j.greyPcs, kgs: j.greyKgs, rate: it.purchaseRate });
      push('MILL_OPENING', it, { qty: j.millQty, pcs: j.millPcs, kgs: j.millKgs, rate: it.purchaseRate });
    } else {
      push(isGreyItem(it) ? 'GRY_OPENING' : 'OPENING', it, { qty: it.openingQty, pcs: it.openingPcs, rate: it.purchaseRate });
    }
  }

  // ---- bill lines: grey or finish by the line's SGC
  const lineSgc = (l, it) => (l.sgc != null && l.sgc !== '' ? String(l.sgc).toUpperCase() : (isGreyItem(it) ? 'R' : 'F'));
  const lineRow = (l, it) => ({
    pcs: l.pcs, qty: l.itQty != null ? l.itQty : l.mts, qty1: l.mts, kgs: l.kgs, rate: l.rate, amount: l.amount,
  });
  const stockBook = (d) => String(d.bookAbwml || '').toUpperCase() !== 'N';
  for (const d of purchases) {
    for (const l of d.items || []) {
      const it = itemById.get(String(l.itemId)); const sgc = lineSgc(l, it);
      if (!stockBook(d)) continue;
      if (sgc === 'F') push('FNS_PU', it, { ...lineRow(l, it), date: d.date, no: d.supplierInvoiceNo || d.invoiceNo, party: d.supplierId, sgc });
      else if (d.jsmSralNo == null || d.jsmSralNo >= 1) push('GRY_PU', it, { ...lineRow(l, it), date: d.date, no: d.supplierInvoiceNo || d.invoiceNo, party: d.supplierId, sgc });
    }
  }
  for (const d of sales) {
    for (const l of d.items || []) {
      const it = itemById.get(String(l.itemId)); const sgc = lineSgc(l, it);
      // JSM: a grey sale counts whatever its book; a finish sale only in a stock book
      if (sgc === 'F') { if (stockBook(d)) push('FNS_SL', it, { ...lineRow(l, it), date: d.date, no: d.invoiceNo, party: d.customerId, sgc }); }
      else push('GRY_SL', it, { ...lineRow(l, it), date: d.date, no: d.invoiceNo, party: d.customerId, sgc });
    }
  }
  for (const d of returns) {
    const sale = String(d.returnType || '').toLowerCase() === 'sales';
    for (const l of d.items || []) {
      const it = itemById.get(String(l.itemId)); const sgc = lineSgc(l, it);
      const o = { ...lineRow(l, it), date: d.date, no: d.invoiceNo, party: d.partyId, sgc };
      if (sale) {
        if (n(d.jsmSralNoSr) !== 0) continue;
        if (sgc === 'F') { if (stockBook(d)) push('FNS_SL_RTN', it, o); } else push('GRY_SL_RTN', it, o);
      } else if (stockBook(d)) push(sgc === 'F' ? 'FNS_PU_RTN' : 'GRY_PU_RTN', it, o);
    }
  }

  // ---- mill and job work challans and their receipts
  for (const j of jobs) {
    const job = j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');
    const issueItem = (j.jsmIssueItemCode != null && itemByCode.get(n(j.jsmIssueItemCode))) || itemById.get(String(j.lotId?.itemId || ''));
    const book = String(j.bookAbwml || '').toUpperCase();
    const lastYear = String(j.lastYear || '').toUpperCase() === 'LAST';
    const refinish = String(j.finish || '').toUpperCase() === 'R';
    const issue = { qty: j.issueQty, pcs: j.issuePcs, kgs: j.issueKgs, date: j.issueDate, no: j.challanNo || j.jobCardNo, party: j.workerId, rate: j.purchaseRate };
    if (job) {
      if (!lastYear && book !== 'N' && book !== 'X') push('JOB_ISS', issueItem, issue);
    } else if (!lastYear && book !== 'N') push(refinish ? 'ML_RF_ISS' : 'ML_ISS', issueItem, { ...issue, sgc: 'F' });

    for (const r of j.receipts || []) {
      const jsm = r.recQty != null; // receipt brought by the JSM import
      const rBook = String(r.bookAbwml || '').toUpperCase();
      const recItem = (r.itemId && itemById.get(String(r.itemId))) || issueItem;
      const lineItem = (jsm && r.itemCode && itemByCode.get(n(r.itemCode))) || issueItem;
      const base = { date: r.date, no: r.billNo, party: j.workerId, rate: r.rate, amount: r.amount };
      if (job) {
        if (rBook === 'N') continue;
        const gpItem = jsm ? itemByCode.get(n(r.gpCode)) : recItem; // JSM: GP_CODE as it is (0 = its blank item)
        push('JOB_REC', gpItem, { ...base, qty: jsm ? r.recQty : r.finishQty, pcs: jsm ? r.gpPcs : r.pcs });
        if (jsm) push('JOB_REC1', lineItem, { ...base, qty: r.plainQty, pcs: r.plainPcs, pcsE1: r.shortPcs });
        continue;
      }
      if (String(r.sgc || '') === '2') {
        if (String(r.procType || '').toUpperCase() !== 'LOST') push('FNS_ML_RTN', recItem, { ...base, qty: r.recQty, pcs: r.itPcs, kgs: r.recKgs, sgc: '2' });
        push('GRY_ML_RTN', recItem, { ...base, qty: r.sndQty, pcs: r.itPcs, sgc: '2' });
        continue;
      }
      // JSM joins the receipt to its challan of the same year: receipts of an earlier-year challan the import added are out
      // (an Excel migration has no such quirk to follow: the goods came back, so they are stock)
      if ((j.jsmCarried && !j.xlCarried) || rBook === 'N') continue;
      push(refinish ? 'ML_RF_REC' : 'ML_REC', recItem, jsm
        ? { ...base, qty: r.recQty, qty1: r.foldQty, e1: r.shortOnly, e2: r.sndQty, pcs: r.gpPcs, kgs: r.recKgs }
        : { ...base, qty: r.finishQty, qty1: 0, e1: r.shortQty, e2: r.greyQty, pcs: r.pcs, kgs: r.kgs });
      push('ML_REC_SHRT', lineItem, { ...base, qty: jsm ? r.shortOnly : r.shortQty, pcs: 0 });
    }
  }
  // cutting (I_CUT_DETAIL): JSM's view counts the pieces cut as mill receipts
  for (const c of cuts) {
    push('ML_REC', itemById.get(String(c.itemId)), { qty: c.totalMtrs, qty1: c.totalMtrs, pcs: c.totalPcs, date: c.createdAt, no: c.jsmCut?.billNo || c.lotId, party: c.jsmCut?.partyId });
  }
  return sinceOpening(rows, openingAsOf(items), 'BILLDATE');
}

module.exports = { loadStockDetailRows };

/**
 * JSM_VW_STOCK_DETAIL_FINISH: a stock-detail row spread over the finish-stock columns for one unit (QTY / PCS / KGS).
 * Fold-able rows (mill receipts, finish bills) take IT_QTY1 when it is filled, as JSM's view does.
 */
const FINISH_BK = {
  OPENING: 'OP', ML_RF_ISS: 'ML_RF', ML_REC: 'ML_REC', ML_RF_REC: 'ML_RECRF', FNS_PU: 'FNS_PU', FNS_SL: 'FNS_SL',
  FNS_SL_RTN: 'FNS_SLR', FNS_PU_RTN: 'FNS_PUR', JOB_ISS: 'JB_ISS', JOB_REC: 'JB_REC', JOB_REC1: 'JB_RPLN', STK_JV: 'STK_JV', STK_JV_ADD: 'STK_JV_AD',
};
const FOLDED = new Set(['ML_REC', 'ML_RF_REC', 'FNS_PU', 'FNS_SL', 'FNS_SL_RTN', 'FNS_PU_RTN']);
function finishColumns(r, unit) {
  const col = FINISH_BK[r.BK_TYPE];
  if (!col) return null;
  const out = {};
  if (unit === 'PCS') out[col] = r.IT_PCS;
  else if (unit === 'KGS') out[col] = r.IT_KGS;
  else out[col] = FOLDED.has(r.BK_TYPE) && r.IT_QTY1 !== 0 ? r.IT_QTY1 : r.IT_QTY;
  if (r.BK_TYPE === 'JOB_REC1') out.JB_RSHRT = unit === 'PCS' ? r.IT_PCS_E1 : (unit === 'KGS' ? r.IT_KGS : r.IT_QTY_E1);
  return out;
}
/** JSM's closing for each unit (the PCS one adds re-finish issues and leaves re-finish receipts and job short out). */
function finishClosing(g, unit) {
  const v = (f) => Number(g[f] || 0);
  if (unit === 'PCS') return v('OP') + v('ML_REC') + v('FNS_PU') - v('FNS_SL') + v('FNS_SLR') - v('FNS_PUR') + v('ML_RF') - v('JB_ISS') + v('JB_REC') + v('JB_RPLN') - v('STK_JV') + v('STK_JV_AD');
  return v('OP') + v('ML_REC') + v('ML_RECRF') + v('FNS_PU') - v('FNS_SL') + v('FNS_SLR') - v('FNS_PUR') - v('ML_RF') - v('JB_ISS') + v('JB_REC') - v('JB_RSHRT') + v('JB_RPLN') - v('STK_JV') + v('STK_JV_AD');
}
const FINISH_COLS = ['OP', 'ML_RF', 'ML_REC', 'ML_RECRF', 'FNS_PU', 'FNS_SL', 'FNS_SLR', 'FNS_PUR', 'JB_ISS', 'JB_REC', 'JB_RSHRT', 'JB_RPLN', 'STK_JV', 'STK_JV_AD'];

module.exports.finishColumns = finishColumns;
module.exports.finishClosing = finishClosing;
module.exports.FINISH_COLS = FINISH_COLS;

/**
 * JSM Grey At Shop (Rpt_Stk_Grey_At_Shop, view TMP_VW_GREY_STK) — not the stock view: opening = the item's grey
 * opening (G_OP_), PURCHASE / GREY_SL = lines of grey books (book ROW_FINISH R), MILL_SEND = mill challans not
 * re-finish, MILL_GR_RTN = mill bill lines with SGC 2, PU_RTN_GRY = every purchase return line. Qty or Pcs.
 */
async function loadGreyShopRows(companyId, pcs) {
  const [items, sales, purchases, returns, jobs] = await Promise.all([
    Item.find({ companyId, ...live }).select('name category categoryLabel openingQty openingPcs jsmOpening').lean(),
    Sales.find({ companyId, ...live, status: { $ne: 'cancelled' } }).select('date bookRowFinish items').lean(),
    Purchase.find({ companyId, ...live, status: { $ne: 'cancelled' }, osType: { $in: [null, ''] } }).select('date bookRowFinish items').lean(),
    ReturnInvoice.find({ companyId, ...live, returnType: 'Purchase' }).select('date items').lean(),
    Job.find({ companyId, status: { $ne: 'Cancelled' } }).select('workKind processType issueDate issueQty issuePcs lotId finish jsmCarried jsmIssueItemCode receipts')
      .populate({ path: 'lotId', select: 'itemId' }).lean(),
  ]);
  const itemById = new Map(items.map((i) => [String(i._id), i]));
  const itemByCode = new Map(items.filter((i) => i.jsmOpening && i.jsmOpening.itemCode != null).map((i) => [n(i.jsmOpening.itemCode), i]));
  const isGreyItem = (i) => /^gr[ae]y$/i.test(String(i?.category || ''));
  const rows = [];
  const push = (it, field, value, date, master = false) => {
    if (!it) return;
    rows.push({ ITEM_NAME: itemLabel(it.name), GRIT_NAME: it.categoryLabel || it.category || '', BILL_DATE: date || null, [field]: n(value), ...(master ? { __master: true } : {}) });
  };
  for (const it of items) {
    const j = it.jsmOpening;
    const op = j && j.greyQty != null ? (pcs ? j.greyPcs : j.greyQty) : (isGreyItem(it) ? (pcs ? it.openingPcs : it.openingQty) : 0);
    if (n(op)) push(it, 'OP_STOCK', op, null, true);
  }
  const greyBook = (d, it) => (d.bookRowFinish != null && d.bookRowFinish !== '' ? String(d.bookRowFinish).toUpperCase() === 'R' : isGreyItem(it));
  const qtyOf = (l) => (pcs ? l.pcs : (l.itQty != null ? l.itQty : l.mts));
  for (const d of purchases) for (const l of d.items || []) { const it = itemById.get(String(l.itemId)); if (greyBook(d, it)) push(it, 'PURCHASE', qtyOf(l), d.date); }
  for (const d of sales) for (const l of d.items || []) { const it = itemById.get(String(l.itemId)); if (greyBook(d, it)) push(it, 'GREY_SL', qtyOf(l), d.date); }
  for (const d of returns) for (const l of d.items || []) push(itemById.get(String(l.itemId)), 'PU_RTN_GRY', qtyOf(l), d.date);
  for (const j of jobs) {
    const job = j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');
    if (job) continue;
    const issueItem = (j.jsmIssueItemCode != null && itemByCode.get(n(j.jsmIssueItemCode))) || itemById.get(String(j.lotId?.itemId || ''));
    if (!j.jsmCarried && String(j.finish || '').toUpperCase() !== 'R') push(issueItem, 'MILL_SEND', pcs ? j.issuePcs : j.issueQty, j.issueDate);
    for (const r of j.receipts || []) {
      if (String(r.lineSgc || '') !== '2') continue;
      push(r.gpCode != null ? itemByCode.get(n(r.gpCode)) : itemById.get(String(r.itemId)), 'MILL_GR_RTN', pcs ? r.itPcs : r.recQty, r.date);
    }
  }
  return sinceOpening(rows, openingAsOf(items), 'BILL_DATE');
}
module.exports.loadGreyShopRows = loadGreyShopRows;

/**
 * JSM Stock With Value (Rpt_Stk_Acc_Finish_Summary_Value, view TMP_VW_STK_AMOUNT): OP_STOCK = the item's
 * finish opening (OP_), FNS_PU / FNS_SL / SL_RTN / FNS_RTN = the lines (IT_QTY as typed, or IT_PCS) of books
 * whose ROW_FINISH is F, inside the period; JSM fills PROCESS and RE_FINISH with 0 in every part.
 */
async function loadStockValueRows(companyId, { pcs = false, from = '', to = '' } = {}) {
  const day = (d) => (d ? new Date(new Date(d).getTime() + 19800000).toISOString().slice(0, 10) : '');
  const asOf = openingAsOf(items);
  const inside = (d) => (!asOf || (d && new Date(d) >= asOf)) && (!from || day(d) >= from) && (!to || day(d) <= to);
  const [items, sales, purchases, returns] = await Promise.all([
    Item.find({ companyId, ...live }).select('name category categoryLabel openingQty openingPcs jsmOpening purchaseRate').lean(),
    Sales.find({ companyId, ...live, status: { $ne: 'cancelled' } }).select('date bookRowFinish items').lean(),
    Purchase.find({ companyId, ...live, status: { $ne: 'cancelled' }, osType: { $in: [null, ''] } }).select('date bookRowFinish items').lean(),
    ReturnInvoice.find({ companyId, ...live }).select('date returnType bookRowFinish items').lean(),
  ]);
  const itemById = new Map(items.map((i) => [String(i._id), i]));
  const isGreyItem = (i) => /^gr[ae]y$/i.test(String(i?.category || ''));
  const out = new Map();
  const row = (it) => {
    if (!out.has(String(it._id))) {
      out.set(String(it._id), { ITEM_NAME: itemLabel(it.name), GRIT_NAME: it.categoryLabel || it.category || '', PU_RATE: n(it.purchaseRate), OP_STOCK: 0, PROCESS: 0, FNS_PU: 0, FNS_SL: 0, SL_RTN: 0, FNS_RTN: 0 });
    }
    return out.get(String(it._id));
  };
  for (const it of items) {
    const j = it.jsmOpening;
    const op = j && j.qty != null ? (pcs ? j.pcs : j.qty) : (isGreyItem(it) ? 0 : (pcs ? it.openingPcs : it.openingQty));
    row(it).OP_STOCK += n(op);
  }
  const finishBook = (d, it) => (d.bookRowFinish != null && d.bookRowFinish !== '' ? String(d.bookRowFinish).toUpperCase() === 'F' : !isGreyItem(it));
  const val = (l) => (pcs ? n(l.pcs) : n(l.itQty != null ? l.itQty : l.mts));
  const add = (list, field, keep = () => true) => {
    for (const d of list) {
      if (!inside(d.date) || !keep(d)) continue;
      for (const l of d.items || []) {
        const it = itemById.get(String(l.itemId));
        if (it && finishBook(d, it) && String(l.sgc || '') !== '2') row(it)[field] += val(l);
      }
    }
  };
  add(purchases, 'FNS_PU');
  add(sales, 'FNS_SL');
  add(returns, 'SL_RTN', (d) => String(d.returnType || '').toLowerCase() === 'sales');
  add(returns, 'FNS_RTN', (d) => String(d.returnType || '').toLowerCase() !== 'sales');
  return [...out.values()];
}
module.exports.loadStockValueRows = loadStockValueRows;

/**
 * JSM Grey At Mill Stock - Format 2 (Rpt1_Stk_Grey_At_Mill, view TMP_VW_GR_ML_STK): OP = the item's mill opening
 * (M_OP_), ML_SND = every mill challan of the period, and per receipt line of the issued item: ML_PCS (IT_PCS),
 * ML_RCPT (REC_QTY), SHRTG (SHORT_QTY), NET (SND_QTY), TP (GP_TP); a LOST line goes to DMG_LOSS (SND_QTY) instead.
 */
async function loadGreyMillRows(companyId) {
  const [items, jobs] = await Promise.all([
    Item.find({ companyId, ...live }).select('name category categoryLabel jsmOpening').lean(),
    Job.find({ companyId, status: { $ne: 'Cancelled' } }).select('workKind processType issueDate issueQty issuePcs lotId jsmCarried jsmIssueItemCode receipts')
      .populate({ path: 'lotId', select: 'itemId' }).lean(),
  ]);
  const itemById = new Map(items.map((i) => [String(i._id), i]));
  const itemByCode = new Map(items.filter((i) => i.jsmOpening && i.jsmOpening.itemCode != null).map((i) => [n(i.jsmOpening.itemCode), i]));
  const rows = [];
  const push = (it, date, o) => { if (it) rows.push({ ITEM_NAME: itemLabel(it.name), GRIT_NAME: it.categoryLabel || it.category || '', DATE: date || null, ...o }); };
  for (const it of items) {
    const j = it.jsmOpening;
    if (j && (n(j.millQty) || n(j.millPcs))) push(it, null, { __master: true, OP_PCS: n(j.millPcs), OP_MTS: n(j.millQty) });
  }
  for (const j of jobs) {
    const job = j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');
    if (job) continue;
    const issueItem = (j.jsmIssueItemCode != null && itemByCode.get(n(j.jsmIssueItemCode))) || itemById.get(String(j.lotId?.itemId || ''));
    // an earlier-year challan the import added is not in JSM's I_MILL_CH — but its receipts are in I_MILL_IT
    if (!j.jsmCarried) push(issueItem, j.issueDate, { ML_SND_PCS: n(j.issuePcs), ML_SND_MTS: n(j.issueQty) });
    for (const r of j.receipts || []) {
      const jsm = r.recQty != null;
      const lineItem = (jsm && r.itemCode != null && itemByCode.get(n(r.itemCode))) || issueItem;
      if (String(r.procType || '').toUpperCase() === 'LOST') { push(lineItem, r.date, { __rec: true, ML_PCS: n(r.itPcs), DMG_LOSS: n(r.sndQty) }); continue; }
      push(lineItem, r.date, jsm
        ? { __rec: true, ML_PCS: n(r.itPcs), ML_RCPT: n(r.recQty), SHRTG_MTS: n(r.shortOnly), NET_MTS: n(r.sndQty), TP: n(r.gpTp) }
        : { __rec: true, ML_PCS: n(r.pcs), ML_RCPT: n(r.finishQty), SHRTG_MTS: n(r.shortQty), NET_MTS: n(r.greyQty), TP: 0 });
    }
  }
  return sinceOpening(rows, openingAsOf(items), 'DATE');
}
module.exports.loadGreyMillRows = loadGreyMillRows;
