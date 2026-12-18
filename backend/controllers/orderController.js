const Order = require('../models/Order');

async function generateOrderNo(companyId, type) {
  const existing = await Order.find({ companyId, orderType: type }).select('orderNo').lean();
  let maxNum = 0;
  for (const o of existing) {
    const m = /(\d+)$/.exec(String(o.orderNo || '').trim());
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  }
  return String(maxNum + 1);
}

/** Boxes of the JSM order form that only travel with the order: the same for a new and an edited one. */
const formExtras = (b) => ({
  deliveryPartyId: b.deliveryPartyId || null,
  deliveryName: b.deliveryName || '',
  remarks2: b.remarks2 || '',
  detail: b.detail || '',
  addLess: (Array.isArray(b.addLess) ? b.addLess : []).map((a) => ({
    key: String(a.key || ''), sign: a.sign === '-' ? '-' : '+', per: parseFloat(a.per) || 0, amount: parseFloat(a.amount) || 0,
  })),
});

const POPULATE = [
  { path: 'partyId' },
  { path: 'deliveryPartyId', select: 'name' },
  { path: 'brokerId', select: 'name' },
  { path: 'items.itemId' },
];

exports.createOrder = async (req, res) => {
  try {
    const companyId = req.companyId;
    const {
      orderType, orderNo, partyId, date, dueDays, dueDate,
      brokerId, brokerName, haste, city, transport, gstType,
      remarks, grossAmount, totalAdd, totalLess, roundOff, items, totalAmount, lastYear,
    } = req.body;

    if (!orderType || !partyId || !items || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Type, party, and items are required' });
    }

    const calculatedGross = items.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
    const addAmt = parseFloat(totalAdd) || 0;
    const lessAmt = parseFloat(totalLess) || 0;
    const rdAmt = parseFloat(roundOff) || 0;
    const netAmt = totalAmount != null ? parseFloat(totalAmount) : Math.max(0, calculatedGross + addAmt - lessAmt + rdAmt);
    const finalOrderNo = String(orderNo || '').trim() || await generateOrderNo(companyId, orderType);

    const created = await Order.create({
      companyId,
      orderType,
      orderNo: finalOrderNo,
      partyId,
      date: date || new Date(),
      dueDays: parseInt(dueDays, 10) || 0,
      dueDate: dueDate || null,
      brokerId: brokerId || null,
      brokerName: brokerName || '',
      haste: haste || '',
      city: city || '',
      transport: transport || '',
      gstType: gstType || '',
      remarks: remarks || '',
      grossAmount: grossAmount != null ? parseFloat(grossAmount) : calculatedGross,
      totalAdd: addAmt,
      totalLess: lessAmt,
      roundOff: rdAmt,
      ...formExtras(req.body),
      items,
      totalAmount: netAmt,
      lastYear: lastYear || '',
      status: 'Open',
    });

    const populated = await Order.findById(created._id).populate(POPULATE);
    res.status(201).json({ success: true, data: populated || created });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'An order with this number already exists' });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateOrder = async (req, res) => {
  try {
    const companyId = req.companyId;
    const { id } = req.params;
    const {
      orderNo, partyId, date, dueDays, dueDate,
      brokerId, brokerName, haste, city, transport, gstType,
      remarks, grossAmount, totalAdd, totalLess, roundOff, items, totalAmount,
    } = req.body;

    if (!partyId || !items || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Party and items are required' });
    }

    const calculatedGross = items.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
    const addAmt = parseFloat(totalAdd) || 0;
    const lessAmt = parseFloat(totalLess) || 0;
    const rdAmt = parseFloat(roundOff) || 0;
    const netAmt = totalAmount != null ? parseFloat(totalAmount) : Math.max(0, calculatedGross + addAmt - lessAmt + rdAmt);

    const updated = await Order.findOneAndUpdate(
      { _id: id, companyId },
      {
        ...(orderNo ? { orderNo: String(orderNo).trim() } : {}),
        partyId,
        date: date || new Date(),
        dueDays: parseInt(dueDays, 10) || 0,
        dueDate: dueDate || null,
        brokerId: brokerId || null,
        brokerName: brokerName || '',
        haste: haste || '',
        city: city || '',
        transport: transport || '',
        gstType: gstType || '',
        remarks: remarks || '',
        grossAmount: grossAmount != null ? parseFloat(grossAmount) : calculatedGross,
        totalAdd: addAmt,
        totalLess: lessAmt,
        roundOff: rdAmt,
        ...formExtras(req.body),
        items,
        totalAmount: netAmt,
      },
      { new: true }
    ).populate(POPULATE);

    if (!updated) return res.status(404).json({ success: false, message: 'Order not found' });
    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'An order with this number already exists' });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.deleteOrder = async (req, res) => {
  try {
    const companyId = req.companyId;
    const { id } = req.params;
    const deleted = await Order.findOneAndDelete({ _id: id, companyId });
    if (!deleted) return res.status(404).json({ success: false, message: 'Order not found' });
    res.status(200).json({ success: true, data: { _id: id } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.getOrders = async (req, res) => {
  try {
    const companyId = req.companyId;
    const { orderType } = req.query;

    const filter = { companyId };
    if (orderType) {
      filter.orderType = orderType;
    }

    const list = await Order.find(filter).populate(POPULATE).sort({ date: 1, orderNo: 1 });
    res.status(200).json({ success: true, data: list });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateOrderStatus = async (req, res) => {
  try {
    const companyId = req.companyId;
    const { id } = req.params;
    const { status } = req.body;

    if (!['Open', 'Closed'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    const order = await Order.findOneAndUpdate(
      { _id: id, companyId },
      { status },
      { new: true }
    ).populate(POPULATE);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    res.status(200).json({ success: true, data: order });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
