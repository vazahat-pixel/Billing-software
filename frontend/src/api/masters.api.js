import { get, post, put, del, unwrap, asArray } from './http';

export const booksApi = {
  list: () => unwrap(get('/books')).then((d) => asArray(d, ['books'])),
  byModule: (moduleName) => unwrap(get(`/books/module/${moduleName}`)).then((d) => asArray(d, ['books'])),
  create: (body) => unwrap(post('/books', body)),
  update: (id, body) => unwrap(put(`/books/${id}`, body)),
  remove: (id) => unwrap(del(`/books/${id}`)),
};

export const configApi = {
  active: (config) => unwrap(get('/config/active', undefined, config)),
  version: (config) => unwrap(get('/config/version', undefined, config)),
  entitlements: (config) => unwrap(get('/config/entitlements', undefined, config)),
  listBills: () => unwrap(get('/config/bills')).then((d) => asArray(d)),
  billConfig: (billType) => unwrap(get(`/config/bills/${billType}`)),
  saveBillConfig: (billType, body) => unwrap(put(`/config/bills/${billType}`, body)),
  getSettings: () => unwrap(get('/config/settings')),
  saveSettings: async (body) => {
    const env = await put('/config/settings', body);
    return { settings: env.data, bundle: env.raw?.bundle || null };
  },
  getModules: () => unwrap(get('/config/modules')),
  saveModules: (body) => unwrap(put('/config/modules', body)),
  listColumns: () => unwrap(get('/config/columns')).then((d) => asArray(d)),
  saveColumns: (tableKey, body) => unwrap(put(`/config/columns/${tableKey}`, body)),
  listFeatures: () => unwrap(get('/config/features')).then((d) => asArray(d)),
  saveFeature: (flagKey, body) => unwrap(put(`/config/features/${flagKey}`, body)),
  listForms: () => unwrap(get('/config/forms')).then((d) => asArray(d)),
  formConfig: (formKey) => unwrap(get(`/config/forms/${encodeURIComponent(formKey)}`)),
  saveFormConfig: (formKey, body) => unwrap(put(`/config/forms/${encodeURIComponent(formKey)}`, body)),
  listReports: () => unwrap(get('/config/reports')).then((d) => asArray(d)),
  saveReport: (reportKey, body) => unwrap(put(`/config/reports/${reportKey}`, body)),
  listNotifications: () => unwrap(get('/config/notifications')).then((d) => asArray(d)),
  saveNotification: (ruleKey, body) => unwrap(put(`/config/notifications/${ruleKey}`, body)),
  getPermissions: () => unwrap(get('/config/permissions')),
  savePermissions: (body) => unwrap(put('/config/permissions', body)),
  listBillNumbers: () => unwrap(get('/config/bill-numbers')).then((d) => asArray(d)),
  peekBillNumber: (moduleName) => unwrap(get(`/config/bill-numbers/${moduleName}`)),
  setBillNumber: (moduleName, next) => unwrap(put(`/config/bill-numbers/${moduleName}`, { next })),
  resetBillNumbers: (moduleName) => unwrap(post('/config/bill-numbers/reset', moduleName ? { module: moduleName } : {})),
};

export const usersApi = {
  list: () => unwrap(get('/users')).then((d) => asArray(d, ['users'])),
  create: (body) => unwrap(post('/users', body)),
  update: (id, body) => unwrap(put(`/users/${id}`, body)),
  remove: (id) => unwrap(del(`/users/${id}`)),
};

export const visitsApi = {
  list: () => unwrap(get('/visits')).then((d) => asArray(d, ['visits'])),
  get: (id) => unwrap(get(`/visits/${id}`)),
  create: (body) => unwrap(post('/visits', body)),
};

export const ordersApi = {
  list: (params) => unwrap(get('/orders', params)).then((d) => asArray(d, ['orders'])),
  create: (body) => unwrap(post('/orders', body)),
  update: (id, body) => unwrap(put(`/orders/${id}`, body)),
  remove: (id) => unwrap(del(`/orders/${id}`)),
  updateStatus: (id, status) => unwrap(put(`/orders/${id}/status`, { status })),
};

export const returnsApi = {
  list: (params) => unwrap(get('/returns', params)).then((d) => asArray(d, ['returns'])),
  originalBills: (params) => unwrap(get('/returns/bills', params)).then((d) => asArray(d)),
  create: (body) => unwrap(post('/returns', body)),
};

export const notesApi = {
  list: (params) => unwrap(get('/notes', params)).then((d) => asArray(d, ['notes'])),
  getById: (id) => unwrap(get(`/notes/${id}`)),
  create: (body) => unwrap(post('/notes', body)),
  /** Edit re-posts atomically on the backend (reverse + repost), keeping the note number. */
  update: (id, body) => unwrap(put(`/notes/${id}`, body)),
  /** Delete is a reversal — financial history is retained, never hard-deleted. */
  reverse: (id, body = {}) => unwrap(post(`/notes/${id}/reverse`, body)),
};

export const subMastersApi = {
  list: (params) => unwrap(get('/submasters', params)).then((d) => asArray(d, ['submasters'])),
  create: (body) => unwrap(post('/submasters', body)),
  update: (id, body) => unwrap(put(`/submasters/${id}`, body)),
  remove: (id) => unwrap(del(`/submasters/${id}`)),
};

export const warehousesApi = {
  list: (params) => unwrap(get('/warehouses', params)).then((d) => asArray(d, ['warehouses'])),
  create: (body) => unwrap(post('/warehouses', body)),
  update: (id, body) => unwrap(put(`/warehouses/${id}`, body)),
  remove: (id) => unwrap(del(`/warehouses/${id}`)),
};

export const masterDataApi = {
  mergeParties: (body) => unwrap(post('/masters/merge/parties', body)),
  mergeItems: (body) => unwrap(post('/masters/merge/items', body)),
  importRows: (body) => unwrap(post('/masters/import', body)),
  suggestMappings: (body) => unwrap(post('/masters/import/suggest-mappings', body)),
  previewImport: (body) => unwrap(post('/masters/import/preview', body)),
  // old bills create real invoices one by one: allow a batch up to 3 minutes
  executeImport: (body) => unwrap(post('/masters/import/execute', body, { timeout: 180000 })),
  exportRows: (entity) => unwrap(get('/masters/export', { entity })),
  listFinancialYears: () => unwrap(get('/masters/financial-years')).then((d) => asArray(d)),
  createFinancialYear: (body) => unwrap(post('/masters/financial-years', body)),
  activateFinancialYear: (id) => unwrap(put(`/masters/financial-years/${id}/activate`)),
  listVoucherSeries: (params) => unwrap(get('/masters/voucher-series', params)).then((d) => asArray(d)),
  createVoucherSeries: (body) => unwrap(post('/masters/voucher-series', body)),
};

export default {
  booksApi,
  configApi,
  usersApi,
  visitsApi,
  ordersApi,
  returnsApi,
  notesApi,
  subMastersApi,
  warehousesApi,
  masterDataApi,
};
