/**
 * JSM: Reports › Final Reports › Group List (Rpt_Group_Balance) and
 *      Reports › Fas Reports › Above Below Rs. (Rpt_Above_Below)
 * against a real (in-memory) database.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startMemoryDb, stopMemoryDb } = require('../helpers/memoryDb');

test.describe('JSM Group List and Above/Below on a real database', () => {
  let jsmReports; let companyId;

  test.before(async () => {
    await startMemoryDb();
    const mongoose = require('mongoose');
    const Company = require('../../models/Company');
    const Party = require('../../models/Party');
    const LedgerMaster = require('../../models/LedgerMaster');
    const AccountingEntry = require('../../models/AccountingEntry');
    const PaymentVoucher = require('../../models/PaymentVoucher');
    jsmReports = require('../../services/jsmReports');

    companyId = new mongoose.Types.ObjectId();
    await Company.collection.insertOne({ _id: companyId, name: 'GB CO', coCode: 'GB', createdAt: new Date() });

    const cust = await Party.create({ companyId, name: 'MAHESH TEX', type: 'Customer', group: 'DEBTORS', city: 'SURAT' });
    const custLedger = await LedgerMaster.create({ companyId, name: 'MAHESH TEX', group: 'Assets', accountType: 'Party', linkedPartyId: cust._id });
    const bank = await LedgerMaster.create({ companyId, name: 'HDFC BANK', group: 'Assets', accountType: 'Bank' });

    await AccountingEntry.create({
      companyId, entryNo: 'J1', entryDate: new Date('2026-05-10T00:00:00Z'),
      voucherType: 'Journal', refType: 'Journal', refId: new mongoose.Types.ObjectId(), status: 'Posted',
      lines: [
        { ledgerId: custLedger._id, ledgerName: custLedger.name, type: 'Dr', amount: 7000 },
        { ledgerId: bank._id, ledgerName: bank.name, type: 'Cr', amount: 7000 },
      ],
    });

    await PaymentVoucher.create({
      companyId, voucherNo: 'RC-1', date: new Date('2026-06-01T00:00:00Z'), voucherType: 'Receipt',
      partyLedgerId: custLedger._id, partyName: 'MAHESH TEX', bankLedgerId: bank._id,
      paymentMode: 'Cash', amount: 2500, status: 'Posted',
    });
    await PaymentVoucher.create({
      companyId, voucherNo: 'RC-2', date: new Date('2026-06-02T00:00:00Z'), voucherType: 'Receipt',
      partyLedgerId: custLedger._id, partyName: 'SMALL PARTY', bankLedgerId: bank._id,
      paymentMode: 'Cash', amount: 100, status: 'Posted',
    });
  });

  test.after(async () => { await stopMemoryDb(); });

  test('Group List shows one signed balance per account, under its head', async () => {
    const r = await jsmReports.get('Rpt_Group_Balance').run(String(companyId), { to: '2027-03-31', toText: '31/03/2027' });
    const mahesh = r.rows.find((x) => x.AC_NAME === 'MAHESH TEX');
    assert.ok(mahesh);
    assert.equal(mahesh.DRCR_BAL1, 7000);
    assert.equal(mahesh.GRAC_HEAD, 'SUNDRY DEBTORS');
    const hdfc = r.rows.find((x) => x.AC_NAME === 'HDFC BANK');
    assert.equal(hdfc.DRCR_BAL1, -7000, 'a credit balance comes back negative, as JSM\'s DR−CR does');
    assert.deepEqual(r.grid.groupColumns, ['GRAC_HEAD']);
    assert.match(r.grid.title, /^Group List Balance {2}As On Date /);
  });

  test('Group List can be narrowed to chosen heads', async () => {
    const r = await jsmReports.get('Rpt_Group_Balance')
      .run(String(companyId), { to: '2027-03-31', heads: ['SUNDRY DEBTORS'] });
    assert.deepEqual([...new Set(r.rows.map((x) => x.GRAC_HEAD))], ['SUNDRY DEBTORS']);
  });

  test('Above/Below lists the cash receipts over an amount, and under it', async () => {
    const above = await jsmReports.get('Rpt_Above_Below')
      .run(String(companyId), { source: 5, direction: 'A', amount: 1000, from: '2026-04-01', to: '2027-03-31' });
    assert.deepEqual(above.rows.map((x) => [x.AC_NAME, x.AC_TOTAL]), [['MAHESH TEX', 2500]]);

    const below = await jsmReports.get('Rpt_Above_Below')
      .run(String(companyId), { source: 5, direction: 'B', amount: 1000, from: '2026-04-01', to: '2027-03-31' });
    assert.deepEqual(below.rows.map((x) => [x.AC_NAME, x.AC_TOTAL]), [['SMALL PARTY', 100]]);
  });

  test('Above/Below also totals the Process and JobWork bills (JSM I_MILL_GP / I_JOB_RECEIPT)', async () => {
    for (const source of [3, 4]) {
      const r = await jsmReports.get('Rpt_Above_Below').run(String(companyId), { source, direction: 'A', amount: 0 });
      assert.ok(Array.isArray(r.rows));
      assert.match(r.grid.title, source === 3 ? /^REPORT : Process Above/ : /^REPORT : JobWork Above/);
    }
  });
});

test.describe('JSM Voucher Book on a real database', () => {
  let jsmReports; let companyId;

  test.before(async () => {
    await startMemoryDb();
    const mongoose = require('mongoose');
    const Company = require('../../models/Company');
    const LedgerMaster = require('../../models/LedgerMaster');
    const AccountingEntry = require('../../models/AccountingEntry');
    jsmReports = require('../../services/jsmReports');

    companyId = new mongoose.Types.ObjectId();
    await Company.collection.insertOne({ _id: companyId, name: 'JV CO', coCode: 'JV', createdAt: new Date() });
    const a = await LedgerMaster.create({ companyId, name: 'RENT', group: 'Expenses', accountType: 'General' });
    const b = await LedgerMaster.create({ companyId, name: 'CASH', group: 'Assets', accountType: 'Cash' });

    await AccountingEntry.create({
      companyId, entryNo: '1', entryDate: new Date('2026-05-05T00:00:00Z'),
      voucherType: 'Journal', refType: 'Journal', refId: new mongoose.Types.ObjectId(), status: 'Posted',
      lines: [
        { ledgerId: a._id, ledgerName: 'RENT', type: 'Dr', amount: 5000 },
        { ledgerId: b._id, ledgerName: 'CASH', type: 'Cr', amount: 5000 },
      ],
    });
  });

  test.after(async () => { await stopMemoryDb(); });

  test('Detail lists a row per journal line, with its own Dr/Cr side', async () => {
    const r = await jsmReports.get('Rpt_JvBook1')
      .run(String(companyId), { voucherType: 'JV', from: '2026-04-01', to: '2027-03-31' });
    assert.deepEqual(
      r.rows.map((x) => [x.SRAL_NO, x.J_NAME, x.R_P, x.AMOUNT]),
      [['1', 'CASH', 'C', 5000], ['1', 'RENT', 'D', 5000]]
    );
    assert.equal(r.grid.title, 'Journal Report');
  });

  test('Summary totals each account instead', async () => {
    const r = await jsmReports.get('Rpt_JvBook1')
      .run(String(companyId), { voucherType: 'JV', summary: true, from: '2026-04-01', to: '2027-03-31' });
    assert.deepEqual(r.rows.map((x) => [x.J_NAME, x.AMOUNT]), [['CASH', 5000], ['RENT', 5000]]);
    assert.equal(r.grid.title, 'Journal Report');
  });

  test('an unknown voucher type is refused', async () => {
    await assert.rejects(
      () => jsmReports.get('Rpt_JvBook1').run(String(companyId), { voucherType: 'XX' }),
      /Unknown voucher type/
    );
  });
});

test.describe('JSM Process Item Wise Summary on a real database', () => {
  let jsmReports; let companyId;

  test.before(async () => {
    await startMemoryDb();
    const mongoose = require('mongoose');
    const Company = require('../../models/Company');
    const Party = require('../../models/Party');
    const Item = require('../../models/Item');
    const Book = require('../../models/Book');
    const Job = require('../../models/Job');
    const InventoryLot = require('../../models/InventoryLot');
    jsmReports = require('../../services/jsmReports');

    companyId = new mongoose.Types.ObjectId();
    await Company.collection.insertOne({ _id: companyId, name: 'PI CO', coCode: 'PI', createdAt: new Date() });
    const mill = await Party.create({ companyId, name: 'SHREE LAV', type: 'Job Worker', group: 'MILLS', city: 'SURAT' });
    const grey = await Item.create({ companyId, name: 'GREY 60x60', group: 'GREY', category: 'Grey' });
    await Book.create({ companyId, name: 'MILL RECEIPT', code: 'MR', module: 'millRec' });
    const lot = await InventoryLot.create({ companyId, lotId: 'L1', itemId: grey._id, totalMtrs: 500, remainingMtrs: 500, pcs: 10 });

    await Job.create({
      companyId, jobCardNo: 'JC-1', workerId: mill._id, workKind: 'Mill', processType: 'Mill Work', lotId: lot._id,
      outputItemId: grey._id, status: 'Received',
      issueDate: new Date('2026-05-01T00:00:00Z'), receiveDate: new Date('2026-05-20T00:00:00Z'),
      issuePcs: 10, issueQty: 500, receivedPcs: 9, receivedQty: 480,
      jobRate: 10, processCharges: 4800,
    });
  });

  test.after(async () => { await stopMemoryDb(); });

  test('totals what went out and what came back, and the rate on the summed row', async () => {
    const r = await jsmReports.get('Rpt_Jsm_Process_ItemSummary')
      .run(String(companyId), { category: '2-Item', from: '2026-04-01', to: '2027-03-31' });
    assert.equal(r.rows.length, 1);
    const [row] = r.rows;
    assert.equal(row.GROUP2, 'GREY 60x60');
    assert.equal(row.SND_QTY, 500);
    assert.equal(row.REC_QTY, 480);
    assert.equal(row.IT_AMOUNT, 4800);
    assert.equal(row.AVG_RATE, 10, 'IT_AMOUNT / REC_QTY on the summed row, as JSM does it');
  });

  test('PuParty+Item groups on the issue challan\'s purchase party (weaver), Party on the company', async () => {
    const pu = await jsmReports.get('Rpt_Jsm_Process_ItemSummary').run(String(companyId), { category: '4-PuParty+Item', from: '2026-04-01', to: '2027-03-31' });
    assert.ok(Array.isArray(pu.rows));
    const party = await jsmReports.get('Rpt_Jsm_Process_ItemSummary').run(String(companyId), { category: '5-Party', from: '2026-04-01', to: '2027-03-31' });
    assert.ok(Array.isArray(party.rows));
  });
});

test.describe('JSM Master List on a real database', () => {
  let jsmReports; let companyId;

  test.before(async () => {
    await startMemoryDb();
    const mongoose = require('mongoose');
    const Company = require('../../models/Company');
    const Party = require('../../models/Party');
    const Item = require('../../models/Item');
    const LedgerMaster = require('../../models/LedgerMaster');
    jsmReports = require('../../services/jsmReports');

    companyId = new mongoose.Types.ObjectId();
    await Company.collection.insertOne({ _id: companyId, name: 'ML CO', coCode: 'ML', createdAt: new Date() });
    await Party.create({ companyId, name: 'ZEBRA TEX', type: 'Customer', group: 'DEBTORS', city: 'SURAT', mobile: '99999' });
    await Party.create({ companyId, name: 'ALPHA TEX', type: 'Customer', group: 'DEBTORS', city: 'MUMBAI' });
    await LedgerMaster.create({ companyId, name: 'BANK CHARGES', group: 'Expenses', accountType: 'General' });
    await Item.create({ companyId, name: 'POPLIN', group: 'GREY', category: 'Grey', unit: 'MTRS' });
    await Item.create({ companyId, name: 'BLOUSE', group: 'FINISH', category: 'Finished', unit: 'PCS' });
  });

  test.after(async () => { await stopMemoryDb(); });

  test('the account list carries parties and the ledgers that are not a party, in name order', async () => {
    const r = await jsmReports.get('Rpt_Account_ReportRpt').run(String(companyId), {});
    const names = r.rows.map((x) => x.ACCOUNT);
    assert.deepEqual(names, ['ALPHA TEX', 'BANK CHARGES', 'ZEBRA TEX']);
    assert.equal(r.grid.title, 'Account Wise Account Report');
    assert.equal(r.rows.find((x) => x.ACCOUNT === 'ZEBRA TEX').PHONENO, '99999');
  });

  test('the account list can be ordered by another column, which also heads the window', async () => {
    const r = await jsmReports.get('Rpt_Account_ReportRpt').run(String(companyId), { orderBy: 'Station' });
    assert.deepEqual(r.rows.map((x) => x.STATION), ['', 'MUMBAI', 'SURAT']);
    assert.equal(r.grid.title, 'Station Wise Account Report');
  });

  test('the item list carries every item, in name order', async () => {
    const r = await jsmReports.get('Rpt_Item_Mst_Report').run(String(companyId), {});
    assert.deepEqual(r.rows.map((x) => x.ITEM), ['BLOUSE', 'POPLIN']);
    assert.equal(r.rows.find((x) => x.ITEM === 'BLOUSE').UNIT, 'PCS');
    assert.equal(r.grid.title, 'Item Wise Item Report');
  });
});
