import { toIsoDate } from '../winforms.js';

/**
 * JSM: Reports › Final Reports › Trail Balance (Rpt_Trail_Bal_101).
 * A  X-Current / Y-Opening
 * B  1 Double (Liabilities = credit balances | Assets = debit balances) · 2 Single · 3 Single Group Wise Total ·
 *    4 Summary (Opening, Debit, Credit, Closing) · 5 Double Group (with each head's total)
 * C  A Group Wise · B Alphabet · C Schedule Wise
 * The tick list holds the account heads (JSM fills it from MST_ACG_MAST); nothing ticked = all heads.
 * Screen opens the report; Print sends it to the printer; File saves it as PDF; Excel saves a workbook.
 */
export default {
  form: 'Rpt_Trail_Bal_101',
  lists: { lst_vw1: 'heads' },
  runButtons: ['btn_screen', 'btn_print', 'btn_word', 'Btn_Zoomin_Rpt'],
  defaults: ({ fyFrom, fyTo }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    Rdbtn_Current: true,
    Rdbtn_B2: true,
    Rdbtn_C1: true,
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_dt_from),
    to: toIsoDate(s.txt_dt_to),
    fromText: s.txt_dt_from,
    toText: s.txt_dt_to,
    opening: Boolean(s.Rdbtn_Opening),
    format: s.Rdbtn_B1 ? '1' : s.Rdbtn_B3 ? '3' : s.Rdbtn_B4 ? '4' : s.Rdbtn_B5 ? '5' : '2',
    orderBy: s.Rdbtn_C2 ? '2' : s.Rdbtn_C3 ? '3' : '1',
    withZero: Boolean(s.chk_zero),
    heads: s.lst_vw1 || [],
  }),
  fallbackColumns: {
    JSM_VW_TR_BAL: [
      { field: 'AC_NAME', caption: 'Account_Name', kind: 'C', len: 30 },
      { field: 'DR_AMOUNT', caption: 'Debit', kind: 'N', dec: 2, total: true, len: 15 },
      { field: 'CR_AMOUNT', caption: 'Credit', kind: 'N', dec: 2, total: true, len: 15 },
    ],
    JSM_VW_TR_BAL_SUMMARY: [
      { field: 'AC_NAME', caption: 'Account_Name', kind: 'C', len: 30 },
      { field: 'OP_DR', caption: 'Opening Dr', kind: 'N', dec: 2, total: true, len: 15 },
      { field: 'OP_CR', caption: 'Opening Cr', kind: 'N', dec: 2, total: true, len: 15 },
      { field: 'TR_DEBIT', caption: 'Debit', kind: 'N', dec: 2, total: true, len: 15 },
      { field: 'TR_CREDIT', caption: 'Credit', kind: 'N', dec: 2, total: true, len: 15 },
      { field: 'CL_DR', caption: 'Closing Dr', kind: 'N', dec: 2, total: true, len: 15 },
      { field: 'CL_CR', caption: 'Closing Cr', kind: 'N', dec: 2, total: true, len: 15 },
    ],
  },
};
