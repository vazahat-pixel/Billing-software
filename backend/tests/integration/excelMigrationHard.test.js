'use strict';

/**
 * Full Excel Migration through the API with the cases a real company has: one mill bill over many challans, goods at the
 * mill since last year, money on account, a sales return, reverse charge, an old mill bill, TDS, every money side.
 * Expected figures are worked out by hand here, not taken from the converter.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');
const { authHeader, unwrapBody } = require('../helpers/setup');
const reportService = require('../../services/reportService');
const jsmReports = require('../../services/jsmReports');

const acc = (n, g, o = '', s = '', x = {}) => ({ 'Account Name *': n, 'Group *': g, 'Opening Balance': o, 'Dr / Cr': s, ...x });
const G = { 'State Code': 24 };
const sheets = {
  Company: [{ 'Company Name': 'Hard Co', 'FY From': '01/04/2026', 'FY To': '31/03/2027', 'Short Code': '26-27' }],
  Accounts: [
    acc('BUYER', 'Sundry Debtors', 10000, 'Dr', { ...G, GSTIN: '24AABCB1111A1Z5', Broker: 'RAM' }), acc('RAM', 'Broker', 500, 'Cr'),
    acc('WEAVER', 'Sundry Creditors', 20000, 'Cr', { ...G, GSTIN: '24AABCW2222B1Z1' }), acc('MILL', 'Process / Mill Party', 3000, 'Cr', { ...G, GSTIN: '24AABCS3333C1Z2' }),
    acc('TEMPO', 'Sundry Creditors', '', '', G), acc('HDFC', 'Bank Account', 100000, 'Dr'), acc('CASH IN HAND', 'Cash In Hand', 5000, 'Dr'),
    acc('OWNER', 'Capital', 91500, 'Cr'), acc('OLD GST', 'Current Liabilities', 0, 'Cr'), acc('RENT', 'Indirect Expense'),
  ],
  Items: [{ 'Item Name *': 'GREY A', Category: 'Grey', 'GST %': 5 }, { 'Item Name *': 'FIN A', Category: 'Finished', 'GST %': 5 }],
  Opening_Bills: [
    { 'Type *': 'Sales', 'Party Name *': 'BUYER', 'Bill No *': 'O-S', 'Bill Date *': '15/03/2026', 'Bill Amount *': 12000, 'Pending Amount *': 10000 },
    { 'Type *': 'Purchase', 'Party Name *': 'WEAVER', 'Bill No *': 'O-P', 'Bill Date *': '15/03/2026', 'Bill Amount *': 20000, 'Pending Amount *': 20000 },
    { 'Type *': 'Mill', 'Party Name *': 'MILL', 'Bill No *': 'O-M', 'Bill Date *': '15/03/2026', 'Bill Amount *': 3000, 'Pending Amount *': 3000 },
  ],
  Purchase: [
    { 'Supplier Bill No *': 'W-1', 'Bill Date *': '2-Apr-2026', 'Supplier Name *': 'WEAVER', 'Item Name': 'GREY A', Pcs: 10, 'Qty / Mtrs *': 1000, 'Rate *': 20, 'GST %': 5, 'Bill Taxable': 20000, CGST: 500, SGST: 500, 'Bill Net *': 21000 },
    // reverse charge freight: the 50 GST is ours to pay
    { 'Supplier Bill No *': 'T-1', 'Bill Date *': '03/04/2026', 'Supplier Name *': 'TEMPO', 'Bill Taxable': 1000, CGST: 25, SGST: 25, 'Reverse Charge': 'Yes', 'Bill Net *': 1000 },
  ],
  Mill_Job: [
    // the receives come first on purpose
    { 'Type *': 'Mill Receive', 'Challan No *': 'C1', 'Date *': '20/04/2026', 'Party Name *': 'MILL', 'Item Name *': 'GREY A', 'Finished Item Name': 'FIN A', Pcs: 4, 'Qty / Mtrs *': 390, 'Shortage Qty': 10, 'Bill No': 'M-1', 'Taxable Charges': 4000, CGST: 100, SGST: 100, 'TDS Amt': 40, 'Net Bill Amt': 4200 },
    { 'Type *': 'Mill Receive', 'Challan No *': 'C2', 'Date *': '20/04/2026', 'Party Name *': 'MILL', 'Item Name *': 'GREY A', 'Finished Item Name': 'FIN A', Pcs: 6, 'Qty / Mtrs *': 590, 'Shortage Qty': 10, 'Bill No': 'M-1', 'Taxable Charges': 6000, CGST: 150, SGST: 150, 'TDS Amt': 60, 'Net Bill Amt': 6300 },
    { 'Type *': 'Mill Receive', 'Challan No *': '1', 'Date *': '21/04/2026', 'Party Name *': 'MILL', 'Item Name *': 'GREY A', 'Finished Item Name': 'FIN A', Pcs: 1, 'Qty / Mtrs *': 100 },
    { 'Type *': 'Mill Issue', 'Challan No *': 'C1', 'Date *': '05/04/2026', 'Party Name *': 'MILL', 'Item Name *': 'GREY A', Pcs: 4, 'Qty / Mtrs *': 400 },
    { 'Type *': 'Mill Issue', 'Challan No *': 'C2', 'Date *': '06/04/2026', 'Party Name *': 'MILL', 'Item Name *': 'GREY A', Pcs: 6, 'Qty / Mtrs *': 600 },
  ],
  Sales: [
    { 'Bill No *': 'S-1', 'Bill Date *': '25/04/2026', 'Customer Name *': 'BUYER', 'Item Name': 'FIN A', Pcs: 5, 'Qty / Mtrs *': 500, 'Rate *': 50, 'GST %': 5, 'Bill Taxable': 25000, CGST: 625, SGST: 625, 'Bill Net *': 26250 },
    { 'Bill No *': 'S-2', 'Bill Date *': '26/04/2026', 'Customer Name *': 'BUYER', 'Item Name': 'FIN A', Pcs: 1, 'Qty / Mtrs *': 100, 'Rate *': 50, 'GST %': 5, 'Bill Taxable': 5000, CGST: 125, SGST: 125, 'Bill Net *': 5250 },
  ],
  Notes_Returns: [
    { 'Type *': 'Sales Return', 'Note / Return No *': 'R-1', 'Date *': '28/04/2026', 'Party Name *': 'BUYER', 'Original Bill No': 'S-2', 'Item Name': 'FIN A', Pcs: 1, Qty: 40, Rate: 50, 'Taxable *': 2000, CGST: 50, SGST: 50, 'Net Amount *': 2100 },
    { 'Type *': 'Purchase Debit Note', 'Note / Return No *': 'D-1', 'Date *': '28/04/2026', 'Party Name *': 'WEAVER', 'Original Bill No': 'O-P', 'Taxable *': 1000, CGST: 25, SGST: 25, 'Net Amount *': 1050 },
    { 'Type *': 'Credit Note', 'Note / Return No *': 'K-1', 'Date *': '28/04/2026', 'Party Name *': 'BUYER', 'Original Bill No': 'S-1', 'Taxable *': 200, CGST: 5, SGST: 5, 'Net Amount *': 210 },
  ],
  Vouchers: [
    { 'Voucher No *': 'R1', 'Date *': '29/04/2026', 'Type *': 'Bank Receipt', 'Book Name *': 'HDFC', 'Party Name *': 'BUYER', 'Amount *': 30000, 'Bill No': 'O-S', 'Bill Adjust Amt': 10000 },
    { 'Voucher No *': 'R1', 'Date *': '29/04/2026', 'Type *': 'Bank Receipt', 'Book Name *': 'HDFC', 'Party Name *': 'BUYER', 'Amount *': 30000, 'Bill No': 'S-1', 'Bill Adjust Amt': 18000, Discount: 100, TDS: 25 },
    { 'Voucher No *': 'P1', 'Date *': '30/04/2026', 'Type *': 'Payment', 'Book Name *': 'HDFC', 'Party Name *': 'MILL', 'Amount *': 13400, 'Bill No': 'O-M', 'Bill Adjust Amt': 3000 },
    { 'Voucher No *': 'P1', 'Date *': '30/04/2026', 'Type *': 'Payment', 'Book Name *': 'HDFC', 'Party Name *': 'MILL', 'Amount *': 13400, 'Bill No': 'M-1', 'Bill Adjust Amt': 10400 },
    { 'Voucher No *': 'P2', 'Date *': '30/04/2026', 'Type *': 'Payment', 'Book Name *': 'HDFC', 'Party Name *': 'WEAVER', 'Amount *': 5000, 'Bill No': 'ON ACCOUNT' },
  ],
  Journal_Contra: [
    { 'Voucher No *': 'J1', 'Date *': '30/04/2026', 'Account Name *': 'RENT', 'Dr / Cr *': 'Debit', 'Amount *': 700 },
    { 'Voucher No *': 'J1', 'Date *': '30/04/2026', 'Account Name *': 'CASH IN HAND', 'Dr / Cr *': 'Credit', 'Amount *': 700 },
  ],
};

describe('Full Excel Migration: hard cases', () => {
  let app; let request; let shutdown; let h;
  const api = (m, p, body) => { const r = request(app)[m](`/api/migration${p}`).set(h); return body === undefined ? r : r.send(body); };
  before(async () => {
    ({ app, request, shutdown } = await bootIsolatedApp());
    const reg = await request(app).post('/api/auth/register').send({ name: 'Hard', email: `hard-${Date.now()}@example.com`, password: 'TestPass123!', companyName: 'Hard Co' });
    h = authHeader(reg.body.token);
  });
  after(async () => { if (shutdown) await shutdown(); });

  const upload = async (data) => {
    const { id } = unwrapBody(await api('post', '/runs', { source: 'EXCEL' }));
    const raw = Buffer.from(JSON.stringify({ companyName: 'Hard Co', sheets: data }), 'utf8');
    await request(app).put(`/api/migration/runs/${id}/chunk?index=0`).set(h).set('Content-Type', 'application/octet-stream').send(raw);
    return { id, done: unwrapBody(await api('post', `/runs/${id}/complete`, { bytes: raw.length })) };
  };

  it('a wrong file saves nothing and says what is wrong', async () => {
    const { done } = await upload({ ...sheets, Sales: [{ ...sheets.Sales[0], 'Bill Net *': 2625 }] });
    assert.equal(done.status, 'invalid');
    assert.ok(done.problems.some((p) => /Sales row 2: bill S-1: the figures add up to 26250 but the net amount is 2625/.test(p)), JSON.stringify(done.problems));
  });

  it('imports, and every figure is the hand-worked one', async () => {
    const { id, done } = await upload(sheets);
    assert.equal(done.status, 'uploaded', JSON.stringify(done.problems));
    assert.deepEqual(unwrapBody(await api('post', `/runs/${id}/preview`, {})).blockers, []);
    await api('post', `/runs/${id}/apply`, {});
    let r;
    for (let i = 0; i < 240; i += 1) { r = unwrapBody(await api('get', `/runs/${id}`)); if (['applied', 'failed'].includes(r.status)) break; await new Promise((x) => setTimeout(x, 250)); }
    assert.equal(r.status, 'applied', r.error);
    const rec = unwrapBody(await api('post', `/runs/${id}/reconcile`, {}));
    assert.deepEqual(rec.checks.filter((c) => !c.ok), []);

    const cid = String((await require('../../models/MigrationRun').MigrationRun.findById(id).lean()).companyId);
    const years = { from: '2026-04-01', to: '2027-03-31' };
    const r2 = (n) => Math.round(n * 100) / 100;
    const os = async (type) => {
      const rows = await reportService.getOutstanding(cid, type, { status: 'Pending', withUnadjust: true, withLedgerBalance: true });
      return Object.fromEntries(rows.map((x) => [x.partyName || x.name, { os: r2(x.totalOutstanding), diff: x.ledgerDiff }]));
    };
    // BUYER 10000 + 26250 + 5250 - 2100 - 210 - 30000 - 100 - 25 = 9065 (2000 of it on account)
    const sales = await os('sales');
    assert.deepEqual(sales.BUYER, { os: 9065, diff: 0 }, JSON.stringify(sales));
    // WEAVER 20000 + 21000 - 1050 - 5000 = 34950 ; TEMPO 1000, without the reverse charge GST
    const purchase = await os('purchase');
    assert.deepEqual([purchase.WEAVER, purchase.TEMPO], [{ os: 34950, diff: 0 }, { os: 1000, diff: 0 }], JSON.stringify(purchase));
    // MILL 3000 + (10500 - 100 TDS) - 13400 = 0
    assert.equal((await os('process')).MILL?.os || 0, 0);

    const { AccountingEntry, LedgerMaster } = { AccountingEntry: require('../../models/AccountingEntry'), LedgerMaster: require('../../models/LedgerMaster') };
    assert.ok(AccountingEntry && LedgerMaster);
    const bs = await jsmReports.get('A_Final_BalanceSheet').run(cid, { ...years, withProfit: true });
    const last = (s) => s.lines[s.lines.length - 1].value;
    assert.ok(Math.abs(last(bs.left) - last(bs.right)) <= 0.01, `${last(bs.left)} vs ${last(bs.right)}`);

    // FIN A: 390 + 590 + 100 in, 600 out, 40 back = 520
    const stk = await jsmReports.get('Rpt_Jsm_Stock_Finish_New1').run(cid, { ...years, mode: 'summary' });
    assert.equal(stk.rows.find((x) => x.ITEM_NAME === 'FIN A')?.CL_QTY, 520);

    // last year's challan keeps the number written on the sheet
    const jobs = await require('../../models/Job').find({ companyId: cid }).lean();
    assert.equal(jobs.length, 3);
    assert.ok(jobs.some((j) => JSON.stringify([j.jobNo, j.challanNo, j.cardNo]).includes('"1"')), JSON.stringify(jobs.map((j) => [j.jobNo, j.challanNo, j.cardNo])));

    assert.equal(unwrapBody(await api('post', `/runs/${id}/undo`, {})).status, 'undone');
    assert.equal(await require('../../models/Sales').countDocuments({ companyId: cid }), 0);
  });
});
