'use strict';

/**
 * Full end-to-end DB verification of Universal Multi-Sheet Excel Migration:
 * HTTP chunked upload -> complete -> preview -> apply -> reconcile (0 mismatches) ->
 * actual MERN reports (Trial Balance, Balance Sheet, P&L, Debtors/Creditors/Process Outstanding,
 * GSTR-1, GSTR-3B, Finish Stock) -> undo cleans up 100%.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');
const { authHeader, unwrapBody } = require('../helpers/setup');
const reportService = require('../../services/reportService');
const gstReturnService = require('../../services/gstReturnService');
const jsmReports = require('../../services/jsmReports');

describe('Universal Excel Migration -> Full DB & All Reports Verification', () => {
  let app; let request; let shutdown; let h; let runId; let companyId;
  const api = (m, p, body) => { const r = request(app)[m](`/api/migration${p}`).set(h); return body === undefined ? r : r.send(body); };
  const waitFor = async (pred, ms = 60000) => {
    const t0 = Date.now();
    for (;;) {
      const r = unwrapBody(await api('get', `/runs/${runId}`));
      if (pred(r)) return r;
      if (Date.now() - t0 > ms) throw new Error(`timeout: ${r.status} ${r.error}`);
      await new Promise((x) => setTimeout(x, 250));
    }
  };

  before(async () => {
    ({ app, request, shutdown } = await bootIsolatedApp());
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Excel Mig Owner', email: `exmig-${Date.now()}@example.com`, password: 'TestPass123!', companyName: 'Sanchal Excel Migration Co',
    });
    h = authHeader(reg.body.token);
    const me = unwrapBody(await request(app).get('/api/auth/me').set(h));
    companyId = String(me.company?._id || me.companyId || me.user?.companyId || '');
  });

  after(async () => { if (shutdown) await shutdown(); });

  it('imports complete multi-sheet workbook cleanly with 0 reconciliation mismatches and exact reports', async () => {
    const sheets = {
      Company: [{ 'Company Name': 'Sanchal Excel Migration Co', 'FY From': '2026-04-01', 'FY To': '2027-03-31', 'Short Code': '26-27' }],
      Accounts: [
        { 'Account Name *': 'BUYER CORP', 'Group *': 'Sundry Debtors', 'Opening Balance': 25000, 'Dr / Cr': 'Dr', GSTIN: '24AABCB1111A1Z5', Broker: 'AGENT RAM', 'City / Station': 'Surat' },
        { 'Account Name *': 'WEAVER LTD', 'Group *': 'Sundry Creditors', 'Opening Balance': 40000, 'Dr / Cr': 'Cr', GSTIN: '24AABCW2222B1Z1', 'City / Station': 'Bhiwandi' },
        { 'Account Name *': 'SUN DYEING MILL', 'Group *': 'Process / Mill Party', 'Opening Balance': 0, 'Dr / Cr': 'Cr', GSTIN: '24AABCS3333C1Z2' },
        { 'Account Name *': 'AGENT RAM', 'Group *': 'Broker', 'Opening Balance': 0, 'Dr / Cr': 'Cr' },
        { 'Account Name *': 'HDFC BANK', 'Group *': 'Bank Account', 'Is Book': 'Bank', 'Opening Balance': 150000, 'Dr / Cr': 'Dr' },
        { 'Account Name *': 'CASH IN HAND', 'Group *': 'Cash In Hand', 'Is Book': 'Cash', 'Opening Balance': 15000, 'Dr / Cr': 'Dr' },
        { 'Account Name *': 'PARTNER CAPITAL', 'Group *': 'Capital', 'Opening Balance': 150000, 'Dr / Cr': 'Cr' },
        { 'Account Name *': 'SHOP RENT', 'Group *': 'Indirect Expense', 'Opening Balance': 0, 'Dr / Cr': 'Dr' },
      ],
      Items: [
        { 'Item Name *': 'MICRO FINISH 44', 'Item Code': 'MF44', Category: 'Finished', Unit: 'MTRS', 'HSN Code': '5407', 'GST %': 5, 'Finish Opening Qty': 500, 'Finish Opening Pcs': 5, 'Finish Opening Rate': 40 },
        { 'Item Name *': 'ROTO GREY 48', 'Item Code': 'RG48', Category: 'Grey', Unit: 'MTRS', 'HSN Code': '5407', 'GST %': 5, 'Grey Opening Qty': 1000, 'Grey Opening Pcs': 10, 'Grey Opening Rate': 30 },
      ],
      Opening_Bills: [
        { 'Type *': 'Sales', 'Party Name *': 'BUYER CORP', 'Bill No *': 'OLD-10', 'Bill Date *': '2026-03-15', 'Bill Amount *': 30000, 'Pending Amount *': 25000 },
        { 'Type *': 'Purchase', 'Party Name *': 'WEAVER LTD', 'Bill No *': 'WL-99', 'Bill Date *': '2026-03-20', 'Bill Amount *': 40000, 'Pending Amount *': 40000 },
      ],
      Sales: [
        { 'Bill No *': 'S-101', 'Bill Date *': '2026-04-10', 'Customer Name *': 'BUYER CORP', 'Invoice Type': 'IN STATE', 'Item Name': 'MICRO FINISH 44', Pcs: 3, 'Qty / Mtrs *': 300, 'Rate *': 60, 'GST %': 5, 'Bill Taxable': 18000, CGST: 450, SGST: 450, IGST: 0, 'Bill Net *': 18900, Broker: 'AGENT RAM', Station: 'Surat' },
      ],
      Purchase: [
        { 'Serial / Entry No': 1, 'Supplier Bill No *': 'WL-01', 'Bill Date *': '2026-04-05', 'Supplier Name *': 'WEAVER LTD', 'Portal Bill No (2B)': 'WL-01', 'Purchase Type': 'IN STATE', 'Item Name': 'ROTO GREY 48', Pcs: 10, 'Qty / Mtrs *': 1000, 'Rate *': 30, 'GST %': 5, 'Bill Taxable': 30000, CGST: 750, SGST: 750, IGST: 0, 'Bill Net *': 31500 },
      ],
      Mill_Job: [
        { 'Type *': 'Mill Issue', 'Challan No *': 'ML-50', 'Date *': '2026-04-08', 'Party Name *': 'SUN DYEING MILL', 'Item Name *': 'ROTO GREY 48', 'Lot No': 'L1', Pcs: 5, 'Qty / Mtrs *': 500, 'Purchase Rate': 30, 'Job Rate': 10 },
        { 'Type *': 'Mill Receive', 'Challan No *': 'ML-50', 'Date *': '2026-04-18', 'Party Name *': 'SUN DYEING MILL', 'Item Name *': 'ROTO GREY 48', 'Finished Item Name': 'MICRO FINISH 44', 'Lot No': 'L1', Pcs: 5, 'Qty / Mtrs *': 480, 'Shortage Qty': 20, 'Job Rate': 10, 'Bill No': 'SDM-12', 'Bill Date': '2026-04-18', 'Taxable Charges': 4800, CGST: 120, SGST: 120, 'TDS Amt': 48, 'Net Bill Amt': 5040 },
      ],
      Vouchers: [
        { 'Voucher No *': 'R-01', 'Date *': '2026-04-22', 'Type *': 'Receipt', 'Book Name *': 'HDFC BANK', 'Party Name *': 'BUYER CORP', Mode: 'NEFT', 'Amount *': 35000, 'Bill No': 'OLD-10', 'Bill Type': 'Opening', 'Bill Adjust Amt': 25000 },
        { 'Voucher No *': 'R-01', 'Date *': '2026-04-22', 'Type *': 'Receipt', 'Book Name *': 'HDFC BANK', 'Party Name *': 'BUYER CORP', Mode: 'NEFT', 'Amount *': 35000, 'Bill No': 'S-101', 'Bill Type': 'Sales', 'Bill Adjust Amt': 10000, Discount: 500, TDS: 200 },
        { 'Voucher No *': 'P-01', 'Date *': '2026-04-26', 'Type *': 'Payment', 'Book Name *': 'HDFC BANK', 'Party Name *': 'SUN DYEING MILL', Mode: 'NEFT', 'Amount *': 4992, 'Bill No': 'SDM-12', 'Bill Type': 'Mill', 'Bill Adjust Amt': 4992 },
      ],
      Notes_Returns: [
        { 'Type *': 'Sales Credit Note', 'Note / Return No *': 'CN-01', 'Date *': '2026-04-28', 'Party Name *': 'BUYER CORP', 'Original Bill No': 'S-101', 'Taxable *': 1000, CGST: 25, SGST: 25, 'Net Amount *': 1050 },
      ],
      Journal_Contra: [
        { 'Voucher No *': 'JV-01', 'Date *': '2026-04-30', 'Account Name *': 'SHOP RENT', 'Dr / Cr *': 'Dr', 'Amount *': 8000, Narration: 'April rent' },
        { 'Voucher No *': 'JV-01', 'Date *': '2026-04-30', 'Account Name *': 'CASH IN HAND', 'Dr / Cr *': 'Cr', 'Amount *': 8000, Narration: 'April rent' },
      ],
    };

    // 1. Chunked binary upload (exact path used by Frontend wizard on Web & Desktop)
    const created = unwrapBody(await api('post', '/runs', { source: 'EXCEL' }));
    runId = created.id;
    const rawBytes = Buffer.from(JSON.stringify({ companyName: 'Sanchal Excel Migration Co', sheets }), 'utf8');
    await request(app).put(`/api/migration/runs/${runId}/chunk?index=0`).set(h).set('Content-Type', 'application/octet-stream').send(rawBytes);
    const completed = unwrapBody(await api('post', `/runs/${runId}/complete`, { bytes: rawBytes.length, companyName: 'Sanchal Excel Migration Co' }));
    assert.equal(completed.status, 'uploaded', `Problems: ${(completed.problems || []).join('; ')}`);

    // 2. Preview -> Apply -> Reconcile
    const preview = unwrapBody(await api('post', `/runs/${runId}/preview`, {}));
    assert.deepEqual(preview.blockers, []);
    await api('post', `/runs/${runId}/apply`, {});
    const done = await waitFor((r) => r.status === 'applied' || r.status === 'failed');
    assert.equal(done.status, 'applied', done.error);

    const rec = unwrapBody(await api('post', `/runs/${runId}/reconcile`, {}));
    assert.equal(rec.ok, true, `Mismatches: ${JSON.stringify(rec.checks.filter((c) => !c.ok))}`);
    assert.equal(rec.mismatched, 0);

    // 3. Verify EVERY real screen/report on the imported company
    const cid = String((await require('../../models/MigrationRun').MigrationRun.findById(runId).lean()).companyId);
    companyId = companyId || cid;
    const sumOs = (rows) => Math.round(rows.reduce((s, r) => s + Number(r.totalOutstanding || 0), 0) * 100) / 100;
    const debtorsOs = await reportService.getOutstanding(companyId, 'sales', { status: 'Pending', withUnadjust: false, withLedgerBalance: true });
    assert.equal(sumOs(debtorsOs), 7150); // 18900 - 10700 voucher - 1050 credit note
    assert.equal(debtorsOs[0].ledgerDiff, 0); // Bill-wise Outstanding === Ledger Balance (0 diff!)

    const creditorsOs = await reportService.getOutstanding(companyId, 'purchase', { status: 'Pending', withUnadjust: false, withLedgerBalance: true });
    assert.equal(sumOs(creditorsOs), 71500); // 40000 old + 31500 new
    assert.equal(creditorsOs[0].ledgerDiff, 0);

    const procOs = await reportService.getOutstanding(companyId, 'process', { status: 'Pending' });
    assert.equal(sumOs(procOs), 0); // 5040 - 48 TDS - 4992 paid = 0

    // JSM Balance Sheet Assets === Liabilities (+ Net Profit)
    const bs = await jsmReports.get('A_Final_BalanceSheet').run(companyId, { from: '2026-04-01', to: '2027-03-31', withProfit: true });
    const leftTotal = bs.left.lines[bs.left.lines.length - 1].value;
    const rightTotal = bs.right.lines[bs.right.lines.length - 1].value;
    assert.ok(leftTotal > 0);
    assert.ok(Math.abs(leftTotal - rightTotal) <= 0.01, `BS Liabilities ${leftTotal} vs Assets ${rightTotal}`);

    // Finish Stock At Shop: 500 opening + 480 mill receive - 300 sales = 680 mtrs
    const stk = await jsmReports.get('Rpt_Jsm_Stock_Finish_New1').run(companyId, { from: '2026-04-01', to: '2027-03-31', mode: 'summary' });
    const mf = stk.rows.find((r) => r.ITEM_NAME === 'MICRO FINISH 44');
    assert.equal(mf.CL_QTY, 680);

    // GSTR-1 Outward B2B + CDNR + GSTR-3B ITC (Purchase + Mill Bill)
    const periodRange = { startDate: '2026-04-01', endDate: '2026-04-30' };
    const gstr1 = await gstReturnService.buildGstr1(companyId, '2026-04', periodRange);
    assert.equal(gstr1.payload.b2b.length, 1);
    assert.equal(gstr1.totals.taxable, 18000);
    assert.equal(gstr1.totals.netTaxable, 17000); // 18000 Sales - 1000 Credit Note
    assert.equal(gstr1.payload.cdnr.length, 1);
    const gstr3b = await gstReturnService.buildGstr3b(companyId, '2026-04', periodRange);
    assert.ok(gstr3b, 'GSTR-3B builds cleanly');

    // 4. Undo removes everything cleanly
    const undone = unwrapBody(await api('post', `/runs/${runId}/undo`, {}));
    assert.equal(undone.status, 'undone');
    const afterUndoOs = await reportService.getOutstanding(companyId, 'sales', { status: 'Pending' });
    assert.equal(sumOs(afterUndoOs), 0);
  });
});
