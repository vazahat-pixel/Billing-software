'use strict';

// Several JSM years in one import. JSM starts each year with copies of what the year before left open (T_OS_BILL,
// T_UNADJUST, challans with LAST_YEAR = 'LAST') and numbers accounts per year. With the year before imported too, the
// copies must link to that year's own bills / challans (never come in twice), account codes are matched by name, and
// receipts against a copied bill settle the original bill. A single year is imported exactly as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { buildPlan } = require('../../services/migration/jsmMapper');

const groups = [
  { GRAC_CODE: '42', GRAC_HEAD: 'SUNDRY DEBTORS', GRAC_TYPE: 'ASSETS', PRIMARY_CD: '0' },
  { GRAC_CODE: '35', GRAC_HEAD: 'SUNDRY CREDITORS', GRAC_TYPE: 'LIABILITIES', PRIMARY_CD: '0' },
  { GRAC_CODE: '38', GRAC_HEAD: 'PROCESS ACCOUNT', GRAC_TYPE: 'LIABILITIES', PRIMARY_CD: '0' },
  { GRAC_CODE: '10', GRAC_HEAD: 'CASH IN HAND', GRAC_TYPE: 'ASSETS', PRIMARY_CD: '0' },
];
const company = (path, code, last) => ({ CO_PATH: path, CO_CODE: code, LAST_YR_CO_CODE: last, CO_NAME: 'TEST CO', CO_SHORT: 'TC' });

const tables = () => ({
  J_COMPANY: [company('Y1', '1', '0'), company('Y2', '2', '1')],
  MST_ACG_MAST: groups,
  MST_AC_MAST: [
    // year 1: VINOD is 500, MAYUR 502
    { CO_PATH: 'Y1', AC_CODE: '1', AC_NAME: 'CASH', GRAC_CODE: '10', BOOK_CD: '1', OP_BAL: '0' },
    { CO_PATH: 'Y1', AC_CODE: '500', AC_NAME: 'VINOD', GRAC_CODE: '42', OP_BAL: '1000', OP_DRCR: 'DR' },
    { CO_PATH: 'Y1', AC_CODE: '502', AC_NAME: 'MAYUR', GRAC_CODE: '42', OP_BAL: '0' },
    { CO_PATH: 'Y1', AC_CODE: '600', AC_NAME: 'MILL ONE', GRAC_CODE: '38', OP_BAL: '0' },
    // year 2: JSM renumbered — VINOD is 502 now, MAYUR 503; 500 is a new account; VINOD carries 5000 forward
    { CO_PATH: 'Y2', AC_CODE: '1', AC_NAME: 'CASH', GRAC_CODE: '10', BOOK_CD: '1', OP_BAL: '0' },
    { CO_PATH: 'Y2', AC_CODE: '500', AC_NAME: 'NEW PARTY', GRAC_CODE: '42', OP_BAL: '0' },
    { CO_PATH: 'Y2', AC_CODE: '502', AC_NAME: 'VINOD', GRAC_CODE: '42', OP_BAL: '5000', OP_DRCR: 'DR' },
    { CO_PATH: 'Y2', AC_CODE: '503', AC_NAME: 'MAYUR', GRAC_CODE: '42', OP_BAL: '0' },
    { CO_PATH: 'Y2', AC_CODE: '600', AC_NAME: 'MILL ONE', GRAC_CODE: '38', OP_BAL: '0' },
  ],
  MST_IT_MAST: [{ CO_PATH: 'Y1', ITEM_CODE: '7', IT_NAME: 'GREY', OP_QTY: '100' }, { CO_PATH: 'Y2', ITEM_CODE: '7', IT_NAME: 'GREY' }],
  T_SALES: [
    { CO_PATH: 'Y1', ENT_NO: '11', TR_CODE: '1', AC_CODE: '500', NCBILL_NO: '1', BILL_DATE: '2025-02-01', NET_TOT: '4000' },
  ],
  // year 2 opens with a copy of VINOD's bill 1 (D_LAST 1SL, XX_ENTNO = its ENT_NO in year 1), under VINOD's new code
  T_OS_BILL: [
    { CO_PATH: 'Y1', ENT_NO: '1', SPO: 'S', AC_CODE: '502', NCBILL_NO: 'OLD9', BILL_DATE: '2024-03-01', NET_TOT: '700', REC_AMT: '0' },
    { CO_PATH: 'Y2', ENT_NO: '1', SPO: 'S', AC_CODE: '502', NCBILL_NO: '1', BILL_DATE: '2025-02-01', NET_TOT: '4000', REC_AMT: '0', D_LAST: '1SL', XX_ENTNO: '11' },
    { CO_PATH: 'Y2', ENT_NO: '2', SPO: 'S', AC_CODE: '503', NCBILL_NO: 'OLD9', BILL_DATE: '2024-03-01', NET_TOT: '700', REC_AMT: '0', D_LAST: '2SL', XX_ENTNO: '1' },
  ],
  // year 2 receipt against the copied bill (1LAST, XX_ENT = the copy's ENT_NO)
  T_CASH_MN: [{ CO_PATH: 'Y2', ENT_NO: '5', TR_CODE: '1', AC_CODE: '502', REC_PAY: 'R', REC_AMT: '1500', REC_DATE: '2025-05-01', NCSRAL_NO: '1', ACC_BILL: 'B' }],
  T_CASH_RPD: [{ CO_PATH: 'Y2', ENT_NO: '5', SP_TYPE: '1LAST', XX_ENT: '1', ADJUST: '1500', TOT_DISC: '0', TDS_AMT: '0', INVOICE: '1' }],
  // a challan at the mill at year end comes again in year 2 as LAST
  I_MILL_CH: [
    { CO_PATH: 'Y1', ENT_NO: '3', AC_CODE: '600', ITEM_CODE: '7', CHLN_NO: '36', NCCHLN_NO: '36', CHLN_DATE: '2025-01-10', ISS_QTY: '50', LAST_YEAR: '' },
    { CO_PATH: 'Y2', ENT_NO: '1', AC_CODE: '600', ITEM_CODE: '7', CHLN_NO: '36', NCCHLN_NO: '36*', CHLN_DATE: '2025-01-10', ISS_QTY: '50', LAST_YEAR: 'LAST', XX_ENTNO: '3' },
  ],
});

