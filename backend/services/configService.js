const crypto = require('crypto');
const mongoose = require('mongoose');
const Company = require('../models/Company');
const CompanyModuleConfig = require('../models/CompanyModuleConfig');
const CompanySettings = require('../models/CompanySettings');
const FormConfig = require('../models/FormConfig');
const ColumnConfig = require('../models/ColumnConfig');
const BillConfig = require('../models/BillConfig');
const FeatureFlag = require('../models/FeatureFlag');
const PricingRuleConfig = require('../models/PricingRuleConfig');
const NotificationConfig = require('../models/NotificationConfig');
const ReportConfig = require('../models/ReportConfig');
const PermissionMatrix = require('../models/PermissionMatrix');
const ConfigChangeLog = require('../models/ConfigChangeLog');
const defaults = require('../config/defaultConfigs');

const mapToObject = (mapVal) => {
  if (!mapVal) return {};
  if (mapVal instanceof Map) return Object.fromEntries(mapVal);
  if (typeof mapVal === 'object') return mapVal;
  return {};
};

const computeBundleHash = (payload) =>
  crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').substring(0, 16);

/** Active + not soft-deleted — treat missing deletedAt as live (legacy docs). */
const liveCompanySettingsFilter = (companyId) => ({
  companyId,
  isActive: true,
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
});

const logConfigChange = async ({
  companyId, configType, configKey, configId, version, action, actorId, before, after, req
}) => {
  try {
    let safeActor = null;
    if (actorId && mongoose.Types.ObjectId.isValid(String(actorId))) {
      safeActor = actorId;
    }
    await ConfigChangeLog.create({
      companyId,
      configType,
      configKey,
      configId,
      version,
      action,
      actorId: safeActor,
      before,
      after,
      ip: req?.ip,
      userAgent: req?.get?.('user-agent')
    });
  } catch (err) {
    // Never block config save because of audit-log failure
    console.warn('[config] change log failed:', err.message);
  }
};

const bumpMeta = (doc, actorId) => {
  const nextVersion = (doc?.version || 0) + 1;
  let updatedBy = null;
  if (actorId && mongoose.Types.ObjectId.isValid(String(actorId))) {
    updatedBy = actorId;
  }
  return {
    version: nextVersion,
    publishedAt: new Date(),
    updatedBy,
    isActive: true,
    deletedAt: null,
    configHash: ''
  };
};

