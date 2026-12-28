/**
 * Cash/Bank receipts and payments are numbered per book and per financial year, like JSM's SRAL_NO.
 * Client case (2026-12-23): Kotak receipts of 2026-27 were imported up to 350, the 2025-26 ones up to 412,
 * and the next receipt typed in the app got 413. It must be 351. In-memory DB only.
 */
'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');

describe('Bank book voucher number = last serial of the book in that year + 1', () => {
  let app; let request; let shutdown; let h; let companyId;
  let PaymentVoucher; let kotakId; let cashId; let partyLedgerId;

  before(async () => {
    ({ app, request, shutdown } = await bootIsolatedApp());
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Serial Owner', email: `serial-${Date.now()}@example.com`, password: 'TestPass123!', companyName: 'Serial Co',
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    h = { Authorization: `Bearer ${reg.body.token}` };
    const me = await request(app).get('/api/auth/me').set(h);
    companyId = String((me.body.user || me.body.data || me.body).companyId);

    const accountingService = require('../../services/accountingService');
    const LedgerMaster = require('../../models/LedgerMaster');
    PaymentVoucher = require('../../models/PaymentVoucher');
    await accountingService.seedSystemLedgers(companyId);
    kotakId = (await LedgerMaster.create({ companyId, name: 'KOTAK BANK', accountType: 'Bank', group: 'Assets' }))._id;
    cashId = (await LedgerMaster.findOne({ companyId, accountType: 'Cash' }))._id;
    const party = await request(app).post('/api/parties').set(h).send({ name: 'SERIAL CUSTOMER', type: 'Customer' });
    const partyId = (party.body.data || party.body)._id;
    partyLedgerId = (await accountingService.getOrCreatePartyLedger(companyId, partyId))._id;

    // Imported history: 2025-26 Kotak receipts 351..353 (plain numbers), 2026-27 Kotak receipts 349, 350.
    const base = { companyId, voucherType: 'Receipt', partyLedgerId, bankLedgerId: kotakId, amount: 1, partyName: 'SERIAL CUSTOMER', paymentMode: 'NEFT', bookName: 'KOTAK BANK', bookKind: 'bank', status: 'Posted' };
    for (const n of [351, 352, 353]) await PaymentVoucher.create({ ...base, voucherNo: String(n), jsmSralNo: String(n), date: new Date('2026-02-25') });
    for (const n of [349, 350]) await PaymentVoucher.create({ ...base, voucherNo: String(n), jsmSralNo: String(n), date: new Date('2026-11-30') });
    // the company counter ran on from all years (what made the next receipt 413)
    const Counter = require('../../models/Counter');
    await Counter.updateOne({ _id: `BILLNO-receipt-${companyId}` }, { $set: { seq: 412 } }, { upsert: true });
  });
  after(async () => { if (shutdown) await shutdown(); });

  const receipt = (bankLedgerId, bookName, date = '2026-12-24') => request(app).post('/api/accounting/receipts').set(h).send({
    date, partyLedgerId: String(partyLedgerId), amount: 100, bankLedgerId: String(bankLedgerId), bookName,
    bookKind: bookName === 'CASH BOOK' ? 'cash' : 'bank', paymentMode: 'NEFT', accBill: 'A', againstInvoices: [], status: 'Posted',
  });

  it('next Kotak receipt of 2026-27 is 351 (stored as 351/26-27 because 2025-26 holds a plain 351)', async () => {
    const r = await receipt(kotakId, 'KOTAK BANK');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.jsmSralNo, '351');
    assert.equal(r.body.data.voucherNo, '351/26-27');
    const r2 = await receipt(kotakId, 'KOTAK BANK');
    assert.equal(r2.body.data.jsmSralNo, '352');
    assert.equal(r2.body.data.voucherNo, '352/26-27');
  });

  it('another book starts at its own serial and keeps a plain number when it is free', async () => {
    const r = await receipt(cashId, 'CASH BOOK');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.jsmSralNo, '1');
    assert.equal(r.body.data.voucherNo, '1');
  });

  it('a receipt dated in the next year starts that year again at 1', async () => {
    const r = await receipt(kotakId, 'KOTAK BANK', '2027-04-02');
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.jsmSralNo, '1');
    assert.equal(r.body.data.voucherNo, '1/27-28'); // the cash book's 2026-27 receipt already holds "1"
  });
});
