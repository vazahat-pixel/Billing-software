const authService = require('../services/auth.service');

exports.sendRegistrationOtp = async (req, res) => {
    try {
        const otpService = require('../services/otpService');
        const { email, username } = req.body || {};
        const result = await otpService.sendRegistrationOtp(email, { username });
        res.status(200).json(result);
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

exports.verifyRegistrationOtp = async (req, res) => {
    try {
        const otpService = require('../services/otpService');
        const { email, otp } = req.body || {};
        const result = await otpService.verifyRegistrationOtp(email, otp);
        res.status(200).json(result);
    } catch (err) {
        res.status(400).json({ success: false, message: err.message });
    }
};

exports.register = async (req, res) => {
    try {
        // Desktop offline clients must activate a Super-Admin provisioning pack — never self-create a company.
        if (String(process.env.DESKTOP_LOCAL || '').toLowerCase() === 'true') {
            return res.status(403).json({
                message: 'Desktop registration is disabled. Import a provisioning pack from your Super Admin.',
                code: 'DESKTOP_ACTIVATION_REQUIRED',
            });
        }
        const envFlag = String(process.env.ALLOW_PUBLIC_REGISTER || '').toLowerCase();
        // Allow public self-service unless explicitly set to 'false'
        if (envFlag === 'false') {
            return res.status(403).json({
                message: 'Public signup is disabled. Ask your platform administrator to create your company.',
                code: 'PUBLIC_REGISTER_DISABLED',
            });
        }
        const { name, email, password, companyName, mobile, username, verificationToken, planId, billingCycle } = req.body;
        if (!name || !email || !password || !companyName) {
            return res.status(400).json({ message: 'Name, email, password and company name are required' });
        }
        const result = await authService.register(name, email, password, companyName, {
            mobile: mobile || '',
            username: username || '',
            verificationToken: verificationToken || null,
            planId: planId || null,
            billingCycle: billingCycle || 'monthly',
        });
        res.status(201).json(result);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.login = async (req, res) => {
    try {
        const { email, password, totpCode } = req.body;
        if (!email || !password) {
            return res.status(400).json({ message: 'Email and password are required' });
        }
        const result = await authService.login(email, password, { ...req, body: { ...req.body, totpCode } });
        res.status(200).json(result);
    } catch (err) {
        if (err.requires2fa || err.code === 'TOTP_REQUIRED') {
            return res.status(401).json({ message: err.message, requires2fa: true, code: 'TOTP_REQUIRED' });
        }
        res.status(401).json({ message: err.message });
    }
};

exports.getMe = async (req, res) => {
    try {
        const User = require('../models/User');
        const Company = require('../models/Company');
        const CompanyModuleConfig = require('../models/CompanyModuleConfig');
        const CompanySettings = require('../models/CompanySettings');
        
        const user = req.user;
        let planFeatures = null;
        let companyInfo = null;
        let moduleConfig = null;
        let settings = null;

        let resolvedCompanyId = req.companyId || user.companyId;
        if (user.role === 'user' && user.companyId) {
            const home = await Company.findById(user.companyId).populate('planId');
            planFeatures = home?.planId?.features || null;
            const company = String(resolvedCompanyId) === String(user.companyId)
                ? home
                : await Company.findById(resolvedCompanyId);
            companyInfo = company ? {
                name: company.name,
                status: company.status,
                coCode: company.coCode || '',
                groupCode: company.groupCode || '',
            } : null;

            moduleConfig = await CompanyModuleConfig.findOne({ companyId: resolvedCompanyId });
            if (!moduleConfig && String(resolvedCompanyId) === String(user.companyId)) {
                moduleConfig = await CompanyModuleConfig.create({ companyId: user.companyId });
            }

            settings = await CompanySettings.findOne({ companyId: resolvedCompanyId });
            if (!settings && home && String(resolvedCompanyId) === String(user.companyId)) {
                settings = await CompanySettings.create({
                    companyId: user.companyId,
                    legalName: home.name
                });
            }
        } else if (user.role === 'super_admin') {
            const company = await Company.findOne().sort({ createdAt: 1 }).populate('planId');
            if (company) {
                resolvedCompanyId = company._id;
                planFeatures = company?.planId?.features || null;
                companyInfo = { name: company.name, status: company.status };
                moduleConfig = await CompanyModuleConfig.findOne({ companyId: company._id });
                settings = await CompanySettings.findOne({ companyId: company._id });
            }
        }

        res.status(200).json({
            user: {
                id: user._id,
                name: user.name,
                email: user.email,
                role: user.role,
                companyRole: user.companyRole || 'owner',
                companyId: resolvedCompanyId || req.companyId,
                mustChangePassword: !!user.mustChangePassword,
                plan: planFeatures,
                company: companyInfo,
                moduleConfig: moduleConfig,
                settings: settings
            }
        });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
};

exports.forgotPassword = async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) return res.status(400).json({ message: 'Email is required' });
        const result = await authService.forgotPassword(email);
        res.status(200).json(result);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.resetPassword = async (req, res) => {
    try {
        const { token, password } = req.body;
        if (!token || !password) return res.status(400).json({ message: 'Token and new password are required' });
        const result = await authService.resetPassword(token, password);
        res.status(200).json(result);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.refresh = async (req, res) => {
    try {
        const sessionService = require('../services/sessionService');
        const refreshToken = req.body.refreshToken || req.headers['x-refresh-token'];
        const result = await sessionService.refresh(refreshToken, req);
        res.status(200).json(result);
    } catch (err) {
        res.status(401).json({ message: err.message });
    }
};

exports.logout = async (req, res) => {
    try {
        const sessionService = require('../services/sessionService');
        const sessionId = req.body.sessionId || req.user?.sessionId;
        if (sessionId && req.user) {
            await sessionService.revokeSession(req.user._id, sessionId, 'logout');
            await sessionService.recordLogin(req.user, 'logout', req, { sessionId, success: true });
        }
        res.status(200).json({ message: 'Logged out' });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.logoutAll = async (req, res) => {
    try {
        const sessionService = require('../services/sessionService');
        const result = await sessionService.revokeAll(req.user._id, null, 'logout_all');
        await sessionService.recordLogin(req.user, 'logout_all', req, { success: true });
        res.status(200).json(result);
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

/** Invited users must set a new password before using the ERP. */
exports.changePassword = async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body || {};
        if (!newPassword) {
            return res.status(400).json({ message: 'New password is required' });
        }
        const User = require('../models/User');
        const securityConfigService = require('../services/securityConfigService');
        const user = await User.findById(req.user._id || req.user.id).select('+password');
        if (!user) return res.status(404).json({ message: 'User not found' });

        if (!user.mustChangePassword) {
            if (!currentPassword || !(await user.comparePassword(currentPassword))) {
                return res.status(400).json({ message: 'Current password is incorrect' });
            }
        }

        const check = securityConfigService.validatePassword(newPassword);
        if (!check.ok) {
            return res.status(400).json({ message: `Password policy: ${check.gaps.join(', ')}` });
        }

        user.password = newPassword;
        user.mustChangePassword = false;
        await user.save();
        res.status(200).json({ message: 'Password updated', mustChangePassword: false });
    } catch (err) {
        res.status(400).json({ message: err.message });
    }
};

exports.listCompanies = async (req, res) => {
    try {
        const companyGroupService = require('../services/companyGroupService');
        const data = await companyGroupService.listForUser(req.user);
        res.status(200).json({ success: true, data });
    } catch (err) {
        res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
};

exports.createCompany = async (req, res) => {
    try {
        const companyGroupService = require('../services/companyGroupService');
        const data = await companyGroupService.createSibling(req.user, req.body || {});
        res.status(201).json({ success: true, data });
    } catch (err) {
        res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
};

exports.switchCompany = async (req, res) => {
    try {
        const companyGroupService = require('../services/companyGroupService');
        const data = await companyGroupService.switchCompany(req.user, req.body?.companyId, req.sessionId);
        res.status(200).json({ success: true, data });
    } catch (err) {
        res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
};

exports.updateCompany = async (req, res) => {
    try {
        const companyGroupService = require('../services/companyGroupService');
        const targetId = req.params?.id || req.body?.companyId || req.body?.id || req.companyId;
        const data = await companyGroupService.updateCompany(req.user, targetId, req.body || {});
        res.status(200).json({ success: true, data });
    } catch (err) {
        res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
};

exports.deleteCompany = async (req, res) => {
    try {
        const companyGroupService = require('../services/companyGroupService');
        const targetId = req.params?.id || req.body?.companyId || req.body?.id;
        const data = await companyGroupService.deleteCompany(req.user, targetId);
        res.status(200).json({ success: true, data });
    } catch (err) {
        res.status(err.statusCode || 400).json({ success: false, message: err.message });
    }
};

