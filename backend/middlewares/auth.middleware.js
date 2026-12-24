const jwt = require('jsonwebtoken');
const User = require('../models/User');
const AppError = require('../utils/AppError');
const ErrorCodes = require('../constants/errorCodes');
const logger = require('../utils/logger');

const authMiddleware = async (req, res, next) => {
  try {
    // Safety: public auth endpoints must never require a bearer token
    // (unmatched /auth/* methods used to fall through into this middleware).
    const path = (req.path || '').replace(/\/+$/, '') || '/';
    const publicAuth = [
      '/auth/login',
      '/auth/register',
      '/auth/send-registration-otp',
      '/auth/verify-registration-otp',
      '/auth/forgot-password',
      '/auth/reset-password',
      '/auth/refresh',
    ];
    if (publicAuth.includes(path) || publicAuth.some((p) => path.endsWith(p))) {
      return next();
    }

    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
      return next(AppError.unauthorized('No token, authorization denied'));
    }

    if (!process.env.JWT_SECRET) {
      logger.error('JWT_SECRET is not configured');
      return next(AppError.unauthorized('Auth misconfigured'));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // The office desktop's sync login may only sync — it cannot be used to open bills or settings.
    if (decoded.scp === 'sync' && !/^\/api\/sync(\/|$|\?)/.test(String(req.originalUrl || ''))) {
      return next(AppError.forbidden('This login can only be used for desktop sync.'));
    }
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return next(AppError.unauthorized('User not found'));
    }

    if (!user.isActive) {
      return next(AppError.forbidden('Account deactivated. Contact your administrator.'));
    }

    // Stage 7.2 — revoke check for session-bound tokens (legacy tokens without sid still work)
    if (decoded.sid) {
      const sessionService = require('../services/sessionService');
      const valid = await sessionService.isSessionValid(decoded.sid);
      if (!valid) {
        return next(AppError.unauthorized('Session revoked or expired'));
      }
      req.sessionId = decoded.sid;
      user.sessionId = decoded.sid;
      sessionService.touch(decoded.sid).catch(() => {});
    }

    req.user = user;
    req.branchId = req.headers['x-branch-id'] || null;
    if (user.role !== 'super_admin' && user.companyId) {
      const companyGroupService = require('../services/companyGroupService');
      const scope = await companyGroupService.resolveAccess(user, decoded.companyId);
      req.companyId = scope.companyId;
      req.masterCompanyId = scope.masterCompanyId;
    } else {
      req.companyId = user.companyId;
      req.masterCompanyId = user.companyId || null;
    }

    // Super admin without a company of their own selects a tenant with
    // X-Company-Id. Reads may fall back to the oldest company for convenience;
    // writes must not — an unheadered mutation would silently land in whichever
    // tenant happens to be oldest, which is how one customer's data ends up in
    // another customer's books.
    if (!req.companyId && user.role === 'super_admin') {
      const headerCompany = req.headers['x-company-id'];
      if (headerCompany) {
        req.companyId = headerCompany;
        req.superAdminTenant = true;
      } else {
        const isRead = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
        const isAdminSurface = /\/admin(\/|$)/.test(req.originalUrl || req.path || '');

        if (!isRead && !isAdminSurface) {
          logger.warn('Super-admin write without X-Company-Id refused', {
            method: req.method,
            path: req.originalUrl,
            requestId: req.requestId,
          });
          return next(
            AppError.badRequest(
              'Select a company first: this request needs an X-Company-Id header.'
            )
          );
        }

        const Company = require('../models/Company');
        let fallback = await Company.findOne({ name: /Surat Demo/i });
        if (!fallback) fallback = await Company.findOne().sort({ createdAt: -1 });
        if (!fallback) fallback = await Company.findOne().sort({ createdAt: 1 });
        if (fallback) {
          req.companyId = fallback._id;
          req.masterCompanyId = fallback.masterCompanyId || fallback._id;
          req.superAdminTenant = true;
          req.superAdminFallback = true;
          logger.warn('Super-admin read using fallback oldest company — send X-Company-Id header', {
            companyId: fallback._id.toString(),
            path: req.originalUrl,
            requestId: req.requestId,
          });
        }
      }
    }

    if (req.companyId) {
      const Company = require('../models/Company');
      const company = await Company.findById(req.companyId);
      if (company) {
        req.planId = company.planId;
        req.companyStatus = company.status;
        const onAdminSurface = /\/admin(\/|$)/.test(req.originalUrl || req.path || '');
        const platformAdmin = user.role === 'super_admin' && (req.superAdminFallback || onAdminSurface);
        if (!platformAdmin) {
          if (company.status === 'suspended' || company.isActive === false) {
            return next(AppError.companyLocked('Your company account is locked or inactive. Please contact support.', company._id));
          }
          if (company.status === 'expired') {
            return next(AppError.forbidden('Your company account is locked or inactive. Please contact support.'));
          }
          if (company.masterCompanyId) {
            const master = await Company.findById(company.masterCompanyId).select('status isActive').lean();
            if (master && (master.status === 'suspended' || master.isActive === false)) {
              return next(AppError.companyLocked('The parent main company account has been suspended by administrator. Access to all sub-companies is locked.', master._id));
            }
            if (master && master.status === 'expired') {
              return next(AppError.forbidden('The parent main company account has been suspended by administrator. Access to all sub-companies is locked.'));
            }
          }
        }
      }
    }

    return next();
  } catch (err) {
    if (err.name === 'AppError') return next(err);
    return next(new AppError('Token is not valid', { statusCode: 401, errorCode: ErrorCodes.AUTH_INVALID }));
  }
};

module.exports = authMiddleware;
