import { toIsoDate } from '../winforms.js';

/**
 * JSM: Others Reports › Outstanding › Debitors / Creditors › Detail
 * (Rpt_Jsm_Os_Sales_Detail / Rpt_Jsm_Os_Purchase_Detail) — the outstanding listing with each
 * bill's item lines under it. Same controls as the Normal screen it sits beside.
 */
const detail = (form) => ({
  form,
  // Category Wise opens JSM's tick-list window for the lists its choice names (cbo_category_Leave)
  categoryPicks: true,
  lists: { ListView0: 'parties', ListView1: 'brokers' },
  defaults: ({ fyFrom, fyTo }) => ({
    txt_bill_dt_from: fyFrom,
    txt_bill_dt_to: fyTo,
    cbo_status: '1-Pending',
    cbo_category: '1-Normal',
    CheckBox_NewYear: true,
    CheckBox_LastYear: true,
    CheckBox_Unadjust: true,
    CheckBox_Address: true,
    CheckBox_Ledger: true,
    CheckBox_Total: true,
    CheckBox_Linning: form.includes('Sales'),
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_bill_dt_from),
    to: toIsoDate(s.txt_bill_dt_to),
    fromText: s.txt_bill_dt_from,
    toText: s.txt_bill_dt_to,
    status: s.cbo_status,
    category: s.cbo_category,
    newYearBill: Boolean(s.CheckBox_NewYear),
    includeLastYear: Boolean(s.CheckBox_LastYear),
    withUnadjust: Boolean(s.CheckBox_Unadjust),
    withAddress: Boolean(s.CheckBox_Address),
    withLedgerBalance: Boolean(s.CheckBox_Ledger),
    lining: Boolean(s.CheckBox_Linning),
    onlyDirectBillClose: Boolean(s.CheckBox_OnlyDirectBillClose),
    onlyPartReceived: Boolean(s.CheckBox_OnlyPart),
    onlyRgPending: Boolean(s.CheckBox_WithRg),
    dueDaysMin: s.txt_Due_Days ? Number(s.txt_Due_Days) : undefined,
    printout: s.cbo_printout,
    parties: s.ListView0 || [],
    brokers: s.ListView1 || [],
  }),
});

export const osSalesDetail = detail('Rpt_Jsm_Os_Sales_Detail');
export const osPurchaseDetail = detail('Rpt_Jsm_Os_Purchase_Detail');
export const OUTSTANDING_DETAILS = [osSalesDetail, osPurchaseDetail];
