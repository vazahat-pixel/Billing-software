'use strict';

/**
 * JSM_VW_STOCK_DETAIL_FINISH column spread and closing (proved against a real client's JSM database:
 * Finish At Shop 238/238 items equal). Pure functions — no database.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { finishColumns, finishClosing } = require('../../services/jsmReports/sources/stockDetail');
const gstMatching = require('../../services/jsmReports/reports/gstMatching');

const row = (o) => ({ IT_QTY: 0, IT_QTY1: 0, IT_PCS: 0, IT_KGS: 0, IT_QTY_E1: 0, IT_PCS_E1: 0, ...o });

describe('JSM finish stock columns', () => {
  it('takes the folded qty (IT_QTY1) of finish bills and mill receipts when filled, IT_QTY otherwise', () => {
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'FNS_SL', IT_QTY: 100, IT_QTY1: 95 }), 'QTY'), { FNS_SL: 95 });
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'FNS_SL', IT_QTY: 100, IT_QTY1: 0 }), 'QTY'), { FNS_SL: 100 });
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'ML_REC', IT_QTY: 50, IT_QTY1: 48 }), 'QTY'), { ML_REC: 48 });
    // job work and openings never fold
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'JOB_REC', IT_QTY: 30, IT_QTY1: 20 }), 'QTY'), { JB_REC: 30 });
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'OPENING', IT_QTY: -12, IT_QTY1: 5 }), 'QTY'), { OP: -12 });
    // grey rows are not finish stock
    assert.equal(finishColumns(row({ BK_TYPE: 'GRY_PU', IT_QTY: 10 }), 'QTY'), null);
  });

  it('JOB_REC1 carries the plain qty and the short (E1) together', () => {
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'JOB_REC1', IT_QTY: 4, IT_QTY_E1: 1, IT_PCS: 2, IT_PCS_E1: 3 }), 'QTY'), { JB_RPLN: 4, JB_RSHRT: 1 });
    assert.deepEqual(finishColumns(row({ BK_TYPE: 'JOB_REC1', IT_QTY: 4, IT_QTY_E1: 1, IT_PCS: 2, IT_PCS_E1: 3 }), 'PCS'), { JB_RPLN: 2, JB_RSHRT: 3 });
  });

  it('closes Qty and Pcs with their own JSM formulas (Pcs adds re-finish issues, leaves job short out)', () => {
    const g = { OP: 100, ML_REC: 10, ML_RECRF: 5, FNS_PU: 20, FNS_SL: 30, ML_RF: 2, JB_ISS: 7, JB_REC: 6, JB_RSHRT: 1, JB_RPLN: 3 };
    assert.equal(finishClosing(g, 'QTY'), 100 + 10 + 5 + 20 - 30 - 2 - 7 + 6 - 1 + 3);
    assert.equal(finishClosing(g, 'PCS'), 100 + 10 + 20 - 30 + 2 - 7 + 6 + 3);
  });
});

describe('2B matching keys (JSM XRUNTIME_2B)', () => {
  it("matches our debit note on the supplier's note number (A2_BILLNO) and a supplier credit note kept in minus", async () => {
    const purchaseNotes = [{
      ENT_NO: 'n1', BILL_DATE: '2026-10-27', NCBILL_NO: '2120', MATCH_NO: 'DN-2120', BOOK: 'DEBIT NOTE', PARTY: 'SNEHA', GSTIN_NO: '24AAGCS9570A1ZF',
      TAX_RATE: 5, BILL_AMT: -3794, TAXABLE_AMT: -3613.33, SGST_AMT: -90.33, CGST_AMT: -90.33, IGST_AMT: 0, PU_TYPE: 'DBNOTE', INV_TYPE: 'CDNR', RVRS_CHRG_YN: 'No',
    }];
    const portalRows = [{ GSTIN_NO: '24AAGCS9570A1ZF', INV_NO: '2120', XINV_NO: 'DN-2120', INV_DT: '2026-10-27', INV_AMT: -3794, TAX_AMT: -3613, IGST: 0, CGST: -90.33, SGST: -90.33, SL_TYPE: 'CDNR' }];
    const res = await gstMatching.match2b.run('c1', { from: '2026-10-01', to: '2026-10-31', status: 'ALL' }, {
      purchases: [], purchaseRtn: [], millReceipts: [], jobReceipts: [], purchaseNotes, portalRows,
    });
    assert.equal(res.rows.length, 1);
    assert.equal(res.rows[0].STATUS, 'MATCH');
  });
});
