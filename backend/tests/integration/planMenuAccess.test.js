/**
 * Plan Builder > Menu Access — in-memory MongoDB only.
 * The admin switches menu entries off on a plan (features.menuOff); every company on that plan gets the
 * list from /api/config/entitlements, so its screen leaves those entries out. A plan without the list
 * leaves everything on.
 */
'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');
const { authHeader, unwrapBody } = require('../helpers/setup');

describe('Plan menu access (isolated DB)', () => {
  let app; let request; let shutdown;
  let owner; let admin; let entitlementService;

  const register = async (tag) => {
    const email = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ name: tag, email, password: 'TestPass123!', companyName: `${tag} Co` });
    assert.ok(reg.body.token, JSON.stringify(reg.body));
    return { email, h: authHeader(reg.body.token) };
  };
  const ent = async () => {
    entitlementService.invalidate();
    const r = await request(app).get('/api/config/entitlements').set(owner.h);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return unwrapBody(r);
  };

  before(async () => {
    ({ app, request, shutdown } = await bootIsolatedApp());
    entitlementService = require('../../services/entitlementService');
    owner = await register('pm-owner');
    const a = await register('pm-admin');
    await require('../../models/User').updateOne({ email: a.email }, { $set: { role: 'super_admin' } });
    const login = await request(app).post('/api/auth/login').send({ email: a.email, password: 'TestPass123!' });
    admin = { h: authHeader(login.body.token || login.body.data?.token) };
  });
  after(async () => { if (shutdown) await shutdown(); });

  it('a plan without a menu list leaves every entry on', async () => {
    const e = await ent();
    assert.deepEqual(e.menuOff, []);
  });

  it('entries the admin switches off on the plan reach the company; switching back on clears them', async () => {
    const e = await ent();
    const plans = await request(app).get('/api/admin/plans').set(admin.h);
    const plan = (plans.body.data || plans.body).find((p) => String(p._id) === String(e.plan.id));
    assert.ok(plan, 'company plan found');
    const off = ['Transaction > Sales', 'Quick Toolbar > sales', 'Desk Icons > gst2bMatching', 'Reports > Gst Reports'];

    const saved = await request(app).put(`/api/admin/plans/${plan._id}`).set(admin.h)
      .send({ ...plan, features: { ...plan.features, menuOff: off } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.features.menuOff, off);
    // the modules the plan sells are untouched
    assert.deepEqual(saved.body.features.modules, plan.features.modules);

    assert.deepEqual((await ent()).menuOff, off);

    await request(app).put(`/api/admin/plans/${plan._id}`).set(admin.h)
      .send({ ...plan, features: { ...plan.features, menuOff: [] } }).expect(200);
    assert.deepEqual((await ent()).menuOff, []);
  });
});
