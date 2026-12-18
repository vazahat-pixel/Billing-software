'use strict';

// Last-year bills (T_OS_BILL) keep their own JSM broker, and a bill without one gets the party's broker as a
// real id (the old code made a new random id, so those bills belonged to no broker at all).
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { buildPlan } = require('../../services/migration/jsmMapper');

const P = 'ZZ27';
const tables = {
  J_COMPANY: [{ CO_PATH: P, CO_NAME: 'TEST CO', CO_SHORT: 'TC', CO_FR_DATE: '2026-04-01', CO_TO_DATE: '2027-03-31' }],
  MST_ACG_MAST: [
    { GRAC_CODE: '42', GRAC_HEAD: 'SUNDRY DEBTORS', GRAC_TYPE: 'ASSETS', PRIMARY_CD: '0' },
    { GRAC_CODE: '60', GRAC_HEAD: 'BROKER', GRAC_TYPE: 'LIABILITIES', PRIMARY_CD: '0' },
  ],
  MST_AC_MAST: [
    { CO_PATH: P, AC_CODE: '10', AC_NAME: 'PARTY ONE', GRAC_CODE: '42', BR_CODE: '20', OP_BAL: '0' },
    { CO_PATH: P, AC_CODE: '20', AC_NAME: 'BROKER A', GRAC_CODE: '60', OP_BAL: '0' },
    { CO_PATH: P, AC_CODE: '21', AC_NAME: 'BROKER B', GRAC_CODE: '60', OP_BAL: '0' },
  ],
  T_OS_BILL: [
    { CO_PATH: P, ENT_NO: '1', SPO: 'S', AC_CODE: '10', BR_CODE: '21', NCBILL_NO: '875GST', BILL_DATE: '2026-03-07', NET_TOT: '12191', REC_AMT: '8111' },
    { CO_PATH: P, ENT_NO: '2', SPO: 'S', AC_CODE: '10', BR_CODE: '0', NCBILL_NO: '876GST', BILL_DATE: '2026-03-08', NET_TOT: '500', REC_AMT: '0' },
  ],
};

test('last-year bills keep their JSM broker; a bill without one falls back to the party broker id', () => {
  const plan = buildPlan(tables, { companyId: new mongoose.Types.ObjectId() });
  const idOf = (name) => String(plan.docs.Party.find((p) => p.name === name)._id);
  const bill = (no) => plan.docs.Sales.find((s) => s.invoiceNo === no);
  assert.equal(String(bill('875GST').brokerId), idOf('BROKER B'));
  assert.equal(String(bill('876GST').brokerId), idOf('BROKER A'));
});
