import test from 'node:test';
import assert from 'node:assert/strict';
import { findNextCell } from './reportFind.js';

const grid = [
  ['PARTY - MANOHAR LAL', '', ''],
  ['197', '25/05/2026', '15593.00'],
  ['TOTAL-PARTY', '', '15593.00'],
  ['PARTY - MANOHAR BHAI', '', ''],
  ['552', '20/10/2026', '20412.00'],
];

test('Enter finds the first cell from the top, then each next Enter goes further down', () => {
  const a = findNextCell(grid, 'manohar');
  assert.deepEqual(a, { row: 0, col: 0 });
  const b = findNextCell(grid, 'manohar', a);
  assert.deepEqual(b, { row: 3, col: 0 });
  assert.equal(findNextCell(grid, 'manohar', b), null);
});

test('a later cell of the same row is found before the next row', () => {
  const a = findNextCell(grid, '15593');
  assert.deepEqual(a, { row: 1, col: 2 });
  assert.deepEqual(findNextCell(grid, '15593', a), { row: 2, col: 2 });
});

test('blank text finds nothing; case and spaces do not matter', () => {
  assert.equal(findNextCell(grid, '  '), null);
  assert.deepEqual(findNextCell(grid, ' total-party '), { row: 2, col: 0 });
});
