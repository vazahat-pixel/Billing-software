import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLine, orderTotals, lineStatus, nextOrderNo } from './orderCalc.js';

test('order line: qty from cut x pcs, amount by unit', () => {
  assert.equal(computeLine({ pcs: 10, cut: 5.5, rate: 20, unit: 'MTRS' }, 'pcs').mts, 55);
  assert.equal(computeLine({ pcs: 10, cut: 5.5, rate: 20, unit: 'MTRS' }, 'pcs').amount, 1100);
  assert.equal(computeLine({ pcs: 10, mts: 55, rate: 20, unit: 'PCS' }).amount, 200);
  assert.equal(computeLine({ pcs: 10, mts: 60, cut: 5.5, rate: 20, unit: 'Mts' }, 'rate').mts, 60); // a typed qty stays
});

test('order totals: add, less, round off, net', () => {
  const t = orderTotals([{ pcs: 2, mts: 10, amount: 1000.4 }], [
    { sign: '+', per: 5 }, { sign: '+', amount: 10 }, { sign: '-', per: 2 }, { sign: '-', amount: '' },
  ]);
  assert.deepEqual(t, { pcs: 2, mts: 10, gross: 1000.4, totalAdd: 60.02, totalLess: 20.01, roundOff: -0.41, net: 1040 });
});

test('clear / pending and next number', () => {
  assert.equal(lineStatus({ mts: 100, shippedMts: 100 }, { status: 'Open' }, true), 'C');
  assert.equal(lineStatus({ mts: 100, shippedMts: 40 }, { status: 'Open' }, true), 'P');
  assert.equal(lineStatus({ mts: 100 }, { status: 'Closed' }, false), 'C');
  assert.equal(nextOrderNo([{ orderNo: '9' }, { orderNo: 'SO-12' }]), '13');
  assert.equal(nextOrderNo([]), '1');
});
