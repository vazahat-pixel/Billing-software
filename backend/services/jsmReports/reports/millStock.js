'use strict';

/**
 * JSM: Rpt_Mill_Stock ("Mill Stock Report", grid MILL_STOCK).
 * Lists mill challans with per-receipt finish pcs/qty and balance pcs/qty/amount,
 * with range by Date / Chal No / Mill Lot No / Pu Bill No, Pending / Clear / All status,
 * Including Last Year, and 5 grouping modes matching MILL_STOCK variants 1..5.
 */
const { loadProcessStockRows } = require('../sources/processStock');
const { orderRows, inList, inDateRange, round } = require('../jcEngine');

const GROUPS = {
  1: { variant: 1, title: 'Report : Mill Stock Detail', cols: [], displays: [] },
  2: { variant: 2, title: 'Report : Mill Stock Mill Wise', cols: ['AC_NAME'], displays: ['MILL'] },
  3: { variant: 3, title: 'Report : Mill Stock Item Wise', cols: ['ITEM_NAME'], displays: ['ITEM'] },
  4: { variant: 4, title: 'Report : Mill Stock Weaver Wise', cols: ['PU_NAME'], displays: ['PU.PARTY'] },
  5: { variant: 5, title: 'Item + Mill Stock Item Wise', cols: ['ITEM_NAME', 'AC_NAME'], displays: ['ITEM', 'MILL'] },
};

const numOf = (v) => {
  const n = Number(String(v ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

function toMillStockRow(r) {
  return {
    ENT_NO: r.CO_ENT_NO || r.ENT_NO || '',
    NCCHLN_NO: r.NCCHLN_NO || '',
    AC_CODE: '',
    AC_NAME: r.MILL_NAME || '',
    PU_NAME: r.PURCHASE_PARTY || '',
    LOT_NO: r.LOT_NO || '',
    CHLN_DATE: r.CHLN_DATE || null,
    BILL_NO: r.PU_BILLNO || '',
    RE_FINISH: r.RE_FINISH === 'R' ? 'R' : '',
    ITEM_NAME: r.ITEM_NAME || '',
    ISS_PCS: Number(r.ISS_PCS || 0),
    ISS_QTY: round(r.ISS_QTY || 0),
    SRAL_NO: Number(r.SRAL_NO || 0),
    NCBILL_NO: r.NCBILL_NO || r.PU_BILLNO || '',
    BILL_DATE: r.BILL_DATE || null,
    PU_RATE: round(r.PU_RATE || 0),
    PENDING: r.PENDING === 'PENDING' ? 'P' : 'C',
    RREC_PCS: Number(r.R_REC_PCS || 0),
    RREC_QTY: round(r.R_FNS_REC_QTY || 0),
    GREC_QTY: round(r.TOT_GRY_REC_QTY || 0),
    RBAL_PCS: Number(r.TOT_BAL_PCS || 0),
    RBAL_QTY: round(r.TOT_BAL_QTY || 0),
    RBAL_AMT: round(r.TOT_BAL_AMT || 0),
    __chNo: Number(r.CHLN_NO || numOf(r.NCCHLN_NO)),
    __lotNo: numOf(r.LOT_NO),
    __billNo: numOf(r.PU_BILLNO),
  };
}

async function run(companyId, p = {}, deps = {}) {
  const raw = deps.rows || await loadProcessStockRows(companyId, { kind: 'Mill' });
  let rows = raw;

  const rangeBy = p.rangeBy || 'date';
  if (rangeBy === 'date') {
    rows = inDateRange(rows, 'CHLN_DATE', p.includeLastYear ? null : p.from, p.to);
  } else {
    const f = numOf(p.noFrom);
    const t = numOf(p.noTo);
    const field = rangeBy === 'challan' ? 'NCCHLN_NO' : rangeBy === 'lot' ? 'LOT_NO' : 'PU_BILLNO';
    if (f || t) {
      rows = rows.filter((r) => {
        const v = numOf(r[field]);
        return (!f || v >= f) && (!t || v <= t);
      });
    }
  }

  const st = String(p.status || 'pending').toLowerCase();
  if (st.startsWith('p') || st === '1') rows = rows.filter((r) => r.PENDING === 'PENDING');
  else if (st.startsWith('c') || st === '2') rows = rows.filter((r) => r.PENDING === 'CLEAR');

  rows = inList(rows, 'MILL_NAME', p.mills);
  rows = inList(rows, 'PURCHASE_PARTY', p.purParties);
  rows = inList(rows, 'ITEM_NAME', p.items);

  const g = GROUPS[Number(p.groupMode || 1)] || GROUPS[1];
  const mapped = rows.map(toMillStockRow);
  const sortOrder = [...g.cols, 'CHLN_DATE', '__chNo', 'NCCHLN_NO', 'ENT_NO', 'BILL_DATE', 'SRAL_NO'];
  const period = rangeBy === 'date'
    ? `PERIOD : From ${p.includeLastYear ? '(Inc.Last Year)' : (p.fromText || p.from || '')}  To  ${p.toText || p.to || ''}`
    : rangeBy === 'challan'
      ? `Between Ch.No. : ${p.noFrom || ''} To ${p.noTo || ''}`
      : rangeBy === 'lot'
        ? `Between Ml.Lot No. : ${p.noFrom || ''} To ${p.noTo || ''}`
        : `Between Bill No. : ${p.noFrom || ''} To ${p.noTo || ''}`;

  return {
    rows: orderRows(mapped, sortOrder),
    grid: {
      layout: 'MILL_STOCK',
      variant: g.variant,
      groupColumns: g.cols,
      groupDisplays: g.displays,
      primaryDetailColumn: 'ENT_NO',
      captions: {},
      title: g.title,
      period,
      pageWise: false,
    },
  };
}

async function options(companyId) {
  const rows = await loadProcessStockRows(companyId, { kind: 'Mill' });
  const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))].sort((a, b) => String(a).localeCompare(String(b)));
  return { mills: u('MILL_NAME'), items: u('ITEM_NAME'), purParties: u('PURCHASE_PARTY') };
}

module.exports = { run, options };
