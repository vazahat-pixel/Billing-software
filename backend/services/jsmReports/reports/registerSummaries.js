'use strict';

/**
 * JSM's Sales Summary and Purchase Summary screens — the ones on the main menu path:
 *   Reports › Sales › Sales Bill › Sales Summary          Rpt_SalesRegisterSummary_Report
 *   Reports › Purchase › Purchase Bill › Purchase Summary Rpt_PurchaseRegisterSummary_Report
 *
 * They read the same bills the Category Wise registers do; nothing is loaded or recomputed here.
 */
const { registerSummaryReport } = require('../registerSummaryReport');
const src = require('../sources/billRegister');
const Party = require('../../../models/Party');

const options = (load) => async (companyId, p = {}, deps = {}) => {
  const rows = deps.rows || await load(companyId);
  const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))]
    .sort((a, b) => String(a).localeCompare(String(b)));
  // JSM's Party tab lists every account, not only those with a bill in the year (ticking none = all).
  const masters = deps.rows ? [] : (await Party.find({ companyId, isDeleted: { $ne: true }, type: { $ne: 'Broker' } }).select('name').lean())
    .map((m) => String(m.name || '').trim()).filter(Boolean);
  return {
    parties: [...new Set([...u('PARTY'), ...masters])].sort((a, b) => String(a).localeCompare(String(b))),
    brokers: u('BROKER'),
    books: u('REGISTER'),
    stations: u('STATION'),
    mainGroups: u('MAINGROUP'),
    hastes: u('HASTE'),
    transports: u('TRANSPORT'),
    salesMen: u('SALESMAN'),
    areas: u('AREA'),
    msmeTypes: u('MSME_TYPE'),
    items: [...new Set(rows.flatMap((r) => (r._lines || []).map((l) => l.ITEM_NAME)).filter(Boolean))].sort(),
  };
};

const sales = registerSummaryReport({
  load: src.loadSalesRegisterRows,
  views: {
    summary: 'JSM_VW_REGISTER_SALES_SUMMARY_SUMMARYREPORT',
    bills: 'JSM_VW_REGISTER_SALES_SUMMARY_REPORT',
  },
  noun: 'Sales',
  options: options(src.loadSalesRegisterRows),
});

const purchase = registerSummaryReport({
  load: src.loadPurchaseRegisterRows,
  views: {
    summary: 'JSM_VW_REGISTER_SALES_SUMMARY_SUMMARYREPORT',
    bills: 'JSM_VW_REGISTER_PURCHASE_SUMMARY_REPORT',
  },
  noun: 'Purchase',
  options: options(src.loadPurchaseRegisterRows),
});

module.exports = { sales, purchase };

// --- the matching "ItemDetail" screens -------------------------------------------------------
const { registerDetailReport } = require('../registerDetailReport');

const salesDetail = registerDetailReport({
  load: src.loadSalesRegisterRows,
  views: { summary: 'JSM_VW_SALES_DETAIL_SUM_REPORT', bills: 'JSM_VW_REGISTER_SALES_DETAIL_REPORT' },
  noun: 'Sales',
  options: options(src.loadSalesRegisterRows),
});

const purchaseDetail = registerDetailReport({
  load: src.loadPurchaseRegisterRows,
  views: { summary: 'JSM_VW_SALES_DETAIL_SUM_REPORT', bills: 'JSM_VW_REGISTER_SALES_DETAIL_REPORT' },
  // JSM's Purchase ItemDetail bill list ends ... NET.AMOUNT, Tds%, TdsAmt
  appendColumns: [
    { field: 'TDS_PER', caption: 'Tds%', kind: 'N', dec: 2, len: 6, total: true },
    { field: 'TDS_AMT', caption: 'TdsAmt', kind: 'N', dec: 2, len: 10, total: true },
  ],
  noun: 'Purchase',
  options: options(src.loadPurchaseRegisterRows),
});

module.exports.salesDetail = salesDetail;
module.exports.purchaseDetail = purchaseDetail;

// --- the Return registers, same two shapes over the return bills -----------------------------
const salesReturnSummary = registerSummaryReport({
  load: (companyId) => src.loadReturnRegisterRows(companyId, 'Sales'),
  views: {
    summary: 'JSM_VW_REGISTER_SALES_SUMMARY_SUMMARYREPORT',
    bills: 'JSM_VW_REGISTER_SALES_RTN_SUMMARY_REPORT',
  },
  noun: 'Sales Return',
  options: options((companyId) => src.loadReturnRegisterRows(companyId, 'Sales')),
});

const purchaseReturnSummary = registerSummaryReport({
  load: (companyId) => src.loadReturnRegisterRows(companyId, 'Purchase'),
  views: {
    summary: 'JSM_VW_REGISTER_SALES_SUMMARY_SUMMARYREPORT',
    bills: 'JSM_VW_REGISTER_PURCHASE_RTN_SUMMARY_REPORT',
  },
  noun: 'Purchase Return',
  options: options((companyId) => src.loadReturnRegisterRows(companyId, 'Purchase')),
});

const salesReturnDetail = registerDetailReport({
  load: (companyId) => src.loadReturnRegisterRows(companyId, 'Sales'),
  // JSM's return detail is its own view (JSM_VW_REGISTER_SALES_RTN_DETAIL): SRALNO … IT_TAXABLE, IT_FINAL, NET.AMOUNT
  views: { summary: 'JSM_VW_SALES_DETAIL_SUM_REPORT', bills: 'JSM_VW_REGISTER_SALES_RTN_DETAIL_REPORT' },
  noun: 'Sales Return',
  options: options((companyId) => src.loadReturnRegisterRows(companyId, 'Sales')),
});

const purchaseReturnDetail = registerDetailReport({
  load: (companyId) => src.loadReturnRegisterRows(companyId, 'Purchase'),
  views: { summary: 'JSM_VW_SALES_DETAIL_SUM_REPORT', bills: 'JSM_VW_REGISTER_SALES_RTN_DETAIL_REPORT' },
  noun: 'Purchase Return',
  options: options((companyId) => src.loadReturnRegisterRows(companyId, 'Purchase')),
});

module.exports.salesReturnSummary = salesReturnSummary;
module.exports.purchaseReturnSummary = purchaseReturnSummary;
module.exports.salesReturnDetail = salesReturnDetail;
module.exports.purchaseReturnDetail = purchaseReturnDetail;
