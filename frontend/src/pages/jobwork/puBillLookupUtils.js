/**
 * Build Pu.BillNo lookup rows from open inventory lots + purchase bills.
 */
export function buildPuBillRows({ inventoryLots = [], purchases = [], items = [], weaver = '' } = {}) {
  const weaverKey = String(weaver || '').trim().toLowerCase();
  const rows = [];
  let sral = 0;

  const idOf = (v) => String(v?._id || v || '');
  const keyOf = (v) => String(v || '').trim().toLowerCase();
  const lotBillNo = (lot) => keyOf(lot.invoiceNo || lot.purchaseInvoiceNo || lot.supplierInvoiceNo);
  const lots = inventoryLots || [];

  // Index inventory lots by purchase, by lot code / id, and by item
  const lotsOfPurchase = new Map();
  const lotsOfItem = new Map();
  const lotByCode = new Map();
  const push = (map, key, lot) => { if (key) map.set(key, [...(map.get(key) || []), lot]); };
  lots.forEach((lot) => {
    push(lotsOfPurchase, idOf(lot.purchaseId), lot);
    push(lotsOfItem, idOf(lot.itemId), lot);
    if (lot.lotId) lotByCode.set(String(lot.lotId), lot);
    if (lot._id || lot.id) lotByCode.set(String(lot._id || lot.id), lot);
  });
  const usedLots = new Set();

  // The stock lot behind a purchase line: never a lot that belongs to another purchase, and never the same lot for
  // two lines — else the bill's own lot stays unmatched and the bill shows twice in the list.
  const lotForLine = (pid, billNo, li) => {
    const code = String(li.lotId?._id || li.lotId || '');
    const itemId = idOf(li.itemId);
    const free = (lot) => lot && !usedLots.has(lot);
    const notOthers = (lot) => !idOf(lot.purchaseId) || idOf(lot.purchaseId) === pid;
    const own = (pid && lotsOfPurchase.get(pid)) || [];
    const byCode = code ? lotByCode.get(code) : null;
    const sameItem = itemId ? (lotsOfItem.get(itemId) || []).filter((l) => !idOf(l.purchaseId)) : [];
    const found = (free(byCode) && notOthers(byCode) ? byCode : null)
      || own.find((l) => free(l) && itemId && idOf(l.itemId) === itemId)
      || (itemId ? null : own.find(free))
      || sameItem.find((l) => free(l) && billNo && lotBillNo(l) === keyOf(billNo))
      || null;
    if (found) {
      usedLots.add(found);
      return found;
    }
    // one lot for several lines of the bill, or no lot of its own (older data): the item's lot no purchase owns
    return (itemId && own.find((l) => idOf(l.itemId) === itemId)) || sameItem.find((l) => !lotBillNo(l)) || null;
  };

  const itemNameOf = (itemObj) => {
    const found = (items || []).find((i) => String(i._id || i.id) === String(itemObj.itemId?._id || itemObj.itemId || ''));
    return found?.itemName || found?.name || itemObj.itemName || 'Item';
  };

  const seenPurchases = new Set();
  const processPurchaseList = (list, filterWeaver = true) => {
    (list || []).forEach((p) => {
      const pid = String(p._id || p.id || '');
      if (pid && seenPurchases.has(pid)) return;
      seenPurchases.add(pid);
      const supplierName = p.supplierId?.name || p.supplierName || p.partyName || p.weaver || '';

      if (filterWeaver && weaverKey) {
        const supLower = supplierName.trim().toLowerCase();
        if (!supLower || (supLower !== weaverKey && !supLower.includes(weaverKey) && !weaverKey.includes(supLower))) {
          return;
        }
      }

      const billNo = p.invoiceNo || p.supplierInvoiceNo || p.billNo || '';
      const lineItems = Array.isArray(p.items) && p.items.length > 0
        ? p.items
        : [{
            lotId: p.lotId || p.invoiceNo || p.billNo || '',
            itemId: p.itemId || '',
            pcs: p.pcs || p.totalPcs || 0,
            mts: p.mts || p.totalMtrs || p.qty || 0,
            kgs: p.kgs || p.totalKgs || 0,
            rate: p.rate || p.purchaseRate || 0,
            itemName: p.itemName || p.description || 'Purchase Item',
          }];

      lineItems.forEach((li, idx) => {
        const lotCode = String(li.lotId || '');
        const itemId = String(li.itemId?._id || li.itemId || '');
        const lot = lotForLine(pid, billNo, li);

        const origPcs = Number(li.pcs ?? (lot ? (lot.totalPcs || lot.pcs || 0) : 0));
        const origMts = Number(li.mts ?? (lot ? (lot.totalMtrs || lot.mts || 0) : 0));

        const balPcs = lot ? Number(lot.remainingPcs ?? 0) : Number(li.pcs ?? 0);
        const balMts = lot ? Number(lot.remainingMtrs ?? 0) : Number(li.mts ?? 0);
        const balKgs = lot ? Number(lot.remainingKgs ?? lot.totalKgs ?? 0) : Number(li.kgs ?? 0);

        const issuedPcs = Math.max(0, origPcs - balPcs);
        const issuedMts = Math.max(0, Number((origMts - balMts).toFixed(3)));

        const puRate = Number(lot?.rate ?? li.rate ?? li.purchaseRate ?? p.rate ?? 0);
        const resolvedItemId = itemId || lot?.itemId?._id || lot?.itemId || '';
        const resolvedItemName = lot
          ? (lot.itemName || lot.itemId?.name || lot.itemId?.itemName || itemNameOf(li))
          : itemNameOf(li);

        rows.push({
          id: `${pid}_${billNo}_line${idx}_${sral}`,
          sralNo: ++sral,
          billNo,
          billDt: p.date || p.createdAt || lot?.createdAt || '',
          srNo: idx + 1,
          itemId: resolvedItemId,
          itemName: resolvedItemName,
          origPcs,
          issuedPcs,
          availPcs: balPcs,
          origMts,
          issuedMts,
          availMts: balMts,
          balPcs,
          balMts,
          balKgs,
          puRate,
          pcs: origPcs,
          mts: origMts,
          lrNo: p.lrNo || '',
          transport: p.transport || '',
          lotId: lot?._id || lot?.id || '',
          lotCode: lotCode || lot?.lotId || billNo,
          purchaseId: pid,
          supplierName,
          weaver: supplierName,
        });
      });
    });
  };

  // If weaverKey is specified, strictly filter by weaver only
  if (weaverKey) {
    processPurchaseList(purchases, true);
  } else {
    // If no weaver specified, include all purchase bills
    processPurchaseList(purchases, false);
  }

  // Index purchases by ID for accurate lot supplier resolution
  const purchaseById = new Map((purchases || []).map((p) => [String(p._id || p.id), p]));

  // Also include standalone inventoryLots not already represented by purchase rows
  const processedLotIds = new Set(rows.map((r) => String(r.lotId)).filter(Boolean));
  (inventoryLots || []).forEach((lot) => {
    const lotIdStr = String(lot._id || lot.id || '');
    if (lotIdStr && processedLotIds.has(lotIdStr)) return;

    const pid = String(lot.purchaseId?._id || lot.purchaseId || '');
    const purchase = pid ? purchaseById.get(pid) : null;
    const supplierName =
      lot.weaver ||
      purchase?.supplierId?.name ||
      purchase?.supplierName ||
      purchase?.partyName ||
      lot.supplierName ||
      lot.partyName ||
      lot.supplierId?.name ||
      '';

    if (weaverKey) {
      const supLower = supplierName.trim().toLowerCase();
      // If lot has no supplier info, or doesn't match selected weaver, exclude it!
      if (!supLower || (supLower !== weaverKey && !supLower.includes(weaverKey) && !weaverKey.includes(supLower))) {
        return;
      }
    }

    const billNo = lot.invoiceNo || lot.purchaseInvoiceNo || lot.supplierInvoiceNo || lot.lotId || '';

    const origPcs = Number(lot.totalPcs || lot.pcs || 0);
    const origMts = Number(lot.totalMtrs || lot.mts || 0);

    const balPcs = Number(lot.remainingPcs ?? 0);
    const balMts = Number(lot.remainingMtrs ?? 0);
    const balKgs = Number(lot.remainingKgs ?? lot.totalKgs ?? 0);

    const issuedPcs = Math.max(0, origPcs - balPcs);
    const issuedMts = Math.max(0, Number((origMts - balMts).toFixed(3)));

    const puRate = Number(lot.rate || lot.purchaseRate || lot.avgRate || 0);
    const resolvedItemId = String(lot.itemId?._id || lot.itemId || '');
    const resolvedItemName = lot.itemName || lot.itemId?.name || lot.itemId?.itemName || 'Item';

    rows.push({
      id: `lot_${lotIdStr}_${sral}`,
      sralNo: ++sral,
      billNo: billNo || lot.lotId || 'LOT',
      billDt: lot.createdAt || lot.date || '',
      srNo: 1,
      itemId: resolvedItemId,
      itemName: resolvedItemName,
      origPcs,
      issuedPcs,
      availPcs: balPcs,
      origMts,
      issuedMts,
      availMts: balMts,
      balPcs,
      balMts,
      balKgs,
      puRate,
      pcs: origPcs,
      mts: origMts,
      lrNo: purchase?.lrNo || lot.lrNo || '',
      transport: purchase?.transport || lot.transport || '',
      lotId: lotIdStr,
      lotCode: lot.lotId || billNo,
      purchaseId: String(lot.purchaseId?._id || lot.purchaseId || ''),
      supplierName,
      weaver: supplierName,
    });
  });

  return rows
    .sort((a, b) => {
      const da = new Date(a.billDt || 0).getTime();
      const db = new Date(b.billDt || 0).getTime();
      return db - da;
    })
    .map((r, i) => ({ ...r, sralNo: i + 1 }));
}

/**
 * LR No / Transport when the challan's purchase changes: the new bill's own values win, a value that came from the
 * earlier bill is cleared (never carried to another lot), and what the user typed stays.
 */
export function dispatchFromPurchase(form, source, billNo) {
  const pick = (current, auto, incoming) => incoming || (current && current !== auto ? current : '');
  const lrNo = source?.lrNo || '';
  const transport = source?.transport || '';
  return {
    lrNo: pick(form.lrNo, form.autoLrNo, lrNo),
    transport: pick(form.transport, form.autoTransport, transport),
    autoLrNo: lrNo,
    autoTransport: transport,
    autoBillNo: String(billNo || '').trim(),
  };
}

export function fmtBillDate(d) {
  if (!d) return '';
  const raw = String(d).includes('T') ? String(d).split('T')[0] : d;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return String(d);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yyyy = dt.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}
