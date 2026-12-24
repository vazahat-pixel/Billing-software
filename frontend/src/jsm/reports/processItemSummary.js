import { toIsoDate } from '../winforms.js';

/**
 * JSM: Reports › Process Reports › Item Wise Summary (Rpt_Jsm_Process_ItemSummary).
 * Category Wise over the mill receipts, with JSM's Month Wise box — the captured form's controls.
 */
export default {
  form: 'Rpt_Jsm_Process_ItemSummary',
  // Category Wise opens JSM's tick-list window for the lists its choice names (cbo_category_Leave)
  categoryPicks: true,
  lists: { ListView0: 'parties', ListView1: 'items' },
  defaults: ({ fyFrom, fyTo }) => ({
    // the screen's own date boxes are txt_bill_dt_from / txt_bill_dt_to
    txt_bill_dt_from: fyFrom,
    txt_bill_dt_to: fyTo,
    cbo_category: '1-Normal',
    cbo_OrderBy: '1-Name',
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_bill_dt_from ?? s.txt_dt_from),
    to: toIsoDate(s.txt_bill_dt_to ?? s.txt_dt_to),
    fromText: s.txt_bill_dt_from ?? s.txt_dt_from,
    toText: s.txt_bill_dt_to ?? s.txt_dt_to,
    orderBy: s.cbo_OrderBy,
    category: s.cbo_category,
    monthWise: Boolean(s.CheckBox_Month || s.Chk_Month || s.CheckBox_MonthWise),
    printout: s.cbo_printout,
    parties: s.ListView0 || [],
    items: s.ListView1 || [],
  }),
};
