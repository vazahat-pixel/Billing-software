import { toIsoDate } from '../winforms.js';

/**
 * JSM: Reports › Sales › Sales Bill › Rg Pending (Rpt_Sales_Rg_Pend).
 *
 * A bill-date range, a "Rec Date as on" date, the ticked parties and cities, and the four prints
 * — Normal, Party, Broker, City. All four go through Crystal, so there is no STP_REPORT layout
 * and the columns are the ones JSM's own view selects.
 */
// JSM prints Date, BillNo., Party Name, Rg Amt, Rec Amt, Balance, Broker, DAY (Rg_Pending_Report.pdf).
const COLUMNS = [
  { field: 'BILL_DATE', caption: 'DATE', kind: 'D', len: 10 },
  { field: 'INVOICE', caption: 'BILLNO.', kind: 'C', len: 10 },
  { field: 'PARTY', caption: 'PARTY NAME', kind: 'C', len: 26 },
  { field: 'RG_AMT', caption: 'RG AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'REC_RG_TOT', caption: 'REC AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'RG_PEND', caption: 'BALANCE', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'BROKER', caption: 'BROKER', kind: 'C', len: 18 },
  { field: 'DAY', caption: 'DAY', kind: 'N', dec: 0, len: 7 },
];

export default {
  form: 'Rpt_Sales_Rg_Pend',
  lists: { lst_vw1: 'parties', lst_vw2: 'stations' },
  // JSM leaves both account lists empty in "1- Normal" (every bill is printed); the other prints fill them.
  dynamicLists: (s, opts) => (s.Rdbtn_B2 || s.Rdbtn_B3 || s.Rdbtn_B4
    ? { lst_vw1: opts?.parties || [], lst_vw2: opts?.stations || [] }
    : { lst_vw1: [], lst_vw2: [] }),
  defaults: ({ fyFrom, fyTo, today }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    txt_r_dt1: fyFrom,
    txt_r_dt2: today,
    Rdbtn_B1: true,
    // JSM opens With Address and Grand Total at "N"
    txt_1: 'N',
    txt_2: 'N',
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_dt_from),
    to: toIsoDate(s.txt_dt_to),
    fromText: s.txt_dt_from,
    toText: s.txt_dt_to,
    asOn: toIsoDate(s.txt_r_dt2),
    asOnText: s.txt_r_dt2,
    category: s.Rdbtn_B4 ? '4-City' : (s.Rdbtn_B3 ? '3-Broker' : (s.Rdbtn_B2 ? '2-Party' : '1-Normal')),
    parties: s.Rdbtn_B2 || s.Rdbtn_B3 || s.Rdbtn_B4 ? (s.lst_vw1 || []) : [],
    stations: s.Rdbtn_B2 || s.Rdbtn_B3 || s.Rdbtn_B4 ? (s.lst_vw2 || []) : [],
  }),
  fallbackColumns: { JSM_VW_RG_PEND: COLUMNS },
};
