const mongoose = require('mongoose');
const { withTransaction } = require('../utils/withTransaction');
const Sales = require('../models/Sales');
const InventoryLot = require('../models/InventoryLot');
const StockMovement = require('../models/StockMovement');
const AccountingEntry = require('../models/AccountingEntry');

class SalesService {
  /**
   * @param {object} salesData
   * @param {{ skipStock?: boolean }} options — skipStock when challan already deducted stock
   */
  async createInvoice(salesData, options = {}) {
    return withTransaction(async (session) => {
    try {
      const { companyId, items } = salesData;
      const skipStock = options.skipStock === true || salesData.stockFromChallan === true;
      const operationId = String(
        options.operationId || salesData.operationId || ''
      ).trim() || null;

      // Idempotent retry: return existing invoice for same operationId
      if (operationId) {
        const existingByOp = await Sales.findOne({ companyId, operationId }).session(session);
        if (existingByOp) return existingByOp;
      }

      // Strip offline local-* ids before Mongo create
      const {
        _id: _dropId,
        id: _dropId2,
        localId: _dropLocal,
        accountingEntryId: _dropAcct,
        operationId: _dropOp,
        ...clean
      } = salesData || {};
      salesData = clean;
      if (operationId) salesData.operationId = operationId;
      const safeItems = Array.isArray(items)
        ? items.map((it) => {
            const { _id, id, ...rest } = it || {};
            if (rest.lotId && String(rest.lotId).startsWith('local-')) delete rest.lotId;
            return rest;
          })
        : items;
      salesData.items = safeItems;

      const Party = require('../models/Party');
      const Item = require('../models/Item');
      const { assertRefs } = require('../utils/refIntegrity');
      const { recalcSalesTotals } = require('../utils/salesTotals');

      await assertRefs(companyId, [
        { Model: Party, id: salesData.customerId, label: 'Customer' },
        ...((safeItems || []).map((it) => ({ Model: Item, id: it.itemId, label: 'Item' }))),
      ]);

      // Sprint 2.9: central business validation (blocking errors)
      if (!options.skipValidation) {
        const { assertBusinessValid } = require('./validateBusinessService');
        await assertBusinessValid({
          module: 'sales',
          action: 'create',
          companyId,
          payload: salesData,
          options: {
            allowCreditOverride: options.allowCreditOverride === true || salesData.allowCreditOverride === true,
            skipDuplicate: !!skipStock, // challan→invoice already unique path
          },
        });
      }

      // Sprint 2.5 / Stage 4: server-validate totals (do not trust client net/gst)
      let gstRate = salesData.gstRate;
      if (gstRate == null && items?.[0]?.itemId) {
        const it = await Item.findOne({ _id: items[0].itemId, companyId }).select('gstRate').session(session);
        gstRate = it?.gstRate ?? 5;
      }
      const customer = await Party.findOne({ _id: salesData.customerId, companyId }).session(session);
      let companyGstin = '';
      let companyStateCode = '';
      {
        const { assertAccountingPeriodOpen } = require('../utils/assertAccountingPeriodOpen');
        await assertAccountingPeriodOpen(companyId, salesData.date || new Date());
        const gstConfigService = require('./gstConfigService');
        const cfg = await gstConfigService.getOrCreate(companyId);
        companyGstin = cfg.gstin;
        companyStateCode = cfg.stateCode;
        await gstConfigService.assertPeriodOpen(companyId, salesData.date || new Date());
      }
      const totals = recalcSalesTotals(items || [], {
        gstType: salesData.gstType || 'CGST+SGST',
        gstRate: gstRate ?? 5,
        extras: salesData,
        companyGstin,
        companyStateCode,
        partyGstin: customer?.gstin,
        partyStateCode: customer?.stateCode,
      });
      salesData.items = totals.items;
      salesData.taxableAmount = totals.taxableAmount;
      salesData.gstType = totals.gstType;
      salesData.cgst = totals.cgst;
      salesData.sgst = totals.sgst;
      salesData.igst = totals.igst;
      salesData.gstAmount = totals.gstAmount;
      salesData.netAmount = totals.netAmount;
      if (totals.cess != null) salesData.cess = totals.cess;

      const isHybridDesktop =
        String(process.env.DESKTOP_HYBRID || '').toLowerCase() === 'true' &&
        String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true';

      const voucherSeriesService = require('./voucherSeriesService');
      if (isHybridDesktop && !options.skipLeaseAllocation && (!salesData.invoiceNo || salesData.invoiceNo === 'AUTO')) {
        const numberLeaseService = require('./numberLeaseService');
        const allocated = await numberLeaseService.consumeLocalLease(companyId, 'sales', { session });
        salesData.invoiceNo = allocated.number;
      } else {
        salesData.invoiceNo = await voucherSeriesService.reserveNumber(companyId, 'sales', salesData.invoiceNo, session);
      }

      const sales = new Sales(salesData);
      await sales.save({ session });

      // Stock: deduct from selected lot, or FIFO-auto-allocate when UI omits lotId
      if (!skipStock) {
        const {
          applyLotMovement,
          loadLotForUpdate,
          pickLotForSale,
        } = require('../utils/inventoryStockHelper');
        for (const item of salesData.items || []) {
          const qty = Number(item.mts || 0) || Number(item.pcs || 0);
          if (qty <= 0 && !item.itemId && !item.desc) continue;
          let lot;
          if (item.lotId) {
            lot = await loadLotForUpdate(session, item.lotId, companyId);
          } else {
            if (!item.itemId) {
              throw new Error('Item is required on every sales line for stock deduction');
            }
            lot = await pickLotForSale(
              session,
              companyId,
              item.itemId,
              item.mts || 0,
              item.pcs || 0
            );
            item.lotId = lot._id;
          }
          const stockKey = operationId
            ? `SALE:${operationId}:${lot._id}`
            : `SALE:${sales._id}:${lot._id}`;
          await applyLotMovement({
            session,
            lot,
            companyId,
            deltaMts: -(item.mts || 0),
            deltaPcs: -(item.pcs || 0),
            type: 'SALE',
            referenceId: sales._id,
            idempotencyKey: stockKey,
            remarks: `Sales Inv: ${sales.invoiceNo}`,
          });
        }
        // Persist auto-allocated lotIds on the invoice lines
        sales.items = salesData.items;
        await sales.save({ session });
      }

      const accountingService = require('./accountingService');
      const entry = await accountingService.onSalesInvoicePost(sales, session);

      sales.accountingEntryId = entry?._id;
      await sales.save({ session });

      try {
        const outstandingEngine = require('./outstandingEngineService');
        await outstandingEngine.syncBillFromSales(companyId, sales, session);
      } catch (syncErr) {
        console.warn('BillSettlement sync after sales:', syncErr.message);
      }

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('sales.created', {
          companyId: sales.companyId?.toString?.() || sales.companyId,
          salesId: sales._id?.toString?.(),
          invoiceNo: sales.invoiceNo,
          netAmount: sales.netAmount,
          customerId: sales.customerId?.toString?.() || sales.customerId,
          stockFromChallan: skipStock,
          operationId: operationId || undefined,
        });
      } catch {
        /* event bus optional */
      }

      // Hybrid desktop: durable outbox for central sync (same business result already committed)
      if (
        isHybridDesktop &&
        options.enqueueOutbox !== false &&
        !options.fromSync
      ) {
        try {
          const crypto = require('crypto');
          const syncOutboxService = require('./syncOutboxService');
          const opId = operationId || crypto.randomUUID();
          if (!sales.operationId) {
            sales.operationId = opId;
            await sales.save({ session });
          }
          const payload = sales.toObject ? sales.toObject() : { ...sales };
          delete payload.accountingEntryId;
          await syncOutboxService.enqueue({
            operationId: opId,
            companyId,
            userId: salesData.createdBy || null,
            deviceId: options.deviceId || salesData.deviceId || '',
            installationId: options.installationId || '',
            entityType: 'sales',
            entityId: sales._id,
            operationType: 'create',
            payload: {
              ...payload,
              invoiceNo: sales.invoiceNo,
              operationId: opId,
            },
            session,
          });
        } catch (outboxErr) {
          console.warn('Sync outbox enqueue after sales:', outboxErr.message);
        }
      }

      return sales;
    } catch (error) {
      throw error;
    }
    }); // end withTransaction
  }

  /** Reverses the accounting entry linked to a sale (used by both edit and cancel). */
  async _reverseAccountingEntry(sale, companyId, session) {
    if (!sale.accountingEntryId) return;
    const originalEntry = await AccountingEntry.findById(sale.accountingEntryId).session(session);
    if (!originalEntry || originalEntry.isReversed) return;

    const accountingService = require('./accountingService');
    const entryNo = await accountingService.generateEntryNo(companyId, 'JNL', session);

    const reversalLines = originalEntry.lines.map(line => ({
      ledgerId: line.ledgerId,
      ledgerName: line.ledgerName,
      type: line.type === 'Dr' ? 'Cr' : 'Dr',
      amount: line.amount,
      narration: `Reversal: ${line.narration || ''}`
    }));

    const reversalEntry = await AccountingEntry.create([{
      companyId,
      entryNo,
      entryDate: new Date(),
      voucherType: 'SalesAuto',
      refType: 'SalesInvoice',
      refId: sale._id,
      lines: reversalLines,
      narration: `Reversal of Sales Invoice #${sale.invoiceNo}`,
      isReversed: false
    }], { session });

    await AccountingEntry.findByIdAndUpdate(
      originalEntry._id,
      { isReversed: true, reversalEntryId: reversalEntry[0]._id },
      { session }
    );
  }

  /**
   * Edit a posted sales invoice in place — same invoice number. Reverses the old
   * stock/accounting effects, revalidates + recalculates totals from the new items,
   * then re-applies stock deduction and posts a fresh accounting entry.
   */
  async updateInvoice(id, companyId, salesData) {
    return withTransaction(async (session) => {
    try {
      const sale = await Sales.findOne({ _id: id, companyId }).session(session);
      if (!sale) throw new Error('Sale not found');
      if (sale.status === 'cancelled') {
        throw new Error('Cannot edit a cancelled invoice. Create a new invoice instead.');
      }
      if (Number(sale.paidAmount || 0) > 0.01) {
        throw new Error(
          'Cannot edit invoice with receipts applied. Reverse cash/bank receipts against this bill first.'
        );
      }

      // Snapshot before any mutation — used to key this edit's stock movements uniquely.
      const revision = sale.updatedAt ? sale.updatedAt.getTime() : Date.now();

      const { reverseSaleStock } = require('../utils/inventoryStockHelper');
      await this._reverseAccountingEntry(sale, companyId, session);
      await reverseSaleStock(session, sale, companyId, {
        revision,
        remarks: `Edit Sales Inv: ${sale.invoiceNo}`,
      });

      const { items } = salesData;
      const {
        _id: _dropId,
        id: _dropId2,
        localId: _dropLocal,
        accountingEntryId: _dropAcct,
        invoiceNo: _dropInvoiceNo,
        companyId: _dropCompanyId,
        createdAt: _dropCreatedAt,
        status: _dropStatus,
        ...clean
      } = salesData || {};
      const safeItems = Array.isArray(items)
        ? items.map((it) => {
            const { _id, id, lotId, ...rest } = it || {};
            return rest; // stock is re-picked fresh below
          })
        : items;

      const Party = require('../models/Party');
      const Item = require('../models/Item');
      const { assertRefs } = require('../utils/refIntegrity');
      const { recalcSalesTotals } = require('../utils/salesTotals');

      await assertRefs(companyId, [
        { Model: Party, id: clean.customerId, label: 'Customer' },
        ...((safeItems || []).map((it) => ({ Model: Item, id: it.itemId, label: 'Item' }))),
      ]);

      const { assertBusinessValid } = require('./validateBusinessService');
      await assertBusinessValid({
        module: 'sales',
        action: 'update',
        companyId,
        payload: { ...clean, _id: id, items: safeItems },
      });

      let gstRate = clean.gstRate;
      if (gstRate == null && items?.[0]?.itemId) {
        const it = await Item.findOne({ _id: items[0].itemId, companyId }).select('gstRate').session(session);
        gstRate = it?.gstRate ?? 5;
      }
      const customer = await Party.findOne({ _id: clean.customerId, companyId }).session(session);
      let companyGstin = '';
      let companyStateCode = '';
      {
        const { assertAccountingPeriodOpen } = require('../utils/assertAccountingPeriodOpen');
        await assertAccountingPeriodOpen(companyId, clean.date || sale.date || new Date());
        const gstConfigService = require('./gstConfigService');
        const cfg = await gstConfigService.getOrCreate(companyId);
        companyGstin = cfg.gstin;
        companyStateCode = cfg.stateCode;
        await gstConfigService.assertPeriodOpen(companyId, clean.date || sale.date || new Date());
      }

      const totals = recalcSalesTotals(safeItems || [], {
        gstType: clean.gstType || 'CGST+SGST',
        gstRate: gstRate ?? 5,
        extras: clean,
        companyGstin,
        companyStateCode,
        partyGstin: customer?.gstin,
        partyStateCode: customer?.stateCode,
      });

      Object.assign(sale, clean, {
        items: totals.items,
        taxableAmount: totals.taxableAmount,
        gstType: totals.gstType,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        gstAmount: totals.gstAmount,
        netAmount: totals.netAmount,
      });
      if (totals.cess != null) sale.cess = totals.cess;
      sale.status = 'active';
      await sale.save({ session });

      if (!sale.stockFromChallan) {
        const { applyLotMovement, loadLotForUpdate, pickLotForSale } = require('../utils/inventoryStockHelper');
        const revision = Date.now();
        const itemsList = sale.items || [];
        for (let idx = 0; idx < itemsList.length; idx += 1) {
          const item = itemsList[idx];
          const qty = Number(item.mts || 0) || Number(item.pcs || 0);
          if (qty <= 0 && !item.itemId && !item.desc) continue;
          let lot;
          if (item.lotId) {
            lot = await loadLotForUpdate(session, item.lotId, companyId);
          } else {
            if (!item.itemId) {
              throw new Error('Item is required on every sales line for stock deduction');
            }
            lot = await pickLotForSale(session, companyId, item.itemId, item.mts || 0, item.pcs || 0);
            item.lotId = lot._id;
          }
          await applyLotMovement({
            session,
            lot,
            companyId,
            deltaMts: -(item.mts || 0),
            deltaPcs: -(item.pcs || 0),
            type: 'SALE',
            referenceId: sale._id,
            idempotencyKey: `SALE:${sale._id}:${lot._id}:${revision}:${idx}`,
            remarks: `Sales Inv (Edit): ${sale.invoiceNo}`,
          });
        }
        sale.items = sale.items;
        await sale.save({ session });
      }

      const accountingService = require('./accountingService');
      const entry = await accountingService.onSalesInvoicePost(sale, session);
      sale.accountingEntryId = entry?._id;
      await sale.save({ session });

      try {
        const outstandingEngine = require('./outstandingEngineService');
        await outstandingEngine.syncBillFromSales(companyId, sale, session);
      } catch (syncErr) {
        console.warn('BillSettlement sync after sales update:', syncErr.message);
      }

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('sales.updated', {
          companyId: sale.companyId?.toString?.() || sale.companyId,
          salesId: sale._id?.toString?.(),
          invoiceNo: sale.invoiceNo,
          netAmount: sale.netAmount,
          customerId: sale.customerId?.toString?.() || sale.customerId,
        });
      } catch {
        /* event bus optional */
      }
      return sale;
    } catch (error) {
      throw error;
    }
    }); // end withTransaction
  }

  async getSales(companyId, { page = 1, limit, startDate, endDate, status } = {}) {
    // No page size asked for = every bill (the sales screen, its Find list, receipts' bill list and the
    // LR list all read this; a default of 100 hid older bills once a company had more).
    if (limit === undefined || limit === null || limit === '' || Number(limit) <= 0) limit = 0;
    const query = { companyId };
    if (status) query.status = status;
    if (startDate || endDate) {
      query.date = {};
      if (startDate) query.date.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.date.$lte = end;
      }
    }

    const size = parseInt(limit, 10) || 0;
    const skip = size ? (parseInt(page, 10) - 1) * size : 0;
    const [sales, total] = await Promise.all([
      Sales.find(query)
        .populate('customerId', 'name gstin state city station brokerId transport')
        .populate('brokerId', 'name mobile')
        .populate('items.itemId', 'name hsnCode gstRate')
        .sort({ date: -1, createdAt: -1 })
        .skip(skip)
        .limit(size)
        .lean(),
      Sales.countDocuments(query)
    ]);

    return { sales, total, page: size ? parseInt(page, 10) : 1, limit: size || total };
  }

  async getSaleById(id, companyId) {
    let sale = null;
    if (id && mongoose.Types.ObjectId.isValid(id)) {
      sale = await Sales.findOne({ _id: id, companyId })
        .populate('customerId', 'name gstin state city station brokerId transport')
        .populate('brokerId', 'name mobile')
        .populate('items.itemId', 'name hsnCode gstRate unit');
    }
    if (!sale && id) {
      const clean = String(id).trim();
      sale = await Sales.findOne({
        companyId,
        $or: [{ invoiceNo: clean }, { billNo: clean }]
      })
        .populate('customerId', 'name gstin state city station brokerId transport')
        .populate('brokerId', 'name mobile')
        .populate('items.itemId', 'name hsnCode gstRate unit');
    }
    if (!sale) throw new Error('Sale not found');
    return sale;
  }

  async updateSaleStatus(id, companyId, status) {
    const validStatuses = ['active', 'cancelled', 'paid', 'partial'];
    if (!validStatuses.includes(status)) throw new Error(`Invalid status: ${status}`);
    if (status === 'cancelled') {
      return this.deleteSale(id, companyId);
    }
    const sale = await Sales.findOneAndUpdate(
      { _id: id, companyId },
      { status },
      { new: true, runValidators: true }
    );
    if (!sale) throw new Error('Sale not found');
    return sale;
  }

  /**
   * Cancel creates accounting reversal and restores inventory when stock was deducted.
   * For goods already dispatched without lot tracking, use Sales Return workflow.
   */
  async deleteSale(id, companyId) {
    return withTransaction(async (session) => {
      const sale = await Sales.findOne({ _id: id, companyId }).session(session);
      if (!sale) throw new Error('Sale not found');

      if (sale.status === 'cancelled') {
        // Hard delete if already cancelled
        await Sales.findOneAndUpdate(
          { _id: id, companyId },
          { isDeleted: true, deletedAt: new Date() },
          { session }
        );
        return { message: 'Sale deleted' };
      }

      if (Number(sale.paidAmount || 0) > 0.01) {
        throw new Error(
          'Cannot cancel invoice with receipts applied. Reverse cash/bank receipts against this bill first.'
        );
      }

      // Reverse journals + stock for any non-cancelled status (including paid)
      await this._reverseAccountingEntry(sale, companyId, session);

      if (!sale.stockFromChallan) {
        const { reverseSaleStock } = require('../utils/inventoryStockHelper');
        await reverseSaleStock(session, sale, companyId);
      }

      sale.status = 'cancelled';
      await sale.save({ session });

      const outstandingEngine = require('./outstandingEngineService');
      await outstandingEngine.syncBillFromSales(companyId, sale, session);

      return sale;
    }); // end withTransaction
  }

  /**
   * Bulk update LR transport details on multiple sales invoices.
   * Only fields provided (non-undefined) will be updated.
   * Bills that already have an lrNo will be skipped silently.
   * @param {string} companyId
   * @param {Array<{id, lrNo, lrDate, baleNo, weight, freight, transport, station, brokerId, haste, remarks}>} entries
   * @returns {Promise<Array>} updated documents
   */
  async bulkUpdateLr(companyId, entries) {
    const results = [];
    for (const entry of entries) {
      const { id, ...lrFields } = entry;
      if (!id) continue;
      const sale = await Sales.findOne({ _id: id, companyId });
      if (!sale) continue;
      const LR_FIELDS = ['lrNo', 'lrDate', 'baleNo', 'weight', 'freight', 'transport', 'station', 'brokerId', 'haste', 'remarks'];
      LR_FIELDS.forEach((f) => {
        if (lrFields[f] !== undefined) sale[f] = lrFields[f];
      });
      await sale.save();
      results.push(sale);
    }
    return results;
  }
}

module.exports = new SalesService();
