const TYPE_TO_GROUP = {
  Customer: 'SUNDRY DEBTORS',
  Supplier: 'SUNDRY CREDITORS',
  Broker: 'BROKER',
  'Job Worker': 'JOB WORKER',
  Both: 'SUNDRY DEBTORS'
};

export const normalizeParty = (party) => {
  if (!party) return party;
  const id = party._id || party.id;
  const type = party.type || 'Customer';
  return {
    ...party,
    _id: id,
    id,
    station: party.station || party.city || '',
    city: party.city || party.station || '',
    group: party.group || TYPE_TO_GROUP[type] || 'SUNDRY DEBTORS',
    type,
    openingBalance: party.openingBalance ?? 0,
    openingBalanceType: party.openingBalanceType || 'Dr'
  };
};

export const normalizeItem = (item) => {
  if (!item) return item;
  const id = item._id || item.id;
  return {
    ...item,
    _id: id,
    id,
    itemName: item.itemName || item.name || '',
    name: item.name || item.itemName || '',
    itemCode: item.itemCode || '',
    salesRate: item.salesRate ?? item.saleRate ?? 0,
    purchaseRate: item.purchaseRate ?? item.purRate ?? 0,
    purRate: item.purRate ?? item.purchaseRate ?? 0,
    mrp: item.mrp ?? 0,
    openingPcs: item.openingPcs ?? item.opPcs ?? 0,
    openingQty: item.openingQty ?? item.opQty ?? item.openingStock ?? 0,
    openingRate: item.openingRate ?? item.opRate ?? 0,
    openingValue: item.openingValue ?? item.opValue ?? 0,
    cut: item.cut ?? 0,
    gstTaxLabel: item.gstTaxLabel || '',
    categoryLabel: item.categoryLabel || item.group || item.category || '',
    ewayBillProductName: item.ewayBillProductName || '',
    description: item.description || '',
    imageUrl: item.imageUrl || '',
  };
};

export const normalizeSale = (sale) => {
  if (!sale) return sale;
  const id = sale._id || sale.id;
  const taxable = sale.taxableAmount ?? sale.totals?.subtotal ?? sale.totals?.taxableValue ?? 0;
  const gst = sale.gstAmount ?? 0;
  const net = sale.netAmount ?? sale.totals?.total ?? taxable + gst;
  const halfGst = gst / 2;
  return {
    ...sale,
    _id: id,
    id,
    status: sale.status || 'active',
    totals: sale.totals || {
      subtotal: taxable,
      taxableValue: taxable,
      cgst: halfGst,
      sgst: halfGst,
      igst: gst,
      total: net
    }
  };
};

export const cleanVNo = (val) => {
  if (val == null || val === '') return '';
  let str = String(val).trim();
  // Strip offline suffix (e.g. "68-OFF4402" -> "68")
  if (str.includes('-OFF')) {
    str = str.replace(/-OFF.*$/i, '').trim();
  }
  const num = parseInt(str.replace(/\D/g, ''), 10);
  if (!isNaN(num)) {
    if (num >= 2000000000 && num <= 2099999999) {
      const seq = num % 10000;
      return String(seq > 0 ? seq : num);
    }
    // Prevent giant concatenated numbers > 100000
    if (num >= 100000) {
      const match = str.match(/(\d+)$/);
      if (match) {
        const trail = parseInt(match[1], 10);
        if (!isNaN(trail) && trail < 100000) return String(trail);
      }
    }
  }
  return str;
};

export const normalizePurchase = (purchase) => {
  if (!purchase) return purchase;
  const id = purchase._id || purchase.id;
  const taxable = purchase.taxableAmount ?? purchase.totals?.subtotal ?? purchase.totals?.taxableValue ?? 0;
  const gst = purchase.gstAmount ?? 0;
  const net = purchase.netAmount ?? purchase.totals?.total ?? taxable + gst;
  const halfGst = gst / 2;
  const vNo = cleanVNo(purchase.vNo || purchase.invoiceNo);
  return {
    ...purchase,
    _id: id,
    id,
    vNo: vNo || purchase.vNo,
    status: purchase.status || 'active',
    totals: purchase.totals || {
      subtotal: taxable,
      taxableValue: taxable,
      cgst: halfGst,
      sgst: halfGst,
      igst: gst,
      total: net
    }
  };
};

export const normalizeUser = (user) => {
  if (!user) return user;
  // Session refresh used to pass the raw { user: profile } body through.
  // That dropped name, role, and company onto a nested key and the header
  // fell back to "Company" / "User" / "access".
  const src =
    user.user &&
    typeof user.user === 'object' &&
    !user.email &&
    !user.name &&
    !user.companyId &&
    (user.user.email || user.user.name || user.user.companyId || user.user.id)
      ? user.user
      : user;
  const platformRole =
    src.role === 'super_admin' || src.role === 'user'
      ? src.role
      : 'user';
  const settings = src.settings || src.companySettings || null;
  return {
    ...src,
    id: src._id || src.id,
    role: platformRole,
    companyRole: src.companyRole || 'owner',
    companyId: src.companyId || src.company?._id || src.company?.id || null,
    companyName:
      src.companyName ||
      src.company?.name ||
      settings?.legalName ||
      settings?.shortName ||
      ''
  };
};

export const normalizeVoucher = (voucher) => {
  if (!voucher) return voucher;
  const id = voucher._id || voucher.id;
  const type = voucher.type || (voucher.voucherNo?.startsWith('RV') ? 'Receipt' : 'Payment');
  return {
    ...voucher,
    _id: id,
    id,
    type,
    voucherNo: voucher.voucherNo || voucher.invoiceNo || '',
    amount: voucher.amount ?? voucher.totalAmount ?? 0,
    offlinePending: !!voucher.offlinePending
  };
};

export const normalizeInventoryLot = (lot) => {
  if (!lot) return lot;
  const id = lot._id || lot.id;
  return {
    ...lot,
    _id: id,
    id,
    itemName: lot.itemName || lot.itemId?.name || lot.name || '',
    qty: lot.qty ?? lot.quantity ?? lot.balanceQty ?? 0,
    balanceQty: lot.balanceQty ?? lot.qty ?? lot.quantity ?? 0
  };
};