/** Seed all dynamic config documents for a new company. */
exports.seedCompanyDefaults = async (companyId, actorId = null, req = null, options = {}) => {
  const companyObjectId = companyId;

  // Start from full defaults, then clip to what the Plan actually sells.
  // masters + utilities always stay on (product shell — not plan-gated).
  let modules = { ...defaults.DEFAULT_MODULES };
  if (options.planId) {
    try {
      const Plan = require('../models/Plan');
      const plan = await Plan.findById(options.planId).lean();
      const planMods = plan?.features?.modules;
      if (planMods && typeof planMods === 'object') {
        for (const key of Object.keys(modules)) {
          if (key === 'masters' || key === 'utilities') continue;
          if (Object.prototype.hasOwnProperty.call(planMods, key)) {
            modules[key] = planMods[key] === true;
          }
        }
      }
    } catch (planErr) {
      console.error('seedCompanyDefaults: could not apply plan modules', planErr.message);
    }
  }

  const moduleConfig = await CompanyModuleConfig.findOneAndUpdate(
    { companyId: companyObjectId },
    {
      companyId: companyObjectId,
      modules,
      subMenus: defaults.DEFAULT_SUB_MENUS,
      fields: defaults.DEFAULT_MODULE_FIELDS,
      version: 1,
      publishedAt: new Date(),
      isActive: true,
      createdBy: actorId,
      updatedBy: actorId
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  const settings = await CompanySettings.findOneAndUpdate(
    { companyId: companyObjectId },
    {
      $set: {
        companyId: companyObjectId,
        version: 1,
        publishedAt: new Date(),
        isActive: true,
      },
      $setOnInsert: {
        legalName: '',
        shortName: '',
        gstin: '',
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );

  for (const form of defaults.DEFAULT_FORM_CONFIGS) {
    await FormConfig.findOneAndUpdate(
      { companyId: companyObjectId, formKey: form.formKey },
      { companyId: companyObjectId, ...form, version: 1, publishedAt: new Date(), isActive: true },
      { upsert: true, new: true }
    );
  }

  for (const bill of defaults.DEFAULT_BILL_CONFIGS) {
    await BillConfig.findOneAndUpdate(
      { companyId: companyObjectId, billType: bill.billType },
      { companyId: companyObjectId, ...bill, version: 1, publishedAt: new Date(), isActive: true },
      { upsert: true, new: true }
    );
  }

  for (const col of defaults.DEFAULT_COLUMN_CONFIGS) {
    await ColumnConfig.findOneAndUpdate(
      { companyId: companyObjectId, tableKey: col.tableKey },
      { companyId: companyObjectId, ...col, version: 1, publishedAt: new Date(), isActive: true },
      { upsert: true, new: true }
    );
  }

  for (const flag of defaults.DEFAULT_FEATURE_FLAGS) {
    await FeatureFlag.findOneAndUpdate(
      { companyId: companyObjectId, flagKey: flag.flagKey },
      { companyId: companyObjectId, ...flag, version: 1, publishedAt: new Date(), isActive: true },
      { upsert: true, new: true }
    );
  }

  for (const rule of defaults.DEFAULT_NOTIFICATION_RULES) {
    await NotificationConfig.findOneAndUpdate(
      { companyId: companyObjectId, ruleKey: rule.ruleKey },
      { companyId: companyObjectId, ...rule, version: 1, publishedAt: new Date(), isActive: true },
      { upsert: true, new: true }
    );
  }

  for (const report of defaults.DEFAULT_REPORT_CONFIGS) {
    await ReportConfig.findOneAndUpdate(
      { companyId: companyObjectId, reportKey: report.reportKey },
      { companyId: companyObjectId, ...report, version: 1, publishedAt: new Date(), isActive: true },
      { upsert: true, new: true }
    );
  }

  await PermissionMatrix.findOneAndUpdate(
    { companyId: companyObjectId },
    {
      companyId: companyObjectId,
      roles: defaults.DEFAULT_PERMISSION_MATRIX.roles,
      sections: defaults.DEFAULT_PERMISSION_MATRIX.sections,
      version: 1,
      publishedAt: new Date(),
      isActive: true
    },
    { upsert: true, new: true }
  );

  await logConfigChange({
    companyId: companyObjectId,
    configType: 'module',
    configKey: 'bundle',
    configId: moduleConfig._id,
    version: 1,
    action: 'seed',
    actorId,
    before: null,
    after: { seeded: true },
    req
  });

  return { moduleConfig, settings };
};

/** Merge all active config into one bundle for the user panel (Phase 3). */
exports.getActiveConfigBundle = async (companyId) => {
  const company = await Company.findById(companyId).select('name status isActive planId').lean();

  const [
    moduleConfig,
    companySettings,
    forms,
    columns,
    bills,
    featureFlags,
    pricingRules,
    notifications,
    reports,
    permissions
  ] = await Promise.all([
    CompanyModuleConfig.findOne({ companyId, isActive: true, deletedAt: null }).lean(),
    CompanySettings.findOne(liveCompanySettingsFilter(companyId)).lean(),
    FormConfig.find({ companyId, isActive: true, deletedAt: null }).lean(),
    ColumnConfig.find({ companyId, isActive: true, deletedAt: null }).lean(),
    BillConfig.find({ companyId, isActive: true, deletedAt: null }).lean(),
    FeatureFlag.find({ companyId, isActive: true, deletedAt: null }).lean(),
    PricingRuleConfig.find({ companyId, isActive: true, deletedAt: null }).sort({ priority: 1 }).lean(),
    NotificationConfig.find({ companyId, isActive: true, deletedAt: null }).lean(),
    ReportConfig.find({ companyId, isActive: true, deletedAt: null }).lean(),
    PermissionMatrix.findOne({ companyId, isActive: true, deletedAt: null }).lean()
  ]);

  if (!moduleConfig) {
    await exports.seedCompanyDefaults(companyId);
    return exports.getActiveConfigBundle(companyId);
  }

  const modules = mapToObject(moduleConfig.modules);
  const subMenus = mapToObject(moduleConfig.subMenus);
  const fields = mapToObject(moduleConfig.fields);

  const formsMap = {};
  forms.forEach((f) => { formsMap[f.formKey] = f; });

  const columnsMap = {};
  columns.forEach((c) => { columnsMap[c.tableKey] = c; });

  const billsMap = {};
  defaults.DEFAULT_BILL_CONFIGS.forEach((def) => {
    billsMap[def.billType] = { ...def };
  });
  bills.forEach((b) => { billsMap[b.billType] = b; });

  const flagsMap = {};
  featureFlags.forEach((f) => { flagsMap[f.flagKey] = f.enabled; });

  const versions = [
    moduleConfig.version,
    companySettings?.version,
    ...forms.map(f => f.version),
    ...columns.map(c => c.version),
    ...bills.map(b => b.version),
    permissions?.version
  ].filter(Boolean);

  const bundleVersion = Math.max(...versions, 1);

  const payload = {
    companyId: String(companyId),
    bundleVersion,
    publishedAt: new Date().toISOString(),
    company: {
      name: company?.name,
      status: company?.status,
      isActive: company?.isActive !== false,
      isLocked: company?.status === 'suspended' || companySettings?.isLocked === true
    },
    modules,
    subMenus,
    fields,
    forms: formsMap,
    columns: columnsMap,
    bills: billsMap,
    featureFlags: flagsMap,
    pricingRules,
    notifications,
    reports,
    permissions: permissions ? {
      roles: mapToObject(permissions.roles),
      sections: mapToObject(permissions.sections),
      version: permissions.version
    } : defaults.DEFAULT_PERMISSION_MATRIX,
    companySettings: companySettings || {}
  };

  payload.configHash = computeBundleHash(payload);
  return payload;
};

const plainMap = (v) => {
  if (!v) return {};
  if (v instanceof Map) return Object.fromEntries(v);
  if (typeof v.toObject === 'function' && !Array.isArray(v)) {
    const o = v.toObject();
    return o instanceof Map ? Object.fromEntries(o) : o;
  }
  return typeof v === 'object' ? v : {};
};

/** The switches an administrator turned off in this save: { modules: {k: true}, subMenus: {m: {label: true}}, fields: {...} }. */
const adminLockFrom = (body) => {
  const lock = { modules: {}, subMenus: {}, fields: {} };
  for (const [k, on] of Object.entries(plainMap(body?.modules))) if (on === false) lock.modules[k] = true;
  for (const group of ['subMenus', 'fields']) {
    for (const [mod, items] of Object.entries(plainMap(body?.[group]))) {
      for (const [k, on] of Object.entries(plainMap(items))) {
        if (on === false) (lock[group][mod] = lock[group][mod] || {})[k] = true;
      }
    }
  }
  return lock;
};

/** A company's own save keeps every switch the administrator turned off. */
const applyAdminLock = (body, lock) => {
  if (!lock) return body;
  const out = { ...body };
  const mods = { ...plainMap(body?.modules) };
  for (const k of Object.keys(plainMap(lock.modules))) mods[k] = false;
  out.modules = mods;
  for (const group of ['subMenus', 'fields']) {
    const cur = {};
    for (const [mod, items] of Object.entries(plainMap(body?.[group]))) cur[mod] = { ...plainMap(items) };
    for (const [mod, items] of Object.entries(plainMap(lock[group]))) {
      cur[mod] = cur[mod] || {};
      for (const k of Object.keys(plainMap(items))) cur[mod][k] = false;
    }
    out[group] = cur;
  }
  return out;
};

/**
 * opts.byAdmin — the platform administrator's Module Control: what it switches off is remembered
 * (adminLock) so the company's own Settings screen cannot switch it back on.
 */
exports.saveModuleConfig = async (companyId, rawBody, actorId, req, opts = {}) => {
  const existing = await CompanyModuleConfig.findOne({ companyId });
  const { adminLock: _ignoredLock, ...cleanBody } = rawBody || {};
  const body = opts.byAdmin
    ? { ...cleanBody, adminLock: adminLockFrom(cleanBody) }
    : applyAdminLock(cleanBody, existing?.adminLock);
  const meta = bumpMeta(existing, actorId);
  const updated = await CompanyModuleConfig.findOneAndUpdate(
    { companyId },
    {
      ...body,
      companyId,
      ...meta,
      configHash: computeBundleHash(body)
    },
    { upsert: true, new: true }
  );

  await logConfigChange({
    companyId,
    configType: 'module',
    configKey: 'module',
    configId: updated._id,
    version: updated.version,
    action: existing ? 'update' : 'create',
    actorId,
    before: existing?.toObject?.() || null,
    after: updated.toObject(),
    req
  });

  await exports.copyModuleSwitchesToYearCompanies(companyId, body, opts);

  return updated;
};

/**
 * The year companies of a main company use the same modules: what the admin switches on/off on the
 * main company is written to each of them too (on the web and, through the mirror, on the desktop).
 */
exports.copyModuleSwitchesToYearCompanies = async (companyId, body, opts = {}) => {
  const set = {};
  for (const key of opts.byAdmin ? ['modules', 'subMenus', 'fields', 'adminLock'] : ['modules', 'subMenus', 'fields']) {
    if (body && body[key] !== undefined && body[key] !== null) set[key] = body[key];
  }
  if (!Object.keys(set).length) return 0;
  const children = await Company.find({ masterCompanyId: companyId, _id: { $ne: companyId } }).select('_id').lean();
  for (const child of children) {
    await CompanyModuleConfig.findOneAndUpdate(
      { companyId: child._id },
      { $set: { ...set, companyId: child._id, isActive: true, deletedAt: null, publishedAt: new Date(), configHash: computeBundleHash(set) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  }
  return children.length;
};

exports.getCompanySettings = async (companyId) => {
  let settings = await CompanySettings.findOne(liveCompanySettingsFilter(companyId)).lean();
  if (!settings) {
    settings = await CompanySettings.findOneAndUpdate(
      { companyId },
      { companyId, version: 1, publishedAt: new Date(), isActive: true, deletedAt: null },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
  }
  return settings;
};

exports.saveCompanySettings = async (companyId, body, actorId, req) => {
  const existing = await CompanySettings.findOne({ companyId });
  const meta = bumpMeta(existing, actorId);
  const {
    legalName, shortName, gstin, pan, tan, phone, email, website,
    address, city, state, pincode, stateCode, financialYear, gstScheme, currency,
    dateFormat, tdsEnabled, tcsEnabled, eway, eInvoice, businessType,
    invoicePrefix, purchasePrefix, challanPrefix, receiptPrefix, paymentPrefix,
    autoVoucherNo, notifyExpiry, notifyLowStock, notifyOverdue,
    showLogo, printWatermark, primaryColor, logoUrl, offlineModeEnabled,
    bankName, accountName, accountNo, ifsc, bankBranch, upiId, invoiceTerms,
    invoiceTemplateId, autoFestiveTheme, showFestivalGreeting,
    customField1Label, customField2Label, customField3Label,
    uiThemeId, caDesk,
  } = body || {};

  const patch = {
    legalName, shortName, gstin, pan, tan, phone, email, website,
    address, city, state, pincode, stateCode, financialYear, gstScheme, currency,
    dateFormat, tdsEnabled, tcsEnabled, eway, eInvoice, businessType,
    invoicePrefix, purchasePrefix, challanPrefix, receiptPrefix, paymentPrefix,
    autoVoucherNo, notifyExpiry, notifyLowStock, notifyOverdue,
    showLogo, printWatermark, primaryColor, logoUrl, offlineModeEnabled,
    bankName, accountName, accountNo, ifsc, bankBranch, upiId, invoiceTerms,
    invoiceTemplateId, autoFestiveTheme, showFestivalGreeting,
    customField1Label, customField2Label, customField3Label,
    uiThemeId,
    caDesk: caDesk && typeof caDesk === 'object' ? caDesk : undefined,
  };
  Object.keys(patch).forEach((k) => {
    if (patch[k] === undefined) delete patch[k];
  });

  // GSTIN first 2 digits = state code when not provided
  if (patch.gstin && !patch.stateCode) {
    const g = String(patch.gstin).replace(/\s/g, '').toUpperCase();
    if (g.length >= 2 && /^\d{2}/.test(g)) patch.stateCode = g.slice(0, 2);
  }

  const updated = await CompanySettings.findOneAndUpdate(
    { companyId },
    { ...patch, companyId, ...meta, configHash: computeBundleHash(patch) },
    { upsert: true, new: true, runValidators: true }
  );

  // Settings and Change Year (F2) are the same working year: keep the company's dates with it.
  const fy = /^(\d{4})/.exec(String(patch.financialYear || ''));
  if (fy && patch.financialYear !== existing?.financialYear) {
    const y = Number(fy[1]);
    await Company.updateOne({ _id: companyId }, { $set: { fyFrom: `${y}-04-01`, fyTo: `${y + 1}-03-31` } });
  }

  await logConfigChange({
    companyId,
    configType: 'settings',
    configKey: 'company',
    configId: updated._id,
    version: updated.version,
    action: existing ? 'update' : 'create',
    actorId,
    before: existing?.toObject?.() || null,
    after: updated.toObject(),
    req
  });

  return updated;
};

exports.getBillConfigForCompany = async (companyId, billType) => {
  const bill = await BillConfig.findOne({ companyId, billType, isActive: true, deletedAt: null }).lean();
  if (bill) return bill;
  const fallback = defaults.DEFAULT_BILL_CONFIGS.find((b) => b.billType === billType);
  return fallback || null;
};

exports.listBillConfigsForCompany = async (companyId) => {
  const stored = await BillConfig.find({ companyId, isActive: true, deletedAt: null }).lean();
  const byType = {};
  stored.forEach((b) => { byType[b.billType] = b; });
  return defaults.DEFAULT_BILL_CONFIGS.map((def) => byType[def.billType] || def);
};

exports.saveBillConfig = async (companyId, billType, body, actorId, req) => {
  const existing = await BillConfig.findOne({ companyId, billType });
  const meta = bumpMeta(existing, actorId);
  const updated = await BillConfig.findOneAndUpdate(
    { companyId, billType },
    { ...body, companyId, billType, ...meta, configHash: computeBundleHash(body) },
    { upsert: true, new: true }
  );

  await logConfigChange({
    companyId,
    configType: 'bill',
    configKey: billType,
    configId: updated._id,
    version: updated.version,
    action: existing ? 'update' : 'create',
    actorId,
    before: existing?.toObject?.() || null,
    after: updated.toObject(),
    req
  });

  return updated;
};

exports.getModuleConfigForCompany = async (companyId) => {
  const doc = await CompanyModuleConfig.findOne({ companyId, isActive: true, deletedAt: null }).lean();
  if (!doc) {
    return {
      modules: { ...defaults.DEFAULT_MODULES },
      subMenus: { ...defaults.DEFAULT_SUB_MENUS },
      fields: { ...defaults.DEFAULT_MODULE_FIELDS },
    };
  }
  return {
    modules: mapToObject(doc.modules) || defaults.DEFAULT_MODULES,
    subMenus: mapToObject(doc.subMenus) || defaults.DEFAULT_SUB_MENUS,
    fields: mapToObject(doc.fields) || defaults.DEFAULT_MODULE_FIELDS,
    adminLock: doc.adminLock || null,
  };
};

exports.listColumnConfigsForCompany = async (companyId) => {
  const stored = await ColumnConfig.find({ companyId, isActive: true, deletedAt: null }).lean();
  const byKey = {};
  stored.forEach((c) => { byKey[c.tableKey] = c; });
  return defaults.DEFAULT_COLUMN_CONFIGS.map((def) => byKey[def.tableKey] || def);
};

exports.listFeatureFlagsForCompany = async (companyId) => {
  const stored = await FeatureFlag.find({ companyId, isActive: true, deletedAt: null }).lean();
  const byKey = {};
  stored.forEach((f) => { byKey[f.flagKey] = f; });
  return defaults.DEFAULT_FEATURE_FLAGS.map((def) => {
    const hit = byKey[def.flagKey];
    return hit ? { ...def, ...hit, enabled: hit.enabled !== false } : def;
  });
};

exports.saveFeatureFlagForCompany = async (companyId, flagKey, body, actorId) => {
  const existing = await FeatureFlag.findOne({ companyId, flagKey });
  const meta = bumpMeta(existing, actorId);
  return FeatureFlag.findOneAndUpdate(
    { companyId, flagKey },
    { ...body, flagKey, companyId, ...meta },
    { upsert: true, new: true }
  );
};

exports.saveFormConfig = async (companyId, formKey, body, actorId, req) => {
  const existing = await FormConfig.findOne({ companyId, formKey });
  const meta = bumpMeta(existing, actorId);
  const updated = await FormConfig.findOneAndUpdate(
    { companyId, formKey },
    { ...body, companyId, formKey, ...meta, configHash: computeBundleHash(body) },
    { upsert: true, new: true }
  );

  await logConfigChange({
    companyId,
    configType: 'form',
    configKey: formKey,
    configId: updated._id,
    version: updated.version,
    action: existing ? 'update' : 'create',
    actorId,
    before: existing?.toObject?.() || null,
    after: updated.toObject(),
    req
  });

  return updated;
};

exports.saveColumnConfig = async (companyId, tableKey, body, actorId, req) => {
  const existing = await ColumnConfig.findOne({ companyId, tableKey });
  const meta = bumpMeta(existing, actorId);
  const updated = await ColumnConfig.findOneAndUpdate(
    { companyId, tableKey },
    { ...body, companyId, tableKey, ...meta, configHash: computeBundleHash(body) },
    { upsert: true, new: true }
  );

  await logConfigChange({
    companyId,
    configType: 'column',
    configKey: tableKey,
    configId: updated._id,
    version: updated.version,
    action: existing ? 'update' : 'create',
    actorId,
    before: existing?.toObject?.() || null,
    after: updated.toObject(),
    req
  });

  return updated;
};

exports.getConfigChangeLogs = async (companyId, limit = 50) =>
  ConfigChangeLog.find({ companyId }).sort({ createdAt: -1 }).limit(limit).populate('actorId', 'name email');

exports.getFormConfigForCompany = async (companyId, formKey) => {
  const doc = await FormConfig.findOne({ companyId, formKey, isActive: true, deletedAt: null }).lean();
  if (doc) return doc;
  return defaults.DEFAULT_FORM_CONFIGS.find((f) => f.formKey === formKey) || null;
};

exports.listFormConfigsForCompany = async (companyId) => {
  const stored = await FormConfig.find({ companyId, isActive: true, deletedAt: null }).lean();
  const byKey = {};
  stored.forEach((f) => { byKey[f.formKey] = f; });
  return defaults.DEFAULT_FORM_CONFIGS.map((def) => byKey[def.formKey] || def);
};

exports.listReportConfigsForCompany = async (companyId) => {
  const stored = await ReportConfig.find({ companyId, deletedAt: null }).lean();
  const byKey = {};
  stored.forEach((r) => { byKey[r.reportKey] = r; });
  return defaults.DEFAULT_REPORT_CONFIGS.map((def) => byKey[def.reportKey] || def);
};

exports.saveReportConfigForCompany = async (companyId, reportKey, body, actorId) => {
  const existing = await ReportConfig.findOne({ companyId, reportKey });
  const meta = bumpMeta(existing, actorId);
  return ReportConfig.findOneAndUpdate(
    { companyId, reportKey },
    { ...body, reportKey, companyId, ...meta },
    { upsert: true, new: true }
  );
};

exports.listNotificationRulesForCompany = async (companyId) => {
  const stored = await NotificationConfig.find({ companyId, deletedAt: null }).lean();
  const byKey = {};
  stored.forEach((r) => { byKey[r.ruleKey] = r; });
  return defaults.DEFAULT_NOTIFICATION_RULES.map((def) => byKey[def.ruleKey] || def);
};

exports.saveNotificationRuleForCompany = async (companyId, ruleKey, body, actorId) => {
  const existing = await NotificationConfig.findOne({ companyId, ruleKey });
  const meta = bumpMeta(existing, actorId);
  return NotificationConfig.findOneAndUpdate(
    { companyId, ruleKey },
    { ...body, ruleKey, companyId, ...meta },
    { upsert: true, new: true }
  );
};

exports.getPermissionMatrixForCompany = async (companyId) => {
  const doc = await PermissionMatrix.findOne({ companyId, isActive: true, deletedAt: null }).lean();
  if (doc) {
    return { roles: mapToObject(doc.roles), sections: mapToObject(doc.sections) };
  }
  return defaults.DEFAULT_PERMISSION_MATRIX;
};

exports.savePermissionMatrixForCompany = async (companyId, body, actorId, req) => {
  const existing = await PermissionMatrix.findOne({ companyId });
  const meta = bumpMeta(existing, actorId);
  const updated = await PermissionMatrix.findOneAndUpdate(
    { companyId },
    { roles: body.roles, sections: body.sections, companyId, ...meta },
    { upsert: true, new: true }
  );
  await logConfigChange({
    companyId,
    configType: 'permission',
    configKey: 'matrix',
    configId: updated._id,
    version: updated.version,
    action: existing ? 'update' : 'create',
    actorId,
    before: existing?.toObject?.() || null,
    after: updated.toObject(),
    req
  });
  return updated;
};

module.exports.mapToObject = mapToObject;