const plan = (years) => {
  const t = tables();
  const keep = new Set(years);
  const only = Object.fromEntries(Object.entries(t).map(([n, rows]) => [n, rows.some((r) => 'CO_PATH' in r) ? rows.filter((r) => keep.has(r.CO_PATH)) : rows]));
  return buildPlan(only, { companyId: new mongoose.Types.ObjectId() });
};

test('two years: accounts renumbered by JSM are one party each, matched by name', () => {
  const p = plan(['Y1', 'Y2']);
  assert.deepEqual(p.blockers, []);
  const names = p.docs.Party.map((x) => x.name).sort();
  assert.deepEqual(names, ['MAYUR', 'MILL ONE', 'NEW PARTY', 'VINOD']);
  // the opening balance is the first year's; later years only carry it forward
  assert.equal(p.docs.Party.find((x) => x.name === 'VINOD').openingBalance, 1000);
});

test('two years: last-year bills and LAST challans are not imported twice; a receipt settles the original bill', () => {
  const p = plan(['Y1', 'Y2']);
  const sales = p.docs.Sales.filter((s) => s.invoiceNo.startsWith('1') || s.invoiceNo.startsWith('OLD9'));
  assert.equal(sales.length, 2, 'bill 1 (Y1 sale) and OLD9 (Y1 opening bill) only');
  const bill1 = p.docs.Sales.find((s) => s.invoiceNo === '1');
  assert.equal(bill1.type === 'Opening Bill', false);
  assert.equal(bill1.paidAmount, 1500, 'the year 2 receipt against the copy settles the year 1 bill');
  const vinod = p.docs.Party.find((x) => x.name === 'VINOD');
  assert.equal(String(bill1.customerId), String(vinod._id));
  assert.equal(p.docs.Job.length, 1, 'the LAST challan is the year 1 challan');
});

test('one year alone still brings its last-year bills and LAST challans', () => {
  const p = plan(['Y2']);
  assert.equal(p.docs.Sales.filter((s) => s.type === 'Opening Bill').length, 2);
  assert.equal(p.docs.Job.length, 1);
  assert.equal(p.docs.Party.find((x) => x.name === 'VINOD').openingBalance, 5000);
});

test('two years: the newest year keeps its plain bill numbers; item name / HSN come from the newest year, opening from the first', () => {
  const t = tables();
  t.T_SALES.push({ CO_PATH: 'Y2', ENT_NO: '1', TR_CODE: '1', AC_CODE: '500', NCBILL_NO: '1', BILL_DATE: '2025-04-01', NET_TOT: '900' });
  t.MST_IT_MAST = [
    { CO_PATH: 'Y1', ITEM_CODE: '7', ITEM_NAME: 'GREY OLD', HSN_CODE: '5407', OP_QTY: '100' },
    { CO_PATH: 'Y2', ITEM_CODE: '7', ITEM_NAME: 'GREY NEW', HSN_CODE: '6006', OP_QTY: '40' },
  ];
  const p = buildPlan(t, { companyId: new mongoose.Types.ObjectId() });
  const no = (d) => p.docs.Sales.find((s) => +new Date(s.date) === +new Date(d))?.invoiceNo;
  assert.equal(no('2025-04-01'), '1', 'year 2 bill 1 keeps its number');
  assert.equal(no('2025-02-01'), '1/Y1', 'year 1 bill 1 takes the suffix');
  const it = p.docs.Item.find((x) => x.jsmOpening?.itemCode === 7);
  assert.equal(it.name, 'GREY NEW');
  assert.equal(it.hsnCode, '6006');
  assert.equal(it.openingQty, 100);
  // one year alone: unchanged
  const one = plan(['Y1']);
  assert.equal(one.docs.Sales.find((s) => s.type !== 'Opening Bill').invoiceNo, '1');
});

