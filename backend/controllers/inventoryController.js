const inventoryService = require('../services/inventoryService');
const InventoryLot = require('../models/InventoryLot');

exports.getInventory = async (req, res) => {
  try {
    const companyId = req.companyId || req.query.companyId;
    const inventory = await inventoryService.getInventory(companyId);
    res.status(200).json({ success: true, data: inventory });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getLotsByItem = async (req, res) => {
  try {
    const { itemId, page, limit } = req.query;
    const companyId = req.companyId || req.query.companyId;
    const filter = { companyId };
    if (itemId) filter.itemId = itemId;
    const lim = limit != null ? Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500) : null;
    if (lim != null) {
      const p = Math.max(parseInt(page, 10) || 1, 1);
      const [items, total] = await Promise.all([
        InventoryLot.find(filter).sort({ createdAt: -1 }).skip((p - 1) * lim).limit(lim).lean(),
        InventoryLot.countDocuments(filter),
      ]);
      return res.status(200).json({ success: true, data: { items, total, page: p, limit: lim } });
    }
    const lots = await InventoryLot.find(filter).sort({ createdAt: -1 });
    res.status(200).json({ success: true, data: lots });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getLotDetails = async (req, res) => {
  try {
    const { lotId } = req.params;
    const companyId = req.companyId || req.query.companyId;
    const details = await inventoryService.getLotDetails(lotId, companyId);
    res.status(200).json({ success: true, data: details });
  } catch (error) {
    res.status(404).json({ success: false, message: error.message });
  }
};

exports.getItemStock = async (req, res) => {
  try {
    const { itemId } = req.params;
    const companyId = req.companyId || req.query.companyId;
    const stock = await inventoryService.getStockByItem(itemId, companyId);
    res.status(200).json({ success: true, data: stock });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getStockSummary = async (req, res) => {
  try {
    const companyId = req.companyId || req.query.companyId;
    const summary = await inventoryService.getStockSummary(companyId);
    res.status(200).json({ success: true, data: summary });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.createOpeningStock = async (req, res) => {
  try {
    const lot = await inventoryService.createOpeningStock({
      ...req.body,
      companyId: req.companyId
    });
    res.status(201).json({ success: true, data: lot });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};
