import test from 'node:test';
import assert from 'node:assert/strict';
import { overwriteTextDate, segmentAt, stepTextDate } from './dateOverwrite.js';
import { fyLabelOf } from './workingYear.js';

const type = (value, at, keys) => [...keys].reduce(
  (s, k) => { const r = overwriteTextDate(s.value, s.caret, s.caret, k); return { value: r.value, caret: r.caret }; },
  { value, caret: at },
);

test('typing at the year changes only the year', () => {
  assert.equal(type('01/04/2024', 6, '2026').value, '01/04/2026');
  assert.equal(type('01/04/2024', 3, '12').value, '01/12/2024');
  assert.equal(type('01/04/2024', 0, '15052026').value, '15/05/2026');
});

test('Backspace steps back over a full date without moving its digits', () => {
  assert.equal(stepTextDate('01/04/2024', 10, 10, 'Backspace'), 9);
  assert.equal(stepTextDate('01/04/2024', 6, 6, 'Backspace'), 4);
  assert.equal(stepTextDate('01/04/2024', 0, 0, 'Backspace'), 0);
  assert.equal(stepTextDate('01/04/2024', 6, 10, 'Delete'), 6);
  assert.equal(stepTextDate('01/04/2024', 0, 10, 'Delete'), null); // all selected: empties
  assert.equal(stepTextDate('01/04', 5, 5, 'Backspace'), null);
});

test('a click finds the part of a native date', () => {
  const uk = ['day', 'month', 'year'];
  assert.deepEqual([5, 25, 50, 200].map((x) => segmentAt(x, uk, 7, 6)), ['day', 'month', 'year', 'day']);
  assert.equal(segmentAt(5, ['month', 'day', 'year'], 7, 6), 'month');
});

test('working year label', () => {
  assert.equal(fyLabelOf('2026-04-01'), '2026-27');
  assert.equal(fyLabelOf('2099-04-01'), '2099-00');
  assert.equal(fyLabelOf(''), '');
});
