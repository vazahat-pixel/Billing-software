'use strict';

/**
 * Brokreg Statment (A_Class_BrokregStatment.ReportGenerate), checked against a real JSM printout:
 * Sanchal Creation, broker VINAYAK AGENCY, Bill Date Wise 01/08/2026 - 02/12/2026, On Taxable Amt,
 * 2%, With Dalali Unpaid Amt, New Year Bill. Pure — no database.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const brk = require('../../services/jsmReports/reports/brokerageStatement');

const bill = (o) => ({
  Q_TYPE: '2', PEND: 'P', CO_SHORT: 'JS', BROKER: 'VINAYAK AGENCY', BOOK: 'SALES BOOK', RG_TAXABLE_AMT: 0,
  GOODS_RTN: 0, CR_NOTE: 0, TOT_TOT_DISC: 0, ADJUST: 0, REC_DATE: null, BRK_COMMI: 0, ...o,
});
// rows of the JSM printout (bill, party, taxable, paid, commission, paid date, cr note)
const viewRows = [
  bill({ NCBILL_NO: '370', PARTY: 'YASH TRADERS', BILL_DATE: '2026-08-05', TAXABLE_AMT: 35040, NET_TOT: 36792, ADJUST: 36056, REC_DATE: '2026-10-08', PEND: 'C' }),
  bill({ NCBILL_NO: '435', PARTY: 'SANDEEP TEXTILE', BILL_DATE: '2026-09-02', TAXABLE_AMT: 27720, NET_TOT: 29106 }),
  bill({ NCBILL_NO: '533', PARTY: 'RADHEY SHYAM SHRAWAN', BILL_DATE: '2026-10-12', TAXABLE_AMT: 25380, NET_TOT: 26649, ADJUST: 14600, REC_DATE: '2026-11-17' }),
  bill({ NCBILL_NO: '548', PARTY: 'RADHEY SHYAM SHRAWAN', BILL_DATE: '2026-10-19', TAXABLE_AMT: 27720, NET_TOT: 29106, CR_NOTE: 27720 }),
  bill({ NCBILL_NO: '1', PARTY: 'OLD PARTY', BILL_DATE: '2026-08-10', TAXABLE_AMT: 1000, NET_TOT: 1050, Q_TYPE: '1' }),
];
const P = { from: '2026-08-01', to: '2026-12-02', base: 'taxable', commissionPer: 2, status: 'All', dalali: true, newYear: true, includeLastYear: false };

describe('JSM Brokreg Statment (Sales, Bill Date Wise)', () => {
  it('prints JSM commission per bill, Cr Note and Dys exactly as the printout', async () => {
    const res = await brk.salesBillDate.run('x', P, { viewRows });
    const by = Object.fromEntries(res.rows.map((r) => [r.NCBILL_NO, r]));
    assert.deepEqual(Object.keys(by).sort(), ['370', '435', '533', '548']); // last-year bill not ticked
    assert.equal(by['370'].BROKREG_AMT, 700.80);
    assert.equal(by['370'].OS_DAYS, 64);
    assert.equal(by['435'].BROKREG_AMT, 554.40); // unpaid, With Dalali Unpaid Amt
    assert.equal(by['533'].OS_DAYS, 36);
    assert.equal(by['548'].BROKREG_AMT, 0); // credit note for the whole taxable
    assert.equal(by['548'].CR_NOTE, 27720);
    assert.deepEqual(res.footers['VINAYAK AGENCY'], { COMMISSION: 1763, GST_LESS: 0, TDS: 0, NET: 1763 });
  });

  it('without Dalali an unpaid bill earns nothing; On Paid works on the amount received', async () => {
    const noDalali = await brk.salesBillDate.run('x', { ...P, dalali: false }, { viewRows });
    assert.equal(noDalali.rows.find((r) => r.NCBILL_NO === '435').BROKREG_AMT, 0);
    const paid = await brk.salesBillDate.run('x', { ...P, base: 'paid' }, { viewRows });
    assert.equal(paid.rows.find((r) => r.NCBILL_NO === '533').BROKREG_AMT, 292);
    assert.equal(paid.grid.layout, 'JSM_VW_BROKREG_STATEMENT_BILLAMT');
  });

  it('Status Clear / Pending, Include Lastyear O/s. and the party rate', async () => {
    const clear = await brk.salesBillDate.run('x', { ...P, status: 'Clear' }, { viewRows });
    assert.deepEqual(clear.rows.map((r) => r.NCBILL_NO), ['370']);
    const pend = await brk.salesBillDate.run('x', { ...P, status: 'Pending' }, { viewRows });
    assert.equal(pend.rows.length, 3);
    const last = await brk.salesBillDate.run('x', { ...P, newYear: false, includeLastYear: true }, { viewRows });
    assert.deepEqual(last.rows.map((r) => r.NCBILL_NO), ['1']);
    const rate = await brk.salesBillDate.run('x', P, { viewRows: [bill({ ...viewRows[0], BRK_COMMI: 1 })] });
    assert.equal(rate.rows[0].BROKREG_AMT, 350.40);
  });

  it('Summary: per party under its broker, commission on the party totals, TDS only above 15000', async () => {
    const res = await brk.salesBillDate.run('x', { ...P, summary: true, dalali: false, tdsPer: 5 }, { viewRows });
    const rsy = res.rows.find((r) => r.PARTY === 'RADHEY SHYAM SHRAWAN');
    assert.equal(rsy.TAXABLE_AMT, 53100);
    assert.equal(rsy.CR_NOTE, 27720);
    // (25380 + 27720 - 27720) * 2% — the summary has no Dalali check
    assert.equal(rsy.BROKREG_AMT, 507.6);
    assert.equal(res.rows.find((r) => r.PARTY === 'SANDEEP TEXTILE').BROKREG_AMT, 554.4);
    assert.deepEqual(res.footers['VINAYAK AGENCY'], { COMMISSION: 1763, GST_LESS: 0, TDS: 0, NET: 1763 });
    const big = await brk.salesBillDate.run('x', { ...P, summary: true, tdsPer: 5 }, {
      viewRows: [bill({ NCBILL_NO: '9', PARTY: 'A', BILL_DATE: '2026-09-01', TAXABLE_AMT: 1000000, NET_TOT: 1050000 })],
    });
    assert.deepEqual(big.footers['VINAYAK AGENCY'], { COMMISSION: 20000, GST_LESS: 0, TDS: 1000, NET: 19000 });
  });

  it('last-year bills carry their RG; receipt interest comes off the discount', async () => {
    const res = await brk.salesBillDate.run('x', { ...P, newYear: false, includeLastYear: true }, {
      viewRows: [bill({ NCBILL_NO: '1', PARTY: 'OLD', BILL_DATE: '2026-08-10', Q_TYPE: '1', TAXABLE_AMT: 1000, NET_TOT: 1050, GOODS_RTN: 100, RG_TAXABLE_AMT: 95 })],
    });
    assert.equal(res.rows[0].BROKREG_AMT, 18);
    assert.equal(res.rows[0].RG_AMT, 95);
  });

  it('GstAmt Less takes 5/105 off the commission; TDS above the limit, in rupees', () => {
    assert.deepEqual(brk.brokerFooter(1050, { gstLess: true, tdsPer: 5, tdsLimit: 0 }), { COMMISSION: 1000, GST_LESS: 50, TDS: 50, NET: 950 });
    assert.equal(brk.brokerFooter(1000, { tdsPer: 5, tdsLimit: 5000 }).TDS, 0);
    assert.equal(brk.roundEven(0.125, 2), 0.12);
    assert.equal(brk.roundEven(2.5, 0), 2);
    assert.equal(brk.osStatusOf('Clear'), 'Paid');
    assert.equal(brk.osStatusOf('3-All'), 'All');
  });
});
