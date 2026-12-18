import { toIsoDate } from '../winforms.js';

/** The tick-lists each tab page holds, read back into the report's filter params by the same names. */
const SUMMARY_TABS = {
  ListView0: 'parties', ListView1: 'brokers', ListView2: 'stations', ListView3: 'mainGroups', ListView4: 'books',
  ListView5: 'hastes', ListView6: 'transports', ListView7: 'salesMen', ListView8: 'areas', ListView9: 'msmeTypes',
};
const DETAIL_TABS = {
  ListView0: 'parties', ListView1: 'brokers', ListView2: 'stations', ListView3: 'mainGroups', ListView4: 'books',
  ListView5: 'hastes', ListView6: 'transports', ListView8: 'items', ListView10: 'salesMen', ListView11: 'areas',
};
const ticked = (lists, s) => Object.fromEntries(Object.entries(lists).map(([ctl, key]) => [key, s[ctl] || []]));

/**
 * JSM: Reports › Sales › Sales Bill › Sales Summary (Rpt_SalesRegisterSummary_Report) and
 * Reports › Purchase › Purchase Bill › Purchase Summary (Rpt_PurchaseRegisterSummary_Report).
 *
 * Not the Category Wise registers — this screen has two Order By combos and groups on both, with
 * "Summary Reports" deciding between the grouped totals and one row per bill, and an
 * Amt Asc / Amt Desc radio. Controls and their opening values are the captured blueprint's.
 *
 * JSM's grouped layout (JSM_VW_REGISTER_SALES_SUMMARY_SUMMARYREPORT) has no column set captured
 * for any variant, so its own column list is given here as the fallback.
 */
const COMMON = {
  renderer: undefined,
  // JSM shows the Printout / Summary / Group By panel and the NET TOT box on these screens; the
  // capture left them hidden (Panel3, Panel_Net_tot), so MERN drew an empty band.
  overrides: () => ({ Panel3: { visible: true }, Panel_Net_tot: { visible: true } }),
  defaults: ({ fyFrom, fyTo }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    Cbo_OrderBy1: 'Register',
    // JSM opens Sales Summary with GroupBy 2 = None (one line per register, no month split).
    Cbo_OrderBy2: 'None',
    CheckBox_Summary: true,
    CheckBox_Total: true,
    rdo_None: true,
    // JSM's NET TOT box opens at "= 0.00" (shown only; these screens take no amount filter)
    cbo_operater: '=',
    txt_amount_op: '0.00',
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_dt_from),
    to: toIsoDate(s.txt_dt_to),
    fromText: s.txt_dt_from,
    toText: s.txt_dt_to,
    // Sales screens call the two combos Cbo_OrderBy1/2, the Purchase one Cbo_GroupBy1/2 (JSM reads only those there).
    orderBy1: s.Cbo_GroupBy1 || s.Cbo_OrderBy1,
    orderBy2: s.Cbo_GroupBy2 || s.Cbo_OrderBy2,
    billOrder: s.Cbo_OrderBy,
    amountOp: s.cbo_operater,
    amount: s.txt_amount_op,
    tdsOnly: Boolean(s.CheckBox_TdsOnly),
    productType: s.Cbo_ProductType || 'All',
    summaryReports: s.CheckBox_Summary !== false,
    sort: (s.rdo_asc_sales_prt || s.rdo_asc_pur_prt) ? 'asc' : ((s.rdo_desc_sales_prt || s.rdo_desc_pur_prt) ? 'desc' : null),
    printout: s.cbo_printout,
    ...ticked(SUMMARY_TABS, s),
    parties: s.DataGridView1 || s.ListView0 || [],
  }),
  fallbackColumns: {
    JSM_VW_REGISTER_SALES_SUMMARY_SUMMARYREPORT: [
      // JSM's grouped Sales Summary: Register, PCS, QTY, GROSS.AMT, ADD, LESS, TAXABLE.AMT, SGST, CGST, IGST, NET.AMT
      { field: 'GROUP1', caption: 'GRP1', kind: 'C', len: 22 },
      { field: 'GROUP2', caption: 'GRP2', kind: 'C', len: 22 },
      { field: 'TPCS', caption: 'PCS', kind: 'N', dec: 0, total: true, len: 10 },
      { field: 'TQTY', caption: 'QTY', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'SUB_TOT', caption: 'GROSS.AMT', kind: 'N', dec: 2, total: true, len: 14 },
      { field: 'T_ADD', caption: 'ADD', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'T_LESS', caption: 'LESS', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'TAXABLE_AMT', caption: 'TAXABLE.AMT', kind: 'N', dec: 2, total: true, len: 14 },
      { field: 'SGST_AMT', caption: 'SGST', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'CGST_AMT', caption: 'CGST', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'IGST_AMT', caption: 'IGST', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'BILLAMT', caption: 'NET.AMT', kind: 'N', dec: 2, total: true, len: 14 },
    ],
  },
};

