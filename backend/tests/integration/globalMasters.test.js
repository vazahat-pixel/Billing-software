/**
 * Global masters — books and GST slabs the super admin keeps for every company. In-memory MongoDB only.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');
const { authHeader, unwrapBody } = require('../helpers/setup');

describe('Global masters (isolated DB)', () => {
  let app; let request; let shutdown; let owner; let admin; let other;

  const register = async (tag) => {
    const email = `${tag}-${Date.now()}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ name: tag, email, password: 'TestPass123!', companyName: `${tag} Co` });
    assert.ok(reg.body.token, JSON.stringify(reg.body));
    return { email, h: authHeader(reg.body.token) };
  };

  before(async () => {
    ({ app, request, shutdown } = await bootIsolatedApp());
    owner = await register('gm-owner');
    other = await register('gm-other');
    const a = await register('gm-admin');
    const User = require('../../models/User');
    await User.updateOne({ email: a.email }, { $set: { role: 'super_admin' } });
    const login = await request(app).post('/api/auth/login').send({ email: a.email, password: 'TestPass123!' });
    admin = { h: authHeader(login.body.token || login.body.data?.token) };
  });
  after(async () => { if (shutdown) await shutdown(); });

  it('a company user cannot create a global book', async () => {
    const r = await request(app).post('/api/admin/global-masters').set(owner.h).send({ kind: 'book', module: 'sales', name: 'HACK BOOK' });
    assert.ok([401, 403].includes(r.status), `status ${r.status}`);
  });

  it('admin adds a book and a slab; every company sees them', async () => {
    const b = await request(app).post('/api/admin/global-masters').set(admin.h).send({ kind: 'book', module: 'sales', name: 'export sales', code: '301' });
    assert.equal(b.status, 201, JSON.stringify(b.body));
    assert.equal(unwrapBody(b).name, 'EXPORT SALES');
    const s = await request(app).post('/api/admin/global-masters').set(admin.h).send({ kind: 'taxSlab', name: 'GST 40%', igstRate: 40 });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const slab = unwrapBody(s);
    assert.equal(slab.sgstRate, 20);
    assert.equal(slab.cgstRate, 20);

    for (const u of [owner, other]) {
      const list = unwrapBody(await request(app).get('/api/global-masters').set(u.h));
      assert.ok(list.some((x) => x.kind === 'book' && x.name === 'EXPORT SALES' && x.module === 'sales'));
      assert.ok(list.some((x) => x.kind === 'taxSlab' && x.name === 'GST 40%'));
    }

    // a rate change and a hidden book show to the companies at once
    await request(app).put(`/api/admin/global-masters/${slab._id}`).set(admin.h).send({ igstRate: 38, sgstRate: 19, cgstRate: 19 }).expect(200);
    await request(app).put(`/api/admin/global-masters/${unwrapBody(b)._id}`).set(admin.h).send({ isActive: false }).expect(200);
    const after1 = unwrapBody(await request(app).get('/api/global-masters').set(owner.h));
    assert.equal(after1.find((x) => x.name === 'GST 40%').igstRate, 38);
    assert.ok(!after1.some((x) => x.name === 'EXPORT SALES'), 'hidden book is not offered');

    const dup = await request(app).post('/api/admin/global-masters').set(admin.h).send({ kind: 'taxSlab', name: 'GST 40%', igstRate: 40 });
    assert.equal(dup.status, 400);

    await request(app).delete(`/api/admin/global-masters/${slab._id}`).set(admin.h).expect(200);
    const after2 = unwrapBody(await request(app).get('/api/global-masters').set(owner.h));
    assert.ok(!after2.some((x) => x.name === 'GST 40%'));
  });

  it('a book needs a module', async () => {
    const r = await request(app).post('/api/admin/global-masters').set(admin.h).send({ kind: 'book', name: 'NO MODULE' });
    assert.equal(r.status, 400);
  });
});
