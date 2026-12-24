/**
 * Job / Mill receipt bill posting (JSM) — isolated in-memory MongoDB.
 *
 * JSM posts a mill / job bill as: process book Dr the taxable (after Add / Less), GST Dr, ROUND OFF,
 * party Cr NET_TOT, then TDS Dr party / Cr the TDS account (client SCC27 mill bill 1: NET 34,482, TDS 657
 * on 32,840). A challan whose issue was never posted (imported from JSM) gets no stock / wastage entry
 * on receipt: JSM posts none, and closing it would leave a one-sided credit on the party.
 */
'use strict';

const path = require('path');
const ROOT = path.resolve(__dirname, '../..');

require(path.join(ROOT, 'node_modules/dotenv')).config({ path: path.join(ROOT, '.env') });
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'ci-test-jwt-secret-minimum-32-chars!!';

const assert = require('node:assert/strict');
const { describe, it, before, after } = require('node:test');
const mongoose = require(path.join(ROOT, 'node_modules/mongoose'));
const { MongoMemoryServer } = require(path.join(ROOT, 'node_modules/mongodb-memory-server'));
const request = require(path.join(ROOT, 'node_modules/supertest'));

let mongoServer, app;
let tok, companyId, workerId, itemId;
let Job, AccountingEntry, InventoryLot;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { timeoutMs: 60_000 } });
  process.env.MONGO_URI = mongoServer.getUri();
  app = require(path.join(ROOT, 'server'));

  await new Promise((resolve, reject) => {
    if (mongoose.connection.readyState === 1) return resolve();
    const t = setTimeout(() => reject(new Error('Mongoose connect timeout')), 20000);
    mongoose.connection.once('connected', () => { clearTimeout(t); resolve(); });
    mongoose.connection.once('error', (e) => { clearTimeout(t); reject(e); });
  });

  const realStartSession = mongoose.startSession.bind(mongoose);
  mongoose.startSession = async function () {
    const session = await realStartSession();
    session.startTransaction = () => {};
    session.commitTransaction = async () => {};
    session.abortTransaction = async () => {};
    session.inTransaction = () => false;
    return session;
  };

  Job = require(path.join(ROOT, 'models/Job'));
  AccountingEntry = require(path.join(ROOT, 'models/AccountingEntry'));
  InventoryLot = require(path.join(ROOT, 'models/InventoryLot'));
  const accountingService = require(path.join(ROOT, 'services/accountingService'));

  const reg = await request(app).post('/api/auth/register').send({
    name: 'Job Footer Auditor', email: `job-footer-${Date.now()}@test.com`,
    password: 'TestPass123!', companyName: 'JOB FOOTER TEST CORP',
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  tok = reg.body.token;

  const me = unwrap(await request(app).get('/api/auth/me').set(auth(tok)));
  companyId = me.companyId || me.user?.companyId;
  await accountingService.seedSystemLedgers(companyId);

  workerId = unwrap(await request(app).post('/api/parties').set(auth(tok))
    .send({ name: 'Job Worker Alpha', type: 'Job Worker' }))._id;
  itemId = unwrap(await request(app).post('/api/items').set(auth(tok))
    .send({ name: 'Grey Cotton Partial', category: 'Grey', gstRate: 5, unit: 'MTRS' }))._id;
});

after(async () => {
  mongoose.connection.removeAllListeners('disconnected');
  try { await mongoose.connection.close(); } catch (_) {}
  try { await mongoServer.stop(); } catch (_) {}
});

function auth(t) { return { Authorization: `Bearer ${t}` }; }
function unwrap(res) {
  if (res.body?.success === false) throw new Error(`API ${res.status}: ${res.body.message || JSON.stringify(res.body)}`);
  return res.body.data !== undefined ? res.body.data : res.body;
}

