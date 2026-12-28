import { get, post, unwrap } from './http';

/**
 * Report settings normally ride in the URL (?q=…). A ticked list makes them long — Select All on a
 * 580-party list is ~17,000 characters — and the live server refuses URLs over ~8 KB with 414, so the
 * report never came. Long settings go in a POST body instead; the server reads both the same way.
 */
const MAX_QUERY_CHARS = 1500;

export const jsmReportApi = {
  run: (reportId, params) => {
    const q = JSON.stringify(params ?? {});
    if (encodeURIComponent(q).length > MAX_QUERY_CHARS) return unwrap(post(`/reports/jsm/${reportId}`, params ?? {}));
    return unwrap(get(`/reports/jsm/${reportId}`, { q }));
  },
  runPost: (reportId, params) => unwrap(post(`/reports/jsm/${reportId}`, params)),
  options: (reportId) => unwrap(get(`/reports/jsm/${reportId}/options`)),
};
