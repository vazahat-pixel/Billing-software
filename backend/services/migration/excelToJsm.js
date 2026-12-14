'use strict';

/**
 * Universal Multi-Sheet Excel -> JSM Migration Package Converter.
 * Pure (no DB access): converts standardized multi-sheet Excel data (from Tally, Busy, Marg,
 * Miracle, Vyapar, Excel, etc.) into JSM-shaped tables + double-entry T_TRANDATA so the
 * battle-tested jsmMapper -> migrationService pipeline imports everything with 100% accuracy.
 */

const zlib = require('zlib');

const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const str = (v) => String(v ?? '').trim();
/** A number as typed in a sheet, or null when the text is not a number. Blank and "-" are 0; "(500)" is -500. */
function readNum(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/₹|\brs\.?|[,\s]/gi, '').replace(/%$/, '').replace(/\/-$/, '');
  if (s === '' || s === '-' || /^nil$/i.test(s)) return 0;
  const neg = /^\(.*\)$/.test(s);
  if (neg) s = s.slice(1, -1);
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  return neg ? -Number(s) : Number(s);
}
const num = (v) => readNum(v) ?? 0;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ymd = (y, m, d) => {
  let yy = Number(y);
  if (String(y).length === 2) yy += yy > 50 ? 1900 : 2000;
  const t = new Date(Date.UTC(yy, Number(m) - 1, Number(d)));
  if (yy < 1950 || yy > 2099 || t.getUTCMonth() !== Number(m) - 1 || t.getUTCDate() !== Number(d)) return ''; // 31/02, 15th month ...
  return t.toISOString().slice(0, 10);
};

/**
 * Excel serial, DD/MM/YYYY, DD-MM-YY, YYYY-MM-DD, 15-Apr-2026 -> YYYY-MM-DD; anything else ''.
 * Never through new Date(text): that reads 15-Apr-2026 as local midnight, the day before in UTC.
 */
function parseDate(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  const s = str(v);
  if (typeof v === 'number' || /^\d{5}(\.\d+)?$/.test(s)) {
    const n = Number(v);
    return n > 20000 && n < 73000 ? new Date((Math.floor(n + 1e-6) - 25569) * 86400000).toISOString().slice(0, 10) : '';
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/);
  if (m) return ymd(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/);
  if (m) return ymd(m[3], m[2], m[1]);
  m = s.match(/^(\d{1,2})[-/. ]*([a-z]{3})[a-z]*[-/., ]*(\d{4}|\d{2})(?!\d)/i);
  if (m && MONTHS.includes(m[2].toLowerCase())) return ymd(m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]);
  return '';
}
const dmy = (iso) => str(iso).split('-').reverse().join('/');

/** Dr / Cr as people write it: Dr, Debit, D, Cr., Credit ... */
const sideOf = (v) => (/^d(r|ebit)?\.?$/i.test(str(v)) ? 'Dr' : /^c(r|redit)?\.?$/i.test(str(v)) ? 'Cr' : '');

/** GST rate: a cell formatted as % reaches us as 0.05. The only real rates under 1 are 0.1 and 0.25. */
const gstRate = (n) => (n > 0 && n < 1 && n !== 0.1 && n !== 0.25 ? r2(n * 100) : n);
const GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const slabOf = (gst, taxable) => (taxable ? GST_RATES.find((x) => Math.abs(x - (gst / taxable) * 100) < 0.1) : 0) || 0;

/** Column headers for lookup: lowercase, no stars / spaces / symbols; "%" stays (TCS % is not TCS). */
const normed = new Map(); // the same few headers for every row of every sheet
const normKey = (k) => {
  let n = normed.get(k);
  if (n === undefined) {
    n = String(k || '').toLowerCase().replace(/%/g, 'per').replace(/[^a-z0-9]/g, '');
    if (normed.size < 5000) normed.set(k, n);
  }
  return n;
};

/** One sheet row. ctx = { sheet, problem(msg), used:Set } - bad numbers and dates are reported, never read as 0. */
function wrapRow(raw, rowNo, ctx) {
  const byNorm = {};
  for (const [k, v] of Object.entries(raw || {})) {
    const nk = normKey(k);
    if (k !== '__row' && nk && (byNorm[nk] === undefined || byNorm[nk] === '')) byNorm[nk] = v;
  }
  const at = `${ctx.sheet} row ${rowNo}`;
  return {
    raw: raw || {},
    at,
    byNorm,
    get(...aliases) {
      let out = '';
      for (const a of aliases) {
        const k = normKey(a);
        ctx.used.add(k);
        const v = byNorm[k];
        if (out === '' && v !== undefined && v !== null && String(v).trim() !== '') out = v;
      }
      return out;
    },
    str(...aliases) { return str(this.get(...aliases)); },
    num(...aliases) {
      const v = this.get(...aliases);
      const n = readNum(v);
      if (n === null) ctx.problem(`${at}: "${aliases[0]}" is "${str(v)}", which is not a number.`);
      return n ?? 0;
    },
    date(...aliases) {
      const v = this.get(...aliases);
      const d = parseDate(v);
      if (v !== '' && !d) ctx.problem(`${at}: "${aliases[0]}" is "${str(v)}", which is not a date. Use DD/MM/YYYY.`);
      return d;
    },
  };
}

/** Standard JSM Account Groups (matched against MST_ACG_MAST regexes in jsmMapper.js + finalAccounts.js). */
const STANDARD_GROUPS = [
  { GRAC_CODE: 42, GRAC_HEAD: 'SUNDRY DEBTORS', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 35, GRAC_HEAD: 'SUNDRY CREDITORS', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 38, GRAC_HEAD: 'PROCESS PARTY', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'N', PRIMARY_CD: 35 },
  { GRAC_CODE: 48, GRAC_HEAD: 'JOB WORK PARTY', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'N', PRIMARY_CD: 35 },
  { GRAC_CODE: 45, GRAC_HEAD: 'BROKER', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 10, GRAC_HEAD: 'BANK BALANCE', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 11, GRAC_HEAD: 'CASH-IN-HAND', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 12, GRAC_HEAD: 'BANK O.D. A/C', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 1, GRAC_HEAD: 'CAPITAL ACCOUNT', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 2, GRAC_HEAD: 'RESERVES & SURPLUS', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 3, GRAC_HEAD: 'LOANS (LIABILITY)', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 4, GRAC_HEAD: 'DUTIES & TAXES', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 5, GRAC_HEAD: 'PROVISIONS & OTHER LIABILITIES', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 6, GRAC_HEAD: 'CURRENT LIABILITIES', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 7, GRAC_HEAD: 'SUSPENSE A/C', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 8, GRAC_HEAD: 'BRANCH / DIVISIONS', GRAC_TYPE: 'LIABILITIES', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 25, GRAC_HEAD: 'STOCK-IN-HAND', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 26, GRAC_HEAD: 'MISC. EXPENDITURE (ASSET)', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 20, GRAC_HEAD: 'FIXED ASSETS', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 21, GRAC_HEAD: 'INVESTMENTS', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 22, GRAC_HEAD: 'DEPOSITS (ASSET)', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 23, GRAC_HEAD: 'LOANS & ADVANCES (ASSET)', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 24, GRAC_HEAD: 'CURRENT ASSETS', GRAC_TYPE: 'ASSETS', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 50, GRAC_HEAD: 'TRADING INCOME', GRAC_TYPE: 'INCOME', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 52, GRAC_HEAD: 'PROFIT & LOSS INCOME', GRAC_TYPE: 'INCOME', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 60, GRAC_HEAD: 'TRADING EXPENSE', GRAC_TYPE: 'EXPENSE', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
  { GRAC_CODE: 62, GRAC_HEAD: 'PROFIT & LOSS EXPENSE', GRAC_TYPE: 'EXPENSE', PRIMARY_YN: 'Y', PRIMARY_CD: 0 },
];

/** Group text (Tally / Busy / Marg heads and the template's) -> group code; 0 = not understood. */
function resolveGroupCode(groupText, nameText = '') {
  const g = str(groupText).toUpperCase();
  const n = str(nameText).toUpperCase();
  if (g) {
    if (/INDIRECT\s*INC|PROFIT.*INC|OTHER\s*INC/.test(g)) return 52;
    if (/INDIRECT\s*EXP|PROFIT.*EXP|ADMIN|SELLING/.test(g)) return 62;
    if (/MISC.*EXP.*ASSET/.test(g)) return 26;
    if (/DEBTOR|CUSTOMER|RECEIVABLE/.test(g)) return 42;
    if (/SALES|TRADING INC|DIRECT\s*INC/.test(g)) return 50;
    if (/PURCHASE|TRADING EXP|DIRECT\s*EXP|COGS/.test(g)) return 60;
    if (/EXPENS/.test(g)) return 62;
    if (/INCOME/.test(g)) return 52;
    if (/PROCESS|\bMILL/.test(g)) return 38;
    if (/JOB\s*WORK|WEAVER/.test(g)) return 48;
    if (/BROKER|AGENT|COMMISSION/.test(g)) return 45;
    if (/CREDITOR|SUPPLIER|VENDOR|PAYABLE/.test(g)) return 35;
    if (/BANK\s*O\.?\s*D|OVERDRAFT|\bO\.?C\.?C\b|CC\s*A/.test(g)) return 12;
    if (/CASH/.test(g)) return 11;
    if (/BANK/.test(g)) return 10;
    if (/CAPITAL|PARTNER|PROPRIETOR|DRAWING/.test(g)) return 1;
    if (/RESERVE|SURPLUS/.test(g)) return 2;
    if (/STOCK|INVENTORY/.test(g)) return 25;
    if (/SECURED|LOANS?.*LIAB/.test(g)) return 3;
    if (/DUT(Y|IES)|\bTAX|GST|\bTDS|\bTCS/.test(g)) return 4;
    if (/PROVISION|OTHER LIAB/.test(g)) return 5;
    if (/CURRENT\s*LIAB/.test(g)) return 6;
    if (/SUSPENSE/.test(g)) return 7;
    if (/BRANCH/.test(g)) return 8;
    if (/FIXED\s*ASSET|MACHINERY|FURNITURE|VEHICLE|\bLAND|BUILDING/.test(g)) return 20;
    if (/INVESTMENT/.test(g)) return 21;
    if (/DEPOSIT/.test(g)) return 22;
    if (/ADVANCE|LOANS?.*ASSET/.test(g)) return 23;
    if (/CURRENT\s*ASSET/.test(g)) return 24;
    return 0;
  }
  if (/\bCASH\b/.test(n)) return 11;
  if (/\bBANK\b/.test(n) && !/CHARGE|INTEREST|COMMISSION/.test(n)) return 10;
  if (/\b(CGST|SGST|IGST|TDS|TCS|GST)\b/.test(n)) return 4;
  if (/SALES RETURN/.test(n)) return 60;
  if (/PURCHASE RETURN/.test(n)) return 50;
  if (/^PURCHASE/.test(n)) return 60;
  if (/^SALES?\b/.test(n)) return 50;
  return 0;
}
const CREDIT_GROUPS = [1, 2, 3, 4, 5, 6, 7, 8, 12, 35, 38, 45, 48, 50, 52]; // opening side when Dr / Cr is blank
const PARTY_GROUPS = [35, 38, 42, 45, 48];

const indianFyOf = (isoDate) => {
  const d = parseDate(isoDate);
  if (!d) return null;
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7));
  const startYear = m >= 4 ? y : y - 1;
  return {
    path: `FY${startYear}_${String(startYear + 1).slice(-2)}`,
    short: `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`,
    from: `${startYear}-04-01`,
    to: `${startYear + 1}-03-31`,
  };
};

const gstStateMap = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka',
  '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

/**
 * Convert parsed Excel sheets into JSM tables + gzipped NDJSON migration package.
 * @param {Record<string, Array<Record<string, any>>>} sheets
 * @param {{ companyName?: string, companyStateCode?: string|number }} [opts]
 */