// Tab pages are Party, Broker, Station, MainGroup, Book, ... in that order; the Sales screen's Party tab
// is a DataGridView (DataGridView1) where the Purchase one has a ListView (ListView0).
export const salesRegisterSummary = { ...COMMON, form: 'Rpt_SalesRegisterSummary_Report', lists: (({ ListView0, ...rest }) => ({ DataGridView1: 'parties', ...rest }))(SUMMARY_TABS) };
// JSM opens the Purchase screen with Summary Reports unticked (bill list) and GroupBy 2 None.
export const purchaseRegisterSummary = { ...COMMON, defaults: (ctx) => ({ ...COMMON.defaults(ctx), Cbo_OrderBy2: 'None', Cbo_GroupBy1: 'Register', Cbo_GroupBy2: 'None', Cbo_OrderBy: 'Date', cbo_printout: '1-Continue', CheckBox_Summary: false, CheckBox_Total: false }), form: 'Rpt_PurchaseRegisterSummary_Report', lists: SUMMARY_TABS };

export const REGISTER_SUMMARIES = [salesRegisterSummary, purchaseRegisterSummary];

/**
 * JSM: Reports › Sales › Sales Bill › Sales ItemDetail (Rpt_SalesRegisterDetailDigital_Report,
 * titled "Sales Detail(Digital) Report") and the Purchase one
 * (Rpt_PurchaseRegisterDetail_Report). Item lines grouped on two combos, an optional Month
 * split, and a Pcs/Qty/Amt sort.
 *
 * JSM's grouped layout for these (JSM_VW_SALES_DETAIL_SUM_REPORT) has no captured column set, so
 * the columns below are the ones its own SELECT builds: the two group columns, the month, and
 * the four totals.
 */
