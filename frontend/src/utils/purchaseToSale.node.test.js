// Run: node --test src/utils/purchaseToSale.node.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPurchasesByNo, purchaseLinesForSale, salesOfPurchase, purchaseSerial } from './purchaseToSale.js';

const line = { itemId: 'i1', pcs: 6, mts: 150.66, rate: 260, amount: 39171.6, gstPer: 5, unit: 'MTRS' };
const P = [
  { _id: 'g', invoiceNo: '31/98', jsmSralNo: 31, bookId: 'GREY PURCHASE', supplierInvoiceNo: '360', date: '2026-11-21', items: [line] },
  { _id: 'k', invoiceNo: '31/149', jsmSralNo: 31, bookId: 'PACKING PURCHASE', supplierInvoiceNo: '77', date: '2026-10-01', items: [line] },
  { _id: 'old', invoiceNo: '31/98/2025', jsmSralNo: 31, bookId: 'GREY PURCHASE', supplierInvoiceNo: '12', date: '2025-08-01', items: [line] },
  { _id: 'y25', invoiceNo: '90/98/2025', jsmSralNo: 90, bookId: 'GREY PURCHASE', supplierInvoiceNo: 'A/9', date: '2025-08-02', items: [line] },
  { _id: 'os', invoiceNo: 'PUR-OS-SCC27-31', date: '2026-05-01', items: [line] },
  { _id: 'c', invoiceNo: '32/98', jsmSralNo: 32, status: 'Cancelled', date: '2026-11-22', items: [line] },
];
const ids = (l) => l.map((p) => p._id);

test('a typed number finds the serial in every book of the sale year, newest first', () => {
  assert.deepEqual(ids(findPurchasesByNo(P, '31', '2026-12-28')), ['g', 'k']);
  assert.deepEqual(ids(findPurchasesByNo(P, ' PUR#31 ', '2026-12-28')), ['g', 'k']);
  assert.deepEqual(ids(findPurchasesByNo(P, '31/149', '2026-12-28')), ['k']);
});
test('supplier bill number works; an older year only when this year has none; cancelled never', () => {
  assert.deepEqual(ids(findPurchasesByNo(P, '360', '2026-12-28')), ['g']);
  assert.deepEqual(ids(findPurchasesByNo(P, 'a/9', '2026-12-28')), ['y25']);
  assert.deepEqual(ids(findPurchasesByNo(P, '90', '2026-12-28')), ['y25']);
  assert.deepEqual(findPurchasesByNo(P, '32', '2026-12-28'), []);
  assert.deepEqual(findPurchasesByNo(P, '', '2026-12-28'), []);
});
test('rate and amount both come from the purchase, as JSM; the item sale rate only when there is neither', () => {
  const master = [{ _id: 'i1', salesRate: 300 }];
  const [same] = purchaseLinesForSale([line], master);
  assert.deepEqual([same.saleRate, same.amount], [260, 39171.6]);
  assert.equal(purchaseLinesForSale([{ ...line, rate: 0, amount: 0 }], master)[0].saleRate, 300);
  assert.equal(purchaseLinesForSale([{ ...line, rate: 0 }], master)[0].saleRate, 0);
  const [l] = purchaseLinesForSale([line, {}], []);
  assert.deepEqual([l.saleRate, l.mts, l.pcs, l.gstPer], [260, 150.66, 6, 5]);
});
test('sale bills already made from the purchase: same PUR# and a shared item, not cancelled', () => {
  const sale = (o) => ({ invoiceNo: '9', date: '2026-12-01', challanNo: 'PUR#31', items: [{ itemId: { _id: 'i1' } }], ...o });
  assert.equal(salesOfPurchase(P[0], [sale()]).length, 1);
  assert.equal(salesOfPurchase(P[0], [sale({ challanNo: 'PUR#32' }), sale({ status: 'cancelled' }), sale({ items: [{ itemId: 'x' }] }), sale({ date: '2025-12-01' }), sale({ challanNo: '' })]).length, 0);
  assert.equal(purchaseSerial({ invoiceNo: '38/149' }), 38);
});
