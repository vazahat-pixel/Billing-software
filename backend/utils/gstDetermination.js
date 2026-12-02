/**
 * GSTIN / place-of-supply determination — Sprint 4.2
 * Never hardcode state; derive from GSTIN first 2 digits or configured stateCode.
 */

const STATE_CODES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab',
  '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '25': 'Daman and Diu', '26': 'Dadra and Nagar Haveli',
  '27': 'Maharashtra', '28': 'Andhra Pradesh', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh (New)',
  '38': 'Ladakh', '97': 'Other Territory',
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function normalizeGstin(gstin) {
  return String(gstin || '').trim().toUpperCase();
}

function validateGstin(gstin) {
  const g = normalizeGstin(gstin);
  if (!g) return { ok: false, reason: 'GSTIN empty' };
  if (g.length !== 15) return { ok: false, reason: 'GSTIN must be 15 characters' };
  if (!GSTIN_REGEX.test(g)) return { ok: false, reason: 'GSTIN format invalid' };
  return { ok: true, gstin: g, stateCode: g.substring(0, 2) };
}

function stateCodeFromGstin(gstin) {
  const g = normalizeGstin(gstin);
  if (g.length >= 2) return normalizeStateCode(g.substring(0, 2));
  return '';
}

function stateNameFromCode(code) {
  return STATE_CODES[normalizeStateCode(code)] || STATE_CODES[code] || '';
}

/** Supply natures that are never derived from geography. */
const SPECIAL_GST_TYPES = new Set(['Exempt', 'NilRated', 'ZeroRated', 'Export', 'NonGST']);

/** Normalize "24", 24, "3" → "24" / "03"; ignore non-numeric state names. */
function normalizeStateCode(raw) {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.slice(-2).padStart(2, '0');
}

/**
 * Determine CGST+SGST vs IGST from company vs party GSTIN/state.
 * When both state codes are known, geography wins over a manual IGST/CGST force
 * (wrong IN/OUT selection must not corrupt filings). Special types (Exempt/Export/…)
 * are always honoured. Manual IGST/CGST force applies only when geography is unknown.
 */
function determineGstType({ companyGstin, companyStateCode, partyGstin, partyStateCode, forceType }) {
  if (SPECIAL_GST_TYPES.has(forceType)) return forceType;

  const companyCode = normalizeStateCode(companyStateCode) || stateCodeFromGstin(companyGstin);
  const partyCode = stateCodeFromGstin(partyGstin) || normalizeStateCode(partyStateCode);

  if (companyCode && partyCode) {
    return companyCode === partyCode ? 'CGST+SGST' : 'IGST';
  }

  if (forceType === 'IGST' || forceType === 'CGST+SGST') return forceType;
  // Default intra-state when unknown
  return 'CGST+SGST';
}

function placeOfSupply({ partyGstin, partyStateCode, companyStateCode }) {
  const code = stateCodeFromGstin(partyGstin) || normalizeStateCode(partyStateCode) || normalizeStateCode(companyStateCode) || '';
  return {
    stateCode: code,
    stateName: stateNameFromCode(code),
  };
}

/**
 * Compute tax components from taxable + rate + type.
 */
/**
 * @param {'split-total'|'half-rate'} splitMode how CGST/SGST are derived on intra-state supply.
 *   'split-total' (default, existing behaviour): round the full tax, then halve it — the two
 *      components always add back to that rounded total.
 *   'half-rate': charge each component at half the rate on the taxable value, rounding each
 *      independently. This is what the reference ERP does (85,714.29 @ 5% -> 2,142.86 + 2,142.86
 *      = 4,285.72, where 'split-total' yields 4,285.71). Differences are at most one paise.
 */
function computeTaxComponents(taxableAmount, gstRate, gstType, cessRate = 0, splitMode = 'split-total') {
  const taxable = Number(Number(taxableAmount || 0).toFixed(2));
  const rate = Number(gstRate || 0);
  const cessR = Number(cessRate || 0);
  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let cess = 0;

  if (gstType === 'IGST' || gstType === 'ZeroRated' || gstType === 'Export') {
    igst = Number(((taxable * rate) / 100).toFixed(2));
  } else if (gstType === 'Exempt' || gstType === 'NilRated' || gstType === 'NonGST') {
    // zero
  } else if (splitMode === 'half-rate') {
    cgst = Number(((taxable * (rate / 2)) / 100).toFixed(2));
    sgst = Number(((taxable * (rate / 2)) / 100).toFixed(2));
  } else {
    const total = Number(((taxable * rate) / 100).toFixed(2));
    cgst = Number((total / 2).toFixed(2));
    sgst = Number((total - cgst).toFixed(2));
  }
  if (cessR > 0) {
    cess = Number(((taxable * cessR) / 100).toFixed(2));
  }

  const gstAmount = Number((cgst + sgst + igst).toFixed(2));
  return { taxableAmount: taxable, cgst, sgst, igst, cess, gstAmount, gstType, gstRate: rate };
}

function periodKey(date = new Date()) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function periodBounds(period) {
  // period: YYYY-MM (defaults to current period if omitted)
  const p = String(period || periodKey());
  const [y, m] = p.split('-').map(Number);
  const startDate = new Date(y, m - 1, 1);
  const endDate = new Date(y, m, 0, 23, 59, 59, 999);
  return { startDate, endDate, financialYear: m >= 4 ? `${y}-${String(y + 1).slice(2)}` : `${y - 1}-${String(y).slice(2)}` };
}

function filingPeriodFp(period) {
  // GST portal fp: MMYYYY (defaults to current period if omitted)
  const p = String(period || periodKey());
  const [y, m] = p.split('-');
  return `${m}${y}`;
}

/**
 * CBIC Notification No. 12/2024 - Central Tax (dated 10th July 2024, effective August 2024 return period)
 * amended Rule 59(4)(b), reducing the threshold for invoice-wise reporting of inter-state supplies
 * to unregistered persons in Table 5 (B2CL) of GSTR-1 from Rs. 2.5 Lakh to Rs. 1 Lakh.
 */
const B2CL_REVISED_DATE = new Date('2024-08-01T00:00:00.000Z');

function b2clThreshold(date) {
  if (!date) return 100000;
  const d = new Date(date);
  if (isNaN(d.getTime())) return 100000;
  return d >= B2CL_REVISED_DATE ? 100000 : 250000;
}

module.exports = {
  STATE_CODES,
  GSTIN_REGEX,
  SPECIAL_GST_TYPES,
  B2CL_REVISED_DATE,
  b2clThreshold,
  normalizeGstin,
  validateGstin,
  stateCodeFromGstin,
  stateNameFromCode,
  normalizeStateCode,
  determineGstType,
  placeOfSupply,
  computeTaxComponents,
  periodKey,
  periodBounds,
  filingPeriodFp,
};

