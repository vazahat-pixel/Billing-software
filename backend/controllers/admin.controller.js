const User = require('../models/User');
const Company = require('../models/Company');
const Plan = require('../models/Plan');
const PlanCategory = require('../models/PlanCategory');
const Subscription = require('../models/Subscription');
const License = require('../models/License');
const Usage = require('../models/Usage');
const AuditLog = require('../models/AuditLog');
const { generateLicenseKey } = require('../utils/license');

/** Keep subscription + company status in sync when admin issues/renews a licence. */
async function activateCommercialAccess(companyId, { expiresAt, planId } = {}) {
    const endDate = expiresAt ? new Date(expiresAt) : (() => {
        const d = new Date();
        d.setDate(d.getDate() + 30);
        return d;
    })();

    const company = await Company.findById(companyId);
    if (!company) throw new Error('Company not found');

    const resolvedPlanId = planId || company.planId;
    const existing = await Subscription.findOne({ companyId });
    await Subscription.findOneAndUpdate(
        { companyId },
        {
            companyId,
            planId: resolvedPlanId,
            status: 'active',
            startDate: existing?.startDate || new Date(),
            endDate,
            billingCycle: existing?.billingCycle || 'monthly',
            autoRenew: existing?.autoRenew ?? false,
            offlineModeEnabled: existing?.offlineModeEnabled ?? true,
        },
        { upsert: true, new: true }
    );

    const companyPatch = {
        status: 'active',
        isActive: true,
        licenseKey: company.licenseKey,
    };
    if (resolvedPlanId) companyPatch.planId = resolvedPlanId;
    await Company.findByIdAndUpdate(companyId, companyPatch);

    try {
        require('../services/dunningService').clearDunningFlags(companyId);
    } catch { /* optional */ }

    return { endDate, planId: resolvedPlanId };
}

const COMPANY_UPDATE_ALLOW = new Set([
    'name',
    'status',
    'planId',
    'isActive',
    'commercialPolicy',
    'gstin',
    'address',
    'phone',
    'email',
    'city',
    'state',
    'district',
    'pincode',
]);

const COMPANY_LOCATION_KEYS = ['city', 'state', 'district', 'gstin', 'address', 'phone', 'pincode'];

