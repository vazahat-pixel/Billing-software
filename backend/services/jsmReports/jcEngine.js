'use strict';

/**
 * Pure helpers that reproduce what JSM's report screens do in SQL Server against their views:
 * IN-list filters, ORDER BY with SQL Server's case-insensitive collation, and GROUP BY with SUM/AVG/MAX.
 * Rows use JSM's own column names so the result matches JSM's grid column-for-column.
 */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];

const round = (n, dp = 2) => Number(Number(n || 0).toFixed(dp));

function isBlank(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

/** SQL Server default collation (Latin1_General_CI_AS): case-insensitive, NULL first, trailing spaces ignored. */
/** "7/98" < "17/98" < "133": runs of digits compare as numbers, the rest as text. */
function naturalCompare(a, b) {
  const ra = a.match(/\d+|\D+/g) || [];
  const rb = b.match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.min(ra.length, rb.length); i += 1) {
    const x = ra[i]; const y = rb[i];
    const dx = /^\d/.test(x); const dy = /^\d/.test(y);
    if (dx && dy) {
      const d = Number(x) - Number(y);
      if (d !== 0) return d;
      if (x.length !== y.length) return x.length - y.length; // "07" after "7"
    } else if (x !== y) return x < y ? -1 : 1;
  }
  return ra.length - rb.length;
}

function sqlCompare(a, b) {
  const an = a === null || a === undefined;
  const bn = b === null || b === undefined;
  if (an || bn) return an && bn ? 0 : (an ? -1 : 1);
  if (a instanceof Date || b instanceof Date) return new Date(a).getTime() - new Date(b).getTime();
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const sa = String(a).replace(/\s+$/, '');
  const sb = String(b).replace(/\s+$/, '');
  const ua = sa.toUpperCase();
  const ub = sb.toUpperCase();
  // numbers held as text (bill / serial / challan no "7", "17/98", "133GST") go in number order, not
  // character order: 7 before 17 before 133 (the owner wants every report ascending)
  if (/^\d/.test(ua) && /^\d/.test(ub)) return naturalCompare(ua, ub);
  if (ua < ub) return -1;
  if (ua > ub) return 1;
  return 0;
}

/**
 * ORDER BY a, b DESC … — keys: ['A', { field: 'B', dir: 'desc' }, { field: 'C', numeric: true }].
 * Stable like SQL for equal keys.
 *
 * `numeric` is for the columns JSM holds as integers (a bill number, a serial) but this software
 * holds as text: sorted as text, bill 1009 would come before bill 919.
 */
function orderRows(rows, keys) {
  const spec = keys.filter(Boolean).map((k) => (typeof k === 'string' ? { field: k, dir: 'asc' } : k));
  return rows
    .map((row, i) => ({ row, i }))
    .sort((x, y) => {
      for (const { field, dir, numeric } of spec) {
        const a = x.row[field];
        const b = y.row[field];
        let c;
        if (numeric) {
          const na = Number(a);
          const nb = Number(b);
          c = (Number.isFinite(na) && Number.isFinite(nb) && !isBlank(a) && !isBlank(b))
            ? na - nb
            : sqlCompare(a, b);
        } else {
          c = sqlCompare(a, b);
        }
        if (c !== 0) return dir === 'desc' ? -c : c;
      }
      return x.i - y.i;
    })
    .map((x) => x.row);
}

/** `A.FIELD IN (…)` when the user ticked names on a tab; no tick means every row (JSM: NOT IN ('X9999')). */
function inList(rows, field, values) {
  if (!Array.isArray(values) || values.length === 0) return rows;
  const set = new Set(values.map((v) => String(v ?? '').trim().toUpperCase()));
  return rows.filter((r) => set.has(String(r[field] ?? '').trim().toUpperCase()));
}

/** Date-only window on a JSM date column, inclusive of both ends (JSM compares dd/MM/yyyy dates). */
function inDateRange(rows, field, from, to) {
  const f = from ? dayKey(from) : null;
  const t = to ? dayKey(to) : null;
  return rows.filter((r) => {
    const d = r[field] ? dayKey(r[field]) : null;
    if (d === null) return false;
    return (f === null || d >= f) && (t === null || d <= t);
  });
}

