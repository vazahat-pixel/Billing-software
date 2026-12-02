const salesService = require('../services/salesService');
const auditService = require('../services/auditService');
const asyncHandler = require('../utils/asyncHandler');
const { ok, created } = require('../utils/apiResponse');
const AppError = require('../utils/AppError');
const Sales = require('../models/Sales');
const { renumberIfTaken } = require('../utils/offlineRenumber');

exports.createInvoice = asyncHandler(async (req, res) => {
  const operationId =
    req.body?.operationId ||
    req.headers['x-operation-id'] ||
    req.headers['idempotency-key'] ||
    undefined;
  const deviceId = req.headers['x-device-id'] || req.body?.deviceId || '';
  await renumberIfTaken(req, res, { Model: Sales, field: 'invoiceNo' });
  const sales = await salesService.createInvoice(
    { ...req.body, companyId: req.companyId, operationId },
    { operationId, deviceId }
  );
  await auditService.log(req, 'CREATE_INVOICE', 'Sales', sales._id, null, {
    invoiceNo: sales.invoiceNo,
    amount: sales.netAmount,
    operationId: sales.operationId || operationId || null,
    source: String(process.env.DESKTOP_HYBRID || '') === 'true' ? 'desktop-hybrid' : 'online',
  });
  return created(res, sales, 'Sales invoice created');
});

exports.getSales = asyncHandler(async (req, res) => {
  if (!req.companyId) throw AppError.forbidden('No company context');
  const result = await salesService.getSales(req.companyId, req.query || {});
  const totalPages = Math.max(1, Math.ceil((result.total || 0) / (result.limit || 100)));
  return ok(res, result.sales, '', {
    pagination: {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages,
    },
  });
});

exports.getSale = asyncHandler(async (req, res) => {
  if (!req.companyId) throw AppError.forbidden('No company context');
  const sale = await salesService.getSaleById(req.params.id, req.companyId);
  if (!sale) throw AppError.notFound('Sale not found');
  return ok(res, sale);
});

exports.updateInvoice = asyncHandler(async (req, res) => {
  if (!req.companyId) throw AppError.forbidden('No company context');
  const before = await salesService.getSaleById(req.params.id, req.companyId).catch(() => null);
  const sales = await salesService.updateInvoice(req.params.id, req.companyId, req.body);
  await auditService.log(req, 'UPDATE_INVOICE', 'Sales', sales._id, before, {
    invoiceNo: sales.invoiceNo,
    amount: sales.netAmount,
  });
  return ok(res, sales, 'Sales invoice updated');
});

exports.updateSaleStatus = asyncHandler(async (req, res) => {
  if (!req.companyId) throw AppError.forbidden('No company context');
  const sale = await salesService.updateSaleStatus(req.params.id, req.companyId, req.body.status);
  await auditService.log(req, 'UPDATE_STATUS', 'Sales', sale._id, null, { status: sale.status });
  return ok(res, sale, 'Status updated');
});

exports.deleteSale = asyncHandler(async (req, res) => {
  if (!req.companyId) throw AppError.forbidden('No company context');
  const result = await salesService.deleteSale(req.params.id, req.companyId);
  await auditService.log(req, 'DELETE_INVOICE', 'Sales', req.params.id, result, null);
  return ok(res, result, 'Invoice cancelled');
});

/**
 * Bulk update LR details on multiple sales invoices.
 * Body: { entries: [{ id, lrNo, lrDate, baleNo, weight, freight, transport, station, broker, haste, remarks }] }
 */
exports.bulkUpdateLr = asyncHandler(async (req, res) => {
  if (!req.companyId) throw AppError.forbidden('No company context');
  const { entries } = req.body || {};
  if (!Array.isArray(entries) || entries.length === 0) {
    throw AppError.badRequest('entries array is required');
  }
  const results = await salesService.bulkUpdateLr(req.companyId, entries);
  await auditService.log(req, 'BULK_LR_UPDATE', 'Sales', null, null, {
    count: results.length,
    ids: results.map(r => r._id),
  });
  return ok(res, results, `LR updated for ${results.length} bill(s)`);
});
