import { detailConfig } from './detailConfig';

/** JSM Reports › Process Reports › Receipt Detail (Rpt_Process_Receipt_Detail). */
const base = detailConfig({
  form: 'Rpt_Process_Receipt_Detail',
  lists: { ListView0: 'mills', ListView1: 'greyItems', ListView2: 'finishItems', ListView3: 'rates', ListView4: 'desc1' },
  // JSM opens with "1-All" ticked (every receipt, as this report shows)
  defaults: { Js1_Process_typ: 'All', Rdbtn_A1: true },
});
export const RECEIPT_SUM_COLUMNS = [
  { field: 'ZGROUP2', caption: 'GROUP', kind: 'C', len: 26 },
  { field: 'TOT_PCS', caption: 'PCS', kind: 'N', dec: 0, total: true, len: 8 },
  { field: 'SND_QTY', caption: 'SND.QTY', kind: 'N', dec: 2, total: true, len: 11 },
  { field: 'TOT_QTY', caption: 'REC.QTY', kind: 'N', dec: 2, total: true, len: 11 },
  { field: 'FOLD_QTY', caption: 'FOLD.QTY', kind: 'N', dec: 2, total: true, len: 11 },
  { field: 'SH_TG', caption: 'SH.TG', kind: 'N', dec: 2, total: true, len: 9 },
  { field: 'SHORT_QTY', caption: 'SHORT', kind: 'N', dec: 2, total: true, len: 9 },
  { field: 'RN_SHTG', caption: 'SH%', kind: 'N', dec: 2, len: 7 },
  { field: 'TOT_KGS', caption: 'KGS', kind: 'N', dec: 2, total: true, len: 9 },
  { field: 'AVG_RATE', caption: 'AVG.RATE', kind: 'N', dec: 2, len: 9 },
  { field: 'TOT_AMOUNT', caption: 'AMOUNT', kind: 'N', dec: 2, total: true, len: 12 },
];
// From / To Rate, the 1- All / 2- G / 3- K short radios (A.SHORT_QTY >= 0 / < 0) and Summary Reports
export const receiptExtras = (s) => ({
  rateFrom: s.txt_FromRate, rateTo: s.txt_ToRate, summary: Boolean(s.CheckBox_Summary),
  shortType: s.Rdbtn_A2 ? 'gain' : (s.Rdbtn_A3 ? 'short' : undefined),
});
export default {
  ...base,
  fallbackColumns: { JSM_VW_PROCESS_RECEIPT_SUM_REPORT: RECEIPT_SUM_COLUMNS },
  toParams: (s) => ({ ...base.toParams(s), processType: s.Js1_Process_typ, ...receiptExtras(s) }),
};
