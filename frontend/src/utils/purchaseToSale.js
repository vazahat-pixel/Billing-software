/**
 * Selling a purchase later: the operator types the purchase number in the sale bill and the lines come in,
 * the same lines "Direct Sale" brings from the purchase window.
 */
const text = (v) => String(v ?? '').trim();
const idOf = (v) => String(v?._id || v?.id || v || '');

/** The bill's serial in its book: JSM's SRAL_NO, else the part of the number before "/" ("31/1105" -> 31). */
export const purchaseSerial = (p) => {
  if (Number(p?.jsmSralNo) > 0) return Number(p.jsmSralNo);
  const n = parseInt(String(p?.vNo || p?.invoiceNo || '').replace(/-OFF.*$/i, '').split('/')[0].replace(/\D/g, ''), 10);
  return Number.isNaN(n) ? 0 : n;
};

const fyOf = (date) => {
  const d = new Date(date || Date.now());
  return d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
};
const linesOf = (p) => (Array.isArray(p?.items) ? p.items : []).filter((i) => i && (i.itemId || i.desc));

/**
 * Purchases the typed number can mean: its serial (SrNo), its full number ("31/98") or the supplier's bill
 * number. Serials repeat per book, so there can be several. The sale date's financial year comes first;
 * older years are offered only when that year has none.
 */
export function findPurchasesByNo(purchases, typed, saleDate) {
  const q = text(typed).replace(/^PUR#/i, '').trim().toLowerCase();
  if (!q) return [];
  const isNum = /^\d+$/.test(q);
  const hits = (purchases || []).filter((p) => {
    if (String(p?.status || '').toLowerCase() === 'cancelled' || !linesOf(p).length) return false;
    return (isNum && !/^PUR-OS/i.test(text(p.invoiceNo)) && purchaseSerial(p) === Number(q))
      || text(p.invoiceNo).toLowerCase() === q
      || text(p.supplierInvoiceNo).toLowerCase() === q;
  });
  const fy = fyOf(saleDate);
  const thisYear = hits.filter((p) => fyOf(p.date) === fy);
  return (thisYear.length ? thisYear : hits).sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

/**
 * A purchase's lines as sale lines. Rate and amount both come from the purchase, as in JSM's sale form
 * (Tran_Sales1.CopyPurchaseBillNumber), so they always agree; the operator then types the sale rate.
 * The item's own sale rate is used only for a line bought without rate and amount.
 */
export function purchaseLinesForSale(lines, items = []) {
  return (lines || []).filter((i) => i && (i.itemId || i.desc)).map((item) => {
    const master = items.find((it) => idOf(it) === idOf(item.itemId));
    const rate = Number(item.rate) || (Number(item.amount) ? 0 : Number(master?.salesRate || 0));
    return {
      itemId: item.itemId?._id || item.itemId || '',
      itemName: item.itemName || item.itemId?.itemName || item.itemId?.name || master?.name || '',
      desc: item.desc || '',
      fold: Number(item.fold || 0),
      cut: Number(item.cut || 0),
      pcs: Number(item.pcs || 0),
      mts: Number(item.mts || 0),
      rate,
      saleRate: rate,
      unit: String(item.unit || item.itemId?.unit || master?.unit || 'MTRS').toUpperCase(),
      amount: Number(item.amount || 0),
      gstPer: Number(item.gstPer ?? master?.gstRate ?? 0),
      gstAmt: Number(item.gstAmt || 0),
      pcsDetails: Array.isArray(item.pcsDetails) ? item.pcsDetails : [],
    };
  });
}

/**
 * Sale bills already made from this purchase: they carry PUR#<serial> and one of its items (the same serial in
 * another book has other items). Stock lots cannot tell this: a sale takes the oldest stock of the item first.
 */
export function salesOfPurchase(purchase, sales) {
  const no = String(purchaseSerial(purchase) || text(purchase?.invoiceNo)).toLowerCase();
  const own = new Set(linesOf(purchase).map((i) => idOf(i.itemId)).filter(Boolean));
  return (sales || []).filter((s) => String(s?.status || '').toLowerCase() !== 'cancelled'
    && text(s?.challanNo).toLowerCase() === `pur#${no}`
    && fyOf(s.date) >= fyOf(purchase?.date)
    && (s.items || []).some((i) => own.has(idOf(i.itemId))));
}
