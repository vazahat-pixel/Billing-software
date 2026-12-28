/**
 * Admin Module Control and Suspend take effect — in-memory MongoDB only.
 *
 *  - A module switched off by the administrator refuses saves at once (reads still work), for the main
 *    company and its year companies, and the company's own Settings cannot switch it back on.
 *  - A suspended company (or the main company of a year company) is refused with COMPANY_LOCKED and
 *    the suspended company's id, so the UI shows the lock screen and a desktop copy can lock itself.
 *  - The desktop copy marks the company suspended locally when the cloud answers COMPANY_LOCKED, and
 *    puts the previous status back once the cloud answers again.
 */
'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');
const { authHeader, unwrapBody } = require('../helpers/setup');

describe('Admin module switch-off and company suspend (isolated DB)', () => {
  let app; let request; let shutdown; let mongoose;
  let main; let year; let admin;
  let Company; let CompanyModuleConfig; let entitlementService;

  const register = async (tag) => {
    const email = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ name: tag, email, password: 'TestPass123!', companyName: `${tag} Co` });
    assert.ok(reg.body.token, JSON.stringify(reg.body));
    const h = authHeader(reg.body.token);
    const me = await request(app).get('/api/auth/me').set(h);
    const u = me.body.user || unwrapBody(me);
    return { email, h, companyId: String(u.companyId) };
  };

  const ent = async (who) => {
    entitlementService.invalidate();
    const r = await request(app).get('/api/config/entitlements').set(who.h);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return unwrapBody(r);
  };

  const saveModules = (companyId, modules) =>
    request(app).put(`/api/admin/company/${companyId}/module-config`).set(admin.h).send({ modules });

  before(async () => {
    ({ app, request, shutdown, mongoose } = await bootIsolatedApp());
    Company = require('../../models/Company');
    CompanyModuleConfig = require('../../models/CompanyModuleConfig');
    entitlementService = require('../../services/entitlementService');

    main = await register('am-main');
    year = await register('am-year');
    // the second company becomes a year company of the first
    await Company.updateOne({ _id: year.companyId }, { $set: { masterCompanyId: main.companyId } });

    const a = await register('am-admin');
    const User = require('../../models/User');
    await User.updateOne({ email: a.email }, { $set: { role: 'super_admin' } });
    const login = await request(app).post('/api/auth/login').send({ email: a.email, password: 'TestPass123!' });
    admin = { h: authHeader(login.body.token || login.body.data?.token) };
  });
  after(async () => { if (shutdown) await shutdown(); });

  it('switching Sales off on the main company blocks saving sales there and in its year company', async () => {
    const r = await saveModules(main.companyId, { sales: false, purchase: true, jobWork: true, accounting: true, gst: true, inventory: true, reports: true, masters: true, utilities: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));

    const yearCfg = await CompanyModuleConfig.findOne({ companyId: year.companyId }).lean();
    assert.equal(yearCfg.modules.sales, false, 'year company got the same switch');
    assert.equal(yearCfg.adminLock?.modules?.sales, true);

    for (const who of [main, year]) {
      const e = await ent(who);
      assert.equal(e.modules.sales, false);
      const post = await request(app).post('/api/sales').set(who.h).send({});
      assert.equal(post.status, 403, JSON.stringify(post.body));
      assert.equal(post.body.errorCode, 'FEATURE_LOCKED');
      const list = await request(app).get('/api/sales').set(who.h);
      assert.notEqual(list.status, 403, 'old sales can still be read');
      const pur = await request(app).post('/api/purchases').set(who.h).send({});
      assert.notEqual(pur.status, 403, 'other modules keep working');
    }
  });

  it("the company's own Settings cannot switch an admin-off module back on", async () => {
    const r = await request(app).put('/api/config/modules').set(main.h).send({ modules: { sales: true, purchase: false } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cfg = await CompanyModuleConfig.findOne({ companyId: main.companyId }).lean();
    assert.equal(cfg.modules.sales, false, 'admin switch kept');
    assert.equal(cfg.modules.purchase, false, 'own switch applied');
    assert.equal(cfg.adminLock?.modules?.sales, true, 'lock not removed by the company');
    const g = unwrapBody(await request(app).get('/api/config/modules').set(main.h));
    assert.equal(g.adminLock?.modules?.sales, true, 'Settings screen can show it as locked');
  });

  it('switching Sales on again opens it for both companies', async () => {
    const r = await saveModules(main.companyId, { sales: true, purchase: true, jobWork: true, accounting: true, gst: true, inventory: true, reports: true, masters: true, utilities: true });
    assert.equal(r.status, 200);
    for (const who of [main, year]) {
      const e = await ent(who);
      assert.equal(e.modules.sales, true);
      const post = await request(app).post('/api/sales').set(who.h).send({});
      assert.notEqual(post.body.errorCode, 'FEATURE_LOCKED', JSON.stringify(post.body));
    }
  });

  it("a year company follows the main company's switch even when its own record says on", async () => {
    await CompanyModuleConfig.updateOne({ companyId: main.companyId }, { $set: { 'modules.gst': false } });
    await CompanyModuleConfig.updateOne({ companyId: year.companyId }, { $set: { 'modules.gst': true } });
    const e = await ent(year);
    assert.equal(e.modules.gst, false);
    await CompanyModuleConfig.updateOne({ companyId: main.companyId }, { $set: { 'modules.gst': true } });
    assert.equal((await ent(year)).modules.gst, true);
  });

  it('dropping the main company cache also drops its year company', async () => {
    const before = await entitlementService.resolve(year.companyId);
    assert.equal(before.masterCompanyId, main.companyId);
    await CompanyModuleConfig.updateOne({ companyId: main.companyId }, { $set: { 'modules.reports': false } });
    // the model hook drops the main company; the year company's cached copy must go with it
    const afterRes = await entitlementService.resolve(year.companyId);
    assert.equal(afterRes.modules.reports, false);
    await CompanyModuleConfig.updateOne({ companyId: main.companyId }, { $set: { 'modules.reports': true } });
  });

  it('a suspended company is refused with COMPANY_LOCKED and its id; unlock opens it again', async () => {
    const lock = await request(app).put(`/api/admin/company/${main.companyId}/lock`).set(admin.h);
    assert.equal(lock.status, 200, JSON.stringify(lock.body));

    const m = await request(app).get('/api/auth/me').set(main.h);
    assert.equal(m.status, 403);
    assert.equal(m.body.errorCode, 'COMPANY_LOCKED');
    assert.equal(m.body.errors?.[0]?.field, 'company');
    assert.equal(m.body.errors?.[0]?.message, main.companyId);

    const y = await request(app).get('/api/sales').set(year.h);
    assert.equal(y.status, 403);
    assert.equal(y.body.errorCode, 'COMPANY_LOCKED');

    const unlock = await request(app).put(`/api/admin/company/${main.companyId}/unlock`).set(admin.h);
    assert.equal(unlock.status, 200);
    assert.equal((await request(app).get('/api/auth/me').set(main.h)).status, 200);
    assert.equal((await request(app).get('/api/auth/me').set(year.h)).status, 200);
  });

  it('only the main company suspended: the year company is locked with the main company id', async () => {
    await Company.updateOne({ _id: main.companyId }, { $set: { status: 'suspended' } });
    const y = await request(app).get('/api/auth/me').set(year.h);
    assert.equal(y.status, 403);
    assert.equal(y.body.errorCode, 'COMPANY_LOCKED');
    assert.equal(y.body.errors?.[0]?.message, main.companyId);
    entitlementService.invalidate();
    const e = await entitlementService.resolve(year.companyId);
    assert.equal(e.status, 'suspended');
    assert.equal(e.isUsable, false);
    await Company.updateOne({ _id: main.companyId }, { $set: { status: 'active' } });
  });

  it('desktop copy: a COMPANY_LOCKED answer from the cloud locks the company here, a good round restores it', async () => {
    const desktop = require('../../services/replication/desktopSync');
    const db = mongoose.connection.db;
    const realFetch = global.fetch;
    const prevBase = process.env.CENTRAL_API_BASE_URL;
    process.env.CENTRAL_API_BASE_URL = 'https://cloud.invalid/api';
    await db.collection('sync_state').updateOne(
      { key: 'hybrid:agent' }, { $set: { key: 'hybrid:agent', value: { token: 'x', deviceId: 'd' } } }, { upsert: true }
    );
    await db.collection('sync_state').updateOne(
      { key: 'mirror:snapshot' }, { $set: { key: 'mirror:snapshot', value: { state: 'pending' } } }, { upsert: true }
    );
    const dirtyBefore = await db.collection('sync_dirty').countDocuments();
    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({
        success: false,
        message: 'Your company account is locked or inactive. Please contact support.',
        errorCode: 'COMPANY_LOCKED',
        errors: [{ field: 'company', message: main.companyId }],
      }),
    });
    try {
      await assert.rejects(desktop.central('/sync/status'), (err) => err.code === 'COMPANY_LOCKED' && err.lockedCompanyId === main.companyId);

      await desktop.tick();
      const local = await db.collection('companies').findOne({ _id: new mongoose.Types.ObjectId(main.companyId) });
      assert.equal(local.status, 'suspended', 'locked on this PC');
      const m = await request(app).get('/api/auth/me').set(main.h);
      assert.equal(m.body.errorCode, 'COMPANY_LOCKED', 'screens here are refused too');
      assert.equal(await db.collection('sync_dirty').countDocuments(), dirtyBefore, 'nothing queued for upload, queue untouched');

      const restored = await desktop.restoreSuspendedHere();
      assert.equal(restored, 1);
      const back = await db.collection('companies').findOne({ _id: new mongoose.Types.ObjectId(main.companyId) });
      assert.equal(back.status, 'active');
      assert.equal((await request(app).get('/api/auth/me').set(main.h)).status, 200);
    } finally {
      global.fetch = realFetch;
      if (prevBase === undefined) delete process.env.CENTRAL_API_BASE_URL;
      else process.env.CENTRAL_API_BASE_URL = prevBase;
    }
  });

  it('desktop copy: the admin opened the company again — the lock goes even when the sync round itself fails', async () => {
    const desktop = require('../../services/replication/desktopSync');
    const db = mongoose.connection.db;
    const realFetch = global.fetch;
    const prevBase = process.env.CENTRAL_API_BASE_URL;
    process.env.CENTRAL_API_BASE_URL = 'https://cloud.invalid/api';
    const oid = new mongoose.Types.ObjectId(main.companyId);
    const localStatus = async () => (await db.collection('companies').findOne({ _id: oid })).status;
    const locked = { ok: false, status: 403, json: async () => ({ success: false, message: 'locked', errorCode: 'COMPANY_LOCKED', errors: [{ field: 'company', message: main.companyId }] }) };
    const broken = { ok: false, status: 500, json: async () => ({ success: false, message: 'Download failed on one document' }) };
    const okLock = { ok: true, status: 200, json: async () => ({ success: true, data: { desktopOnly: false } }) };
    await db.collection('sync_state').updateOne(
      { key: 'hybrid:agent' }, { $set: { key: 'hybrid:agent', value: { token: 'x', deviceId: 'd' } } }, { upsert: true }
    );
    await db.collection('sync_state').updateOne(
      { key: 'mirror:snapshot' }, { $set: { key: 'mirror:snapshot', value: { state: 'pending' } } }, { upsert: true }
    );
    try {
      // 1. admin suspended it: this PC locks itself
      global.fetch = async () => locked;
      await desktop.tick();
      assert.equal(await localStatus(), 'suspended');

      // 2. no internet: nothing is known, the lock stays
      global.fetch = async () => { throw new TypeError('fetch failed'); };
      await desktop.tick();
      assert.equal(await localStatus(), 'suspended', 'offline keeps the lock');

      // 3. cloud answers but the round fails on something else, and the company is still suspended there
      global.fetch = async (url) => (String(url).endsWith('/sync/mirror/lock') ? locked : broken);
      await desktop.tick();
      assert.equal(await localStatus(), 'suspended', 'still suspended on the cloud');

      // 4. admin opened it again; the round still fails on something else -> the lock goes here too
      global.fetch = async (url) => (String(url).endsWith('/sync/mirror/lock') ? okLock : broken);
      await desktop.tick();
      assert.equal(await localStatus(), 'active', 'unlocked on this PC');
      assert.equal((await request(app).get('/api/auth/me').set(main.h)).status, 200);
      const state = await db.collection('sync_state').findOne({ key: 'mirror:tick' });
      assert.ok(state?.value?.lastError, 'the other sync error is still shown');
    } finally {
      global.fetch = realFetch;
      if (prevBase === undefined) delete process.env.CENTRAL_API_BASE_URL;
      else process.env.CENTRAL_API_BASE_URL = prevBase;
    }
  });
});
