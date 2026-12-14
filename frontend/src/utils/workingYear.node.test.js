import test from 'node:test';
import assert from 'node:assert/strict';
import { periodOfYear } from './workingYear.js';

const at = new Date(2026, 11, 14);
const pick = (l, n = at) => { const p = periodOfYear(l, n); return [p.from, p.to, p.end]; };

test('report dates follow the chosen year, as JSM fills them', () => {
  assert.deepEqual(pick('2026-27'), ['2026-04-01', '2026-12-14', '2027-03-31']);
  assert.deepEqual(pick('2025-26'), ['2025-04-01', '2026-03-31', '2026-03-31']);
  assert.deepEqual(pick('2025'), ['2025-04-01', '2026-03-31', '2026-03-31']);
  assert.deepEqual(pick('2027-28'), ['2027-04-01', '2028-03-31', '2028-03-31']);
  assert.deepEqual(pick(''), ['2026-04-01', '2026-12-14', '2027-03-31']);
  assert.deepEqual(pick(null, new Date(2027, 1, 2)), ['2026-04-01', '2027-02-02', '2027-03-31']);
  assert.deepEqual(pick('2025-26', new Date(2026, 2, 31)), ['2025-04-01', '2026-03-31', '2026-03-31']);
});
