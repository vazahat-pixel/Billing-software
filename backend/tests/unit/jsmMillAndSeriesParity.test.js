'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const reports = require('../../services/jsmReports');
const { findGapsInList, scanGaps } = require('../../services/voucherSeriesAuditService');

test('Rpt_Jsm_Stock_Grey_At_Mill populates GROUP1/GROUP2 and respects Category & Dated variants', async () => {
  const r = (BK_TYPE, d, IT_QTY, item = 'GREY-A', cat = 'GREY') => ({
    BK_TYPE, ITEM_NAME: item, GRIT_NAME: cat, BILLDATE: d ? new Date(d) : null, IT_QTY,
  });
  const stockRows = [
    r('MILL_OPENING', null, 100),
    r('ML_ISS', '2026-05-01', 50),
    r('ML_REC', '2026-05-02', 30),
  ];
  const rpt = reports.get('Rpt_Jsm_Stock_Grey_At_Mill');
  const itemSum = await rpt.run('507f1f77bcf86cd799439011', { from: '2026-04-01', to: '2027-03-31', summary: true, category: '1-Item' }, { stockRows });
  assert.equal(itemSum.grid.variant, 1);
  assert.equal(itemSum.rows[0].GROUP2, 'GREY-A');
  assert.equal(itemSum.rows[0].CL_QTY, 120);

  const catSum = await rpt.run('507f1f77bcf86cd799439011', { from: '2026-04-01', to: '2027-03-31', summary: true, category: '2-Category' }, { stockRows });
  assert.equal(catSum.grid.variant, 2);
  assert.equal(catSum.rows[0].GROUP1, 'GREY');
  assert.equal(catSum.rows[0].GROUP2, 'GREY-A');

  const dated = await rpt.run('507f1f77bcf86cd799439011', { from: '2026-04-01', to: '2027-03-31', summary: false }, { stockRows });
  assert.equal(dated.grid.variant, 3);
  assert.equal(dated.rows[0].GROUP1, 'GREY-A');
});

test('Rpt_Mill_Stock filters by challan/lot/bill range, status, and variant 1..5', async () => {
  const rows = [
    { CO_ENT_NO: 'C1', ENT_NO: 'C1', NCCHLN_NO: '1', CHLN_NO: 1, LOT_NO: '101', PU_BILLNO: '51', CHLN_DATE: '2026-05-01', MILL_NAME: 'MILL-B', ITEM_NAME: 'ROTO', PURCHASE_PARTY: 'WEAVER-1', PENDING: 'PENDING', ISS_PCS: 10, ISS_QTY: 1000, TOT_BAL_PCS: 10, TOT_BAL_QTY: 1000, TOT_BAL_AMT: 50000, R_REC_PCS: 0, R_FNS_REC_QTY: 0, TOT_GRY_REC_QTY: 0 },
    { CO_ENT_NO: 'C2', ENT_NO: 'C2', NCCHLN_NO: '2', CHLN_NO: 2, LOT_NO: '102', PU_BILLNO: '52', CHLN_DATE: '2026-05-02', MILL_NAME: 'MILL-A', ITEM_NAME: 'MICRO', PURCHASE_PARTY: 'WEAVER-2', PENDING: 'CLEAR', ISS_PCS: 5, ISS_QTY: 500, TOT_BAL_PCS: 0, TOT_BAL_QTY: 0, TOT_BAL_AMT: 0, R_REC_PCS: 5, R_FNS_REC_QTY: 480, TOT_GRY_REC_QTY: 500 },
  ];
  const rpt = reports.get('Rpt_Mill_Stock');
  const pend = await rpt.run('507f1f77bcf86cd799439011', { from: '2026-04-01', to: '2027-03-31', status: 'pending', groupMode: 2 }, { rows });
  assert.equal(pend.rows.length, 1);
  assert.equal(pend.grid.layout, 'MILL_STOCK');
  assert.equal(pend.grid.variant, 2);
  assert.deepEqual(pend.grid.groupColumns, ['AC_NAME']);

  const byLot = await rpt.run('507f1f77bcf86cd799439011', { rangeBy: 'lot', noFrom: '102', noTo: '102', status: 'all', groupMode: 5 }, { rows });
  assert.equal(byLot.rows.length, 1);
  assert.equal(byLot.rows[0].NCCHLN_NO, '2');
  assert.equal(byLot.grid.variant, 5);
});

test('Rpt_Stk_Grey_At_Mill and Rpt_Jsm_Process_Stock aliases are registered', () => {
  assert.ok(reports.ids().includes('Rpt_Stk_Grey_At_Mill'));
  assert.ok(reports.ids().includes('Rpt_Jsm_Process_Stock'));
});

test('voucherSeriesAuditService.findGapsInList supports explicit From..To range in ascending order', () => {
  const gaps = findGapsInList(['1', '3', '5'], { from: 1, to: 6 });
  assert.deepEqual(gaps.map((g) => g.missingNumber), [2, 4, 6]);
});

test('Missing Series stays small on stray cheque numbers and a huge To No, with an exact count', () => {
  const cheques = scanGaps(['000123', '654321']);
  assert.equal(cheques.total, 654197);
  assert.equal(cheques.gaps.length, 5000);
  assert.equal(scanGaps(['1', '5'], { from: 1, to: 2e9 }).total, 2e9 - 2);
  assert.ok(findGapsInList(['1', '99999999999999999999'], { to: 1e300 }).length <= 5000);
  assert.deepEqual(findGapsInList(['2', '4', '9'], { from: 3, to: 6 }).map((g) => [g.missingNumber, g.betweenAfter, g.betweenBefore]), [[3, 2, 4], [5, 4, 9], [6, 4, 9]]);
});
