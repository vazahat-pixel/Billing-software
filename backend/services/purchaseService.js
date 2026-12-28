const mongoose = require('mongoose');
const { withTransaction } = require('../utils/withTransaction');
const Purchase = require('../models/Purchase');
const InventoryLot = require('../models/InventoryLot');
const StockMovement = require('../models/StockMovement');
const AccountingEntry = require('../models/AccountingEntry');
const AppError = require('../utils/AppError');

class PurchaseService {
  async createPurchase(purchaseData, options = {}) {
    return withTransaction(async (session) => {
    try {
      // Strip offline / client-only ids — Mongo ObjectId cannot be "local-…"
      const {
        _id: _dropId,
        id: _dropId2,
        localId: _dropLocal,
        accountingEntryId: _dropAcct,
        operationId: _rawOpId,
        ...safeData
      } = purchaseData || {};
      purchaseData = safeData;

      const operationId = String(options.operationId || _rawOpId || '').trim() || null;
      const isHybridDesktop =
        String(process.env.DESKTOP_HYBRID || '').toLowerCase() === 'true' &&
        String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true';

      // Idempotent retry: return existing purchase for same operationId (hybrid)
      if (operationId) {
        const existingByOp = await Purchase.findOne({ companyId: purchaseData.companyId, operationId }).session(session);
        if (existingByOp) return existingByOp;
      }

      if (operationId) purchaseData.operationId = operationId;

      // Normalize supplierId if client passed object { _id, name }
      if (purchaseData.supplierId && typeof purchaseData.supplierId === 'object' && !(purchaseData.supplierId instanceof mongoose.Types.ObjectId)) {
        if (purchaseData.supplierId._id) purchaseData.supplierId = purchaseData.supplierId._id;
        else if (purchaseData.supplierId.id && typeof purchaseData.supplierId.id === 'string') purchaseData.supplierId = purchaseData.supplierId.id;
      }
      if (!purchaseData.supplierId && purchaseData.partyId) {
        if (typeof purchaseData.partyId === 'object' && !(purchaseData.partyId instanceof mongoose.Types.ObjectId)) {
          purchaseData.supplierId = purchaseData.partyId._id || purchaseData.partyId.id || purchaseData.partyId;
        } else {
          purchaseData.supplierId = purchaseData.partyId;
        }
      }

      if (Array.isArray(purchaseData.items)) {
        purchaseData.items = purchaseData.items.map((it) => {
          const { _id, id, lotId, ...rest } = it || {};
          let itemId = rest.itemId;
          if (itemId && typeof itemId === 'object' && !(itemId instanceof mongoose.Types.ObjectId)) {
            if (itemId._id) itemId = itemId._id;
            else if (itemId.id && typeof itemId.id === 'string') itemId = itemId.id;
          }
          // Keep server ObjectId lotId only; drop local lot stubs
          const keepLot =
            lotId && mongoose.Types.ObjectId.isValid(lotId) && String(lotId).length === 24
              ? { lotId }
              : {};
          return { ...rest, itemId, ...keepLot };
        });
      }

      // Referential checks (same company) before mutating stock/accounts
      const Party = require('../models/Party');
      const Item = require('../models/Item');
      const { assertRefs } = require('../utils/refIntegrity');
      await assertRefs(purchaseData.companyId, [
        { Model: Party, id: purchaseData.supplierId, label: 'Supplier' },
        ...((purchaseData.items || []).map((it) => ({ Model: Item, id: it.itemId, label: 'Item' }))),
      ]);

      const { assertBusinessValid } = require('./validateBusinessService');
      await assertBusinessValid({
        module: 'purchase',
        action: 'create',
        companyId: purchaseData.companyId,
        payload: purchaseData,
      });

      // Stage 4: server-side GST — never trust client tax amounts
      const { recalcPurchaseTotals } = require('../utils/purchaseTotals');
      const supplier = await Party.findOne({
        _id: purchaseData.supplierId,
        companyId: purchaseData.companyId,
      }).session(session);
      let companyGstin = '';
      let companyStateCode = '';
      {
        const { assertAccountingPeriodOpen } = require('../utils/assertAccountingPeriodOpen');
        await assertAccountingPeriodOpen(purchaseData.companyId, purchaseData.date || new Date());
        const gstConfigService = require('./gstConfigService');
        const cfg = await gstConfigService.getOrCreate(purchaseData.companyId);
        companyGstin = cfg.gstin;
        companyStateCode = cfg.stateCode;
        await gstConfigService.assertPeriodOpen(purchaseData.companyId, purchaseData.date || new Date());
      }
      let gstRate = purchaseData.gstRate || purchaseData.gstPer;
      if (gstRate == null && purchaseData.items?.[0]?.itemId) {
        const it = await Item.findOne({
          _id: purchaseData.items[0].itemId,
          companyId: purchaseData.companyId,
        }).select('gstRate').session(session);
        gstRate = it?.gstRate ?? 5;
      }
      const totals = recalcPurchaseTotals(purchaseData.items || [], {
        gstType: purchaseData.gstType || 'CGST+SGST',
        gstRate: gstRate ?? 5,
        extras: purchaseData,
        companyGstin,
        companyStateCode,
        partyGstin: supplier?.gstin,
        partyStateCode: supplier?.stateCode,
        reverseCharge: purchaseData.reverseCharge === 'Yes' || purchaseData.reverseCharge === true || !!purchaseData.rcmCharge,
      });
      purchaseData.items = totals.items;
      purchaseData.taxableAmount = totals.taxableAmount;
      purchaseData.gstType = totals.gstType;
      purchaseData.cgst = totals.cgst;
      purchaseData.sgst = totals.sgst;
      purchaseData.igst = totals.igst;
      purchaseData.gstAmount = totals.gstAmount;
      purchaseData.netAmount = totals.netAmount;
      purchaseData.tdsAmount = totals.tdsAmount;
      purchaseData.tcsAmt = totals.tcsAmt;
      purchaseData.reverseCharge = totals.reverseCharge ? 'Yes' : 'No';
      purchaseData.rcmCharge = !!totals.reverseCharge;

      const voucherSeriesService = require('./voucherSeriesService');
      purchaseData.invoiceNo = await voucherSeriesService.reserveNumber(
        purchaseData.companyId,
        'purchase',
        purchaseData.invoiceNo,
        session
      );

      const purchase = new Purchase(purchaseData);
      for (let i = 0; i < purchase.items.length; i += 1) {
        const item = purchase.items[i];
        const timestamp = Date.now();
        const random = Math.floor(Math.random() * 9000) + 1000;
        item.lotId = `LOT-${timestamp}-${i}-${random}`;
      }
      await purchase.save({ session });

      // 2. Create Inventory Lots and Stock Movements inside transaction
      // Stock increases in selected warehouse (or company default godown if none).
      for (const item of purchase.items) {
        const mtrs = Number(item.mts || item.meters || item.qty || item.quantity || 0);
        const pcs = Number(item.pcs || 0);
        const lot = new InventoryLot({
          lotId: item.lotId,
          itemId: item.itemId,
          purchaseId: purchase._id,
          totalPcs: pcs,
          remainingPcs: pcs,
          totalMtrs: mtrs,
          remainingMtrs: mtrs,
          rate: item.rate || 0,
          warehouseId: purchase.warehouseId || null,
          status: 'Available',
          source: 'purchase',
          companyId: purchase.companyId
        });
        await lot.save({ session });

        const movement = new StockMovement({
          lotId: lot._id,
          type: 'PURCHASE',
          qtyPcs: pcs,
          qtyMtrs: mtrs,
          balanceMtrs: mtrs,
          referenceId: purchase._id,
          idempotencyKey: `PURCHASE:${purchase._id}:${item.lotId}`,
          remarks: `Purchase Bill: ${purchase.invoiceNo}`,
          companyId: purchase.companyId
        });
        await movement.save({ session });
      }

      // 3. Accounting posting INSIDE transaction
      const accountingService = require('./accountingService');
      const entry = await accountingService.onPurchaseBillPost(purchase, session);

      // Store accounting entry reference on bill
      purchase.accountingEntryId = entry?._id;
      await purchase.save({ session });

      try {
        const outstandingEngine = require('./outstandingEngineService');
        await outstandingEngine.syncBillFromPurchase(purchaseData.companyId, purchase, session);
      } catch (syncErr) {
        console.warn('BillSettlement sync after purchase:', syncErr.message);
      }

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('purchase.created', {
          companyId: purchase.companyId?.toString?.() || purchase.companyId,
          purchaseId: purchase._id?.toString?.(),
          invoiceNo: purchase.invoiceNo,
          netAmount: purchase.netAmount,
          supplierId: purchase.supplierId?.toString?.() || purchase.supplierId,
        });
      } catch { /* optional */ }

      // Hybrid desktop: durable outbox for central sync (business result already committed)
      if (
        isHybridDesktop &&
        options.enqueueOutbox !== false &&
        !options.fromSync
      ) {
        try {
          const crypto = require('crypto');
          const syncOutboxService = require('./syncOutboxService');
          const opId = operationId || crypto.randomUUID();
          if (!purchase.operationId) {
            purchase.operationId = opId;
            await purchase.save({ session });
          }
          const payload = purchase.toObject ? purchase.toObject() : { ...purchase };
          delete payload.accountingEntryId;
          await syncOutboxService.enqueue({
            operationId: opId,
            companyId: purchase.companyId,
            userId: purchaseData.createdBy || options.userId || null,
            deviceId: options.deviceId || purchaseData.deviceId || '',
            installationId: options.installationId || '',
            entityType: 'purchase',
            entityId: purchase._id,
            operationType: 'create',
            payload: {
              ...payload,
              invoiceNo: purchase.invoiceNo,
              operationId: opId,
            },
            session,
          });
        } catch (outboxErr) {
          console.warn('Sync outbox enqueue after purchase:', outboxErr.message);
        }
      }

      return purchase;
    } catch (error) {
      if (error && error.code === 11000) {
        const AppError = require('../utils/AppError');
        const fields = Object.keys(error.keyPattern || {});
        const field = fields[0] || '';
        const dupValue = error.keyValue ? error.keyValue[field] : null;
        if (field === 'invoiceNo' || fields.includes('invoiceNo')) {
          const no = dupValue != null ? ` "${dupValue}"` : '';
          throw AppError.conflict(
            `This purchase bill number${no} is already saved. Click New and try again — a new voucher number will be created.`
          );
        }
        if (field === 'lotId' || fields.includes('lotId')) {
          throw AppError.conflict('Stock lot conflict while saving. Please click Save once more.');
        }
        if (fields.includes('idempotencyKey')) {
          throw AppError.conflict(
            'This purchase was already processed. Refresh the purchase list, or click New for a fresh bill.'
          );
        }
        throw AppError.conflict(
          'This purchase could not be saved because a duplicate record already exists. Click New and try again.'
        );
      }
      throw error;
    }
    }); // end withTransaction
  }

  /** Reverses the accounting entry linked to a purchase (used by both edit and cancel). */
  async _reverseAccountingEntry(purchase, companyId, session) {
    if (!purchase.accountingEntryId) return;
    const originalEntry = await AccountingEntry.findById(purchase.accountingEntryId).session(session);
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
      voucherType: 'PurchaseAuto',
      refType: 'PurchaseBill',
      refId: purchase._id,
      lines: reversalLines,
      narration: `Reversal of Purchase Bill #${purchase.invoiceNo}`,
      isReversed: false
    }], { session });

    await AccountingEntry.findByIdAndUpdate(
      originalEntry._id,
      { isReversed: true, reversalEntryId: reversalEntry[0]._id },
      { session }
    );
  }

  /**
   * Edit a posted purchase bill in place — same invoice number. Reverses the old
   * lots/accounting effects (blocked if any lot was already consumed by a sale),
   * revalidates + recalculates totals from the new items, then re-creates lots and
   * posts a fresh accounting entry.
   */
  async updatePurchase(id, companyId, purchaseData) {
    return withTransaction(async (session) => {
    try {
      const purchase = await Purchase.findOne({ _id: id, companyId }).session(session);
      if (!purchase) throw AppError.notFound('Purchase not found');
      if (purchase.status === 'cancelled') {
        throw AppError.badRequest('Cannot edit a cancelled purchase. Create a new purchase instead.');
      }
      if (Number(purchase.paidAmount || 0) > 0.01) {
        throw AppError.badRequest(
          'Cannot edit bill with payments applied. Reverse cash/bank payments against this bill first.'
        );
      }

      await this._reverseAccountingEntry(purchase, companyId, session);

      // Throws if any lot from this purchase was already consumed by a sale —
      // editing item quantities/rates would corrupt that sale's stock trail.
      const { reversePurchaseStock } = require('../utils/inventoryStockHelper');
      await reversePurchaseStock(session, purchase, companyId);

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
      } = purchaseData || {};
      if (Array.isArray(clean.items)) {
        clean.items = clean.items.map((it) => {
          const { _id, id, lotId, ...rest } = it || {};
          return rest; // lots are recreated fresh below
        });
      }

      const Party = require('../models/Party');
      const Item = require('../models/Item');
      const { assertRefs } = require('../utils/refIntegrity');
      await assertRefs(companyId, [
        { Model: Party, id: clean.supplierId, label: 'Supplier' },
        ...((clean.items || []).map((it) => ({ Model: Item, id: it.itemId, label: 'Item' }))),
      ]);

      const { assertBusinessValid } = require('./validateBusinessService');
      await assertBusinessValid({
        module: 'purchase',
        action: 'update',
        companyId,
        payload: { ...clean, _id: id },
      });

      const { recalcPurchaseTotals } = require('../utils/purchaseTotals');
      const supplier = await Party.findOne({ _id: clean.supplierId, companyId }).session(session);
      let companyGstin = '';
      let companyStateCode = '';
      {
        const { assertAccountingPeriodOpen } = require('../utils/assertAccountingPeriodOpen');
        await assertAccountingPeriodOpen(companyId, clean.date || purchase.date || new Date());
        const gstConfigService = require('./gstConfigService');
        const cfg = await gstConfigService.getOrCreate(companyId);
        companyGstin = cfg.gstin;
        companyStateCode = cfg.stateCode;
        await gstConfigService.assertPeriodOpen(companyId, clean.date || purchase.date || new Date());
      }
      let gstRate = clean.gstRate || clean.gstPer;
      if (gstRate == null && clean.items?.[0]?.itemId) {
        const it = await Item.findOne({ _id: clean.items[0].itemId, companyId }).select('gstRate').session(session);
        gstRate = it?.gstRate ?? 5;
      }
      const totals = recalcPurchaseTotals(clean.items || [], {
        gstType: clean.gstType || 'CGST+SGST',
        gstRate: gstRate ?? 5,
        extras: clean,
        companyGstin,
        companyStateCode,
        partyGstin: supplier?.gstin,
        partyStateCode: supplier?.stateCode,
        reverseCharge: clean.reverseCharge === 'Yes' || clean.reverseCharge === true || !!clean.rcmCharge,
      });

      Object.assign(purchase, clean, {
        items: totals.items,
        taxableAmount: totals.taxableAmount,
        gstType: totals.gstType,
        cgst: totals.cgst,
        sgst: totals.sgst,
        igst: totals.igst,
        gstAmount: totals.gstAmount,
        netAmount: totals.netAmount,
        tdsAmount: totals.tdsAmount,
        tcsAmt: totals.tcsAmt,
        reverseCharge: totals.reverseCharge ? 'Yes' : 'No',
        rcmCharge: !!totals.reverseCharge,
      });
      purchase.status = 'active';

      // Fresh lot IDs for the (possibly changed) item lines
      for (let i = 0; i < purchase.items.length; i += 1) {
        const timestamp = Date.now();
        const random = Math.floor(Math.random() * 9000) + 1000;
        purchase.items[i].lotId = `LOT-${timestamp}-${i}-${random}`;
      }
      await purchase.save({ session });

      for (const item of purchase.items) {
        const lot = new InventoryLot({
          lotId: item.lotId,
          itemId: item.itemId,
          purchaseId: purchase._id,
          totalPcs: item.pcs || 0,
          remainingPcs: item.pcs || 0,
          totalMtrs: item.mts || 0,
          remainingMtrs: item.mts || 0,
          rate: item.rate || 0,
          warehouseId: purchase.warehouseId || null,
          status: 'Available',
          source: 'purchase',
          companyId: purchase.companyId,
        });
        await lot.save({ session });

        const movement = new StockMovement({
          lotId: lot._id,
          type: 'PURCHASE',
          qtyPcs: item.pcs || 0,
          qtyMtrs: item.mts || 0,
          balanceMtrs: item.mts || 0,
          referenceId: purchase._id,
          idempotencyKey: `PURCHASE:${purchase._id}:${item.lotId}:${Date.now()}`,
          remarks: `Purchase Bill (Edit): ${purchase.invoiceNo}`,
          companyId: purchase.companyId,
        });
        await movement.save({ session });
      }

      const accountingService = require('./accountingService');
      const entry = await accountingService.onPurchaseBillPost(purchase, session);
      purchase.accountingEntryId = entry?._id;
      await purchase.save({ session });

      try {
        const outstandingEngine = require('./outstandingEngineService');
        await outstandingEngine.syncBillFromPurchase(companyId, purchase, session);
      } catch (syncErr) {
        console.warn('BillSettlement sync after purchase update:', syncErr.message);
      }

      try {
        const eventBus = require('../events/eventBus');
        eventBus.emitSafe('purchase.updated', {
          companyId: purchase.companyId?.toString?.() || purchase.companyId,
          purchaseId: purchase._id?.toString?.(),
          invoiceNo: purchase.invoiceNo,
          netAmount: purchase.netAmount,
          supplierId: purchase.supplierId?.toString?.() || purchase.supplierId,
        });
      } catch {
        /* event bus optional */
      }
      return purchase;
    } catch (error) {
      if (error && error.code === 11000) {
        const AppError = require('../utils/AppError');
        const fields = Object.keys(error.keyPattern || {});
        const field = fields[0] || '';
        if (field === 'lotId' || fields.includes('lotId')) {
          throw AppError.conflict('Stock lot conflict while saving. Please click Save once more.');
        }
        if (fields.includes('idempotencyKey')) {
          throw AppError.conflict('This purchase update was already processed. Refresh and try again.');
        }
        throw AppError.conflict(
          'This purchase could not be updated because a duplicate record already exists.'
        );
      }
      throw error;
    }
    }); // end withTransaction
  }

  async getPurchases(companyId, { page = 1, limit, startDate, endDate, status } = {}) {
    // No page size asked for = every bill, as getSales: the Purchase screen's bill list (and its book-wise serials)
    // read this, and a default of 100 left older bills out once a company had more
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
    const [purchases, total] = await Promise.all([
      Purchase.find(query)
        .populate('supplierId', 'name gstin state')
        .populate('items.itemId', 'name hsnCode gstRate')
        .sort({ date: -1, createdAt: -1 })
        .skip(skip)
        .limit(size)
        .lean(),
      Purchase.countDocuments(query)
    ]);

    return { purchases, total, page: size ? parseInt(page, 10) : 1, limit: size || total };
  }

  async getPurchaseById(id, companyId) {
    let purchase = null;
    if (id && mongoose.Types.ObjectId.isValid(id)) {
      purchase = await Purchase.findOne({ _id: id, companyId })
        .populate('supplierId', 'name gstin state city')
        .populate('items.itemId', 'name hsnCode gstRate unit');
    }
    if (!purchase && id) {
      const clean = String(id).trim();
      purchase = await Purchase.findOne({
        companyId,
        $or: [
          { invoiceNo: clean },
          { billNo: clean },
          { supplierInvoiceNo: clean }
        ]
      })
        .populate('supplierId', 'name gstin state city')
        .populate('items.itemId', 'name hsnCode gstRate unit');
    }
    if (!purchase) throw AppError.notFound('Purchase not found');
    return purchase;
  }

  async updatePurchaseStatus(id, companyId, status) {
    const validStatuses = ['active', 'cancelled', 'paid', 'partial'];
    if (!validStatuses.includes(status)) throw new Error(`Invalid status: ${status}`);
    if (status === 'cancelled') {
      return this.deletePurchase(id, companyId);
    }
    const purchase = await Purchase.findOneAndUpdate(
      { _id: id, companyId },
      { status },
      { new: true, runValidators: true }
    );
    if (!purchase) throw new Error('Purchase not found');
    return purchase;
  }

  /**
   * FIXED: Cancel now creates proper accounting reversal entry.
   */
  async deletePurchase(id, companyId) {
    return withTransaction(async (session) => {
      const purchase = await Purchase.findOne({ _id: id, companyId }).session(session);
      if (!purchase) throw new Error('Purchase not found');

      if (purchase.status === 'cancelled') {
        await Purchase.findOneAndUpdate(
          { _id: id, companyId },
          { isDeleted: true, deletedAt: new Date() },
          { session }
        );
        return { message: 'Purchase soft-deleted' };
      }

      if (Number(purchase.paidAmount || 0) > 0.01) {
        throw new Error(
          'Cannot cancel bill with payments applied. Reverse cash/bank payments against this bill first.'
        );
      }

      // Reverse journals + stock for any non-cancelled status (including paid)
      await this._reverseAccountingEntry(purchase, companyId, session);

      const { reversePurchaseStock } = require('../utils/inventoryStockHelper');
      await reversePurchaseStock(session, purchase, companyId);

      purchase.status = 'cancelled';
      await purchase.save({ session });

      const outstandingEngine = require('./outstandingEngineService');
      await outstandingEngine.syncBillFromPurchase(companyId, purchase, session);

      return purchase;
    }); // end withTransaction
  }
}

module.exports = new PurchaseService();
