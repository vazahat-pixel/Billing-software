'use strict';

/**
 * JSM: Utilities › Missing Series (Stp_Missing_Sl_Cb_Entry): the numbers missing from a book's series.
 * The gaps themselves come from voucherSeriesAuditService; this only lays them out for the report grid.
 */
const { scan } = require('../../voucherSeriesAuditService');

async function run(companyId, p = {}, deps = {}) {
  const found = deps.found || await scan(companyId, {
    module: p.module, book: p.book, recPay: p.recPay, vouOrCheq: p.vouOrCheq, from: p.fromNo, to: p.toNo,
  });
  const range = p.fromNo || p.toNo ? `No. : From ${p.fromNo || 'first'}  To  ${p.toNo || 'last'}` : '';
  return {
    rows: found.rows.map((r) => ({
      MODULE: r.module,
      BOOK: r.book,
      REC_PAY: { R: 'Receipt', P: 'Payment' }[r.recPay] || '',
      MISSING_NO: r.displayNo,
      AFTER_NO: `${r.prefix}${r.betweenAfter}`,
      BEFORE_NO: `${r.prefix}${r.betweenBefore}`,
    })),
    grid: {
      layout: 'JSM_MISSING_SERIES',
      variant: 1,
      groupColumns: [],
      groupDisplays: [],
      captions: {},
      title: `Missing Series — ${p.module || 'All'}${p.vouOrCheq === 'C' ? ' (Cheque No)' : ''}`,
      period: range,
      notice: found.truncated
        ? `${found.totalGaps} numbers are missing; the first ${found.rows.length} are listed. Give From / To to see the rest.`
        : `${found.totalGaps} missing in ${found.totalDocs} entries`,
    },
  };
}

async function options(companyId) {
  const { booksByModule } = await scan(companyId, {});
  return { booksByModule };
}

module.exports = { run, options };
