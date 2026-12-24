'use strict';

/** Names, serials and blanks the JSM reports print: the values below are JSM's own (client SCC27). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { processBook, itemLabel, billSerial } = require('../../services/jsmReports/jcEngine');
const { dateParts } = require('../../services/jsmReports/reports/dailyTransaction');
const finish = require('../../services/jsmReports/reports/stockFinishNew');

test('mill and job work share one book each, as in JSM', () => {
  assert.equal(processBook('Mill'), 'PROCESS CHARGE');
  assert.equal(processBook('Job', '', null), 'JOBWORK BOOK');
  assert.equal(processBook('Job', '', { name: 'MY JOB BOOK' }), 'MY JOB BOOK');
  assert.equal(processBook('Mill', 'DYEING BOOK', { name: 'X' }), 'DYEING BOOK');
});

test('a challan without an item prints blank; serial 0 is no serial', () => {
  assert.equal(itemLabel('(NO ITEM)'), '');
  assert.equal(itemLabel('(NO ITEM) 2'), '');
  assert.equal(itemLabel('VELVET WORK'), 'VELVET WORK');
  assert.equal(billSerial('0', '7'), '7');
  assert.equal(billSerial(undefined, ''), '');
});

test('Weekly is the Monday of the week, a Sunday counting into the next one', () => {
  const week = (d) => dateParts(`${d}T00:00:00.000Z`).WEEKLY;
  assert.equal(week('2026-04-01'), '30-Mar');
  assert.equal(week('2026-04-04'), '30-Mar');
  assert.equal(week('2026-04-05'), '06-Apr');
  assert.equal(week('2026-04-11'), '06-Apr');
  assert.equal(week('2026-05-31'), '01-Jun');
});

test('Quaterly counts from April', () => {
  const q = (d) => dateParts(`${d}T00:00:00.000Z`).QUATERLY;
  assert.deepEqual(['2026-06-30', '2026-09-30', '2026-12-07', '2027-03-27'].map(q), ['1st', '2nd', '3rd', '4th']);
});

test('finish stock names its first column: item on the summary, date below each item', async () => {
  const rows = [{ ITEM_NAME: 'ACTIVA', GRIT_NAME: 'FINISH STOCK', BILLDATE: '2026-04-14', FNS_PU: 10 }];
  const p = { from: '2026-04-01', to: '2027-03-31' };
  const s = await finish.run('c', { ...p, mode: 'summary' }, { rows });
  assert.equal(s.rows[0].GROUP2, 'ACTIVA');
  const d = await finish.run('c', { ...p, mode: 'datewise' }, { rows });
  assert.deepEqual([d.rows[0].GROUP1, d.rows[0].GROUP2], ['ACTIVA', '14/04/2026']);
  const c = await finish.run('c', { ...p, mode: 'summary', category: '2-Category' }, { rows });
  assert.equal(c.rows[0].GROUP2, 'FINISH STOCK');
});