const DETAIL_COMMON = {
  lists: DETAIL_TABS,
  defaults: ({ fyFrom, fyTo }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    Cbo_GroupBy1: 'Register',
    Cbo_GroupBy2: 'None',
    Cbo_OrderBy1: 'Register',
    Cbo_OrderBy2: 'None',
    cbo_select: 'None',
    rdo_None: true,
    Chk_Month: false,
    // JSM opens both ItemDetail screens with Summary Reports and Grand Total unticked
    CheckBox_Summary: false,
    CheckBox_Total: false,
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_dt_from),
    to: toIsoDate(s.txt_dt_to),
    fromText: s.txt_dt_from,
    toText: s.txt_dt_to,
    // The Sales screen calls them Group By, the Purchase one Order By; same two combos.
    groupBy1: s.Cbo_GroupBy1 || s.Cbo_OrderBy1,
    groupBy2: s.Cbo_GroupBy2 || s.Cbo_OrderBy2,
    monthWise: Boolean(s.Chk_Month),
    sortBy: s.cbo_select,
    billOrder: s.cbo_orderby,
    rateFrom: s.txt_FromRate,
    rateTo: s.txt_ToRate,
    designNo: s.txt_DesignNo,
    sort: s.rdo_asc ? 'asc' : (s.rdo_dsc ? 'desc' : null),
    summaryReports: s.CheckBox_Summary !== false,
    printout: s.cbo_printout,
    ...ticked(DETAIL_TABS, s),
  }),
  fallbackColumns: {
    // JSM's return-detail bill list (no captured column set): SRALNO, BILLNO, BILL.DT, PARTY, ITEM.NAME, PCS,
    // QTY, RATE, AMOUNT, IT_TAXABLE, IT_FINAL, NET.AMOUNT
    JSM_VW_REGISTER_SALES_RTN_DETAIL_REPORT: [
      { field: 'SRAL_NO', caption: 'SRALNO', kind: 'C', len: 6 },
      { field: 'BILL_NO', caption: 'BILLNO', kind: 'C', len: 10 },
      { field: 'BILL_DATE', caption: 'BILL.DT', kind: 'D', len: 10 },
      { field: 'PARTY', caption: 'PARTY', kind: 'C', len: 20 },
      { field: 'ITEM', caption: 'ITEM.NAME', kind: 'C', mode: 'D', len: 20 },
      { field: 'IT_PCS', caption: 'PCS', kind: 'N', mode: 'D', dec: 0, total: true, len: 5 },
      { field: 'IT_QTY', caption: 'QTY', kind: 'N', mode: 'D', dec: 2, total: true, len: 9 },
      { field: 'IT_RATE', caption: 'RATE', kind: 'N', mode: 'D', dec: 2, total: true, len: 7 },
      { field: 'IT_AMOUNT', caption: 'AMOUNT', kind: 'N', mode: 'D', dec: 2, total: true, len: 11 },
      { field: 'IT_TAXABLE', caption: 'IT_TAXABLE', kind: 'N', mode: 'D', dec: 2, total: true, len: 11 },
      { field: 'IT_FINAL', caption: 'IT_FINAL', kind: 'N', mode: 'D', dec: 2, total: true, len: 11 },
      { field: 'NET_TOT', caption: 'NET.AMOUNT', kind: 'N', dec: 2, total: true, len: 12 },
    ],
    JSM_VW_SALES_DETAIL_SUM_REPORT: [
      { field: 'ZGROUP', caption: 'GROUP', kind: 'C', len: 24 },
      { field: 'ZGROUP2', caption: 'GROUP2', kind: 'C', len: 24 },
      { field: 'ZGROUP3', caption: 'MONTH', kind: 'C', len: 10 },
      { field: 'TOT_PCS', caption: 'TOT.PCS', kind: 'N', dec: 2, total: true, len: 10 },
      { field: 'TOT_QTY', caption: 'TOT.QTY', kind: 'N', dec: 2, total: true, len: 12 },
      { field: 'TOT_AMOUNT', caption: 'TOT.AMOUNT', kind: 'N', dec: 2, total: true, len: 14 },
    ],
  },
};

export const salesRegisterDetail = { ...DETAIL_COMMON, form: 'Rpt_SalesRegisterDetailDigital_Report' };
// JSM's Purchase ItemDetail (and the old SalesRTN one) read only Cbo_OrderBy1/2, never the Group By pair.
const byOrderCombos = (c) => ({ ...c, toParams: (s) => ({ ...c.toParams(s), groupBy1: s.Cbo_OrderBy1, groupBy2: s.Cbo_OrderBy2 }) });
export const purchaseRegisterDetail = byOrderCombos({ ...DETAIL_COMMON, form: 'Rpt_PurchaseRegisterDetail_Report' });

REGISTER_SUMMARIES.push(salesRegisterDetail, purchaseRegisterDetail);

