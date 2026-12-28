'use strict';

// 2B Matching (client 24-Dec): every book row carries the bill / note it came from so a click opens it,
// rows are coloured by status (matched green, not matched red, on the portal only yellow) and the
// party's name is a column of its own.
const test = require('node:test');
const assert = require('node:assert/strict');
const reports = require('../../services/jsmReports');

const GST = '24AAAAA0000A1Z5';
const run = () => reports.get('Rpt_Match2B_Report').run('c1', {
  from: '2026-11-01', to: '2026-11-30', status: 'ALL',
  portalRows: [
    { GSTIN_NO: GST, AC_NAME: 'SUP', INV_NO: '101', INV_AMT: 1050, TAX_AMT: 1000, IGST: 0, CGST: 25, SGST: 25, SL_TYPE: 'B2B' },
    { GSTIN_NO: GST, AC_NAME: 'SUP', INV_NO: '102', INV_AMT: 2000, TAX_AMT: 1900, IGST: 0, CGST: 50, SGST: 50, SL_TYPE: 'B2B' },
    { GSTIN_NO: GST, AC_NAME: 'SUP', INV_NO: '999', INV_AMT: 500, TAX_AMT: 476, IGST: 0, CGST: 12, SGST: 12, SL_TYPE: 'B2B' },
  ],
}, {
  purchases: [
    { ENT_NO: 'pu1', BILL_DATE: '2026-11-05', GSTIN_NO: GST, PARTY: 'SUP', BOOK: 'PURCHASE', NCBILL_NO: '101', NET_TOT: 1050, TAXABLE_AMT: 1000, SGST_AMT: 25, CGST_AMT: 25 },
    { ENT_NO: 'pu2', BILL_DATE: '2026-11-06', GSTIN_NO: GST, PARTY: 'SUP', BOOK: 'PURCHASE', NCBILL_NO: '102', NET_TOT: 1900, TAXABLE_AMT: 1800, SGST_AMT: 50, CGST_AMT: 50 },
    { ENT_NO: 'pu3', BILL_DATE: '2026-11-07', GSTIN_NO: GST, PARTY: 'SUP', BOOK: 'PURCHASE', NCBILL_NO: '103', NET_TOT: 700, TAXABLE_AMT: 666, SGST_AMT: 17, CGST_AMT: 17 },
  ],
  purchaseRtn: [],
  millReceipts: [{ ENT_NO: 'job1-0', BILL_DATE: '2026-11-08', GSTIN_NO: GST, PARTY: 'MILL', NCBILL_NO: '55', NET_TOT: 105, TAXABLE_AMT: 100, SGST_AMT: 2.5, CGST_AMT: 2.5 }],
  jobReceipts: [],
  purchaseNotes: [{ ENT_NO: 'note1', BILL_DATE: '2026-11-09', NCBILL_NO: 'D7', MATCH_NO: 'DN-7', BOOK: 'DEBIT NOTE', PARTY: 'SUP', GSTIN_NO: GST, BILL_AMT: -105, TAXABLE_AMT: -100, SGST_AMT: -2.5, CGST_AMT: -2.5, IGST_AMT: 0, PU_TYPE: 'DBNOTE', INV_TYPE: 'CDNR', RVRS_CHRG_YN: 'No' }],
});

test('2B rows carry the entry to open, by kind', async () => {
  const { rows } = await run();
  const by = Object.fromEntries(rows.filter((r) => r.Jsm_BillNO).map((r) => [r.Jsm_BillNO, r]));
  assert.deepEqual([by['101'].ENT_NO, by['101'].ENT_TYPE], ['pu1', 'purchase']);
  assert.deepEqual([by['55'].ENT_NO, by['55'].ENT_TYPE], ['job1-0', 'job']);
  assert.deepEqual([by.D7.ENT_NO, by.D7.ENT_TYPE], ['note1', 'note']);
  // a bill only on the portal has nothing in the books to open
  const absent = rows.find((r) => r.STATUS === 'ABSENT IN JSM');
  assert.equal(absent.A2_BillNo, '999');
  assert.equal(absent.ENT_NO, undefined);
});

test('2B rows are coloured by status and the party is a column', async () => {
  const { rows, grid } = await run();
  const colour = (s) => rows.find((r) => r.STATUS === s).__style.background;
  assert.equal(colour('MATCH'), '#c6efce');
  assert.equal(colour('MATCH AMT DIFF'), '#ffc7ce');
  assert.equal(colour('ABSENT IN 2A'), '#ffc7ce');
  assert.equal(colour('ABSENT IN JSM'), '#ffeb9c');
  assert.deepEqual(grid.insertColumns.map((c) => c.field), ['Party']);
  assert.ok(rows.every((r) => r.Party));
});
