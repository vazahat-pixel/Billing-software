'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mongoose = require('mongoose');
const { buildJsmPackageFromSheets, parseDate } = require('../../services/migration/excelToJsm');
const { scanPackage, loadPackage } = require('../../services/migration/packageReader');
const { buildPlan } = require('../../services/migration/jsmMapper');

describe('Universal Multi-Sheet Excel Migration -> JSM Package -> jsmMapper', () => {
  it('parses Excel serial dates, DD/MM/YYYY, DD-MM-YYYY and YYYY-MM-DD consistently', () => {
    assert.equal(parseDate('2026-04-15'), '2026-04-15');
    assert.equal(parseDate('15/04/2026'), '2026-04-15');
    assert.equal(parseDate('15-04-2026'), '2026-04-15');
    assert.equal(parseDate('15.04.26'), '2026-04-15');
    // Excel serial 46127 -> 2026-04-15
    assert.equal(parseDate(46127), '2026-04-15');
  });

  it('converts full multi-sheet Excel into balanced double-entry JSM package and exact plan', async () => {
    const sheets = {
      Company: [
        { 'Company Name': 'SANCHAL TEST FABRICS', 'FY From': '01/04/2026', 'FY To': '31/03/2027', 'Short Code': 'STF' },
      ],
      Accounts: [
        { 'Account Name *': 'SUNRISE CREATION', 'Group *': 'Sundry Debtors', 'Opening Balance': 25000, 'Dr / Cr': 'Dr', GSTIN: '24AABCS1111A1Z5', Broker: 'MAHESH BROKER', Transport: 'SHREE TRANSPORT', 'City / Station': 'Surat', 'Due Days': 30 },
        { 'Account Name *': 'OM GREY WEAVERS', 'Group *': 'Sundry Creditors', 'Opening Balance': 40000, 'Dr / Cr': 'Cr', GSTIN: '24AABCO2222B1Z1', 'City / Station': 'Bhiwandi', 'MSME Type': 'Micro' },
        { 'Account Name *': 'GANGA DYEING MILL', 'Group *': 'Process / Mill Party', 'Opening Balance': 0, 'Dr / Cr': 'Cr', GSTIN: '24AABCG3333C1Z2' },
        { 'Account Name *': 'MAHESH BROKER', 'Group *': 'Broker', 'Opening Balance': 0, 'Dr / Cr': 'Cr' },
        { 'Account Name *': 'ICICI BANK', 'Group *': 'Bank Account', 'Is Book': 'Bank', 'Opening Balance': 150000, 'Dr / Cr': 'Dr', 'Account No': '000405001234' },
        { 'Account Name *': 'CASH IN HAND', 'Group *': 'Cash In Hand', 'Is Book': 'Cash', 'Opening Balance': 15000, 'Dr / Cr': 'Dr' },
        { 'Account Name *': 'OWNER CAPITAL', 'Group *': 'Capital', 'Opening Balance': 150000, 'Dr / Cr': 'Cr' },
        { 'Account Name *': 'OFFICE RENT', 'Group *': 'Indirect Expense', 'Opening Balance': 0, 'Dr / Cr': 'Dr' },
      ],
      Items: [
        { 'Item Name *': 'FINISH ROTO 44', 'Item Code': 'FR44', Category: 'Finished', Unit: 'MTRS', 'HSN Code': '5407', 'GST %': 5, 'Purchase Rate': 40, 'Sales Rate': 60, 'Finish Opening Qty': 500, 'Finish Opening Pcs': 5, 'Finish Opening Rate': 40 },
        { 'Item Name *': 'GREY ROTO 48', 'Item Code': 'GR48', Category: 'Grey', Unit: 'MTRS', 'HSN Code': '5407', 'GST %': 5, 'Purchase Rate': 30, 'Sales Rate': 35, 'Grey Opening Qty': 1000, 'Grey Opening Pcs': 10, 'Grey Opening Rate': 30 },
      ],
      Opening_Bills: [
        { 'Type *': 'Sales', 'Party Name *': 'SUNRISE CREATION', 'Bill No *': 'OLD-10', 'Bill Date *': '15/03/2026', 'Bill Amount *': 30000, 'Pending Amount *': 25000 },
        { 'Type *': 'Purchase', 'Party Name *': 'OM GREY WEAVERS', 'Bill No *': 'OM-99', 'Bill Date *': '20/03/2026', 'Bill Amount *': 40000, 'Pending Amount *': 40000 },
      ],
      Sales: [
        // Multi-line invoice S-101
        { 'Bill No *': 'S-101', 'Bill Date *': '10/04/2026', 'Customer Name *': 'SUNRISE CREATION', 'Invoice Type': 'IN STATE', 'Item Name': 'FINISH ROTO 44', Unit: 'MTRS', SGC: 'Finished', Pcs: 2, 'Qty / Mtrs *': 200, 'Rate *': 60, 'GST %': 5, 'Item Taxable': 12000, 'GST Amt': 600, 'Bill Taxable': 18000, CGST: 450, SGST: 450, IGST: 0, 'Round Off': 0, 'Bill Net *': 18900, Broker: 'MAHESH BROKER', Station: 'Surat' },
        { 'Bill No *': 'S-101', 'Bill Date *': '10/04/2026', 'Customer Name *': 'SUNRISE CREATION', 'Invoice Type': 'IN STATE', 'Item Name': 'FINISH ROTO 44', Unit: 'MTRS', SGC: 'Finished', Pcs: 1, 'Qty / Mtrs *': 100, 'Rate *': 60, 'GST %': 5, 'Item Taxable': 6000, 'GST Amt': 300 },
      ],
      Purchase: [
        { 'Serial / Entry No': 1, 'Supplier Bill No *': 'OGW-01', 'Bill Date *': '05/04/2026', 'Supplier Name *': 'OM GREY WEAVERS', 'Portal Bill No (2B)': 'OGW/26-27/01', 'Purchase Type': 'IN STATE', 'Item Name': 'GREY ROTO 48', Unit: 'MTRS', SGC: 'Grey', 'Lot No': 'LOT-A1', Pcs: 10, 'Qty / Mtrs *': 1000, 'Rate *': 30, 'GST %': 5, 'Bill Taxable': 30000, CGST: 750, SGST: 750, IGST: 0, 'Round Off': 0, 'Bill Net *': 31500 },
      ],
      Mill_Job: [
        { 'Type *': 'Mill Issue', 'Challan No *': 'ML-50', 'Date *': '08/04/2026', 'Party Name *': 'GANGA DYEING MILL', 'Item Name *': 'GREY ROTO 48', 'Lot No': 'LOT-A1', Pcs: 5, 'Qty / Mtrs *': 500, 'Purchase Rate': 30, 'Job Rate': 10 },
        { 'Type *': 'Mill Receive', 'Challan No *': 'ML-50', 'Date *': '18/04/2026', 'Party Name *': 'GANGA DYEING MILL', 'Item Name *': 'GREY ROTO 48', 'Finished Item Name': 'FINISH ROTO 44', 'Lot No': 'LOT-A1', Pcs: 5, 'Qty / Mtrs *': 480, 'Shortage Qty': 20, 'Job Rate': 10, 'Bill No': 'GDM-12', 'Bill Date': '18/04/2026', 'Portal Bill No (2B)': 'GDM-12', 'Taxable Charges': 4800, CGST: 120, SGST: 120, IGST: 0, 'TDS Amt': 48, 'Net Bill Amt': 5040 },
      ],
      Vouchers: [
        // Split Receipt paying both Opening Bill OLD-10 (25000) and Current Bill S-101 (part 10000 + disc 500 + tds 200 = 10700)
        { 'Voucher No *': 'R-01', 'Date *': '22/04/2026', 'Type *': 'Receipt', 'Book Name *': 'ICICI BANK', 'Party Name *': 'SUNRISE CREATION', Mode: 'NEFT', 'Amount *': 35000, 'Bill No': 'OLD-10', 'Bill Type': 'Opening', 'Bill Adjust Amt': 25000, Discount: 0, TDS: 0 },
        { 'Voucher No *': 'R-01', 'Date *': '22/04/2026', 'Type *': 'Receipt', 'Book Name *': 'ICICI BANK', 'Party Name *': 'SUNRISE CREATION', Mode: 'NEFT', 'Amount *': 35000, 'Bill No': 'S-101', 'Bill Type': 'Sales', 'Bill Adjust Amt': 10000, Discount: 500, TDS: 200 },
        // On-Account Receipt
        { 'Voucher No *': 'R-02', 'Date *': '25/04/2026', 'Type *': 'Receipt', 'Book Name *': 'CASH IN HAND', 'Party Name *': 'SUNRISE CREATION', Mode: 'Cash', 'Amount *': 2000, 'Bill No': 'ON ACCOUNT' },
        // Payment for Mill bill GDM-12 (5040 - 48 TDS = 4992)
        { 'Voucher No *': 'P-01', 'Date *': '26/04/2026', 'Type *': 'Payment', 'Book Name *': 'ICICI BANK', 'Party Name *': 'GANGA DYEING MILL', Mode: 'NEFT', 'Amount *': 4992, 'Bill No': 'GDM-12', 'Bill Type': 'Mill', 'Bill Adjust Amt': 4992 },
      ],
      Notes_Returns: [
        { 'Type *': 'Sales Credit Note', 'Note / Return No *': 'CN-01', 'Date *': '28/04/2026', 'Party Name *': 'SUNRISE CREATION', 'Original Bill No': 'S-101', 'Taxable *': 1000, CGST: 25, SGST: 25, IGST: 0, 'Net Amount *': 1050 },
      ],
      Journal_Contra: [
        { 'Voucher No *': 'JV-01', 'Date *': '30/04/2026', 'Account Name *': 'OFFICE RENT', 'Dr / Cr *': 'Dr', 'Amount *': 8000, Narration: 'Shop rent' },
        { 'Voucher No *': 'JV-01', 'Date *': '30/04/2026', 'Account Name *': 'CASH IN HAND', 'Dr / Cr *': 'Cr', 'Amount *': 8000, Narration: 'Shop rent' },
      ],
    };

    const conv = buildJsmPackageFromSheets(sheets);
    assert.deepEqual(conv.errors, []);

    // Write compressed NDJSON package and read back via official packageReader
    const tmpFile = path.join(os.tmpdir(), `excel-mig-${Date.now()}.ndjson.gz`);
    fs.writeFileSync(tmpFile, conv.ndjsonBuffer);
    try {
      const scan = await scanPackage(tmpFile);
      assert.deepEqual(scan.problems, []);
      assert.equal(scan.header.source, 'EXCEL');
      const pkg = await loadPackage(tmpFile);

      const companyId = new mongoose.Types.ObjectId();
      const plan = buildPlan(pkg.tables, { companyId });
      assert.deepEqual(plan.blockers, []);

      // 1. Every AccountingEntry must balance strictly Dr === Cr
      for (const e of plan.docs.AccountingEntry) {
        assert.ok(Math.abs(e.totalDebit - e.totalCredit) <= 0.01, `${e.entryNo} imbalance: Dr ${e.totalDebit} vs Cr ${e.totalCredit}`);
      }

      // 2. Sales, Purchase, Vouchers, Notes, Mill documents mapped accurately
      assert.equal(plan.docs.Sales.length, 2); // 1 current + 1 opening bill
      assert.equal(plan.docs.Purchase.length, 2); // 1 current + 1 opening bill
      const curPur = plan.docs.Purchase.find((p) => p.supplierInvoiceNo === 'OGW-01');
      assert.equal(curPur.portalBillNo, 'OGW/26-27/01');
      assert.equal(curPur.netAmount, 31500);

      // 3. Sales bill S-101 outstanding: 18900 - (10000 + 500 + 200 voucher) - 1050 credit note = 7150
      const s101 = plan.docs.Sales.find((s) => s.invoiceNo === 'S-101');
      assert.equal(s101.netAmount, 18900);
      assert.equal(s101.paidAmount, 11750);

      // 4. Opening Sales bill OLD-10: 30000 - (5000 earlier + 25000 voucher) = 30000 paid -> 0 pending!
      const old10 = plan.docs.Sales.find((s) => s.invoiceNo === 'OLD-10');
      assert.equal(old10.paidAmount, 30000);
      assert.equal(old10.status, 'paid');

      // 5. Mill bill GDM-12 paidAmount = 4992 (+ 48 TDS on bill = 5040 full net settled!)
      const ml50 = plan.docs.Job.find((j) => j.challanNo === 'ML-50');
      assert.equal(ml50.processBills[0].billNo, 'GDM-12');
      assert.equal(ml50.processBills[0].tdsAmount, 48);
      assert.equal(ml50.processBills[0].paidAmount, 4992);

      // 6. On-account voucher line marked onAccount for Outstanding "Unadj"
      const r02 = plan.docs.AccountingEntry.find((e) => e.lines.some((l) => l.onAccount));
      assert.ok(r02, 'On-account receipt should mark line onAccount=true');

      // 7. Stock balance check: Finish item 500 (open) - 300 (sold S-101) + 480 (mill receive) = 680 remaining
      const finItem = plan.docs.Item.find((i) => i.name === 'FINISH ROTO 44');
      const finLots = plan.docs.InventoryLot.filter((l) => String(l.itemId) === String(finItem._id));
      const finRem = finLots.reduce((s, l) => s + l.remainingMtrs, 0);
      assert.equal(finRem, 680);

      // 8. Trial Balance of Closing Balances must sum to Dr === Cr (opening diff + posted movements = 0 if opening diff is 0!)
      const totalClosing = Object.values(plan.expected.closing).reduce((s, x) => s + x.balance, 0);
      assert.ok(Math.abs(totalClosing) <= 0.01, `Closing Trial Balance diff ${totalClosing}`);
    } finally {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    }
  });

  it('blocks unbalanced Journal_Contra vouchers cleanly with exact voucher error', () => {
    const conv = buildJsmPackageFromSheets({
      Journal_Contra: [
        { 'Voucher No *': 'BAD-JV', 'Date *': '2026-04-10', 'Account Name *': 'OFFICE RENT', 'Dr / Cr *': 'Dr', 'Amount *': 5000 },
        { 'Voucher No *': 'BAD-JV', 'Date *': '2026-04-10', 'Account Name *': 'CASH IN HAND', 'Dr / Cr *': 'Cr', 'Amount *': 4000 },
      ],
    });
    assert.equal(conv.errors.length, 1);
    assert.match(conv.errors[0], /BAD-JV.*does not balance/i);
  });

  it('handles duplicate bill numbers across suppliers, item SGC fallback, B2C auto-type, split voucher rows, and blocks typo Bill No', () => {
    const conv = buildJsmPackageFromSheets({
      Accounts: [
        { 'Account Name *': 'SUPPLIER ALPHA', 'Group *': 'Sundry Creditors', 'Opening Balance': 0 },
        { 'Account Name *': 'SUPPLIER BETA', 'Group *': 'Sundry Creditors', 'Opening Balance': 0 },
        { 'Account Name *': 'UNREG BUYER', 'Group *': 'Sundry Debtors', 'Opening Balance': 0 }, // No GSTIN -> should become B2C (TY_CODE 3)
        { 'Account Name *': 'HDFC BANK', 'Group *': 'Bank Account', 'Is Book': 'Bank', 'Opening Balance': 100000, 'Dr / Cr': 'Dr' },
      ],
      Items: [
        { 'Item Name *': 'RAW GREY 60', Category: 'Grey', Unit: 'MTRS', 'GST %': 5 },
      ],
      Purchase: [
        // Same bill number "101" from two DIFFERENT suppliers! SGC omitted -> must infer 'G' from Grey item
        { 'Supplier Bill No *': '101', 'Bill Date *': '05/04/2026', 'Supplier Name *': 'SUPPLIER ALPHA', 'Item Name': 'RAW GREY 60', 'Qty / Mtrs *': 100, Rate: 20, 'GST %': 5, 'Bill Taxable': 2000, CGST: 50, SGST: 50, 'Bill Net *': 2100 },
        { 'Supplier Bill No *': '101', 'Bill Date *': '06/04/2026', 'Supplier Name *': 'SUPPLIER BETA', 'Item Name': 'RAW GREY 60', 'Qty / Mtrs *': 200, Rate: 20, 'GST %': 5, 'Bill Taxable': 4000, CGST: 100, SGST: 100, 'Bill Net *': 4200 },
      ],
      Sales: [
        { 'Bill No *': 'B2C-1', 'Bill Date *': '10/04/2026', 'Customer Name *': 'UNREG BUYER', 'Item Name': 'RAW GREY 60', 'Qty / Mtrs *': 50, Rate: 30, 'GST %': 5, 'Bill Taxable': 1500, CGST: 37.5, SGST: 37.5, 'Bill Net *': 1575 },
        { 'Bill No *': 'B2C-2', 'Bill Date *': '11/04/2026', 'Customer Name *': 'UNREG BUYER', 'Item Name': 'RAW GREY 60', 'Qty / Mtrs *': 50, Rate: 30, 'GST %': 5, 'Bill Taxable': 1500, CGST: 37.5, SGST: 37.5, 'Bill Net *': 1575 },
      ],
      Vouchers: [
        // Payment specifically to SUPPLIER BETA's bill "101"
        { 'Voucher No *': 'PAY-1', 'Date *': '12/04/2026', 'Type *': 'Payment', 'Book Name *': 'HDFC BANK', 'Party Name *': 'SUPPLIER BETA', 'Bill No': '101', 'Bill Type': 'Purchase', 'Bill Adjust Amt': 4200, 'Amount *': 4200 },
        // Split row receipt where user wrote separate row amounts (1575 + 1575)
        { 'Voucher No *': 'REC-1', 'Date *': '15/04/2026', 'Type *': 'Receipt', 'Book Name *': 'HDFC BANK', 'Party Name *': 'UNREG BUYER', 'Bill No': 'B2C-1', 'Bill Type': 'Sales', 'Bill Adjust Amt': 1575, 'Amount *': 1575 },
        { 'Voucher No *': 'REC-1', 'Date *': '15/04/2026', 'Type *': 'Receipt', 'Book Name *': 'HDFC BANK', 'Party Name *': 'UNREG BUYER', 'Bill No': 'B2C-2', 'Bill Type': 'Sales', 'Bill Adjust Amt': 1575, 'Amount *': 1575 },
      ],
    });
    assert.deepEqual(conv.errors, []);
    assert.equal(conv.tables.T_PU_ITEM[0].SGC, 'G');
    assert.equal(conv.tables.T_SALES[0].TY_CODE, 3); // Unregistered B2C
    const plan = buildPlan(conv.tables, { companyId: new mongoose.Types.ObjectId() });
    const alpha = plan.docs.Party.find((p) => p.name === 'SUPPLIER ALPHA');
    const beta = plan.docs.Party.find((p) => p.name === 'SUPPLIER BETA');
    const alphaPur = plan.docs.Purchase.find((p) => String(p.supplierId) === String(alpha._id));
    const betaPur = plan.docs.Purchase.find((p) => String(p.supplierId) === String(beta._id));
    assert.equal(alphaPur.paidAmount, 0);
    assert.equal(betaPur.paidAmount, 4200); // Settled only BETA, not ALPHA!
    const rec = plan.docs.PaymentVoucher.find((v) => v.voucherNo === 'REC-1');
    assert.equal(rec.amount, 3150);

    // Typo bill number in Vouchers must fail validation cleanly
    const bad = buildJsmPackageFromSheets({
      Accounts: [{ 'Account Name *': 'HDFC BANK', 'Group *': 'Bank Account' }],
      Vouchers: [{ 'Voucher No *': 'V1', 'Date *': '15/04/2026', 'Type *': 'Receipt', 'Book Name *': 'HDFC BANK', 'Party Name *': 'ABC', 'Amount *': 1000, 'Bill No': 'TYPO-BILL' }],
    });
    assert.equal(bad.errors.length, 1);
    assert.match(bad.errors[0], /TYPO-BILL.*not found/i);
  });
});