/** The Return registers use the very same two screens, over the return bills. */
const RETURN_FORMS = [
  // JSM's GSTIN Return screens are the same summary over the same return bills.
  ['A_Gstr1_SalesReturnSummary', COMMON],
  ['A_Gstr1_PurchaseRtn_Report', COMMON],
  // JSM opens SalesReturn Summary as a bill list (Summary unticked, GroupBy 2 None), like Purchase.
  ['Rpt_SalesRtnRegisterSummary_Report', COMMON, purchaseRegisterSummary.defaults, 'orderBy'],
  ['OldRpt_SalesRTNRegisterSummary_Report', COMMON],
  ['Rpt_PurchaseRtnRegisterSummary_Report', COMMON, purchaseRegisterSummary.defaults, 'orderBy'],
  ['Rpt_SalesRtnRegisterDetail_Report', DETAIL_COMMON],
  ['OldRpt_SalesRTNRegisterDetail_Report', DETAIL_COMMON],
  ['Rpt_PurchaseRtnRegisterDetail_Report', DETAIL_COMMON],
];
// Their tick-lists: the register-style screens list Party, Broker, Station, MainGroup, Book...; the GSTIN-style
// ones (A_Gstr1_*) list Party, State, Type, Book, GstRate.
const RTN_SUMMARY_LISTS = SUMMARY_TABS;
const GSTIN_RTN_LISTS = { ListView0: 'parties', ListView3: 'books' };
for (const [form, shape, defaults, combos] of RETURN_FORMS) {
  if (shape !== COMMON) { REGISTER_SUMMARIES.push(form.startsWith('OldRpt_') ? byOrderCombos({ ...shape, form }) : { ...shape, form }); continue; }
  const gstin = form.startsWith('A_Gstr1_');
  REGISTER_SUMMARIES.push({
    ...shape,
    ...(defaults ? { defaults } : {}),
    form,
    lists: gstin ? GSTIN_RTN_LISTS : RTN_SUMMARY_LISTS,
    toParams: (st) => ({
      ...shape.toParams(st),
      // these two Return screens read only Cbo_OrderBy1/2 (JSM never reads their Group By pair)
      ...(combos === 'orderBy' ? { orderBy1: st.Cbo_OrderBy1, orderBy2: st.Cbo_OrderBy2 } : {}),
      // The GSTIN screens' ListView1/2 are State/Type, so none of the register tabs is read there.
      ...(gstin
        ? { ...Object.fromEntries(Object.values(SUMMARY_TABS).map((k) => [k, []])), parties: st.ListView0 || [], books: st.ListView3 || [] }
        : ticked(SUMMARY_TABS, st)),
    }),
  });
}

/**
 * Reports › Monthly Reports › Sales / Purchase: JSM opens the same screens with "Yes" (T_MonthWise):
 * title "( Month )", Order By 1 = Register, Order By 2 = Month, Summary and Grand Total ticked. JSM hides the
 * Order By panel there; it stays here so a party-wise month report (Party × Month) can be asked for too.
 */
const monthly = (base, form) => ({
  ...base,
  form: `${form}#Month`,
  blueprintForm: form,
  apiForm: form,
  title: `${form.startsWith('Rpt_Sales') ? 'Sales' : 'Purchase'} Summary Report ( Month )`,
  defaults: (ctx) => ({
    ...base.defaults(ctx),
    Cbo_OrderBy1: 'Register', Cbo_OrderBy2: 'Month',
    // the Purchase screen's combos are Cbo_GroupBy1/2; the Sales one's are Cbo_OrderBy1/2 (toParams reads GroupBy first, so a
    // GroupBy key left here would hide what the operator picks in the Sales combo, e.g. Party x Month)
    ...(form.startsWith('Rpt_Purchase') ? { Cbo_GroupBy1: 'Register', Cbo_GroupBy2: 'Month' } : {}),
    CheckBox_Summary: true, CheckBox_Total: true,
  }),
});
export const SALES_MONTH_FORM = 'Rpt_SalesRegisterSummary_Report#Month';
export const PURCHASE_MONTH_FORM = 'Rpt_PurchaseRegisterSummary_Report#Month';
REGISTER_SUMMARIES.push(
  monthly(salesRegisterSummary, 'Rpt_SalesRegisterSummary_Report'),
  monthly(purchaseRegisterSummary, 'Rpt_PurchaseRegisterSummary_Report'),
);
