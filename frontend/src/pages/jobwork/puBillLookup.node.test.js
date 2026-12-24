import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPuBillRows, dispatchFromPurchase } from './puBillLookupUtils.js';

test('buildPuBillRows prefills lrNo and transport from matching purchase when lot omits them', () => {
  const inventoryLots = [{
    _id: 'lot1',
    lotId: 'LOT-42',
    purchaseId: 'pur1',
    itemId: { _id: 'it1', name: 'GRAY FABRIC' },
    totalPcs: 12,
    remainingPcs: 12,
    totalQty: 1200,
    remainingQty: 1200,
    rate: 45,
    status: 'Available',
  }];
  const purchases = [{
    _id: 'pur1',
    invoiceNo: 'PU-77',
    date: '2026-06-01',
    lrNo: 'LR-9988',
    transport: 'SHREE ROADWAYS',
    supplierId: { name: 'WEAVER CO' },
    items: [{ _id: 'pi1', lotId: 'lot1', itemId: 'it1', pcs: 12, mts: 1200, rate: 45 }],
  }];
  const rows = buildPuBillRows({ inventoryLots, purchases });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lrNo, 'LR-9988');
  assert.equal(rows[0].transport, 'SHREE ROADWAYS');
  assert.equal(rows[0].billNo, 'PU-77');
});

test('LR No never carries from one purchase to another, but a typed one stays', () => {
  const first = { lrNo: '', transport: '', ...dispatchFromPurchase({}, { lrNo: 'LR-1', transport: 'T1' }, 'PU-1') };
  assert.equal(first.lrNo, 'LR-1');
  const second = dispatchFromPurchase(first, {}, 'PU-2');
  assert.deepEqual([second.lrNo, second.transport], ['', '']);
  assert.equal(dispatchFromPurchase({ ...first, lrNo: 'MY-9' }, {}, 'PU-2').lrNo, 'MY-9');
  assert.equal(dispatchFromPurchase(first, { lrNo: 'LR-2' }, 'PU-2').lrNo, 'LR-2');
});

const pur = (id, no, items, extra = {}) => ({ _id: id, invoiceNo: no, date: '2026-06-01', supplierId: { name: 'W1' }, items, ...extra });
const lotOf = (id, pid, itemId, mts, extra = {}) => ({ _id: id, lotId: `LOT-${id}`, purchaseId: pid, itemId: { _id: itemId, name: itemId }, totalMtrs: mts, remainingMtrs: mts, ...extra });

test('a bill shows once: its line takes its own lot, not another purchase\'s lot of the same item', () => {
  const inventoryLots = [lotOf('a', 'p1', 'i1', 100), lotOf('b', 'p2', 'i1', 60)];
  const purchases = [pur('p1', '2021', [{ itemId: 'i1', mts: 100 }]), pur('p2', '2022', [{ itemId: 'i1', mts: 60 }])];
  const rows = buildPuBillRows({ inventoryLots, purchases });
  assert.deepEqual(rows.map((r) => [r.billNo, r.lotId, r.balMts]).sort(), [['2021', 'a', 100], ['2022', 'b', 60]]);
});

test('two lines of the same item in one bill keep their own lots', () => {
  const inventoryLots = [lotOf('a', 'p1', 'i1', 100), lotOf('b', 'p1', 'i1', 60)];
  const purchases = [pur('p1', '2022', [{ itemId: 'i1', mts: 100 }, { itemId: 'i1', mts: 60 }])];
  const rows = buildPuBillRows({ inventoryLots, purchases });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.lotId).sort(), ['a', 'b']);
});

test('a lot carrying only the bill number, or a purchase loaded twice, does not repeat the bill', () => {
  const inventoryLots = [lotOf('a', null, 'i1', 100, { invoiceNo: '2022' })];
  const p = pur('p1', '2022', [{ itemId: 'i1', mts: 100 }]);
  const rows = buildPuBillRows({ inventoryLots, purchases: [p, { ...p }] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lotId, 'a');
});

test('a purchase without a lot never borrows another purchase\'s lot', () => {
  const rows = buildPuBillRows({
    inventoryLots: [lotOf('a', 'p1', 'i1', 100)],
    purchases: [pur('p1', '2021', [{ itemId: 'i1', mts: 100 }]), pur('p2', '2022', [{ itemId: 'i1', mts: 60 }])],
  });
  assert.deepEqual(rows.map((r) => [r.billNo, r.lotId, r.balMts]).sort(), [['2021', 'a', 100], ['2022', '', 60]]);
});