function buildJsmPackageFromSheets(sheets, opts = {}) {
  const errors = [];
  const warnings = [];
  const said = new Set();
  const problem = (m) => { if (!said.has(m)) { said.add(m); errors.push(m); } };
  const note = (m) => { if (!said.has(m)) { said.add(m); warnings.push(m); } };

  const readSheets = [];
  const pickSheet = (patterns) => {
    const out = [];
    for (const [name, rows] of Object.entries(sheets || {})) {
      if (readSheets.some((x) => x.name === name) || !patterns.some((p) => p.test(normKey(name)))) continue;
      const ctx = { sheet: name, problem, used: new Set() };
      const wrapped = (Array.isArray(rows) ? rows : []).map((raw, i) => wrapRow(raw, raw?.__row || i + 2, ctx))
        .filter((r) => Object.values(r.byNorm).some((v) => str(v) !== ''));
      readSheets.push({ name, ctx, rows: wrapped });
      out.push(...wrapped);
    }
    return out;
  };
  const companyRows = pickSheet([/^company$/]);
  const accountRows = pickSheet([/^accounts?$/, /^part(y|ies)$/, /^ledgers?$/]);
  const itemRows = pickSheet([/^items?$/, /^products?$/]);
  const osBillRows = pickSheet([/^openingbills?$/, /^osbills?$/, /^pendingbills?$/]);
  const salesRows = pickSheet([/^sales?(bills?|invoices?)?$/]);
  const purchaseRows = pickSheet([/^purchases?(bills?)?$/]);
  const voucherRows = pickSheet([/^vouchers?$/, /^cashbank$/, /^receiptspayments?$/]);
  const journalRows = pickSheet([/^journalcontra$/, /^journals?$/, /^jv$/]);
  const noteRows = pickSheet([/^notes?returns?$/, /^creditdebitnotes?$/, /^returns?$/]);
  const millJobRows = pickSheet([/^milljob$/, /^jobwork$/, /^mill$/]);
  for (const [name, rows] of Object.entries(sheets || {})) {
    if (Array.isArray(rows) && rows.length && !readSheets.some((x) => x.name === name)) {
      problem(`Sheet "${name}" (${rows.length} rows) is not one of the template's sheets, so it would not be imported. Rename it as in the template, or delete it.`);
    }
  }

  // 1. The financial year. One year per import: the bills, receipts and challans of one year settle each
  //    other; last year's unpaid bills come through Opening_Bills.
  let year = null;
  if (companyRows.length > 1) problem('Company: keep one row only. One financial year is imported at a time.');
  if (companyRows.length) {
    const r = companyRows[0];
    const from = r.date('FY From', 'From Date', 'Start Date');
    const to = r.date('FY To', 'To Date', 'End Date');
    if (!from || !to || from >= to) problem(`${r.at}: FY From and FY To are required, e.g. 01/04/2026 and 31/03/2027.`);
    else {
      year = { from, to, path: r.str('Short Code', 'Code', 'CO_PATH') || indianFyOf(from).path, name: r.str('Company Name', 'Name'), short: r.str('Short Code') || indianFyOf(from).short };
    }
  } else {
    const found = new Map();
    for (const list of [salesRows, purchaseRows, voucherRows, journalRows, noteRows, millJobRows]) {
      for (const r of list) {
        const fy = indianFyOf(r.date('Bill Date', 'Date', 'Challan Date'));
        if (fy) found.set(fy.path, fy);
      }
    }
    const list = [...found.values()].sort((a, b) => a.from.localeCompare(b.from));
    if (list.length > 1) problem(`The sheets have entries of ${list.length} financial years (${list.map((f) => f.short).join(', ')}). Import one year at a time, and put older unpaid bills in Opening_Bills.`);
    year = list[list.length - 1] || null;
  }
  if (!year) year = indianFyOf(new Date().toISOString().slice(0, 10));
  const defaultPath = year.path;
  const J_COMPANY = [{ CO_PATH: defaultPath, CO_NAME: year.name || opts.companyName || 'Imported Company', CO_SHORT: year.short, CO_FR_DATE: year.from, CO_TO_DATE: year.to }];
  const inYear = (d, at) => {
    if (!d || (d >= year.from && d <= year.to)) return true;
    problem(`${at}: date ${dmy(d)} is outside the financial year ${dmy(year.from)} - ${dmy(year.to)}.`);
    return false;
  };

  // 2. Initialize JSM tables
  const tables = {
    J_COMPANY,
    MST_ACG_MAST: [...STANDARD_GROUPS],
    MST_AC_MAST: [],
    MST_IT_MAST: [],
    MST_UNIT: [
      { CO_PATH: defaultPath, UNIT_CODE: 1, UNIT_NAME: 'MTRS', QUC: 'MTR-METERS' },
      { CO_PATH: defaultPath, UNIT_CODE: 2, UNIT_NAME: 'PCS', QUC: 'PCS-PIECES' },
      { CO_PATH: defaultPath, UNIT_CODE: 3, UNIT_NAME: 'KGS', QUC: 'KGS-KILOGRAMS' },
    ],
    MST_ITG_MAST: [
      { CO_PATH: defaultPath, GRIT_CODE: 1, GRIT_NAME: 'GREY' },
      { CO_PATH: defaultPath, GRIT_CODE: 2, GRIT_NAME: 'FINISH' },
    ],
    MST_IT_TAX_SLAB: [],
    MST_STATION: [],
    MST_TR_PORT: [],
    MST_DRAW_BANK: [],
    MST_STATE: Object.entries(gstStateMap).map(([code, name]) => ({ STATE_CODE: Number(code), STATE_NAME: name })),
    MST_TYPE: [
      { CO_PATH: defaultPath, MST_CODE: 1, MST_NAME: 'INVOICE (IN STATE)', REG_GST: 'L', TAX_GST: 'T' },
      { CO_PATH: defaultPath, MST_CODE: 2, MST_NAME: 'INVOICE (OUT OF STATE)', REG_GST: 'O', TAX_GST: 'T' },
      { CO_PATH: defaultPath, MST_CODE: 3, MST_NAME: 'UNREGISTERED INVOICE(IN STATE)', REG_GST: 'L', TAX_GST: 'T' },
      { CO_PATH: defaultPath, MST_CODE: 4, MST_NAME: 'EXEMPT AND NIL RATED', REG_GST: 'L', TAX_GST: 'E' },
      { CO_PATH: defaultPath, MST_CODE: 5, MST_NAME: 'UNREGISTERED INVOICE(OUT OF STATE)', REG_GST: 'O', TAX_GST: 'T' },
      { CO_PATH: defaultPath, MST_CODE: 6, MST_NAME: 'EXPORTER', REG_GST: 'O', TAX_GST: 'T' },
    ],
    MST_BOOK_MN: [],
    MST_GODWON: [],
    T_PURCHASE: [],
    T_PU_ITEM: [],
    T_SALES: [],
    T_SL_ITEM: [],
    T_SL_RETU: [],
    T_SLR_ITEM: [],
    T_OS_BILL: [],
    T_UNADJUST: [],
    I_MILL_CH: [],
    I_MILL_GP: [],
    I_MILL_IT: [],
    I_JOB_ISSUE: [],
    I_JOB_RECEIPT: [],
    I_JOB_REC_IT: [],
    I_CUT_MAIN: [],
    I_CUT_DETAIL: [],
    T_CASH_MN: [],
    T_CASH_RPD: [],
    T_JV_GST: [],
    T_JV_GST_BILL: [],
    T_TDS_BOOK: [],
    T_JV_BOOK: [],
    T_TRANDATA: [],
  };

  // Master helpers
  const stations = new Map();
  const transports = new Map();
  const banks = new Map();
  const ensureStation = (name, extra = {}) => {
    const nm = str(name);
    if (!nm) return 0;
    const k = nm.toLowerCase();
    if (stations.has(k)) return stations.get(k);
    const code = stations.size + 1;
    stations.set(k, code);
    tables.MST_STATION.push({ CO_PATH: defaultPath, ST_CODE: code, ST_NAME: nm, STATE: extra.state || '', STATE_CODE: extra.stateCode || 0, PIN_CODE: extra.pincode || '' });
    return code;
  };
  const ensureTransport = (name) => {
    const nm = str(name);
    if (!nm) return 0;
    const k = nm.toLowerCase();
    if (transports.has(k)) return transports.get(k);
    const code = transports.size + 1;
    transports.set(k, code);
    tables.MST_TR_PORT.push({ CO_PATH: defaultPath, TRNS_CODE: code, TRNS_NAME: nm });
    return code;
  };
  const ensureDrawBank = (name) => {
    const nm = str(name);
    if (!nm) return 0;
    const k = nm.toLowerCase();
    if (banks.has(k)) return banks.get(k);
    const code = banks.size + 1;
    banks.set(k, code);
    tables.MST_DRAW_BANK.push({ CO_PATH: defaultPath, MST_CODE: code, MST_NAME: nm });
    return code;
  };

  // 3. Accounts & Books
  const accByName = new Map();
  let nextAcCode = 1;
  const resolveBookCd = (grac, isBookVal) => {
    const b = str(isBookVal).toUpperCase();
    if (grac === 10 || grac === 11 || grac === 12 || b === 'CASH' || b === 'BANK') return 3;
    if (b === 'SALES') return 1;
    if (b === 'PURCHASE') return 2;
    if (b === 'SALES RETURN') return 4;
    if (b === 'PURCHASE RETURN') return 5;
    if (/^(Y|YES|TRUE|1)$/.test(b)) {
      if (grac === 50) return 1;
      if (grac === 60) return 2;
      return 3;
    }
    return 0;
  };

  const autoAccounts = []; // named on a bill / voucher but not in the Accounts sheet
  const groupName = (code) => STANDARD_GROUPS.find((g) => g.GRAC_CODE === code)?.GRAC_HEAD || '';
  const ensureAccount = (name, defaults = {}) => {
    const nm = str(name);
    if (!nm) return null;
    const k = nm.toLowerCase();
    if (accByName.has(k)) return accByName.get(k);
    const code = nextAcCode++;
    const grac = defaults.grac || resolveGroupCode('', nm) || 62;
    if (!defaults.known) autoAccounts.push({ name: nm, grac });
    const stCode = ensureStation(defaults.city, { state: defaults.state, stateCode: defaults.stateCode, pincode: defaults.pincode });
    const trCode = ensureTransport(defaults.transport);
    const gstin = str(defaults.gstin).toUpperCase();
    const sc = Number(defaults.stateCode) || (/^\d{2}/.test(gstin) ? Number(gstin.slice(0, 2)) : 0);
    const row = {
      CO_PATH: defaultPath,
      AC_CODE: code,
      AC_NAME: nm,
      AC_ALIAS: defaults.alias || '',
      GRAC_CODE: grac,
      OP_BAL: r2(defaults.opBal),
      OP_DRCR: defaults.opDrCr || 'Dr',
      BOOK_CD: defaults.bookCd ?? (grac === 10 || grac === 11 || grac === 12 ? 3 : 0),
      ROW_FINISH: defaults.rowFinish || '',
      ABWML_TYPE: defaults.abwml || '',
      ST_CODE: stCode,
      TRNS_CODE: trCode,
      BR_CODE: 0,
      NW_GST_NO: gstin,
      PAN_NO: str(defaults.pan).toUpperCase() || (gstin.length === 15 ? gstin.slice(2, 12) : ''),
      MOBILE: str(defaults.mobile),
      EMAIL: str(defaults.email),
      ADD_1: str(defaults.address),
      ADD_2: str(defaults.address2),
      DIST: str(defaults.city),
      STATE: str(defaults.state) || gstStateMap[String(sc).padStart(2, '0')] || '',
      STATE_CODE: sc,
      DUE_DAYS: num(defaults.dueDays),
      TDS_PER: num(defaults.tdsPer),
      TCS_PER: num(defaults.tcsPer),
      MSME_TYPE: str(defaults.msmeType) || 'None',
      MSME_NO: str(defaults.udyam),
      AC_BANK_1: ensureDrawBank(defaults.bankName),
      AC_NO_1: str(defaults.accountNo),
      IDX_CD: defaults.idxCd || 0,
    };
    tables.MST_AC_MAST.push(row);
    accByName.set(k, row);
    return row;
  };

  // Opening Balance may carry its side in the same cell ("5,000.00 Dr"); a minus is the other side.
  const openingOf = (r, grac) => {
    const cell = r.get('Opening Balance', 'Op Bal', 'Opening');
    const tail = str(cell).match(/^(.*?)\s*(dr|cr|debit|credit)\.?$/i);
    const amt = readNum(tail ? tail[1] : cell);
    if (amt === null) {
      problem(`${r.at}: "Opening Balance" is "${str(cell)}", which is not a number.`);
      return { amt: 0, side: 'Dr' };
    }
    const typed = r.str('Dr / Cr', 'DrCr', 'Opening Type', 'OP_DRCR');
    const side = sideOf(typed);
    if (typed && !side) problem(`${r.at}: "Dr / Cr" is "${typed}". Write Dr or Cr.`);
    const tailSide = tail ? sideOf(tail[2]) : '';
    if (amt && side && tailSide && side !== tailSide) problem(`${r.at}: Opening Balance says ${tailSide} but the Dr / Cr column says ${side}.`);
    const s = side || tailSide || (CREDIT_GROUPS.includes(grac) ? 'Cr' : 'Dr');
    return { amt: Math.abs(amt), side: amt < 0 ? (s === 'Dr' ? 'Cr' : 'Dr') : s };
  };
  const brokerOf = [];
  for (const r of accountRows) {
    const nm = r.str('Account Name', 'Name', 'Party Name', 'Ledger Name');
    if (!nm) { problem(`${r.at}: Account Name is blank.`); continue; }
    if (accByName.has(nm.toLowerCase())) { problem(`${r.at}: account "${nm}" is in the sheet twice. Keep one row with the full opening balance.`); continue; }
    const grpStr = r.str('Group', 'Group Head', 'Account Group');
    const grac = resolveGroupCode(grpStr, nm);
    if (!grac) { problem(`${r.at}: group "${grpStr}" of "${nm}" is not understood. Use a group from the Instructions sheet, e.g. Sundry Debtors, Indirect Expense, Current Liabilities.`); continue; }
    const gstin = r.str('GSTIN', 'GST No', 'NW_GST_NO').replace(/\s/g, '').toUpperCase();
    if (gstin && !/^\d{2}[A-Z0-9]{13}$/.test(gstin)) note(`${r.at}: GSTIN "${gstin}" of "${nm}" is not a valid 15-character GSTIN.`);
    const op = openingOf(r, grac);
    const row = ensureAccount(nm, {
      known: true,
      alias: r.str('Alias'),
      grac,
      bookCd: resolveBookCd(grac, r.str('Is Book', 'Book', 'Book Type')),
      opBal: op.amt,
      opDrCr: op.side,
      gstin,
      pan: r.str('PAN', 'PAN No'),
      mobile: r.str('Mobile', 'Phone'),
      email: r.str('Email'),
      address: r.str('Address', 'Address 1'),
      address2: r.str('Address 2'),
      city: r.str('City', 'Station', 'City / Station'),
      state: r.str('State'),
      stateCode: r.num('State Code'),
      pincode: r.str('Pincode', 'Pin'),
      transport: r.str('Transport'),
      dueDays: r.num('Due Days'),
      tdsPer: r.num('TDS %', 'TDS'),
      tcsPer: r.num('TCS %', 'TCS'),
      msmeType: r.str('MSME Type', 'MSME'),
      udyam: r.str('Udyam No', 'MSME No'),
      bankName: r.str('Bank Name'),
      accountNo: r.str('Account No', 'A/c No'),
    });
    const broker = r.str('Broker');
    if (broker) brokerOf.push([row, broker]);
  }
  // after every row is in: a broker's own row (opening balance, mobile) may come below the party that names it
  for (const [row, broker] of brokerOf) row.BR_CODE = ensureAccount(broker, { grac: 45 }).AC_CODE;
  const sheetAccounts = [...accByName.values()];

  // Ensure essential system accounts exist (idempotent by name)
  const sysAcc = {
    sales: ensureAccount('SALES ACCOUNT', { known: true, grac: 50, bookCd: 1, rowFinish: 'F' }),
    purchase: ensureAccount('PURCHASE ACCOUNT', { known: true, grac: 60, bookCd: 2, rowFinish: 'F' }),
    salesReturn: ensureAccount('SALES RETURN BOOK', { known: true, grac: 60, bookCd: 4, rowFinish: 'F' }),
    purchaseReturn: ensureAccount('PURCHASE RETURN BOOK', { known: true, grac: 50, bookCd: 5, rowFinish: 'F' }),
    cgstOut: ensureAccount('CGST OUTPUT', { known: true, grac: 4 }),
    sgstOut: ensureAccount('SGST OUTPUT', { known: true, grac: 4 }),
    igstOut: ensureAccount('IGST OUTPUT', { known: true, grac: 4 }),
    cgstIn: ensureAccount('CGST INPUT', { known: true, grac: 4 }),
    sgstIn: ensureAccount('SGST INPUT', { known: true, grac: 4 }),
    igstIn: ensureAccount('IGST INPUT', { known: true, grac: 4 }),
    roundOff: ensureAccount('ROUND OFF', { known: true, grac: 62 }),
    discount: ensureAccount('DISCOUNT ACCOUNT', { known: true, grac: 62 }),
    tdsRec: ensureAccount('TDS RECEIVABLE', { known: true, grac: 23 }),
    tdsPay: ensureAccount('TDS PAYABLE', { known: true, grac: 4 }),
    tcsCol: ensureAccount('TCS COLLECTED', { known: true, grac: 4 }),
    jobExp: ensureAccount('JOBWORK EXPENSE', { known: true, grac: 60, bookCd: 6 }),
    procExp: ensureAccount('PROCESS CHARGE', { known: true, grac: 60, bookCd: 6 }),
    otherChg: ensureAccount('OTHER ADD / LESS CHARGES', { known: true, grac: 62 }),
    cash: ensureAccount('CASH ACCOUNT', { known: true, grac: 11, bookCd: 3 }),
    bank: ensureAccount('BANK ACCOUNT', { known: true, grac: 10, bookCd: 3 }),
  };

  // 4. Items
  const itemByName = new Map();
  let nextItemCode = 1;
  const unitCodeOf = (u) => {
    const t = str(u).toUpperCase().replace(/\.$/, '');
    if (!t || /^(MTRS?|METERS?|METRES?|MTS|M)$/.test(t)) return 1;
    if (/^(PCS?|PIECES?|NOS?)$/.test(t)) return 2;
    if (/^(KGS?|KILOGRAMS?)$/.test(t)) return 3;
    let row = tables.MST_UNIT.find((x) => x.UNIT_NAME === t);
    if (!row) {
      row = { CO_PATH: defaultPath, UNIT_CODE: tables.MST_UNIT.length + 1, UNIT_NAME: t, QUC: 'OTH-OTHERS' };
      tables.MST_UNIT.push(row);
    }
    return row.UNIT_CODE;
  };
  const autoItems = [];
  // the quantity a rate is for: that of the line's own unit
  const lineQty = (unitCode, qty, pcs, kgs) => (unitCode === 2 ? pcs || qty : unitCode === 3 ? kgs || qty : qty || pcs || kgs);
  const sgcOf = (text, it) => (str(text) ? (/^G$|GREY|GRAY/i.test(str(text)) ? 'G' : 'F') : (it.GRIT_CODE === 1 ? 'G' : 'F'));
  const ensureItem = (name, defaults = {}) => {
    const nm = str(name);
    if (!nm) return null;
    const k = nm.toLowerCase();
    if (itemByName.has(k)) return itemByName.get(k);
    const code = nextItemCode++;
    if (!defaults.known) autoItems.push(nm);
    const isGrey = /^G$|GREY|GRAY/i.test(str(defaults.category));
    const gstPer = gstRate(num(defaults.gstPer));
    const slabName = `GST ${gstPer}%`;
    if (gstPer > 0 && !tables.MST_IT_TAX_SLAB.some((s) => s.SLAB_NAME === slabName)) {
      tables.MST_IT_TAX_SLAB.push({ CO_PATH: defaultPath, SLAB_CODE: tables.MST_IT_TAX_SLAB.length + 1, SLAB_NAME: slabName, IT_CAT: 'G', CGST: r2(gstPer / 2), SGST: r2(gstPer / 2), IGST: gstPer, CESS: 0 });
    }
    const row = {
      CO_PATH: defaultPath,
      ITEM_CODE: code,
      ITEM_NAME: nm,
      CHR_CODE: str(defaults.itemCode),
      GRIT_CODE: isGrey ? 1 : 2,
      UNIT_CODE: unitCodeOf(defaults.unit),
      HSN_CODE: str(defaults.hsn).replace(/\D/g, ''),
      GST_PER: gstPer > 0 ? slabName : '0',
      PU_RATE: num(defaults.puRate),
      SL_RATE: num(defaults.slRate),
      MRP: num(defaults.mrp),
      CUT: num(defaults.cut),
      FOLD: num(defaults.fold),
      OP_QTY: num(defaults.opQty),
      OP_PCS: num(defaults.opPcs),
      OP_KGS: num(defaults.opKgs),
      OP_RATE: num(defaults.opRate),
      G_OP_QTY: num(defaults.gOpQty),
      G_OP_PCS: num(defaults.gOpPcs),
      G_OP_RATE: num(defaults.gOpRate),
      M_OP_QTY: num(defaults.mOpQty),
      M_OP_PCS: num(defaults.mOpPcs),
    };
    tables.MST_IT_MAST.push(row);
    itemByName.set(k, row);
    return row;
  };

  for (const r of itemRows) {
    const nm = r.str('Item Name', 'Name', 'Product Name', 'Quality');
    if (!nm) { problem(`${r.at}: Item Name is blank.`); continue; }
    if (itemByName.has(nm.toLowerCase())) { problem(`${r.at}: item "${nm}" is in the sheet twice. Keep one row.`); continue; }
    ensureItem(nm, {
      known: true,
      itemCode: r.str('Item Code', 'Code', 'Design No'),
      category: r.str('Category', 'Item Group', 'Type'),
      unit: r.str('Unit', 'UOM'),
      hsn: r.str('HSN Code', 'HSN'),
      gstPer: r.num('GST %', 'GST Rate', 'GST'),
      puRate: r.num('Purchase Rate', 'Pur Rate'),
      slRate: r.num('Sales Rate', 'Sale Rate', 'Rate'),
      mrp: r.num('MRP'),
      cut: r.num('Cut'),
      fold: r.num('Fold'),
      opQty: r.num('Finish Opening Qty', 'Opening Qty', 'Op Qty'),
      opPcs: r.num('Finish Opening Pcs', 'Opening Pcs', 'Op Pcs'),
      opKgs: r.num('Finish Opening Kgs', 'Opening Kgs'),
      opRate: r.num('Finish Opening Rate', 'Opening Rate', 'Op Rate'),
      gOpQty: r.num('Grey Opening Qty', 'Grey Op Qty'),
      gOpPcs: r.num('Grey Opening Pcs', 'Grey Op Pcs'),
      gOpRate: r.num('Grey Opening Rate', 'Grey Op Rate'),
      mOpQty: r.num('Mill Opening Qty', 'Mill Op Qty'),
      mOpPcs: r.num('Mill Opening Pcs', 'Mill Op Pcs'),
    });
  }

  // Helper to post balanced journal lines into T_TRANDATA
  let tranEnt = 1;
  const postEntry = (coPath, spType, entNo, entDate, billNo, lines, remark = '') => {
    const clean = lines.filter((l) => l.acc && Math.abs(l.amount) >= 0.005);
    if (clean.length < 2) return;
    const sumDr = r2(clean.filter((l) => l.side === 'Dr').reduce((s, l) => s + l.amount, 0));
    const sumCr = r2(clean.filter((l) => l.side === 'Cr').reduce((s, l) => s + l.amount, 0));
    const diff = r2(sumDr - sumCr);
    if (Math.abs(diff) > 0.01) {
      problem(`${remark || `${spType} ${billNo || entNo}`}: debit ${sumDr} and credit ${sumCr} do not match.`);
      return;
    }
    const firstDr = clean.find((l) => l.side === 'Dr')?.acc?.AC_CODE || 0;
    const firstCr = clean.find((l) => l.side === 'Cr')?.acc?.AC_CODE || 0;
    for (const l of clean) {
      tables.T_TRANDATA.push({
        CO_PATH: coPath,
        SP_TYPE: spType,
        ENT_NO: entNo,
        ENT_DATE: entDate,
        AC_CODE: l.acc.AC_CODE,
        TR_CODE: l.contra?.AC_CODE || (l.side === 'Dr' ? firstCr : firstDr),
        DR_AMOUNT: l.side === 'Dr' ? r2(l.amount) : 0,
        CR_AMOUNT: l.side === 'Cr' ? r2(l.amount) : 0,
        ACC_PAY: l.onAccount ? 'A' : 'B',
        OPEN_CLOSE: l.onAccount ? 'P' : 'C',
        NCBILL_NO: billNo || String(entNo),
        REMARK_1: l.remark || remark || '',
      });
    }
  };

  // Bills by party + bill no. A bill number is only ever looked up inside its own party.
  const setBill = (map, acCode, billNo, val) => map.set(`${acCode}|${str(billNo).toLowerCase()}`, val);
  const getBill = (map, acCode, billNo) => map.get(`${acCode}|${str(billNo).toLowerCase()}`) || null;
  const nameOfCode = (code) => tables.MST_AC_MAST.find((a) => a.AC_CODE === code)?.AC_NAME || '';
  // what each bill was settled with, to point out more than the bill
  const settled = new Map();
  const settle = (tgt, billNo, partyNm, amt) => {
    const k = `${tgt.sp}|${tgt.ent}`;
    const x = settled.get(k) || { billNo, partyNm, due: tgt.due, sum: 0 };
    x.sum = r2(x.sum + amt);
    settled.set(k, x);
  };
  const MAX_ROUND = 5;
  /** Round off of a bill: what is left after its own figures. More than a rounding is a wrong figure, not a round off. */
  const roundOffOf = (at, parts, typed, net) => {
    const left = r2(net - parts);
    if (Math.abs(left - typed) <= 0.01 || (!typed && Math.abs(left) <= MAX_ROUND)) return left;
    problem(`${at}: the figures add up to ${r2(parts + typed)} but the net amount is ${net} (difference ${r2(net - parts - typed)}).`);
    return left;
  };
  const ownState = Number(opts.companyStateCode) || 0;
  /** CGST + SGST or IGST of a bill that gives only its lines' GST. */
  const splitGst = (at, gst, hint, party) => {
    let out = null;
    if (/OUT|INTER|IGST|CENTRAL/.test(hint)) out = true;
    else if (/\bIN\b|INTRA|LOCAL|WITHIN/.test(hint)) out = false;
    else if (ownState && Number(party.STATE_CODE)) out = ownState !== Number(party.STATE_CODE);
    else note(`${at}: CGST / SGST / IGST are blank and the state is not known; taken as CGST + SGST.`);
    if (out) return [0, 0, gst];
    const c = r2(gst / 2);
    return [c, r2(gst - c), 0];
  };
  /** Item lines of a sale / purchase bill, with their totals. */
  const billLines = (g, table, entNo, lotKey, billTaxable, billGst) => {
    const at = `${g.rows[0].at}: bill ${g.billNo}`;
    const made = [];
    let taxable = 0;
    let gst = 0;
    g.rows.forEach((r, idx) => {
      const itemNm = r.str('Item Name', 'Product Name');
      const qty = r.num('Qty / Mtrs', 'Qty', 'Mtrs', 'Meters');
      const pcs = r.num('Pcs', 'Pieces');
      const kgs = r.num('Kgs');
      const rate = r.num('Rate');
      const disc = r.num('Discount Amt', 'Discount');
      const unit = r.str('Unit') ? unitCodeOf(r.str('Unit')) : (itemByName.get(itemNm.toLowerCase())?.UNIT_CODE || 1);
      const gross = r.num('Item Amount', 'Amount') || r2(lineQty(unit, qty, pcs, kgs) * rate);
      const lineTaxable = r.num('Item Taxable', 'Taxable') || r2(gross - disc);
      const gstPer = gstRate(r.num('GST %', 'GST Rate'));
      if (!GST_RATES.includes(gstPer)) note(`${r.at}: ${gstPer}% is not a GST rate.`);
      const gstAmt = r.num('GST Amt', 'Item GST') || r2((lineTaxable * gstPer) / 100);
      taxable = r2(taxable + lineTaxable);
      gst = r2(gst + gstAmt);
      if (!itemNm) {
        if (qty || pcs || kgs || rate) problem(`${r.at}: Item Name is blank but quantity / rate is filled.`);
        return;
      }
      // the GST returns read item amount less discount, so a line with only its taxable filled needs the amount too
      const amount = r2(gross || lineTaxable + disc);
      if (Math.abs(r2(amount - disc) - lineTaxable) > 1) problem(`${r.at}: item amount ${amount} less discount ${disc} is not the item taxable ${lineTaxable}.`);
      const it = ensureItem(itemNm, { unit: r.str('Unit'), category: r.str('SGC', 'Category'), gstPer });
      const line = {
        CO_PATH: defaultPath,
        ENT_NO: entNo,
        SR_NO: idx + 1,
        ITEM_CODE: it.ITEM_CODE,
        UNIT_CODE: unit,
        IT_PCS: pcs,
        IT_QTY: qty,
        IT_QTY1: qty,
        IT_KGS: kgs,
        IT_RATE: rate,
        IT_AMOUNT: amount,
        DIS_AMT1: r2(disc),
        DIS_AMT2: 0,
        RD_AMT1: 0,
        ADD_AMT1: 0,
        IT_TAXABLE: r2(lineTaxable),
        TOT_GST_P: gstPer,
        TOT_GST_A: r2(gstAmt),
        IT_NET_AMOUNT: r2(lineTaxable + gstAmt),
        SGC: sgcOf(r.str('SGC'), it),
        [lotKey]: r.str('Lot No'),
      };
      tables[table].push(line);
      made.push(line);
    });
    if (made.length && billTaxable && Math.abs(taxable - billTaxable) > MAX_ROUND) problem(`${at} - item lines come to ${taxable} but Bill Taxable is ${billTaxable}. Put any bill discount in the lines' Discount Amt.`);
    if (made.length && billGst && gst && Math.abs(gst - billGst) > MAX_ROUND) problem(`${at} - GST of the lines comes to ${gst} but CGST + SGST + IGST is ${billGst}.`);
    if (made.length && billGst && !gst) {
      const slab = slabOf(billGst, taxable);
      if (!slab) note(`${at} has GST but its lines have no GST %; GST returns will show no rate for it.`);
      for (const l of made) {
        l.TOT_GST_P = slab;
        l.TOT_GST_A = r2((l.IT_TAXABLE * slab) / 100);
        l.IT_NET_AMOUNT = r2(l.IT_TAXABLE + l.TOT_GST_A);
      }
    }
    return { taxable, gst };
  };
  const saleBillMap = new Map();
  const purBillMap = new Map();
  const osBillMap = new Map();
  const millBillMap = new Map();
  const jobBillMap = new Map();

  // 5. Opening_Bills -> T_OS_BILL (last year pending bills; no T_TRANDATA)
  let osEnt = 1;
  for (const r of osBillRows) {
    const rawType = r.str('Type', 'Bill Type').toUpperCase();
    let spo = '';
    if (/^S(ALES?)?\b|CUSTOMER|DEBTOR/.test(rawType)) spo = 'S';
    else if (/^P$|PURCHASE|SUPPLIER|CREDITOR/.test(rawType)) spo = 'P';
    else if (/^J$|PROCESS|MILL/.test(rawType)) spo = 'J';
    else if (/^W$|JOB|WORK|WEAV/.test(rawType)) spo = 'W';
    const partyNm = r.str('Party Name', 'Account Name', 'Customer Name', 'Supplier Name');
    const billNo = r.str('Bill No', 'Invoice No');
    const billDate = r.date('Bill Date', 'Date');
    const billAmt = r2(r.num('Bill Amount', 'Net Amount', 'Bill Net', 'Net'));
    if (!spo) { problem(`${r.at}: Type "${rawType}" is not understood. Use Sales, Purchase, Mill or Job Work.`); continue; }
    if (!partyNm || !billNo || !billDate || billAmt <= 0) { problem(`${r.at}: Party Name, Bill No, Bill Date and a positive Bill Amount are required.`); continue; }
    if (billDate >= year.from) { problem(`${r.at}: bill ${billNo} is dated ${dmy(billDate)}, inside the year being imported. Opening_Bills is only for bills before ${dmy(year.from)}.`); continue; }
    const party = ensureAccount(partyNm, { grac: spo === 'S' ? 42 : spo === 'J' ? 38 : spo === 'W' ? 48 : 35 });
    const bookNm = r.str('Book Name', 'Book');
    const book = (bookNm && ensureAccount(bookNm, { known: true, grac: spo === 'S' ? 50 : 60, bookCd: spo === 'S' ? 1 : 2 }))
      || (spo === 'S' ? sysAcc.sales : sysAcc.purchase);
    const pending = r.get('Pending Amount', 'Pending', 'Balance') === '' ? billAmt : r2(r.num('Pending Amount', 'Pending', 'Balance'));
    if (pending < 0 || pending > billAmt + 0.01) { problem(`${r.at}: Pending Amount ${pending} must be between 0 and the Bill Amount ${billAmt}.`); continue; }
    if (getBill(osBillMap, party.AC_CODE, billNo)) { problem(`${r.at}: opening bill ${billNo} of "${partyNm}" is in the sheet twice.`); continue; }
    const cgst = r.num('CGST');
    const sgst = r.num('SGST');
    const igst = r.num('IGST');
    const osRow = {
      CO_PATH: defaultPath,
      ENT_NO: osEnt++,
      SPO: spo,
      AC_CODE: party.AC_CODE,
      TR_CODE: book.AC_CODE,
      NCBILL_NO: billNo,
      BILL_DATE: billDate,
      TAXABLE_AMT: r2(r.num('Taxable Amount', 'Taxable') || billAmt - cgst - sgst - igst),
      CGST_AMT: r2(cgst),
      SGST_AMT: r2(sgst),
      IGST_AMT: r2(igst),
      NET_TOT: billAmt,
      REC_AMT: r2(billAmt - pending),
      RG_AMT: 0,
      PEND: pending > 0.01 ? 'P' : 'N',
    };
    tables.T_OS_BILL.push(osRow);
    setBill(osBillMap, party.AC_CODE, billNo, osRow);
  }

  // Group multi-row Sales / Purchase bills by key
  const groupBillRows = (rows, partyWord, perParty) => {
    const groups = [];
    const byKey = new Map();
    const seen = new Map();
    for (const r of rows) {
      const billNo = r.str('Bill No', 'Supplier Bill No', 'Invoice No', 'NCBILL_NO');
      const partyNm = r.str('Customer Name', 'Supplier Name', 'Party Name', 'Account Name');
      const billDate = r.date('Bill Date', 'Date');
      const bookNm = r.str('Book Name', 'Book');
      if (!billNo || !partyNm || !billDate) { problem(`${r.at}: Bill No, Bill Date and ${partyWord} Name are required on every row.`); continue; }
      if (!inYear(billDate, r.at)) continue;
      const key = [billDate, bookNm, partyNm, billNo].join('|').toLowerCase();
      if (!byKey.has(key)) {
        // one sale number per book, one bill number per supplier: a second one is a mistake in the date or name
        const numberKey = [perParty ? partyNm : bookNm, billNo].join('|').toLowerCase();
        const other = seen.get(numberKey);
        if (other) problem(`${r.at}: bill ${billNo} is also on ${other.rows[0].at} (${dmy(other.billDate)}, ${other.partyNm}). Rows of one bill must have the same date, party and book.`);
        const g = { billNo, billDate, partyNm, bookNm, rows: [] };
        seen.set(numberKey, g);
        byKey.set(key, g);
        groups.push(g);
      }
      byKey.get(key).rows.push(r);
    }
    return groups;
  };
  /** The sales / purchase book named on a bill. */
  const billBook = (g, grac, bookCd, fallback) => {
    if (!g.bookNm) return fallback;
    const book = ensureAccount(g.bookNm, { known: true, grac, bookCd, rowFinish: 'F' });
    if ([...PARTY_GROUPS, 10, 11, 12].includes(book.GRAC_CODE)) problem(`${g.rows[0].at}: Book Name "${g.bookNm}" is a ${groupName(book.GRAC_CODE)} account, not a ${bookCd === 1 ? 'sales' : 'purchase'} book.`);
    else if (book.BOOK_CD === 0) {
      book.BOOK_CD = bookCd;
      book.ROW_FINISH = book.ROW_FINISH || 'F';
    }
    return book;
  };

  // 6. Sales -> T_SALES + T_SL_ITEM + T_TRANDATA (1SL)
  let slEnt = 1;
  for (const g of groupBillRows(salesRows, 'Customer', false)) {
    const coPath = defaultPath;
    const entNo = slEnt++;
    const head = g.rows[0];
    const cust = ensureAccount(g.partyNm, { grac: 42 });
    const book = billBook(g, 50, 1, sysAcc.sales);
    const brokerNm = head.str('Broker');
    const broker = brokerNm ? ensureAccount(brokerNm, { grac: 45 }) : null;
    const stCode = ensureStation(head.str('Station', 'City'));
    const trnsCode = ensureTransport(head.str('Transport'));

    let cgst = head.num('CGST');
    let sgst = head.num('SGST');
    let igst = head.num('IGST');
    const typeHint = head.str('Invoice Type', 'Type').toUpperCase();
    const sums = billLines(g, 'T_SL_ITEM', entNo, 'REF_LOTNO', head.num('Bill Taxable'), r2(cgst + sgst + igst));
    const taxable = r2(head.num('Bill Taxable') || sums.taxable);
    if (!cgst && !sgst && !igst && sums.gst > 0) [cgst, sgst, igst] = splitGst(head.at, sums.gst, typeHint, cust);
    const tcs = head.num('TCS Amt', 'TCS');
    const otherAddLess = head.num('Other Add/Less (+/-)', 'Other Add/Less', 'Add/Less');
    const parts = r2(taxable + cgst + sgst + igst + tcs + otherAddLess);
    const net = r2(head.num('Bill Net', 'Net Amount', 'Net') || parts + head.num('Round Off'));
    if (net <= 0) problem(`${head.at}: bill ${g.billNo} has no amount.`);
    const roundOff = roundOffOf(`${head.at}: bill ${g.billNo}`, parts, head.num('Round Off'), net);
    // B2B / B2C comes from the customer's GSTIN, as the GST returns decide it
    const registered = str(cust.NW_GST_NO).length === 15 && !/UNREG|B2C/.test(typeHint);
    if (!registered && /B2B|^REG/.test(typeHint)) note(`${head.at}: bill ${g.billNo} is marked ${typeHint} but "${g.partyNm}" has no valid GSTIN; it will be B2C.`);
    const tyCode = /EXPORT/.test(typeHint) ? 6 : /EXEMPT|NIL/.test(typeHint) ? 4 : registered ? (igst > 0 ? 2 : 1) : (igst > 0 ? 5 : 3);

    const saleDoc = {
      CO_PATH: coPath,
      ENT_NO: entNo,
      SRAL_NO: entNo,
      NCBILL_NO: g.billNo,
      BILL_DATE: g.billDate,
      AC_CODE: cust.AC_CODE,
      TR_CODE: book.AC_CODE,
      BR_CODE: broker?.AC_CODE || 0,
      ST_CODE: stCode,
      TRNS_CODE: trnsCode,
      TY_CODE: tyCode,
      TAXABLE_AMT: r2(taxable),
      SUB_TOT: r2(taxable),
      CGST_AMT: r2(cgst),
      SGST_AMT: r2(sgst),
      IGST_AMT: r2(igst),
      ROUND_OFF: r2(roundOff),
      TCS_PER: head.num('TCS %'),
      TCS_AMT: r2(tcs),
      AMT_1: otherAddLess >= 0 ? r2(otherAddLess) : r2(-otherAddLess),
      PM_1: otherAddLess < 0 ? '-' : '+',
      NET_TOT: r2(net),
      DUE_DAYS: head.num('Due Days'),
      LR_NO: head.str('LR No'),
      LR_DATE: head.date('LR Date'),
      NCCHLN_NO: head.str('Challan No'),
      ORD_NO: head.str('Order No'),
      EWAY_NO: head.str('E-Way No'),
    };
    tables.T_SALES.push(saleDoc);
    setBill(saleBillMap, cust.AC_CODE, g.billNo, saleDoc);

    const lines = [
      { acc: cust, side: 'Dr', amount: net, contra: book },
      { acc: book, side: 'Cr', amount: taxable, contra: cust },
      { acc: sysAcc.cgstOut, side: 'Cr', amount: cgst, contra: cust },
      { acc: sysAcc.sgstOut, side: 'Cr', amount: sgst, contra: cust },
      { acc: sysAcc.igstOut, side: 'Cr', amount: igst, contra: cust },
      { acc: sysAcc.tcsCol, side: 'Cr', amount: tcs, contra: cust },
    ];
    if (otherAddLess > 0) lines.push({ acc: sysAcc.otherChg, side: 'Cr', amount: otherAddLess, contra: cust });
    if (otherAddLess < 0) lines.push({ acc: sysAcc.otherChg, side: 'Dr', amount: -otherAddLess, contra: cust });
    if (roundOff) lines.push({ acc: sysAcc.roundOff, side: roundOff > 0 ? 'Cr' : 'Dr', amount: Math.abs(roundOff), contra: cust });
    postEntry(coPath, '1SL', entNo, g.billDate, g.billNo, lines, `Sales ${g.billNo}`);
  }

  // 7. Purchase -> T_PURCHASE + T_PU_ITEM + T_TRANDATA (1PU)
  let puEnt = 1;
  for (const g of groupBillRows(purchaseRows, 'Supplier', true)) {
    const coPath = defaultPath;
    const entNo = puEnt++;
    const head = g.rows[0];
    const sup = ensureAccount(g.partyNm, { grac: 35 });
    const book = billBook(g, 60, 2, sysAcc.purchase);

    let cgst = head.num('CGST');
    let sgst = head.num('SGST');
    let igst = head.num('IGST');
    const typeHint = head.str('Purchase Type', 'Type').toUpperCase();
    const sums = billLines(g, 'T_PU_ITEM', entNo, 'IT_DISC4', head.num('Bill Taxable'), r2(cgst + sgst + igst));
    const taxable = r2(head.num('Bill Taxable') || sums.taxable);
    if (!cgst && !sgst && !igst && sums.gst > 0) [cgst, sgst, igst] = splitGst(head.at, sums.gst, typeHint, sup);
    const gst = r2(cgst + sgst + igst);
    const tds = head.num('TDS Amt', 'TDS');
    if (tds) note(`${head.at}: TDS ${tds} of purchase bill ${g.billNo} is kept on the bill only. To take it off the supplier's balance, enter it in the TDS column of the payment in Vouchers.`);
    const tcs = head.num('TCS Amt', 'TCS');
    const otherAddLess = head.num('Other Add/Less (+/-)', 'Other Add/Less', 'Add/Less');
    const rcm = /^(Y|YES|TRUE|RCM)$/i.test(head.str('Reverse Charge', 'RCM'));
    const typedNet = r2(head.num('Bill Net', 'Net Amount', 'Net'));
    const beforeGst = r2(taxable + tcs + otherAddLess);
    // reverse charge: the GST is ours to pay, not the supplier's
    const rcmGst = rcm && gst > 0 && (!typedNet || Math.abs(typedNet - beforeGst) <= MAX_ROUND) ? gst : 0;
    const parts = r2(beforeGst + gst - rcmGst);
    const net = r2(typedNet || parts + head.num('Round Off'));
    if (net <= 0) problem(`${head.at}: bill ${g.billNo} has no amount.`);
    const roundOff = roundOffOf(`${head.at}: bill ${g.billNo}`, parts, head.num('Round Off'), net);
    const tyCode = /EXEMPT|NIL/.test(typeHint) ? 4 : str(sup.NW_GST_NO).length === 15 || gst > 0 ? (igst > 0 ? 2 : 1) : 3;
    const sralNo = head.num('Serial / Entry No', 'Serial No') || entNo;
    const puDoc = {
      CO_PATH: coPath,
      ENT_NO: entNo,
      SRAL_NO: sralNo,
      NCBILL_NO: g.billNo,
      ORD_NO: head.str('Portal Bill No (2B)', 'Portal Bill No', 'ORD_NO'),
      BILL_DATE: g.billDate,
      AC_CODE: sup.AC_CODE,
      TR_CODE: book.AC_CODE,
      TY_CODE: tyCode,
      TAXABLE_AMT: r2(taxable),
      SUB_TOT: r2(taxable),
      CGST_AMT: r2(cgst),
      SGST_AMT: r2(sgst),
      IGST_AMT: r2(igst),
      ROUND_OFF: r2(roundOff),
      T_TDS_AMT: r2(tds),
      TCS_AMT: r2(tcs),
      RVRS_CHRG_YN: rcm ? 'Y' : 'N',
      T_ADD: otherAddLess > 0 ? r2(otherAddLess) : 0,
      T_LESS: otherAddLess < 0 ? r2(-otherAddLess) : 0,
      ITC_ELIGI: head.str('ITC Eligibility', 'ITC') || 'Eligible',
      CHLN_NO: head.str('Challan No'),
      LR_NO: head.str('LR No'),
      NET_TOT: r2(net),
    };
    tables.T_PURCHASE.push(puDoc);
    setBill(purBillMap, sup.AC_CODE, g.billNo, puDoc);

    const lines = [
      { acc: book, side: 'Dr', amount: taxable, contra: sup },
      { acc: sysAcc.cgstIn, side: 'Dr', amount: cgst, contra: sup },
      { acc: sysAcc.sgstIn, side: 'Dr', amount: sgst, contra: sup },
      { acc: sysAcc.igstIn, side: 'Dr', amount: igst, contra: sup },
      { acc: sysAcc.tcsCol, side: 'Dr', amount: tcs, contra: sup },
      { acc: sup, side: 'Cr', amount: net, contra: book },
    ];
    if (otherAddLess) lines.push({ acc: sysAcc.otherChg, side: otherAddLess > 0 ? 'Dr' : 'Cr', amount: Math.abs(otherAddLess), contra: sup });
    if (rcmGst) lines.push({ acc: ensureAccount('GST PAYABLE (REVERSE CHARGE)', { known: true, grac: 4 }), side: 'Cr', amount: rcmGst, contra: sup });
    if (roundOff) lines.push({ acc: sysAcc.roundOff, side: roundOff > 0 ? 'Dr' : 'Cr', amount: Math.abs(roundOff), contra: sup });
    postEntry(coPath, '1PU', entNo, g.billDate, g.billNo, lines, `Purchase ${g.billNo}`);
  }

  // 8. Mill & Job Work (I_MILL_CH / I_MILL_GP / I_MILL_IT & I_JOB_ISSUE / I_JOB_RECEIPT / I_JOB_REC_IT)
  const KINDS = {
    Mill: { sp: '1JB', tdsSp: '1JOB', grac: 38, exp: sysAcc.procExp, issue: tables.I_MILL_CH, head: tables.I_MILL_GP, line: tables.I_MILL_IT, bills: millBillMap, word: 'Process' },
    Job: { sp: '1WK', tdsSp: '1WK', grac: 48, exp: sysAcc.jobExp, issue: tables.I_JOB_ISSUE, head: tables.I_JOB_RECEIPT, line: tables.I_JOB_REC_IT, bills: jobBillMap, word: 'Jobwork' },
  };
  const millRows = [];
  for (const r of millJobRows) {
    const typ = r.str('Type').toUpperCase();
    const kind = /JOB/.test(typ) ? 'Job' : /MILL|PROCESS|DYE|PRINT/.test(typ) ? 'Mill' : '';
    const isIssue = /ISS|SEND|SENT/.test(typ);
    const isRec = /REC/.test(typ);
    if (!kind || isIssue === isRec) { problem(`${r.at}: Type "${typ}" is not understood. Use Mill Issue, Mill Receive, Jobwork Issue or Jobwork Receive.`); continue; }
    const partyNm = r.str('Party Name', 'Mill Name', 'Job Worker');
    const itemNm = r.str('Item Name', 'Grey Item');
    const chNo = r.str('Challan No', 'Job Card No');
    const dt = r.date('Date', 'Challan Date');
    const qty = r.num('Qty / Mtrs', 'Qty', 'Mtrs');
    if (!partyNm || !itemNm || !chNo || !dt) { problem(`${r.at}: Challan No, Date, Party Name and Item Name are required.`); continue; }
    if (isIssue && dt < year.from) { problem(`${r.at}: challan ${chNo} was sent on ${dmy(dt)}, before the year. Leave this issue row out (goods at the mill go in Items > Mill Opening Qty); only its receive row is needed.`); continue; }
    if (!inYear(dt, r.at)) continue;
    const party = ensureAccount(partyNm, { grac: KINDS[kind].grac });
    millRows.push({ r, kind, isIssue, party, partyNm, chNo, dt, qty, item: ensureItem(itemNm, { category: 'Grey' }) });
  }
  // every issue first: the sheet may list a receive above its issue
  const issues = new Map(); // kind|party|challan -> issue rows
  for (const x of millRows.filter((m) => m.isIssue)) {
    const { r, kind, party, chNo } = x;
    const list = KINDS[kind].issue;
    const doc = {
      CO_PATH: defaultPath,
      ENT_NO: list.length + 1,
      ...(kind === 'Job' ? { NO_SR: 1 } : {}),
      AC_CODE: party.AC_CODE,
      ITEM_CODE: x.item.ITEM_CODE,
      CHLN_DATE: x.dt,
      NCCHLN_NO: chNo,
      CHLN_NO: chNo,
      LOT_NO: r.str('Lot No'),
      PU_BILLNO: r.str('Purchase Bill No'),
      ISS_PCS: r.num('Pcs'),
      ISS_QTY: x.qty,
      ISS_KGS: r.num('Kgs'),
      PU_RATE: r.num('Purchase Rate'),
      JOB_RATE: r.num('Job Rate', 'Rate'),
      REMARK_1: r.str('Narration'),
    };
    list.push(doc);
    const k = `${kind}|${party.AC_CODE}|${chNo.toLowerCase()}`;
    issues.set(k, [...(issues.get(k) || []), doc]);
  }
  const openingChallan = new Map(); // goods sent before the year: an entry number no issue of this year has
  const received = new Map(); // one bill per party + bill no, with every challan row it covers
  for (const x of millRows.filter((m) => !m.isIssue)) {
    const { r, kind, party, item, chNo } = x;
    const chKey = `${kind}|${party.AC_CODE}|${chNo.toLowerCase()}`;
    const all = issues.get(chKey) || [];
    const lot = r.str('Lot No').toLowerCase();
    let hit = all.filter((d) => d.ITEM_CODE === item.ITEM_CODE);
    if (hit.length > 1 && lot) hit = hit.filter((d) => d.LOT_NO.toLowerCase() === lot);
    if (all.length && hit.length !== 1) {
      problem(`${r.at}: challan ${chNo} of "${x.partyNm}" has ${all.length} issue row(s) and ${hit.length || 'none'} of them match item "${item.ITEM_NAME}"${lot ? ' and its lot' : ''}. Write the same item (and Lot No) as on the issue row.`);
      continue;
    }
    if (hit[0] && x.dt < hit[0].CHLN_DATE) { problem(`${r.at}: challan ${chNo} is received on ${dmy(x.dt)}, before it was sent (${dmy(hit[0].CHLN_DATE)}).`); continue; }
    if (hit[0]) {
      x.sndEnt = hit[0].ENT_NO;
      x.sndSr = hit[0].NO_SR || 0;
    } else {
      const k = `${chKey}|${item.ITEM_CODE}`;
      if (!openingChallan.has(k)) openingChallan.set(k, 900001 + openingChallan.size);
      x.sndEnt = openingChallan.get(k);
      x.sndSr = 0;
      x.opening = true;
      note(`${r.at}: no issue row for challan ${chNo} of "${x.partyNm}"; taken as goods sent before ${dmy(year.from)}.`);
    }
    const billNo = r.str('Bill No');
    const billDate = r.date('Bill Date') || x.dt;
    if (!inYear(billDate, r.at)) continue;
    const k = billNo ? `${kind}|${party.AC_CODE}|${billNo.toLowerCase()}` : `row|${r.at}`;
    if (!received.has(k)) received.set(k, { kind, party, partyNm: x.partyNm, billNo: billNo || chNo, hasBill: !!billNo, billDate, rows: [] });
    const b = received.get(k);
    if (b.billDate !== billDate) problem(`${r.at}: ${kind} bill ${billNo} has two dates (${dmy(b.billDate)} and ${dmy(billDate)}).`);
    b.rows.push(x);
  }
  for (const b of received.values()) {
    const K = KINDS[b.kind];
    const { party, billNo, billDate } = b;
    const at = b.rows[0].r.at;
    const entNo = K.head.length + 1;
    const total = (...cols) => r2(b.rows.reduce((t, x) => t + x.r.num(...cols), 0));
    const taxable = total('Taxable Charges', 'Taxable', 'Amount');
    const cgst = total('CGST');
    const sgst = total('SGST');
    const igst = total('IGST');
    const tds = total('TDS Amt', 'TDS');
    const typedRound = total('Round Off');
    const parts = r2(taxable + cgst + sgst + igst);
    const net = total('Net Bill Amt', 'Net Amount', 'Net') || r2(parts + typedRound);
    const roundOff = roundOffOf(`${at}: ${b.kind} bill ${billNo}`, parts, typedRound, net);
    if (net > 0 && !b.hasBill) problem(`${at}: charges are filled but Bill No is blank.`);
    if (b.rows.length > 1 && net > 0) note(`${b.kind} bill ${billNo} of "${b.partyNm}" covers ${b.rows.length} challan rows; their charges were added up to ${net}.`);
    K.head.push({
      CO_PATH: defaultPath,
      ENT_NO: entNo,
      AC_CODE: party.AC_CODE,
      TR_CODE: K.exp.AC_CODE,
      BILL_DATE: billDate,
      NCBILL_NO: billNo,
      SRAL_NO: entNo,
      A2_BILLNO: b.rows.map((x) => x.r.str('Portal Bill No (2B)', 'Portal Bill No')).find(Boolean) || '',
      TAXABLE_AMT: taxable,
      SUB_TOT: taxable,
      CGST_AMT: cgst,
      SGST_AMT: sgst,
      IGST_AMT: igst,
      TDS_PER: taxable ? r2((tds / taxable) * 100) : 0,
      TDS_AMT: tds,
      ROUND_OFF: roundOff,
      NET_TOT: net,
      ...(b.kind === 'Mill' ? { SGC: '1' } : {}),
    });
    b.rows.forEach((x, i) => {
      const { r } = x;
      const finNm = r.str('Finished Item Name', 'Finish Item');
      const fin = finNm ? ensureItem(finNm, { category: 'Finish' }) : x.item;
      const shortQty = r.num('Shortage Qty', 'Shortage');
      const plainQty = r.num('Plain Qty');
      const pcs = r.num('Pcs');
      K.line.push({
        CO_PATH: defaultPath,
        ENT_NO: entNo,
        SR_NO: i + 1,
        SND_ENTNO: x.sndEnt,
        ...(b.kind === 'Job' ? { SND_ENT_SRNO: x.sndSr } : {}),
        ...(x.opening ? { XL_CHLN: x.chNo } : {}),
        ITEM_CODE: x.item.ITEM_CODE,
        GP_CODE: fin.ITEM_CODE,
        REC_QTY: x.qty,
        SND_QTY: r2(x.qty + shortQty + plainQty),
        ...(b.kind === 'Job' ? { SHORT_QTY: shortQty, SHORT_PCS: r.num('Short Pcs') } : { SH_TG: shortQty }),
        PLAIN_QTY: plainQty,
        IT_PCS: pcs,
        GP_PCS: pcs,
        REC_KGS: r.num('Kgs'),
        IT_RATE: r.num('Job Rate', 'Rate'),
        IT_AMOUNT: r2(r.num('Taxable Charges', 'Taxable', 'Amount')),
        LOTNO: r.str('Lot No'),
      });
    });
    if (net <= 0) continue;
    setBill(K.bills, party.AC_CODE, billNo, K.head[K.head.length - 1]);
    const lines = [
      { acc: K.exp, side: 'Dr', amount: taxable, contra: party },
      { acc: sysAcc.cgstIn, side: 'Dr', amount: cgst, contra: party },
      { acc: sysAcc.sgstIn, side: 'Dr', amount: sgst, contra: party },
      { acc: sysAcc.igstIn, side: 'Dr', amount: igst, contra: party },
      { acc: party, side: 'Cr', amount: r2(net - tds), contra: K.exp },
      { acc: sysAcc.tdsPay, side: 'Cr', amount: tds, contra: party },
    ];
    if (roundOff) lines.push({ acc: sysAcc.roundOff, side: roundOff > 0 ? 'Dr' : 'Cr', amount: Math.abs(roundOff), contra: party });
    postEntry(defaultPath, K.sp, entNo, billDate, billNo, lines, `${K.word} ${billNo}`);
    if (tds > 0) {
      tables.T_TDS_BOOK.push({ CO_PATH: defaultPath, AC_CODE: party.AC_CODE, HD_CODE: sysAcc.tdsPay.AC_CODE, SP_TYPE: K.tdsSp, XX_ENT: entNo, ENT_DATE: billDate, NCBILL_NO: billNo, AMOUNT: taxable, TDS_PER: taxable ? r2((tds / taxable) * 100) : 0, TDS_AMT: tds, REMARK_1: b.rows[0].r.str('Narration') });
    }
  }

  // The bill a voucher / note settles, always one of the same party. due = what the bill still needs.
  const targetIn = {
    S: (ac, no) => { const b = getBill(saleBillMap, ac, no); return b && { sp: '1SL', ent: b.ENT_NO, date: b.BILL_DATE, amt: b.NET_TOT, due: b.NET_TOT }; },
    P: (ac, no) => { const b = getBill(purBillMap, ac, no); return b && { sp: '1PU', ent: b.ENT_NO, date: b.BILL_DATE, amt: b.NET_TOT, due: b.NET_TOT }; },
    M: (ac, no) => { const b = getBill(millBillMap, ac, no); return b && { sp: '1JB', ent: b.ENT_NO, date: b.BILL_DATE, amt: b.NET_TOT, due: r2(b.NET_TOT - b.TDS_AMT), jobBill: true }; },
    J: (ac, no) => { const b = getBill(jobBillMap, ac, no); return b && { sp: '1WK', ent: b.ENT_NO, date: b.BILL_DATE, amt: b.NET_TOT, due: r2(b.NET_TOT - b.TDS_AMT), jobBill: true }; },
    O: (ac, no) => { const b = getBill(osBillMap, ac, no); return b && { sp: '1LAST', ent: b.ENT_NO, date: b.BILL_DATE, amt: b.NET_TOT, due: r2(b.NET_TOT - b.REC_AMT), osRow: b, jobBill: ['J', 'W'].includes(b.SPO) }; },
  };
  const isOnAccount = (t) => !str(t) || /^ON\s*-?\s*ACC|^ADVANCE$/i.test(str(t));
  const resolveTarget = (billNo, billType, preferSide, acCode) => {
    const t = str(billType).toUpperCase();
    const named = /OPEN|LAST|OLD/.test(t) ? 'O' : /MILL|PROC/.test(t) ? 'M' : /JOB|WORK/.test(t) ? 'J' : /SAL/.test(t) ? 'S' : /PUR/.test(t) ? 'P' : '';
    for (const k of `${named}${preferSide === 'S' ? 'SO' : 'PMJOS'}`) {
      const hit = targetIn[k](acCode, billNo);
      if (hit) return hit;
    }
    return null;
  };
  const notFound = (at, billNo, partyNm) => {
    const codes = new Set();
    for (const m of [saleBillMap, purBillMap, osBillMap, millBillMap, jobBillMap]) {
      for (const k of m.keys()) if (k.slice(k.indexOf('|') + 1) === str(billNo).toLowerCase()) codes.add(Number(k.slice(0, k.indexOf('|'))));
    }
    const who = [...codes].slice(0, 3).map(nameOfCode).join(', ');
    return `${at}: bill "${billNo}" not found for "${partyNm}"${who ? ` - that number belongs to ${who}` : ' in Sales, Purchase, Opening_Bills or Mill_Job'}.`;
  };

  // 9. Notes & Returns -> T_SL_RETU / T_SLR_ITEM or T_JV_GST / T_JV_GST_BILL + T_TRANDATA
  const noteGroups = new Map();
  for (const r of noteRows) {
    const typ = r.str('Type').toUpperCase();
    const noteNo = r.str('Note / Return No', 'Note No', 'Return No', 'Bill No');
    const dt = r.date('Date', 'Note Date');
    const partyNm = r.str('Party Name', 'Account Name');
    if (!typ || !noteNo || !dt || !partyNm) { problem(`${r.at}: Type, Note / Return No, Date and Party Name are required.`); continue; }
    if (!inYear(dt, r.at)) continue;
    const isSalesReturn = /SALES?\s*RET/.test(typ);
    const credit = isSalesReturn || /CREDIT|\bCN\b/.test(typ);
    const debit = /DEBIT|\bDN\b|PUR\w*\s*RET/.test(typ);
    const grac = accByName.get(partyNm.toLowerCase())?.GRAC_CODE;
    const side = /SALE|CUST/.test(typ) ? 'S' : /PUR|SUPP/.test(typ) ? 'P' : grac === 42 ? 'S' : [35, 38, 48].includes(grac) ? 'P' : '';
    if (credit === debit || !side) { problem(`${r.at}: Type "${typ}" is not understood. Use Sales Return, Purchase Return, Sales Credit Note, Sales Debit Note, Purchase Credit Note or Purchase Debit Note.`); continue; }
    const k = [isSalesReturn, side, credit, noteNo, partyNm, dt].join('|').toLowerCase();
    if (!noteGroups.has(k)) noteGroups.set(k, { typ, noteNo, dt, partyNm, side, credit, isSalesReturn, rows: [] });
    noteGroups.get(k).rows.push(r);
  }
  let retEnt = 1;
  let noteEnt = 1;
  for (const g of noteGroups.values()) {
    const { noteNo, dt, partyNm, rows } = g;
    const at = rows[0].at;
    const sale = g.side === 'S';
    const total = (...cols) => r2(rows.reduce((t, r) => t + r.num(...cols), 0)); // several item rows make one note
    const first = (...cols) => rows.map((r) => r.str(...cols)).find(Boolean) || '';
    const taxable = total('Taxable', 'Taxable Amount');
    const cgst = total('CGST');
    const sgst = total('SGST');
    const igst = total('IGST');
    const tds = total('TDS');
    const typedRound = total('Round Off');
    const parts = r2(taxable + cgst + sgst + igst);
    const net = total('Net Amount', 'Net') || r2(parts + typedRound);
    if (net <= 0) { problem(`${at}: note ${noteNo} has no amount.`); continue; }
    const roundOff = roundOffOf(`${at}: note ${noteNo}`, parts, typedRound, net);
    const origNo = first('Original Bill No');
    const party = ensureAccount(partyNm, { grac: sale ? 42 : 35 });
    const tgt = isOnAccount(origNo) ? null : resolveTarget(origNo, '', g.side, party.AC_CODE);
    if (!tgt && !isOnAccount(origNo)) note(`${notFound(at, origNo, partyNm)} Note ${noteNo} is kept without a bill.`);

    if (g.isSalesReturn) {
      const entNo = retEnt++;
      if (tds) problem(`${at}: TDS is not used on a sales return.`);
      tables.T_SL_RETU.push({
        CO_PATH: defaultPath,
        ENT_NO: entNo,
        SRAL_NOSR: 0,
        NCBILL_NO: noteNo,
        BILL_DATE: dt,
        AC_CODE: party.AC_CODE,
        TR_CODE: sysAcc.salesReturn.AC_CODE,
        XX_ENT: tgt?.ent || 0,
        OLD_NEW: tgt?.osRow ? 'O' : 'N',
        TAXABLE_AMT: taxable,
        SUB_TOT: taxable,
        CGST_AMT: cgst,
        SGST_AMT: sgst,
        IGST_AMT: igst,
        ROUND_OFF: roundOff,
        NET_TOT: net,
      });
      if (tgt) settle(tgt, origNo, partyNm, net);
      rows.forEach((r, i) => {
        const itNm = r.str('Item Name');
        if (!itNm) return;
        const it = ensureItem(itNm, {});
        const amt = r2(r.num('Taxable', 'Taxable Amount'));
        const gst = r2(r.num('CGST') + r.num('SGST') + r.num('IGST'));
        tables.T_SLR_ITEM.push({ CO_PATH: defaultPath, ENT_NO: entNo, SR_NO: i + 1, ITEM_CODE: it.ITEM_CODE, UNIT_CODE: it.UNIT_CODE, SGC: sgcOf('', it), IT_PCS: r.num('Pcs'), IT_QTY: r.num('Qty'), IT_QTY1: r.num('Qty'), IT_RATE: r.num('Rate'), IT_AMOUNT: amt, IT_TAXABLE: amt, TOT_GST_P: slabOf(gst, amt), TOT_GST_A: gst });
      });
      const lines = [
        { acc: sysAcc.salesReturn, side: 'Dr', amount: taxable, contra: party },
        { acc: sysAcc.cgstOut, side: 'Dr', amount: cgst, contra: party },
        { acc: sysAcc.sgstOut, side: 'Dr', amount: sgst, contra: party },
        { acc: sysAcc.igstOut, side: 'Dr', amount: igst, contra: party },
        { acc: party, side: 'Cr', amount: net, contra: sysAcc.salesReturn, onAccount: !tgt },
      ];
      if (roundOff) lines.push({ acc: sysAcc.roundOff, side: roundOff > 0 ? 'Dr' : 'Cr', amount: Math.abs(roundOff), contra: party });
      postEntry(defaultPath, '1SL_RT', entNo, dt, noteNo, lines, `Sales Return ${noteNo}`);
      continue;
    }

    if (rows.some((r) => r.num('Qty') || r.num('Pcs'))) note(`${at}: ${g.typ} ${noteNo} changes the accounts and GST, not the stock.`);
    const otherNm = first('Income/Expense Ledger', 'Ledger');
    const otherAcc = (otherNm && ensureAccount(otherNm, { grac: g.credit ? 60 : 50 }))
      || (sale ? (g.credit ? sysAcc.salesReturn : sysAcc.sales) : (g.credit ? sysAcc.purchase : sysAcc.purchaseReturn));
    const entNo = noteEnt++;
    tables.T_JV_GST.push({
      CO_PATH: defaultPath,
      ENT_NO: entNo,
      SL_PU: g.side,
      EXP_INC: g.credit ? 'C' : 'E',
      VOU_NO: noteNo,
      ENT_DATE: dt,
      NCBILL_NO: origNo,
      BILL_DATE: tgt?.date || '',
      A2_BILLNO: first('Portal Bill No'),
      DR_CODE: (g.credit ? otherAcc : party).AC_CODE,
      CR_CODE: (g.credit ? party : otherAcc).AC_CODE,
      DR_AMOUNT: taxable,
      CR_AMOUNT: taxable,
      CGST_AMT: cgst,
      SGST_AMT: sgst,
      IGST_AMT: igst,
      TOTGST_PER: slabOf(cgst + sgst + igst, taxable),
      ROUND_OFF: roundOff,
      TDS_AMT: tds,
      NET_AMOUNT: net,
      FINAL_AMT: r2(net - tds),
      HSN_CODE: first('HSN'),
      Reason_IssNote: first('Reason'),
      REMARK_1: first('Narration'),
    });
    const reduces = sale === g.credit; // sales credit note / purchase debit note take money off a bill
    if (tgt && reduces) {
      // NEW = 'O': last year's purchase / mill / job bill (JSM's way); last year's sale is 1LAST
      const old = tgt.osRow && tgt.osRow.SPO !== 'S';
      tables.T_JV_GST_BILL.push({ CO_PATH: defaultPath, ENT_NO: entNo, VOU_NO: noteNo, SP_TYPE: old ? { P: '1PU', J: '1JB', W: '1WK' }[tgt.osRow.SPO] : tgt.sp, XX_ENT: tgt.ent, INVOICE: origNo, ADJUST: r2(net - tds), NEW: old ? 'O' : 'N' });
      settle(tgt, origNo, partyNm, r2(net - tds));
    }
    const own = g.credit ? 'Cr' : 'Dr'; // the party's side
    const opp = g.credit ? 'Dr' : 'Cr';
    const onAccount = !(tgt && reduces);
    const [cg, sg, ig] = sale ? [sysAcc.cgstOut, sysAcc.sgstOut, sysAcc.igstOut] : [sysAcc.cgstIn, sysAcc.sgstIn, sysAcc.igstIn];
    const tdsAcc = sale ? sysAcc.tdsRec : sysAcc.tdsPay;
    const lines = [
      { acc: party, side: own, amount: net, contra: otherAcc, onAccount },
      { acc: otherAcc, side: opp, amount: taxable, contra: party },
      { acc: cg, side: opp, amount: cgst, contra: party },
      { acc: sg, side: opp, amount: sgst, contra: party },
      { acc: ig, side: opp, amount: igst, contra: party },
      { acc: party, side: opp, amount: tds, contra: tdsAcc, onAccount },
      { acc: tdsAcc, side: own, amount: tds, contra: party },
    ];
    if (roundOff) lines.push({ acc: sysAcc.roundOff, side: roundOff > 0 ? opp : own, amount: Math.abs(roundOff), contra: party });
    postEntry(defaultPath, '1JVGST', entNo, dt, noteNo, lines, `${g.typ} ${noteNo}`);
  }

  // 10. Cash/Bank Vouchers (Receipts & Payments) -> T_CASH_MN + T_CASH_RPD + T_TRANDATA (1CB)
  const vGroups = new Map();
  for (const r of voucherRows) {
    const vouNo = r.str('Voucher No', 'No');
    const dt = r.date('Date', 'Voucher Date');
    const typ = r.str('Type', 'Voucher Type').toUpperCase();
    const bookNm = r.str('Book Name', 'Bank / Cash', 'Book');
    const partyNm = r.str('Party Name', 'Account Name');
    if (!vouNo || !dt || !partyNm) { problem(`${r.at}: Voucher No, Date and Party Name are required.`); continue; }
    const rec = /^R$|REC/.test(typ);
    const pay = /^P$|PAY|PMT/.test(typ);
    if (rec === pay) { problem(`${r.at}: Type "${typ}" is not understood. Use Receipt or Payment (contra and journal go in Journal_Contra).`); continue; }
    if (!inYear(dt, r.at)) continue;
    const k = [dt, rec, bookNm, partyNm, vouNo].join('|').toLowerCase();
    if (!vGroups.has(k)) vGroups.set(k, { vouNo, dt, isRec: rec, bookNm, partyNm, rows: [] });
    vGroups.get(k).rows.push(r);
  }
  const moneyBook = (vg, head) => {
    if (vg.bookNm) {
      const b = ensureAccount(vg.bookNm, { grac: /CASH/i.test(vg.bookNm) ? 11 : 10, bookCd: 3 });
      if (![10, 11, 12].includes(b.GRAC_CODE)) problem(`${head.at}: Book Name "${vg.bookNm}" is a ${groupName(b.GRAC_CODE)} account, not a bank or cash account.`);
      return b;
    }
    const cash = /CASH/i.test(head.str('Mode'));
    const own = sheetAccounts.filter((a) => (cash ? a.GRAC_CODE === 11 : [10, 12].includes(a.GRAC_CODE)));
    if (own.length !== 1) problem(`${head.at}: Book Name is blank. Write the bank or cash account of voucher ${vg.vouNo}.`);
    return own[0] || (cash ? sysAcc.cash : sysAcc.bank);
  };
  /**
   * The money of a voucher, and what each row puts on its bill. With several rows the sheet either repeats the
   * voucher total on every row or gives each row its own part; where the two cannot be told apart it is asked.
   */
  const voucherMoney = (rows, at) => {
    const amts = rows.map((x) => x.amt).filter(Boolean);
    const sum = r2(amts.reduce((t, a) => t + a, 0));
    const same = amts.every((a) => a === amts[0]);
    const bills = rows.filter((x) => x.bill);
    if (rows.length === 1) {
      const [x] = rows;
      if (x.bill && !x.adj) x.adj = x.amt;
      return x.amt || x.adj;
    }
    if (bills.some((x) => x.adj)) {
      const blank = bills.find((x) => !x.adj);
      if (blank) { problem(`${blank.r.at}: fill Bill Adjust Amt for bill ${blank.billNo}.`); return null; }
      const adjusted = r2(bills.reduce((t, x) => t + x.adj, 0));
      if (!amts.length) return adjusted;
      return same && Math.abs(sum - adjusted) > 0.01 && adjusted <= amts[0] + 0.01 ? amts[0] : sum;
    }
    if (same || amts.length < rows.length) {
      problem(bills.length
        ? `${at} has ${rows.length} rows but no Bill Adjust Amt, so it is not clear how much went to each bill. Fill Bill Adjust Amt on every row.`
        : `${at} has ${rows.length} on-account rows. Keep one row with the total.`);
      return null;
    }
    for (const x of bills) x.adj = x.amt;
    return sum;
  };

  let cbEnt = 1;
  for (const vg of vGroups.values()) {
    const head = vg.rows[0];
    const at = `${head.at}: voucher ${vg.vouNo}`;
    const party = ensureAccount(vg.partyNm, { grac: vg.isRec ? 42 : 35 });
    const book = moneyBook(vg, head);
    const rows = vg.rows.map((r) => {
      const billNo = r.str('Bill No', 'Invoice No');
      return { r, billNo, bill: !isOnAccount(billNo), amt: r2(r.num('Amount', 'Cash / Bank Amt', 'Total Amount')), adj: r2(r.num('Bill Adjust Amt', 'Adjust', 'Bill Amount Adjusted')), disc: r2(r.num('Discount')), tds: r2(r.num('TDS')) };
    });
    const cash = voucherMoney(rows, at);
    if (cash === null) continue;
    if (!(cash > 0)) { problem(`${at} has no amount.`); continue; }
    const bills = rows.filter((x) => x.bill);
    const sumOf = (list, f) => r2(list.reduce((t, x) => t + x[f], 0));
    const adjusted = sumOf(bills, 'adj');
    if (adjusted > cash + 0.01) { problem(`${at}: bills are adjusted for ${adjusted} but the amount is only ${cash}.`); continue; }

    const entNo = cbEnt++;
    for (const x of bills) {
      const tgt = resolveTarget(x.billNo, x.r.str('Bill Type'), vg.isRec ? 'S' : 'P', party.AC_CODE);
      if (!tgt) { problem(`${notFound(x.r.at, x.billNo, vg.partyNm)} Check the number, or write ON ACCOUNT.`); continue; }
      // a mill / job bill carries its own TDS (as in JSM); the voucher's is not taken off it again
      if (x.tds && tgt.jobBill) { problem(`${x.r.at}: TDS of mill / job bill ${x.billNo} goes in Mill_Job > TDS Amt, not in the voucher.`); continue; }
      settle(tgt, x.billNo, vg.partyNm, r2(x.adj + x.disc + x.tds));
      tables.T_CASH_RPD.push({ CO_PATH: defaultPath, ENT_NO: entNo, SR_NO: rows.indexOf(x) + 1, SP_TYPE: tgt.sp, XX_ENT: tgt.ent, INVOICE: x.billNo, BILL_DATE: tgt.date, BILL_AMT: tgt.amt, OUT_AMT: tgt.amt, ADJUST: x.adj, TOT_DISC: r2(-x.disc), TDS_AMT: x.tds });
    }
    tables.T_CASH_MN.push({
      CO_PATH: defaultPath,
      ENT_NO: entNo,
      REC_PAY: vg.isRec ? 'R' : 'P',
      AC_CODE: party.AC_CODE,
      TR_CODE: book.AC_CODE,
      REC_DATE: vg.dt,
      NCSRAL_NO: vg.vouNo,
      SRAL_NO: entNo,
      REC_AMT: cash,
      CHQ_NO: head.str('Cheque No'),
      XL_MODE: ['Cash', 'UPI', 'NEFT', 'RTGS', 'Cheque'].find((m) => m.toLowerCase() === head.str('Mode').toLowerCase()) || '',
      CHQ_DATE: head.date('Cheque Date'),
      ACC_BILL: bills.length ? 'B' : 'A',
      REMARK_1: head.str('Narration'),
    });
    const disc = sumOf(rows, 'disc');
    const tds = sumOf(rows, 'tds');
    const onBills = r2(adjusted + sumOf(bills, 'disc') + sumOf(bills, 'tds'));
    const onAcc = r2(cash + disc + tds - onBills); // what no bill took stays on account, so Outstanding and ledger agree
    if (bills.length && onAcc > 0.01 && PARTY_GROUPS.includes(party.GRAC_CODE)) note(`${at}: ${onAcc} is not against any bill; kept on account.`);
    const money = vg.isRec ? 'Dr' : 'Cr';
    const other = vg.isRec ? 'Cr' : 'Dr';
    postEntry(defaultPath, '1CB', entNo, vg.dt, vg.vouNo, [
      { acc: book, side: money, amount: cash, contra: party },
      { acc: sysAcc.discount, side: money, amount: disc, contra: party },
      { acc: vg.isRec ? sysAcc.tdsRec : sysAcc.tdsPay, side: money, amount: tds, contra: party },
      { acc: party, side: other, amount: onBills, contra: book },
      { acc: party, side: other, amount: onAcc, contra: book, onAccount: true },
    ], head.str('Narration') || `${vg.isRec ? 'Receipt' : 'Payment'} ${vg.vouNo}`);
  }

  // 11. Journal & Contra -> T_TRANDATA (1JV) with strict balance verification
  const jvGroups = new Map();
  for (const r of journalRows) {
    const vouNo = r.str('Voucher No', 'JV No', 'No');
    const dt = r.date('Date');
    const accNm = r.str('Account Name', 'Ledger Name', 'Account');
    const side = sideOf(r.str('Dr / Cr', 'DrCr', 'Type'));
    const amt = r2(r.num('Amount'));
    if (!vouNo || !dt || !accNm || !side || amt <= 0) { problem(`${r.at}: Voucher No, Date, Account Name, Dr / Cr and a positive Amount are required.`); continue; }
    if (!inYear(dt, r.at)) continue;
    const k = `${dt}|${vouNo.toLowerCase()}`;
    if (!jvGroups.has(k)) jvGroups.set(k, { vouNo, dt, rows: [] });
    jvGroups.get(k).rows.push({ accNm, side, amt, narration: r.str('Narration', 'Contra / Narration') });
  }
  let jvEnt = 1;
  for (const jv of jvGroups.values()) {
    const coPath = defaultPath;
    const entNo = jvEnt++;
    const drSum = r2(jv.rows.filter((x) => x.side === 'Dr').reduce((s, x) => s + x.amt, 0));
    const crSum = r2(jv.rows.filter((x) => x.side === 'Cr').reduce((s, x) => s + x.amt, 0));
    if (Math.abs(drSum - crSum) > 0.01) {
      problem(`Journal voucher "${jv.vouNo}" (${dmy(jv.dt)}) does not balance: Debit ₹${drSum} vs Credit ₹${crSum}.`);
      continue;
    }
    const lines = jv.rows.map((x) => {
      const acc = ensureAccount(x.accNm, {});
      // a journal names no bill: on a party it stands on account (JSM: ACC_PAY A, OPEN_CLOSE P)
      return { acc, side: x.side, amount: x.amt, remark: x.narration, onAccount: PARTY_GROUPS.includes(acc.GRAC_CODE) };
    });
    postEntry(coPath, '1JV', entNo, jv.dt, jv.vouNo, lines, jv.rows[0]?.narration || `JV ${jv.vouNo}`);
  }

  // 12. What the operator should look at before importing (none of these stop the import)
  const rs = (n) => `₹${r2(n).toLocaleString('en-IN')}`;
  const few = (list, n = 8) => `${list.slice(0, n).join(', ')}${list.length > n ? ` and ${list.length - n} more` : ''}`;
  if (accByName.get('abc textile traders')?.NW_GST_NO === '24AABCA1234F1Z5' || accByName.get('laxmi dyeing & printing')?.NW_GST_NO === '24AABCL9988M1Z1') {
    warnings.unshift("The template's sample rows (ABC TEXTILE TRADERS ...) are still in this file. Delete them from every sheet, or they will be imported as real data.");
  }
  const autoByGroup = new Map();
  for (const a of autoAccounts) autoByGroup.set(a.grac, [...(autoByGroup.get(a.grac) || []), a.name]);
  for (const [grac, names] of autoByGroup) note(`${names.length} name(s) not in the Accounts sheet will be created under ${groupName(grac)}: ${few(names)}. If one is a spelling mistake, correct it first.`);
  if (autoItems.length) note(`${autoItems.length} item(s) not in the Items sheet will be created: ${few(autoItems)}. If one is a spelling mistake, correct it first.`);

  const opDr = r2(tables.MST_AC_MAST.filter((a) => a.OP_DRCR === 'Dr').reduce((t, a) => t + a.OP_BAL, 0));
  const opCr = r2(tables.MST_AC_MAST.filter((a) => a.OP_DRCR === 'Cr').reduce((t, a) => t + a.OP_BAL, 0));
  if (Math.abs(opDr - opCr) > 1) note(`Opening balances do not match: Dr ${rs(opDr)} and Cr ${rs(opCr)}, difference ${rs(opDr - opCr)}. This is right only if it is your opening stock.`);

  const osOf = new Map();
  for (const b of tables.T_OS_BILL) osOf.set(b.AC_CODE, r2((osOf.get(b.AC_CODE) || 0) + (b.SPO === 'S' ? 1 : -1) * (b.NET_TOT - b.REC_AMT)));
  const osDiff = [];
  const noBills = [];
  for (const a of tables.MST_AC_MAST.filter((x) => [35, 38, 42, 48].includes(x.GRAC_CODE))) {
    const op = a.OP_DRCR === 'Dr' ? a.OP_BAL : -a.OP_BAL;
    if (!osOf.has(a.AC_CODE)) { if (Math.abs(op) > 1) noBills.push(a.AC_NAME); } else if (Math.abs(osOf.get(a.AC_CODE) - op) > 1) osDiff.push(`${a.AC_NAME} (opening ${rs(op)}, bills ${rs(osOf.get(a.AC_CODE))})`);
  }
  if (osDiff.length) note(`Opening balance and Opening_Bills differ for ${osDiff.length} party(s): ${few(osDiff, 5)}.`);
  if (noBills.length) note(`${noBills.length} party(s) have an opening balance but no bill in Opening_Bills, so Outstanding will not list it: ${few(noBills)}.`);

  const over = [...settled.values()].filter((x) => x.sum > x.due + 1).map((x) => `${x.billNo} of ${x.partyNm} (due ${rs(x.due)}, settled ${rs(x.sum)})`);
  if (over.length) note(`${over.length} bill(s) are settled for more than their amount: ${few(over, 5)}.`);

  for (const sh of readSheets) {
    const extra = new Set();
    for (const r of sh.rows) {
      for (const [k, v] of Object.entries(r.raw)) if (k !== '__row' && !/^__EMPTY/.test(k) && !sh.ctx.used.has(normKey(k)) && str(v) !== '' && str(v) !== '0') extra.add(k);
    }
    if (extra.size) note(`${sh.name}: these columns are not imported: ${few([...extra])}.`);
  }

  if (errors.length) return { tables, header: null, trailer: null, ndjsonBuffer: null, errors, warnings }; // nothing to import

  // Serialize to JSM v1 gzipped NDJSON package
  const header = {
    _: 'header',
    format: 'mern-migration-package',
    version: 1,
    source: 'EXCEL',
    extractedAt: new Date().toISOString(),
    companies: J_COMPANY,
  };
  const ndjsonLines = [JSON.stringify(header)];
  const trailerCounts = {};
  let totalRows = 0;
  for (const [tableName, rows] of Object.entries(tables)) {
    trailerCounts[tableName] = rows.length;
    for (let idx = 0; idx < rows.length; idx += 1) {
      ndjsonLines.push(JSON.stringify({ _: 'row', t: tableName, k: `${tableName}:${idx}`, r: rows[idx] }));
      totalRows += 1;
    }
  }
  const trailer = { _: 'trailer', tables: trailerCounts, totalRows };
  ndjsonLines.push(JSON.stringify(trailer));
  const ndjsonBuffer = zlib.gzipSync(Buffer.from(ndjsonLines.join('\n') + '\n', 'utf8'), { level: 1 });

  return { tables, header, trailer, ndjsonBuffer, errors, warnings };
}

module.exports = { buildJsmPackageFromSheets, parseDate, num, resolveGroupCode };