let purchaseSeq = 0;
async function mkGreyLot(mts) {
  const res = await request(app).post('/api/purchases').set(auth(tok)).send({
    supplierId: workerId, invoiceNo: `JF-PUR-${Date.now()}-${purchaseSeq++}`, date: new Date('2026-07-01').toISOString(),
    gstType: 'CGST+SGST', items: [{ itemId, mts, pcs: 0, rate: 50, amount: mts * 50 }],
    taxableAmount: mts * 50, netAmount: Math.round(mts * 50 * 1.05),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const lots = unwrap(await request(app).get(`/api/inventory/lots?itemId=${itemId}`).set(auth(tok)));
  return lots.reduce((a, b) => (Number(b.remainingMtrs) > Number(a.remainingMtrs) ? b : a))._id;
}
async function issueJob(lotId, issueQty, issuePcs = 0) {
  const res = await request(app).post('/api/jobs/issue').set(auth(tok)).send({ workerId, lotId, issueQty, issuePcs, processType: 'Dyeing', jobRate: 10 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return unwrap(res)._id;
}
const live = (jobId, refType) => AccountingEntry.find({ companyId, refId: jobId, refType, isReversed: { $ne: true }, voucherType: { $ne: 'Reversal' } }).lean();
const sumOf = (lines, type) => Number(lines.filter((l) => l.type === type).reduce((a, l) => a + Number(l.amount), 0).toFixed(2));
const lineOf = (lines, name, type) => lines.filter((l) => l.ledgerName === name && l.type === type).reduce((a, l) => a + Number(l.amount), 0);

// Gross 1,000 (100 mts @ 10), Less 5% = 50 -> taxable 950, GST 5% = 47.50, net 997.50 -> round off +0.50 -> 998,
// TDS 2% on 950 = 19 -> final 979.
const bill = (jobId, extra = {}) => ({
  jobId, receivedQty: 100, receivedPcs: 2, receivedGreyQty: 100, isFinal: true, billGpNo: 'MB-1', receiveDate: '2026-12-20',
  charges: 950, gstAmount: 47.5, roundOff: 0.5, postBillFooter: true, tdsLedgerName: 'TDS ACCOUNT',
  tdsBase: 950, tdsPercent: 2, tdsAmount: 19,
  billFooter: { lessPer: 5, lessAmt: 50, gross: 1000, taxable: 950, gst: 47.5, roundOff: 0.5, net: 998, tdsPercent: 2, tdsAmount: 19, final: 979, remark: 'FOOTER TEST' },
  ...extra,
});

describe('Mill / Job receipt bill posting (JSM)', () => {
  let jobId;
  it('posts the bill: taxable, GST, round off, party Cr net, TDS Dr party / Cr TDS account', async () => {
    jobId = await issueJob(await mkGreyLot(100), 100, 2);
    const res = await request(app).post('/api/jobs/receive').set(auth(tok)).send(bill(jobId));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const job = await Job.findById(jobId).lean();
    assert.equal(job.billFooter.remark, 'FOOTER TEST');
    assert.equal(Number(job.roundOff), 0.5);
    assert.equal(Number(job.receiveTdsAmount), 19);

    const [entry] = await live(jobId, 'JobWorkCharges');
    assert.ok(entry, 'charges posted');
    const party = (await AccountingEntry.db.model('LedgerMaster').findOne({ companyId, linkedPartyId: workerId }).lean()).name;
    assert.equal(lineOf(entry.lines, 'Job Work Charges', 'Dr'), 950, 'process book gets the taxable after Less');
    assert.equal(lineOf(entry.lines, 'Round Off', 'Dr'), 0.5);
    assert.equal(lineOf(entry.lines, party, 'Cr'), 998, 'party credited the rounded net');
    assert.equal(lineOf(entry.lines, party, 'Dr'), 19, 'TDS debited to the party');
    assert.equal(lineOf(entry.lines, 'TDS ACCOUNT', 'Cr'), 19);
    assert.equal(sumOf(entry.lines, 'Dr'), sumOf(entry.lines, 'Cr'), 'balanced');

    // the challan's issue was posted, so its stock is closed on receipt as before
    assert.equal((await live(jobId, 'JobReceive')).length, 1);
  });

  it('editing the receipt re-posts it with the new footer', async () => {
    const res = await request(app).put(`/api/jobs/receive/${jobId}`).set(auth(tok))
      .send(bill(jobId, { tdsPercent: 1, tdsAmount: 10, roundOff: -0.5, gstAmount: 47.5, billFooter: { remark: 'EDITED', tdsPercent: 1, tdsAmount: 10 } }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const entries = await live(jobId, 'JobWorkCharges');
    const current = entries.filter((e) => e.lines.some((l) => l.ledgerName === 'TDS ACCOUNT' && l.type === 'Cr' && Number(l.amount) === 10));
    assert.equal(current.length, 1, 'new posting carries the new TDS');
    const e = current[0];
    assert.equal(lineOf(e.lines, 'Round Off', 'Cr'), 0.5);
    assert.equal(sumOf(e.lines, 'Dr'), sumOf(e.lines, 'Cr'));
    const job = await Job.findById(jobId).lean();
    assert.equal(job.billFooter.remark, 'EDITED');
    assert.equal(Number(job.roundOff), -0.5);
  });

  it('a challan with no issue posting (JSM import) gets no stock or wastage entry on receipt', async () => {
    const id = await issueJob(await mkGreyLot(100), 100, 2);
    await AccountingEntry.deleteMany({ companyId, refId: id, refType: 'JobIssue' }); // as imported: no issue posting
    const res = await request(app).post('/api/jobs/receive').set(auth(tok))
      .send(bill(id, { receivedQty: 80, receivedGreyQty: 80, billGpNo: 'MB-2' })); // 20 mts short -> abnormal wastage
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await live(id, 'JobReceive')).length, 0, 'no Dr Stock / Cr party');
    assert.equal((await live(id, 'Journal')).length, 0, 'no wastage entry');
    assert.equal((await live(id, 'JobWorkCharges')).length, 1, 'the bill itself is still posted');
  });
});
