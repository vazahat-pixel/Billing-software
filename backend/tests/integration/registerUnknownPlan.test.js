/**
 * Sign-up from the offline desktop sends the id of the desktop's own local plan, which the cloud does
 * not know. The account must still be made, on the default plan with the 10-day trial. In-memory DB.
 */
'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { bootIsolatedApp } = require('../helpers/isolatedApp');

describe('Registration with a plan id the server does not know (isolated DB)', () => {
  let app; let request; let shutdown; let mongoose;

  before(async () => {
    ({ app, request, shutdown, mongoose } = await bootIsolatedApp({ ALLOW_PUBLIC_REGISTER: 'true' }));
  });
  after(async () => { if (shutdown) await shutdown(); });

  for (const [label, planId] of [['unknown id', new (require('mongoose').Types.ObjectId)().toString()], ['not an id', 'local-plan-1']]) {
    it(`${label}: account is made on the default plan with a 10-day trial`, async () => {
      const email = `plan-${label.replace(/\W/g, '')}-${Date.now()}@example.com`;
      const r = await request(app).post('/api/auth/register').send({
        name: 'Desk User', email, password: 'TestPass123!', companyName: `Desk ${label} Co`, planId,
      });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.ok(r.body.token);

      const Company = require('../../models/Company');
      const Subscription = require('../../models/Subscription');
      const Plan = require('../../models/Plan');
      const User = require('../../models/User');
      const user = await User.findOne({ email }).lean();
      const company = await Company.findById(user.companyId).lean();
      const plan = await Plan.findById(company.planId).lean();
      assert.ok(plan, 'company has a plan');
      assert.equal(plan.isActive, true);
      const sub = await Subscription.findOne({ companyId: company._id }).lean();
      assert.equal(sub.status, 'trial');
      const days = Math.round((new Date(sub.endDate) - new Date(sub.startDate)) / 86400000);
      assert.equal(days, 10);
      void mongoose;
    });
  }
});