// DASHBOARD STATS
exports.getAdminStats = async (req, res) => {
    try {
        const totalCompanies = await Company.countDocuments();
        const activeSubs = await Subscription.countDocuments({ status: 'active' });
        const now = new Date();
        const thirtyDaysLater = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        const expiringSoon = await Subscription.countDocuments({
            endDate: { $gte: now, $lte: thirtyDaysLater }
        });

        const plans = await Plan.find().lean();
        const planMap = new Map(plans.map(p => [p._id.toString(), p.name]));
        
        const compByPlan = await Company.aggregate([
            { $group: { _id: '$planId', count: { $sum: 1 } } }
        ]);
        
        const planDistribution = compByPlan.map(item => ({
            name: item._id && planMap.has(item._id.toString()) ? planMap.get(item._id.toString()) : 'Unassigned',
            count: item.count
        }));

        const mrr = plans.reduce((acc, p) => acc + (p.priceMonthly || 0), 0);
        const recentLogs = await AuditLog.find().sort({ createdAt: -1 }).limit(10).populate('companyId', 'name').lean();

        res.status(200).json({
            success: true,
            totalCompanies,
            activeSubs: activeSubs || totalCompanies,
            expiringSoon,
            mrr,
            planDistribution,
            recentLogs,
            revenueTrend: [
                { month: 'Jan', revenue: 15000 },
                { month: 'Feb', revenue: 22000 },
                { month: 'Mar', revenue: 28000 },
                { month: 'Apr', revenue: 35000 },
                { month: 'May', revenue: 42000 },
                { month: 'Jun', revenue: 50000 }
            ]
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// COMPANIES
exports.getAllCompanies = async (req, res) => {
    try {
        const CompanySettings = require('../models/CompanySettings');
        const companies = await Company.find()
            .populate('ownerId', 'name email username mobile emailVerified createdAt')
            .populate('planId')
            .sort({ createdAt: -1 })
            .lean();

        const companyIds = companies.map((c) => c._id);
        const [settings, subscriptions] = await Promise.all([
            CompanySettings.find({ companyId: { $in: companyIds } }).select('companyId state city district gstin').lean(),
            Subscription.find({ companyId: { $in: companyIds } }).populate('planId', 'name priceMonthly trialDays').lean(),
        ]);

        const byCompany = new Map(settings.map((s) => [String(s.companyId), s]));
        const subByCompany = new Map(subscriptions.map((s) => [String(s.companyId), s]));

        // Group child companies by their masterCompanyId
        const childMap = new Map();
        companies.forEach((c) => {
            if (c.masterCompanyId) {
                const rootId = String(c.masterCompanyId);
                if (!childMap.has(rootId)) childMap.set(rootId, []);
                childMap.get(rootId).push({
                    id: c._id,
                    name: c.name,
                    coCode: c.coCode,
                    status: c.status,
                    isActive: c.isActive,
                });
            }
        });

        const now = new Date();
        const rows = companies.map((c) => {
            const saved = byCompany.get(String(c._id)) || {};
            const sub = subByCompany.get(String(c._id)) || null;
            const meta = c.meta || {};
            const isChild = !!c.masterCompanyId;
            const children = childMap.get(String(c._id)) || [];

            let demoRemainingDays = null;
            const effectiveExpiry = sub?.endDate || c.demoExpiresAt;
            if (effectiveExpiry) {
                const diffMs = new Date(effectiveExpiry).getTime() - now.getTime();
                demoRemainingDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
            }

            let effectiveLifecycle = c.lifecycleState || 'ACTIVE';
            if (c.status === 'suspended') {
                effectiveLifecycle = 'SUSPENDED';
            } else if (c.status === 'expired' || (sub?.status === 'trial' && demoRemainingDays !== null && demoRemainingDays <= 0)) {
                effectiveLifecycle = 'DEMO_EXPIRED';
            } else if (sub?.status === 'trial') {
                effectiveLifecycle = 'DEMO_ACTIVE';
            } else if (c.status === 'active') {
                effectiveLifecycle = 'ACTIVE';
            }

            return {
                ...c,
                isRoot: !isChild,
                masterCompanyId: c.masterCompanyId ? String(c.masterCompanyId) : null,
                childCompanies: children,
                childCount: children.length,
                subscription: sub ? {
                    id: sub._id,
                    status: sub.status,
                    startDate: sub.startDate,
                    endDate: sub.endDate,
                    billingCycle: sub.billingCycle,
                    // The company's own plan decides what it may use (entitlements read Company.planId).
                    planName: c.planId?.name || sub.planId?.name || null,
                } : null,
                demo: {
                    startedAt: c.demoStartedAt || sub?.startDate || c.createdAt,
                    expiresAt: effectiveExpiry,
                    remainingDays: demoRemainingDays,
                    lifecycleState: effectiveLifecycle,
                },
                location: {
                    state: saved.state || meta.state || '',
                    city: saved.city || meta.city || '',
                    district: saved.district || meta.district || '',
                    gstin: saved.gstin || meta.gstin || '',
                },
            };
        });
        res.status(200).json(rows);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.createCompany = async (req, res) => {
    try {
        const { name, ownerName, ownerEmail, ownerPassword, planId, groupCode } = req.body;

        if (!name || !ownerName || !ownerEmail || !ownerPassword) {
            return res.status(400).json({ message: 'Company name, owner name, email and password are required.' });
        }

        const securityConfigService = require('../services/securityConfigService');
        const pwdCheck = securityConfigService.validatePassword(ownerPassword);
        if (!pwdCheck.ok) {
            return res.status(400).json({
                message: `Weak owner password: ${pwdCheck.gaps.join(', ')}`,
            });
        }

        // 1. Validate ownerEmail
        const existingUser = await User.findOne({ email: ownerEmail });
        if (existingUser) {
            return res.status(400).json({ message: 'Owner email is already registered.' });
        }

        // 2. Create User
        const user = new User({
            name: ownerName,
            email: ownerEmail,
            password: ownerPassword,
            role: 'user',
            companyRole: 'owner'
        });
        await user.save();

        // 3. Create Company — new admin-provisioned tenants are SaaS-enforced
        let company;
        try {
            const crypto = require('crypto');
            company = new Company({
                name,
                ownerId: user._id,
                planId,
                commercialPolicy: 'saas_enforced',
                status: 'active',
                isActive: true,
                groupCode: String(groupCode || '').trim().toUpperCase() || crypto.randomBytes(4).toString('hex').toUpperCase(),
                coCode: '100',
                fyFrom: (() => {
                    const now = new Date();
                    const y = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
                    return `${y}-04-01`;
                })(),
                fyTo: (() => {
                    const now = new Date();
                    const y = now.getMonth() >= 3 ? now.getFullYear() + 1 : now.getFullYear();
                    return `${y}-03-31`;
                })(),
            });
            await company.save();
        } catch (companyErr) {
            await User.findByIdAndDelete(user._id).catch(() => {});
            throw companyErr;
        }

        // 4. Update User with companyId
        user.companyId = company._id;
        await user.save();

        // 5. Seed system ledgers
        const accountingService = require('../services/accountingService');
        const configService = require('../services/configService');
        try {
            await accountingService.seedSystemLedgers(company._id);
            await configService.seedCompanyDefaults(company._id, user._id, null, { planId });
            await require('../models/CompanySettings').findOneAndUpdate(
              { companyId: company._id },
              { legalName: name, offlineModeEnabled: true },
              { upsert: true }
            );
        } catch (seedErr) {
            console.error('Failed to seed company defaults during admin company creation:', seedErr);
        }

        // 6. Create trial Subscription (plan.trialDays, default 14)
        const planDoc = planId ? await Plan.findById(planId).lean() : null;
        const trialDays = Number(planDoc?.trialDays ?? 14) || 14;
        const trialStart = new Date();
        const trialEnd = new Date();
        trialEnd.setDate(trialEnd.getDate() + trialDays);
        await Subscription.create({
            companyId: company._id,
            planId,
            status: 'trial',
            startDate: trialStart,
            endDate: trialEnd,
            billingCycle: 'monthly',
            autoRenew: false,
            offlineModeEnabled: true
        });

        // 7. Create License
        const crypto = require('crypto');
        const key = generateLicenseKey(company._id);
        const licenseChecksum = crypto.createHash('sha256')
            .update(`${company._id}:${key}:${process.env.JWT_SECRET || ''}`)
            .digest('hex')
            .substring(0, 16)
            .toUpperCase();
        await License.create({
            companyId: company._id,
            licenseKey: key,
            expiresAt: trialEnd,
            isActive: true,
            checksum: licenseChecksum
        });

        company.licenseKey = key;
        await company.save();

        user.mustChangePassword = true;
        await user.save();

        try {
            const emailService = require('../services/emailService');
            await emailService.sendWelcomeOwner({
                to: ownerEmail,
                name: ownerName,
                companyName: name,
                tempPassword: ownerPassword,
            });
        } catch (mailErr) {
            console.error('Welcome email failed:', mailErr.message);
        }

        try {
            const auditService = require('../services/auditService');
            await auditService.log(req, 'create', 'company', company._id, null, {
                name,
                planId,
                ownerEmail,
            }, 'admin_create_company');
        } catch { /* ignore */ }

        // Return populated company
        const populated = await Company.findById(company._id)
            .populate('ownerId', 'name email')
            .populate('planId');

        res.status(201).json(populated);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.updateCompany = async (req, res) => {
    try {
        const { id } = req.params;
        const patch = {};
        for (const [key, value] of Object.entries(req.body || {})) {
            if (COMPANY_UPDATE_ALLOW.has(key) && value !== undefined) {
                patch[key] = value;
            }
        }
        if (!Object.keys(patch).length) {
            return res.status(400).json({ message: 'No valid company fields to update.' });
        }
        if (patch.planId) {
            try {
                const tenantLifecycleService = require('../services/tenantLifecycleService');
                await tenantLifecycleService.changeCompanyPlan(id, patch.planId, { req, reconcileModules: true });
                delete patch.planId; // already applied via lifecycle
            } catch { /* optional — still apply other fields */ }
        }
        const location = {};
        for (const key of COMPANY_LOCATION_KEYS) {
            if (patch[key] !== undefined) {
                location[key] = patch[key];
                delete patch[key];
            }
        }
        const sets = { ...patch };
        for (const [key, value] of Object.entries(location)) {
            sets[`meta.${key}`] = value;
        }
        if (Object.keys(sets).length) {
            await Company.findByIdAndUpdate(id, { $set: sets }, { new: true });
            if (sets.status === 'suspended') {
                await Company.updateMany(
                    { masterCompanyId: id },
                    { status: 'suspended', isActive: false }
                );
                const CompanySettings = require('../models/CompanySettings');
                const childIds = await Company.find({ masterCompanyId: id }).distinct('_id');
                await CompanySettings.updateMany(
                    { companyId: { $in: [id, ...childIds] } },
                    { isLocked: true, lockReason: 'Suspended by admin (Parent company locked)' }
                );
            } else if (sets.status === 'active') {
                await Company.updateMany(
                    { masterCompanyId: id },
                    { status: 'active', isActive: true }
                );
                const CompanySettings = require('../models/CompanySettings');
                const childIds = await Company.find({ masterCompanyId: id }).distinct('_id');
                await CompanySettings.updateMany(
                    { companyId: { $in: [id, ...childIds] } },
                    { isLocked: false, lockReason: '' }
                );
            }
        }
        if (Object.keys(location).length) {
            const CompanySettings = require('../models/CompanySettings');
            await CompanySettings.updateOne(
                { companyId: id },
                { $set: location },
                { upsert: false }
            );
        }
        const updated = await Company.findById(id)
            .populate('ownerId', 'name email')
            .populate('planId');
        if (!updated) return res.status(404).json({ message: 'Company not found' });
        res.status(200).json(updated);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.lockCompany = async (req, res) => {
    try {
        const company = await Company.findByIdAndUpdate(req.params.id, { status: 'suspended', isActive: false }, { new: true });
        if (company) {
            // Cascade suspension to all child companies if this is a parent/master
            await Company.updateMany(
                { masterCompanyId: company._id },
                { status: 'suspended', isActive: false }
            );
            const CompanySettings = require('../models/CompanySettings');
            const childIds = await Company.find({ masterCompanyId: company._id }).distinct('_id');
            await CompanySettings.updateMany(
                { companyId: { $in: [company._id, ...childIds] } },
                { isLocked: true, lockReason: 'Suspended by admin (Parent company locked)' }
            );
        }
        const auditService = require('../services/auditService');
        await auditService.log(req, 'lock', 'company', req.params.id, null, { status: 'suspended' }, 'admin_lock');
        res.status(200).json(company);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.unlockCompany = async (req, res) => {
    try {
        const company = await Company.findByIdAndUpdate(req.params.id, { status: 'active', isActive: true }, { new: true });
        if (company) {
            // Cascade activation to all child companies
            await Company.updateMany(
                { masterCompanyId: company._id },
                { status: 'active', isActive: true }
            );
            const CompanySettings = require('../models/CompanySettings');
            const childIds = await Company.find({ masterCompanyId: company._id }).distinct('_id');
            await CompanySettings.updateMany(
                { companyId: { $in: [company._id, ...childIds] } },
                { isLocked: false, lockReason: '' }
            );
        }
        const auditService = require('../services/auditService');
        await auditService.log(req, 'unlock', 'company', req.params.id, null, { status: 'active' }, 'admin_unlock');
        try {
            require('../services/dunningService').clearDunningFlags(req.params.id);
        } catch { /* ignore */ }
        res.status(200).json(company);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// PLANS
async function ensureDefaultPlans() {
    const count = await Plan.countDocuments();
    if (count > 0) return;
    await Plan.create([
        {
            name: 'Basic',
            slug: 'basic',
            description: 'Starter plan',
            priceMonthly: 999,
            priceYearly: 9999,
            isPublic: true,
            sortOrder: 1,
            features: {
                offlineMode: true,
                modules: { purchase: true, inventory: true, sales: true, jobWork: true, accounting: true, gst: true, reports: true },
            },
            limits: { users: 5, invoicesPerMonth: 500, storageMb: 1024 },
        },
        {
            name: 'Pro',
            slug: 'pro',
            description: 'Full textile ERP',
            priceMonthly: 2999,
            priceYearly: 29999,
            isPublic: true,
            sortOrder: 2,
            features: {
                offlineMode: true,
                modules: { purchase: true, inventory: true, sales: true, jobWork: true, accounting: true, gst: true, reports: true, offline: true },
            },
            limits: { users: 25, invoicesPerMonth: 5000, storageMb: 5120 },
        },
    ]);
}

exports.getAllPlanCategories = async (req, res) => {
    try {
        const categories = await PlanCategory.find({}).sort({ sortOrder: 1, name: 1 }).lean();
        res.status(200).json(categories);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.createPlanCategory = async (req, res) => {
    try {
        const category = await PlanCategory.create(req.body);
        res.status(201).json(category);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.updatePlanCategory = async (req, res) => {
    try {
        const category = await PlanCategory.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
        if (!category) return res.status(404).json({ message: 'Plan category not found' });
        res.status(200).json(category);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.deletePlanCategory = async (req, res) => {
    try {
        const { id } = req.params;
        await Plan.updateMany({ categoryId: id }, { $set: { categoryId: null } });
        await PlanCategory.findByIdAndDelete(id);
        res.status(200).json({ message: 'Plan category deleted' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.getAllPlans = async (req, res) => {
    try {
        await ensureDefaultPlans();
        const plans = await Plan.find({ isActive: { $ne: false } })
            .populate('categoryId', 'name slug sortOrder isActive')
            .sort({ sortOrder: 1, priceMonthly: 1 });
        res.status(200).json(plans);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.createPlan = async (req, res) => {
    try {
        const payload = { ...req.body };
        if (payload.categoryId === '' || payload.categoryId === undefined) payload.categoryId = null;
        const plan = await Plan.create(payload);
        await plan.populate('categoryId', 'name slug sortOrder isActive');
        res.status(201).json(plan);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.updatePlan = async (req, res) => {
    try {
        const { id } = req.params;
        const payload = { ...req.body };
        if (payload.categoryId === '' || payload.categoryId === undefined) payload.categoryId = null;
        const plan = await Plan.findByIdAndUpdate(id, payload, { new: true })
            .populate('categoryId', 'name slug sortOrder isActive');
        res.status(200).json(plan);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.deletePlan = async (req, res) => {
    try {
        await Plan.findByIdAndDelete(req.params.id);
        res.status(200).json({ message: 'Plan deleted' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// SUBSCRIPTIONS
exports.getAllSubscriptions = async (req, res) => {
    try {
        const subs = await Subscription.find().populate('companyId').populate('planId');
        res.status(200).json(subs);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.updateSubscription = async (req, res) => {
    try {
        const { companyId } = req.params;
        const { offlineModeEnabled, ...rest } = req.body;

        const updateData = { companyId, ...rest };
        if (offlineModeEnabled !== undefined) updateData.offlineModeEnabled = offlineModeEnabled;

        const updated = await Subscription.findOneAndUpdate(
            { companyId },
            updateData,
            { new: true, upsert: true }
        ).populate('companyId').populate('planId');

        if (offlineModeEnabled !== undefined) {
            const CompanySettings = require('../models/CompanySettings');
            await CompanySettings.findOneAndUpdate(
                { companyId },
                { offlineModeEnabled },
                { upsert: true }
            );
        }

        res.status(200).json(updated);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// LICENSE
exports.generateLicense = async (req, res) => {
    try {
        const crypto = require('crypto');
        const { companyId, expiresAt, planTier, maxDevices, planId } = req.body;
        if (!companyId || !expiresAt) {
            return res.status(400).json({ message: 'companyId and expiresAt are required.' });
        }
        const key = generateLicenseKey(companyId);
        const checksum = crypto
            .createHash('sha256')
            .update(`${companyId}:${key}:${process.env.JWT_SECRET || ''}`)
            .digest('hex')
            .substring(0, 16)
            .toUpperCase();

        // Only one active licence per company — retire older keys.
        await License.updateMany(
            { companyId, isActive: true },
            { $set: { isActive: false } }
        );

        const license = await License.create({
            companyId,
            licenseKey: key,
            expiresAt,
            checksum,
            isActive: true,
            planTier: planTier || 'pro',
            // One licence, one computer unless the admin sells extra seats.
            maxDevices: maxDevices || 1,
        });

        await Company.findByIdAndUpdate(companyId, { licenseKey: key });
        // UI promise: Issue License also activates/renews subscription access
        await activateCommercialAccess(companyId, { expiresAt, planId });

        try {
            const auditService = require('../services/auditService');
            await auditService.log(req, 'issue', 'license', companyId, null, { expiresAt, planId }, 'admin_issue_license');
        } catch { /* ignore */ }

        res.status(201).json(license);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.renewLicense = async (req, res) => {
    try {
        const { companyId } = req.params;
        const { expiresAt, planId } = req.body;
        if (!expiresAt) {
            return res.status(400).json({ message: 'expiresAt is required.' });
        }
        let license = await License.findOneAndUpdate(
            { companyId, isActive: true },
            { expiresAt, isActive: true },
            { new: true, sort: { createdAt: -1 } }
        );
        if (!license) {
            license = await License.findOneAndUpdate(
                { companyId },
                { expiresAt, isActive: true },
                { new: true, sort: { createdAt: -1 } }
            );
        }
        if (!license) {
            return res.status(404).json({ message: 'No license found for this company' });
        }
        await Company.findByIdAndUpdate(companyId, { licenseKey: license.licenseKey });
        await activateCommercialAccess(companyId, { expiresAt, planId });
        try {
            const auditService = require('../services/auditService');
            await auditService.log(req, 'renew', 'license', companyId, null, { expiresAt }, 'admin_renew_license');
        } catch { /* ignore */ }
        res.status(200).json(license);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

/**
 * GET /admin/lifecycle?days=30
 * Every company's commercial state in one list, soonest expiry first — so a
 * renewal is chased before the customer is locked out, not after they call.
 */
exports.getLifecycle = async (req, res) => {
    try {
        const entitlementService = require('../services/entitlementService');
        const usageService = require('../services/usageService');
        const withinDays = Number(req.query.days) || 30;

        const companies = await Company.find().populate('planId', 'name').lean();

        const rows = await Promise.all(
            companies.map(async (c) => {
                const ent = await entitlementService.resolve(c._id, { fresh: true });
                const usage = await usageService.summary(c._id).catch(() => null);
                const blocked = Object.entries(ent.modules)
                    .filter(([, v]) => v === false)
                    .map(([k]) => k);

                return {
                    companyId: c._id,
                    name: c.name,
                    plan: c.planId?.name || null,
                    status: ent.status,
                    daysLeft: ent.daysLeft,
                    isUsable: ent.isUsable,
                    isReadOnly: ent.isReadOnly,
                    expiresAt: ent.license?.expiresAt || null,
                    maxDevices: ent.license?.maxDevices ?? null,
                    activeDevices: ent.license?.activeDevices ?? 0,
                    blockedModules: blocked,
                    invoicesUsed: usage?.invoices?.used ?? null,
                    invoicesLimit: usage?.invoices?.limit ?? null,
                    needsAttention:
                        !ent.isUsable ||
                        ent.status === 'grace' ||
                        (ent.daysLeft !== null && ent.daysLeft <= withinDays),
                };
            })
        );

        // Soonest expiry first; companies with no deadline sink to the bottom.
        rows.sort((a, b) => (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9));

        res.status(200).json({
            withinDays,
            total: rows.length,
            needsAttention: rows.filter((r) => r.needsAttention).length,
            companies: rows,
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// DEVICES — licence device slots (one licence, one computer)

/** GET /admin/company/:companyId/devices */
exports.getCompanyDevices = async (req, res) => {
    try {
        const deviceBindingService = require('../services/deviceBindingService');
        const data = await deviceBindingService.listDevices(req.params.companyId);
        res.status(200).json(data);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/**
 * DELETE /admin/company/:companyId/devices/:deviceId
 * The recovery path when a customer's PC dies, is reinstalled or replaced.
 * Frees the slot and revokes any session still open on that machine.
 */
exports.releaseCompanyDevice = async (req, res) => {
    try {
        const deviceBindingService = require('../services/deviceBindingService');
        const data = await deviceBindingService.releaseDevice(
            req.params.companyId,
            req.params.deviceId,
            { userId: req.user?._id, reason: req.body?.reason || 'admin_release' }
        );
        res.status(200).json(data);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

/** PUT /admin/company/:companyId/devices/max */
exports.setCompanyMaxDevices = async (req, res) => {
    try {
        const deviceBindingService = require('../services/deviceBindingService');
        const data = await deviceBindingService.setMaxDevices(
            req.params.companyId,
            req.body?.maxDevices,
            { userId: req.user?._id }
        );
        res.status(200).json(data);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// USAGE
exports.getUsage = async (req, res) => {
    try {
        const { companyId, period } = req.query;
        const query = {};
        if (companyId) query.companyId = companyId;
        if (period) query.period = period;
        
        const usage = await Usage.find(query).populate('companyId');
        res.status(200).json(usage);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// AUDIT
exports.getAuditLogs = async (req, res) => {
    try {
        const { companyId, module } = req.query;
        const query = {};
        if (companyId) query.companyId = companyId;
        if (module) query.module = module;
        
        const logs = await AuditLog.find(query)
            .populate('userId', 'name email')
            .populate('companyId', 'name')
            .sort({ createdAt: -1 })
            .limit(100);
        res.status(200).json(logs);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// DASHBOARD STATS
exports.getAdminStats = async (req, res) => {
    try {
        const totalCompanies = await Company.countDocuments();
        const activeSubs = await Subscription.countDocuments({ status: 'active' });
        const expiringSoon = await Subscription.countDocuments({ 
            status: 'active', 
            endDate: { $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) } 
        });
        
        // MRR Calculation
        const monthlyPlans = await Subscription.find({ status: 'active', billingCycle: 'monthly' }).populate('planId');
        const yearlyPlans = await Subscription.find({ status: 'active', billingCycle: 'yearly' }).populate('planId');
        
        const mrr = monthlyPlans.reduce((acc, sub) => acc + (sub.planId?.priceMonthly || 0), 0) +
                    yearlyPlans.reduce((acc, sub) => acc + ((sub.planId?.priceYearly || 0) / 12), 0);

        // Fetch Plan Distribution
        const plans = await Plan.find();
        const planDistribution = [];
        for (const p of plans) {
            const count = await Company.countDocuments({ planId: p._id });
            planDistribution.push({ name: p.name, count });
        }

        // 6 months historical MRR trend
        const revenueTrend = [];
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const now = new Date();
        for (let i = 5; i >= 0; i--) {
            const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
            const monthName = monthNames[date.getMonth()];
            
            const endOfMonth = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
            const activeInMonth = await Subscription.find({
                startDate: { $lte: endOfMonth },
                endDate: { $gte: date }
            }).populate('planId');

            const monthlyRev = activeInMonth.reduce((acc, sub) => {
                if (sub.billingCycle === 'monthly') {
                    return acc + (sub.planId?.priceMonthly || 0);
                } else {
                    return acc + ((sub.planId?.priceYearly || 0) / 12);
                }
            }, 0);

            revenueTrend.push({
                month: monthName,
                revenue: Math.round(monthlyRev)
            });
        }

        // Fetch Recent Audit Logs
        const recentLogs = await AuditLog.find()
            .populate('companyId', 'name')
            .sort({ createdAt: -1 })
            .limit(5);

        res.status(200).json({ 
            totalCompanies, 
            activeSubs, 
            expiringSoon,
            mrr: Math.round(mrr),
            planDistribution,
            revenueTrend,
            recentLogs
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

// ─── MODULE CONFIG ───────────────────────────────────────────────────────────
const CompanyModuleConfig = require('../models/CompanyModuleConfig');

exports.getModuleConfig = async (req, res) => {
    try {
        const config = await CompanyModuleConfig.findOne({ companyId: req.params.id });
        if (!config) return res.status(404).json({ message: 'No config found' });
        res.json(config);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.saveModuleConfig = async (req, res) => {
    try {
        const config = await CompanyModuleConfig.findOneAndUpdate(
            { companyId: req.params.id },
            { ...req.body, companyId: req.params.id },
            { new: true, upsert: true }
        );
        res.json(config);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

// ─── COMPANY SETTINGS ─────────────────────────────────────────────────────────
const CompanySettings = require('../models/CompanySettings');

exports.getCompanyConfig = async (req, res) => {
    try {
        const settings = await CompanySettings.findOne({ companyId: req.params.id });
        if (!settings) return res.status(404).json({ message: 'No settings found' });
        res.json(settings);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.saveCompanyConfig = async (req, res) => {
    try {
        const settings = await CompanySettings.findOneAndUpdate(
            { companyId: req.params.id },
            { ...req.body, companyId: req.params.id },
            { new: true, upsert: true }
        );
        res.json(settings);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

// ─── USER MANAGEMENT ──────────────────────────────────────────────────────────
exports.getCompanyUsers = async (req, res) => {
    try {
        const users = await User.find({ companyId: req.params.id }).select('-password').sort({ createdAt: -1 });
        res.json(users);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.addCompanyUser = async (req, res) => {
    try {
        const {
            email,
            name,
            password,
            companyRole,
            isActive,
            companyId: bodyCompanyId,
        } = req.body || {};

        if (!email || !name || !password) {
            return res.status(400).json({ message: 'name, email and password are required' });
        }

        // Seat limit — live user count vs plan.limits.users
        const targetCompanyId = bodyCompanyId || req.params.id;
        const ROLE_ALIASES = { salesman: 'sales', manager: 'admin' };
        const normalizedRole = ROLE_ALIASES[companyRole] || companyRole || 'accountant';

        const entitlementService = require('../services/entitlementService');
        const { shouldHardEnforce } = require('../utils/commercialPolicy');
        const ent = await entitlementService.resolve(targetCompanyId);
        const seatLimit = ent.limits?.users;
        const liveUsers = await User.countDocuments({ companyId: targetCompanyId, role: 'user' });
        const enforce = await shouldHardEnforce(targetCompanyId, 'PLAN_LIMIT_ENFORCE');
        if (enforce && seatLimit != null && liveUsers >= seatLimit) {
            return res.status(402).json({
                message: `User seat limit reached (${liveUsers}/${seatLimit}). Upgrade the plan.`,
                code: 'USER_LIMIT',
            });
        }

        const existing = await User.findOne({ email });
        if (existing) return res.status(400).json({ message: 'Email already registered' });
        const user = new User({
            name,
            email,
            password,
            role: 'user',
            companyRole: normalizedRole,
            companyId: targetCompanyId,
            isActive: isActive !== undefined ? isActive : true,
            mustChangePassword: true,
        });
        await user.save();

        try {
            const usageService = require('../services/usageService');
            await usageService.increment(targetCompanyId, 'usersCount', 1);
        } catch { /* ignore */ }

        try {
            const Company = require('../models/Company');
            const company = await Company.findById(targetCompanyId).select('name');
            const emailService = require('../services/emailService');
            await emailService.sendInviteUser({
                to: email,
                name,
                companyName: company?.name || 'your company',
                role: normalizedRole,
                tempPassword: password,
            });
        } catch { /* ignore */ }

        try {
            const auditService = require('../services/auditService');
            await auditService.log(req, 'create', 'user', user._id, null, { email, companyRole: normalizedRole }, 'admin_add_user');
        } catch { /* ignore */ }

        const saved = user.toObject(); delete saved.password;
        res.status(201).json(saved);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.updateUserRole = async (req, res) => {
    try {
        const ROLE_ALIASES = { salesman: 'sales', manager: 'admin' };
        const companyRole = ROLE_ALIASES[req.body.companyRole] || req.body.companyRole;
        const user = await User.findByIdAndUpdate(req.params.userId, { companyRole }, { new: true }).select('-password');
        if (!user) return res.status(404).json({ message: 'User not found' });
        res.json(user);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.toggleUserActive = async (req, res) => {
    try {
        const user = await User.findById(req.params.userId);
        if (!user) return res.status(404).json({ message: 'User not found' });
        user.isActive = !user.isActive;
        await user.save();
        const saved = user.toObject(); delete saved.password;
        res.json(saved);
    } catch (err) { res.status(500).json({ message: err.message }); }
};

exports.deleteCompanyUser = async (req, res) => {
    try {
        await User.findByIdAndDelete(req.params.userId);
        res.json({ message: 'User deleted' });
    } catch (err) { res.status(500).json({ message: err.message }); }
};

// ─── SaaS lifecycle (export / delete / plan change / dunning / impersonate / 2FA) ──

exports.exportCompany = async (req, res) => {
    try {
        const tenantLifecycleService = require('../services/tenantLifecycleService');
        const data = await tenantLifecycleService.exportCompanyData(req.params.id);
        res.setHeader('Content-Disposition', `attachment; filename="company-${req.params.id}-export.json"`);
        res.json(data);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

exports.deleteCompanyHard = async (req, res) => {
    try {
        const tenantLifecycleService = require('../services/tenantLifecycleService');
        const result = await tenantLifecycleService.deleteCompanyCascade(req.params.id, {
            req,
            confirmName: req.body?.confirmName,
        });
        res.json(result);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

exports.changeCompanyPlan = async (req, res) => {
    try {
        const { planId, reconcileModules } = req.body;
        if (!planId) return res.status(400).json({ message: 'planId required' });
        const tenantLifecycleService = require('../services/tenantLifecycleService');
        const result = await tenantLifecycleService.changeCompanyPlan(req.params.id, planId, {
            req,
            reconcileModules: reconcileModules !== false,
        });
        res.json(result);
    } catch (err) {
        res.status(err.statusCode || 500).json({ message: err.message });
    }
};

exports.runDunning = async (req, res) => {
    try {
        const dunningService = require('../services/dunningService');
        const result = await dunningService.runDunningSweep();
        res.json(result);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

/** Support: issue short-lived ERP token as company owner (audited). */
exports.impersonateCompany = async (req, res) => {
    try {
        const company = await Company.findById(req.params.id);
        if (!company) return res.status(404).json({ message: 'Company not found' });
        const owner = await User.findOne({
            companyId: company._id,
            companyRole: 'owner',
            role: 'user',
        });
        if (!owner) return res.status(404).json({ message: 'Owner user not found' });

        const jwt = require('jsonwebtoken');
        const token = jwt.sign(
            {
                id: owner._id,
                role: owner.role,
                companyId: company._id,
                impersonatedBy: req.user._id || req.user.id,
                support: true,
            },
            process.env.JWT_SECRET,
            { expiresIn: '30m' }
        );

        const auditService = require('../services/auditService');
        await auditService.log(req, 'impersonate', 'company', company._id, null, {
            ownerId: owner._id,
            reason: req.body?.reason || '',
        }, 'admin_impersonate');

        res.json({
            token,
            expiresIn: '30m',
            user: {
                id: owner._id,
                name: owner.name,
                email: owner.email,
                role: owner.role,
                companyRole: owner.companyRole,
                companyId: company._id,
                company: { name: company.name, status: company.status },
            },
            erpUrl: `${String(process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '')}/login`,
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.setupAdmin2fa = async (req, res) => {
    try {
        const totp = require('../utils/totp');
        const me = await User.findById(req.user._id || req.user.id).select('+totpSecret');
        if (!me || me.role !== 'super_admin') return res.status(403).json({ message: 'Super admin only' });
        const secret = totp.generateSecret();
        me.totpSecret = secret;
        me.totpEnabled = false;
        await me.save();
        res.json({
            secret,
            otpauthUrl: totp.otpauthUrl({ secret, email: me.email }),
            message: 'Scan with authenticator app, then POST /admin/security/2fa/enable with { token }',
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.enableAdmin2fa = async (req, res) => {
    try {
        const totp = require('../utils/totp');
        const me = await User.findById(req.user._id || req.user.id).select('+totpSecret');
        if (!me || me.role !== 'super_admin') return res.status(403).json({ message: 'Super admin only' });
        if (!me.totpSecret) return res.status(400).json({ message: 'Call setup first' });
        if (!totp.verifyTotp(me.totpSecret, req.body?.token)) {
            return res.status(400).json({ message: 'Invalid TOTP code' });
        }
        me.totpEnabled = true;
        await me.save();
        const auditService = require('../services/auditService');
        await auditService.log(req, 'enable_2fa', 'security', me._id, null, { totpEnabled: true }, 'admin_2fa');
        res.json({ ok: true, totpEnabled: true });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.disableAdmin2fa = async (req, res) => {
    try {
        const totp = require('../utils/totp');
        const me = await User.findById(req.user._id || req.user.id).select('+totpSecret');
        if (!me || me.role !== 'super_admin') return res.status(403).json({ message: 'Super admin only' });
        if (me.totpEnabled && !totp.verifyTotp(me.totpSecret, req.body?.token)) {
            return res.status(400).json({ message: 'Invalid TOTP code' });
        }
        me.totpEnabled = false;
        me.totpSecret = '';
        await me.save();
        res.json({ ok: true, totpEnabled: false });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};