function dayKey(v) {
  if (!v) return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return v.getUTCFullYear() * 10000 + (v.getUTCMonth() + 1) * 100 + v.getUTCDate();
  }
  const s = String(v).trim();
  const mDisplay = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (mDisplay) {
    return parseInt(mDisplay[3], 10) * 10000 + parseInt(mDisplay[2], 10) * 100 + parseInt(mDisplay[1], 10);
  }
  const mIso = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (mIso) {
    return parseInt(mIso[1], 10) * 10000 + parseInt(mIso[2], 10) * 100 + parseInt(mIso[3], 10);
  }
  const d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

/**
 * GROUP BY groupFields with SUM / AVG / MAX aggregates.
 * AVG follows SQL: mean of the non-null values in the group.
 */
/** ORDER BY keys with a column named twice kept once (Register + Register, DateWise over a date tie-break). */
function uniqueKeys(keys, source = {}) {
  const seen = new Set();
  return keys.filter(Boolean).filter((k) => {
    const f = typeof k === 'string' ? k : k.field;
    const base = source[f] || f;
    if (seen.has(base)) return false;
    seen.add(base);
    return true;
  });
}

function groupBy(rows, groupFields, { sum = [], avg = [], max = [] } = {}, select = () => ({})) {
  const groups = new Map();
  for (const r of rows) {
    const key = groupFields.map((f) => String(r[f] ?? '').trim().toUpperCase()).join('\u0001');
    if (!groups.has(key)) groups.set(key, { first: r, rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].map(({ first, rows: rs }) => {
    const out = {};
    for (const f of groupFields) out[f] = first[f];
    for (const f of sum) out[f] = rs.reduce((t, r) => t + Number(r[f] || 0), 0);
    for (const f of avg) {
      const vals = rs.map((r) => r[f]).filter((v) => v !== null && v !== undefined);
      out[f] = vals.length ? vals.reduce((t, v) => t + Number(v), 0) / vals.length : null;
    }
    for (const f of max) {
      out[f] = rs.reduce((m, r) => (m === null || sqlCompare(r[f], m) > 0 ? r[f] : m), null);
    }
    return { ...out, ...select(first, rs) };
  });
}

function monthName(date) {
  return MONTHS[new Date(date).getUTCMonth()];
}

/**
 * Mill vs job work. JSM keeps these in separate tables (I_MILL_CH vs I_JOB_ISSUE); MERN keeps both
 * as Job documents, so the report sources must split them or each report shows the other's challans.
 * Challans saved before workKind existed fall back to processType.
 */
const isJobWork = (j) => j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');

/** Keep only the challans belonging to one side. kind: 'Job' | 'Mill'. */
const ofKind = (jobs, kind) => jobs.filter((j) => (kind === 'Job' ? isJobWork(j) : !isJobWork(j)));

/**
 * JSM keeps one book for a mill's challans and bills (PROCESS CHARGE) and one for job work (JOBWORK BOOK). A challan
 * or bill prints the book it was entered in; the company's own Book record, then JSM's name, stand in when none is kept.
 */
const JSM_BOOK = { Mill: 'PROCESS CHARGE', Job: 'JOBWORK BOOK' };
const processBook = (kind, own, book) => String(own || '').trim() || book?.name || JSM_BOOK[kind];

/** The item a challan shows. JSM leaves it blank when the challan names none; the import holds such challans under "(NO ITEM)". */
const itemLabel = (name) => (/^\(NO ITEM\)/i.test(String(name || '').trim()) ? '' : (name || ''));

/** JSM's SRAL_NO of a mill / job work bill: what the import kept, else the receipt's own serial. */
const billSerial = (...values) => String(values.find((v) => String(v ?? '').trim() && String(v).trim() !== '0') ?? '').trim();

module.exports = {
  uniqueKeys, MONTHS, round, isBlank, sqlCompare, orderRows, inList, inDateRange, dayKey, groupBy, monthName,
  isJobWork, ofKind, JSM_BOOK, processBook, itemLabel, billSerial,
};
