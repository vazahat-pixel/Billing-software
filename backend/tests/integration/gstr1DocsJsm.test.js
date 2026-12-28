/**
 * GSTR-1 DOCS (Table 13) as JSM's Rpt_Jsm_GSTR1 LoadData builds it (client 24-Dec: "docs me kuch miss he").
 * JSM lists, after the invoice series: Delivery Challan for job work (job issue), Delivery Challan for job work
 * (mill challan), Debit Note, Credit Note (notes, by voucher no) and Credit Note (sales returns); each row is
 * MIN .. MAX of a plain number and a register with nothing in the period still prints its row.
 * Client data, Nov 2026: challans 33-34 and 29-31, credit notes 33/CS and 34 = one row 33-34 (2). In-memory DB.
 */
'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { bootIsolatedApp } = require('../helpers/isolatedApp');

describe('GSTR-1 DOCS rows = JSM', () => {
  let shutdown; let companyId;

  before(async () => {
    let app; let request;
    ({ app, request, shutdown } = await bootIsolatedApp());
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Docs Owner', email: `docs-${Date.now()}@example.com`, password: 'TestPass123!', companyName: 'Docs Co',
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    const h = { Authorization: `Bearer ${reg.body.token}` };
    const me = await request(app).get('/api/auth/me').set(h);
    companyId = String((me.body.user || me.body.data || me.body).companyId);

    const Job = require('../../models/Job');
    const DebitCreditNote = require('../../models/DebitCreditNote');
    const oid = () => new mongoose.Types.ObjectId();
    const job = (no, kind, date, extra = {}) => ({
      companyId, jobCardNo: `JC-${kind}-${no}-${date}`, challanNo: String(no), lotId: oid(), workerId: oid(),
      processType: kind === 'Job' ? 'Job Work' : 'Dyeing', workKind: kind, issueQty: 10, issueDate: new Date(date), ...extra,
    });
    await Job.insertMany([
      job(33, 'Job', '2026-11-03'), job(34, 'Job', '2026-11-20'),
      job(29, 'Mill', '2026-11-02'), job(30, 'Mill', '2026-11-10'), job(31, 'Mill', '2026-11-25'),
      job(28, 'Mill', '2026-10-30'), // October: not this month
      job(12, 'Mill', '2026-11-05', { jsmCarried: true }), // an earlier year's challan brought in for its receipt
      job(40, 'Mill', '2026-11-06', { status: 'Cancelled' }),
    ]);
    const note = (vNo, noteNo, noteType = 'Credit') => ({
      companyId, noteType, noteSide: 'Sales', noteNo, vNo, partyLedgerId: oid(), status: 'Posted', date: new Date('2026-11-28'), amount: 100,
    });
    await DebitCreditNote.insertMany([note('33', '33/CS'), note('34', '34')]);
  });
  after(async () => { if (shutdown) await shutdown(); });

  it('lists the job-work challans and one credit note series, as JSM does', async () => {
    const gst = require('../../services/gstReturnService');
    const { payload: g } = await gst.buildGstr1(companyId, '2026-11', { startDate: '2026-11-01', endDate: '2026-11-30' });
    const rows = g.docsRows.filter((r) => r.docType !== 'Invoices for outward supply')
      .map((r) => [r.docType, r.from, r.to, r.totnum, r.cancel]);
    assert.deepEqual(rows, [
      ['Delivery Challan for job work', '33', '34', 2, 0],
      ['Delivery Challan for job work', '29', '31', 3, 0],
      ['Debit Note', '', '', 0, 0],
      ['Credit Note', '33', '34', 2, 0],
      ['Credit Note', '', '', 0, 0],
    ]);
    const det = Object.fromEntries(g.doc_issue.doc_det.map((d) => [d.doc_num, d.docs.map((x) => `${x.from}-${x.to}`)]));
    assert.deepEqual(det[9], ['33-34', '29-31']);
    assert.deepEqual(det[5], ['33-34']);
  });
});
