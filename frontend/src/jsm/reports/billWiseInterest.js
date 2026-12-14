import { toIsoDate } from '../winforms.js';

const INT_COLS = [
  { field: 'NCBILL_NO', caption: 'BILL.NO', kind: 'C', len: 10 },
  { field: 'BILL_DATE', caption: 'BILL.DT', kind: 'D', len: 10 },
  { field: 'PartyName', caption: 'PRTY.NAME', kind: 'C', len: 24 },
  { field: 'NET_TOT', caption: 'AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'TAXABLE_AMT', caption: 'TAXABLE.AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'R_DATE', caption: 'REC.DT', kind: 'D', len: 10 },
  { field: 'R_AMT', caption: 'REC.AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'OS_DAYS', caption: 'Os.Dy', kind: 'N', dec: 0, len: 7 },
  { field: 'GRS_DAY', caption: 'GrsDy', kind: 'N', dec: 0, len: 7 },
  { field: 'INT_DAYS', caption: 'IntDy', kind: 'N', dec: 0, len: 7 },
  { field: 'INT_RATE', caption: 'IntRate', kind: 'N', dec: 2, len: 8 },
  { field: 'INT_AMT', caption: 'INT.AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'PAID_INT', caption: 'PAID.INTREST', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'FNL_AMT', caption: 'FINAL.AMT', kind: 'N', dec: 2, total: true, len: 13 },
];

// JSM's bill-wise interest screens (Sales / Purchase / Process): Bill No, Bill Dt, Bill Amt, Taxable, Rec.Dt,
// Rec.Amt, Os/Grs/Int days, Int.Rate, Int.Amt, Final Amt — no party or paid-interest column.
const INT_COLS_NEW = INT_COLS.filter((c) => c.field !== 'PartyName' && c.field !== 'PAID_INT')
  .map((c) => ({ ...c, caption: { NET_TOT: 'BILL AMT', TAXABLE_AMT: 'TAXABLE.AMT', OS_DAYS: 'OS.DYS', GRS_DAY: 'GRS.DYS', INT_DAYS: 'INT.DYS', INT_RATE: 'INT.RATE', FNL_AMT: 'FINAL AMT' }[c.field] || c.caption }));
const FALLBACKS = {
  JSM_VW_INT_WISE_SALES_RPT: INT_COLS_NEW,
  RPT_BILLWISE_DETAIL: INT_COLS,
};

// JSM shares one form between the three screens and sets its title from the menu that opened it
function zoomConfig(form, blueprintForm, defaultDays, title) {
  return {
    form,
    title,
    blueprintForm,
    apiForm: form,
    lists: { ListView0: 'parties' },
    defaults: ({ fyFrom, fyTo, today }) => ({
      txt_dt_from: fyFrom,
      txt_dt_to: fyTo,
      txt_till_dt: today,
      txt_rate: '0.00', // JSM's own default on every interest form
      txt_grsdy: '0',
      txt_DayofYear: String(defaultDays),
      Cbo_OnAmt: 'TaxableAmt',
      cbo_status: 'Pending',
      Cbo_OrderBy1: 'PartyName',
      CheckBox_WithLastYear: true,
    }),
    toParams: (s) => ({
      from: toIsoDate(s.txt_dt_from),
      to: toIsoDate(s.txt_dt_to),
      fromText: s.txt_dt_from,
      toText: s.txt_dt_to,
      tillDate: toIsoDate(s.txt_till_dt),
      tillDateText: s.txt_till_dt,
      rate: Number(s.txt_rate || 0) || 0,
      graceDays: Number(s.txt_grsdy || 0) || 0,
      yearDays: Number(s.txt_DayofYear || defaultDays) || defaultDays,
      onAmt: s.Cbo_OnAmt || 'TaxableAmt',
      status: s.cbo_status || 'Pending',
      orderBy1: s.Cbo_OrderBy1 || 'PartyName',
      withLastYear: s.CheckBox_WithLastYear !== false,
      parties: s.ListView0 || [],
    }),
    fallbackColumns: FALLBACKS,
  };
}

export const BILL_WISE_INTEREST_REPORTS = [
  {
    form: 'Rpt_Sales_Interest',
    lists: { lst_vw1: 'parties' },
    defaults: ({ fyFrom, fyTo, today }) => ({
      txt_dt_from: fyFrom,
      txt_dt_to: fyTo,
      txt_till_dt: today,
      txt_rate: '0.00', // JSM's own default on every interest form
      txt_1: '0',
      cbo_status: 'Pending',
      CheckBox_WithLastYear: true,
    }),
    toParams: (s) => ({
      from: toIsoDate(s.txt_dt_from),
      to: toIsoDate(s.txt_dt_to),
      fromText: s.txt_dt_from,
      toText: s.txt_dt_to,
      tillDate: toIsoDate(s.txt_till_dt),
      tillDateText: s.txt_till_dt,
      rate: Number(s.txt_rate || 0) || 0,
      graceDays: Number(s.txt_1 || 0) || 0,
      yearDays: 365,
      onAmt: 'BillAmt',
      status: s.cbo_status || 'Pending',
      onlyUnPaidBill: Boolean(s.CheckBox_UnPaidBill),
      withLastYear: s.CheckBox_WithLastYear !== false,
      parties: s.lst_vw1 || [],
    }),
    fallbackColumns: FALLBACKS,
  },
  zoomConfig('New_Rpt_Sales_Intrest_ZoomIn_New_Sales', 'New_Rpt_Sales_Intrest_ZoomIn_New', 365, 'Sales Bill Wise Interest'),
  zoomConfig('New_Rpt_Sales_Intrest_ZoomIn_New_Purchase', 'New_Rpt_Sales_Intrest_ZoomIn_New', 365, 'Purchase Bill Wise Interest'),
  zoomConfig('New_Rpt_Sales_Intrest_ZoomIn', 'New_Rpt_Sales_Intrest_ZoomIn', 360, 'Process Bill Wise Interest'),
];