test('two years: a year-opening entry closes the year before as JSM does; a purchase return comes in against its bill', () => {
  const g = [
    { GRAC_CODE: '10', GRAC_HEAD: 'CASH IN HAND', GRAC_TYPE: 'ASSETS', PRIMARY_CD: '0' },
    { GRAC_CODE: '20', GRAC_HEAD: 'CAPITAL ACCOUNT', GRAC_TYPE: 'LIABILITIES', PRIMARY_CD: '0' },
    { GRAC_CODE: '30', GRAC_HEAD: 'TRADING INCOME', GRAC_TYPE: 'INCOME', PRIMARY_CD: '0' },
    { GRAC_CODE: '35', GRAC_HEAD: 'SUNDRY CREDITORS', GRAC_TYPE: 'LIABILITIES', PRIMARY_CD: '0' },
  ];
  const ac = (path, code, name, grac, op, drcr) => ({ CO_PATH: path, AC_CODE: code, AC_NAME: name, GRAC_CODE: grac, OP_BAL: op, OP_DRCR: drcr });
  const t = {
    J_COMPANY: [{ ...company('Y1', '1', '0'), FROM_DATE: '2024-04-01', TO_DATE: '2025-03-31' }, { ...company('Y2', '2', '1'), FROM_DATE: '2025-04-01', TO_DATE: '2026-03-31' }],
    MST_ACG_MAST: g,
    MST_AC_MAST: [
      ac('Y1', '1', 'CASH', '10', '0', 'DR'), ac('Y1', '2', 'CAPITAL', '20', '0', 'CR'), ac('Y1', '3', 'SALES', '30', '0', 'CR'), ac('Y1', '4', 'SUPPLIER', '35', '0', 'CR'),
      // Y2 opens from JSM's year closing: the 1000 earned went to capital, SALES starts at nil
      ac('Y2', '1', 'CASH', '10', '1000', 'DR'), ac('Y2', '2', 'CAPITAL', '20', '1000', 'CR'), ac('Y2', '3', 'SALES', '30', '0', 'CR'), ac('Y2', '4', 'SUPPLIER', '35', '0', 'CR'),
    ],
    MST_IT_MAST: [{ CO_PATH: 'Y1', ITEM_CODE: '7', ITEM_NAME: 'GREY' }],
    T_TRANDATA: [
      { CO_PATH: 'Y1', SP_TYPE: '1JV', ENT_NO: '1', ENT_DATE: '2024-05-01', AC_CODE: '1', TR_CODE: '3', DR_AMOUNT: '1000', CR_AMOUNT: '0' },
      { CO_PATH: 'Y1', SP_TYPE: '1JV', ENT_NO: '1', ENT_DATE: '2024-05-01', AC_CODE: '3', TR_CODE: '1', DR_AMOUNT: '0', CR_AMOUNT: '1000' },
    ],
    T_PURCHASE: [{ CO_PATH: 'Y2', ENT_NO: '9', TR_CODE: '1', AC_CODE: '4', SRAL_NO: '9', NCBILL_NO: 'S-9', BILL_DATE: '2025-06-01', NET_TOT: '500' }],
    T_PU_RETU: [{ CO_PATH: 'Y2', ENT_NO: '1', TR_CODE: '1', AC_CODE: '4', NCBILL_NO: 'R1', BILL_DATE: '2025-06-10', NET_TOT: '100', XX_ENT: '9', OLD_NEW: 'N' }],
    T_PUR_ITEM: [{ CO_PATH: 'Y2', TR_TYPE: 'RTPU', ENT_NO: '1', ITEM_CODE: '7', IT_QTY: '10', IT_PCS: '1', IT_RATE: '10', IT_AMOUNT: '100' }],
  };
  const p = buildPlan(t, { companyId: new mongoose.Types.ObjectId() });
  const yo = p.docs.AccountingEntry.find((e) => e.entryNo === 'JSM-YEAROPEN-Y2');
  assert.ok(yo, 'year 2 has its opening entry');
  assert.equal(+new Date(yo.entryDate), +new Date('2025-04-01'));
  const line = (name) => yo.lines.find((l) => l.ledgerName === name);
  assert.equal(line('SALES').type, 'Dr'); assert.equal(line('SALES').amount, 1000);
  assert.equal(line('CAPITAL').type, 'Cr'); assert.equal(line('CAPITAL').amount, 1000);
  assert.equal(line('CASH'), undefined, 'cash already stands at its opening');
  assert.equal(yo.totalDebit, yo.totalCredit);
  const ret = p.docs.ReturnInvoice.find((r) => r.returnType === 'Purchase');
  assert.equal(ret.invoiceNo, 'R1'); assert.equal(ret.netAmount, 100);
  assert.equal(ret.originalInvoiceNo, p.docs.Purchase.find((x) => x.supplierInvoiceNo === 'S-9').invoiceNo);
  // one year alone: no opening entry
  const one = buildPlan({ ...t, J_COMPANY: [t.J_COMPANY[1]], MST_AC_MAST: t.MST_AC_MAST.filter((r) => r.CO_PATH === 'Y2'), T_TRANDATA: [] }, { companyId: new mongoose.Types.ObjectId() });
  assert.equal(one.docs.AccountingEntry.some((e) => /YEAROPEN/.test(e.entryNo)), false);
});
