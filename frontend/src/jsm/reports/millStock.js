import { toIsoDate } from '../winforms.js';

/**
 * JSM: Rpt_Mill_Stock ("Mill Stock Report", grid MILL_STOCK).
 * Range by Date / Chal No / Mill Lot No / Pu Bill No, Pending / Clear / All,
 * 1-Normal / 2-Mill / 3-Quality / 4-Pu.Party / 5-Qua+Mill, Mill & Item tick lists.
 */
export default {
  form: 'Rpt_Mill_Stock',
  lists: { lst_vw1: 'mills', lst_vw2: 'items' },
  runButtons: ['btn_screen', 'btn_print', 'btn_word'],
  defaults: ({ fyFrom, fyTo }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    Rdbtn_A1: true,
    Rdbtn_B1: true,
    Rdbtn_C1: true,
    Rdbtn_D1: true,
    chk_lst_yr: true,
  }),
  overrides: (s) => ({
    lst_vw1: { visible: true },
    lst_vw2: { visible: Boolean(s.Rdbtn_C4 || s.Rdbtn_C5 || s.Rdbtn_C1) },
  }),
  toParams: (s) => {
    const rangeBy = s.Rdbtn_A2 ? 'challan' : s.Rdbtn_A3 ? 'lot' : s.Rdbtn_A4 ? 'bill' : 'date';
    const status = s.Rdbtn_B2 ? 'clear' : s.Rdbtn_B3 ? 'all' : 'pending';
    // Note JSM Designer naming: Rdbtn_C4 is "&3- Quality", Rdbtn_C3 is "&4- Pu.Party"
    const groupMode = s.Rdbtn_C2 ? 2 : s.Rdbtn_C4 ? 3 : s.Rdbtn_C3 ? 4 : s.Rdbtn_C5 ? 5 : 1;
    return {
      rangeBy,
      from: toIsoDate(s.txt_dt_from),
      to: toIsoDate(s.txt_dt_to),
      fromText: s.txt_dt_from,
      toText: s.txt_dt_to,
      noFrom: s.txt_from || '',
      noTo: s.txt_to || '',
      includeLastYear: Boolean(s.chk_lst_yr),
      status,
      groupMode,
      mills: s.lst_vw1 || [],
      items: s.lst_vw2 || [],
    };
  },
};
