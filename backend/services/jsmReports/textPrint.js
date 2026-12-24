'use strict';

/**
 * JSM prints some reports as a typed page (fixed-width, Courier): the Interest Ledger and the Confirmation Of Account
 * letter. A report sends such a page as grid.print = { title, filename, width, lines: [{ text, bold, big, page }] } and the
 * screen's Preview / Save PDF / Print draw it line by line (frontend utils/reportPrint buildTextPdf).
 */
const money = (v) => Number(v || 0).toFixed(2);
const padL = (v, n) => String(v ?? '').slice(0, n).padStart(n);
const padR = (v, n) => String(v ?? '').slice(0, n).padEnd(n);
const ddmmyy = (d) => { if (!d) return ''; const x = new Date(d); return `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${String(x.getUTCFullYear()).slice(2)}`; };
const dmy = (d) => { if (!d) return ''; const x = new Date(d); return `${String(x.getUTCDate()).padStart(2, '0')}/${String(x.getUTCMonth() + 1).padStart(2, '0')}/${x.getUTCFullYear()}`; };

/** The company's name, address and GST number as JSM heads its printed pages. */
async function companyHead(companyId) {
  const Company = require('../../models/Company');
  const CompanySettings = require('../../models/CompanySettings');
  const [co, st] = await Promise.all([
    Company.findById(companyId).select('name').lean().catch(() => null),
    CompanySettings.findOne({ companyId }).lean().catch(() => null),
  ]);
  const name = String(st?.legalName || co?.name || '').toUpperCase();
  const addr = [st?.address, st?.address2, st?.city].map((s) => String(s || '').trim()).filter(Boolean);
  return { name, address: addr, city: String(st?.city || ''), gstin: String(st?.gstin || ''), pan: String(st?.pan || '') };
}

module.exports = { money, padL, padR, ddmmyy, dmy, companyHead };
