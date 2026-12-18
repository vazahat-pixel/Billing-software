import { toIsoDate } from '../winforms.js';

/**
 * JSM: Others Reports › Outstanding Zoom › Debitors / Creditors / Process / JobWork.
 *
 * One JSM screen (Rpt_Outstating_Report, titled "Outstanding") serves all four menu entries, so
 * each is its own config pointing at that screen and at its own side's backend report — the same
 * arrangement the bill registers' Summary and Detail entries use.
 *
 * Columns are the outstanding ones; JSM's layout for this older window is built at run time, so
 * there is no STP_REPORT row for it.
 */
const COLUMNS = [
  { field: 'BILL_DATE', caption: 'BILL.DATE', kind: 'D', len: 10 },
  { field: 'NCBILL_NO', caption: 'BILL.NO', kind: 'C', len: 10 },
  { field: 'PARTY', caption: 'PARTY', kind: 'C', len: 26 },
  { field: 'NET_TOT', caption: 'BILL.AMT', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'ADJUST', caption: 'ADJUST', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'GOODS_RTN', caption: 'RTN.AMT', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'TOT_BALANCE', caption: 'BALANCE', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'OS_DAYS', caption: 'DAYS', kind: 'N', dec: 0, len: 7 },
];

const SUMMARY_COLUMNS = [
  { field: 'ZGROUP1', caption: 'GROUP', kind: 'C', len: 26 },
  { field: 'ZGROUP2', caption: 'GROUP2', kind: 'C', len: 22 },
  { field: 'NET_TOT', caption: 'BILL.AMT', kind: 'N', dec: 2, total: true, len: 14 },
  { field: 'ADJUST', caption: 'ADJUST', kind: 'N', dec: 2, total: true, len: 14 },
  { field: 'TOT_BALANCE', caption: 'BALANCE', kind: 'N', dec: 2, total: true, len: 14 },
];

const FALLBACKS = { JSM_VW_OS_ZOOM: COLUMNS, JSM_VW_OS_ZOOM_SUMMARY: SUMMARY_COLUMNS };

const zoom = (side) => ({
  form: `Rpt_Outstating_Report_${side}`,
  blueprintForm: 'Rpt_Outstating_Report',
  apiForm: `Rpt_Outstating_Report_${side}`,
  // Tabs: Party (DataGridView1), Broker, Station, MainGroup, Book, Group, Haste, SalesMan, Area, Discount, State, Remark, MSME Type
  lists: {
    DataGridView1: 'parties', ListView1: 'brokers', ListView2: 'stations', ListView3: 'mainGroups', ListView4: 'books', ListView5: 'heads',
    ListView6: 'hastes', ListView7: 'salesMen', ListView8: 'areas', ListView10: 'states', ListView11: 'remarks', ListView12: 'msmeTypes',
  },
  // JSM opens this window's bill dates on 01/04/2000 (every bill still pending), Receipt dates on the year
  defaults: ({ fyFrom, fyTo }) => ({
    txt_bill_dt_from: '01/04/2000',
    txt_bill_dt_to: fyTo,
    txt_OsDaysDate: fyTo,
    txt_rec_dt_from: fyFrom,
    txt_rec_dt_to: fyTo,
    cbo_DueDays: '>= More Than',
    Cbo_GroupBy1: 'Party',
    Cbo_GroupBy2: 'None',
    Cbo_GroupBy3: 'None',
    cbo_status: '1-Pending',
    CheckBox_NewYear: true,
    CheckBox_LastYear: true,
    CheckBox_Total: true,
    CheckBox_Address: true,
    CheckBox_Unadjust: true,
    CheckBox_Ledger: true,
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_bill_dt_from),
    to: toIsoDate(s.txt_bill_dt_to),
    fromText: s.txt_bill_dt_from,
    toText: s.txt_bill_dt_to,
    groupBy1: s.Cbo_GroupBy1,
    groupBy2: s.Cbo_GroupBy2,
    groupBy3: s.Cbo_GroupBy3,
    summary: Boolean(s.CheckBox_Summary),
    status: s.cbo_status,
    includeLastYear: s.CheckBox_LastYear !== false,
    onlyFullBill: Boolean(s.CheckBox_ESC_OnlyPart),
    onlyPartReceived: Boolean(s.CheckBox_OnlyPart),
    // the ticks JSM's Fill_String_For_Condition reads, and the print options it hands the report window
    asOn: toIsoDate(s.txt_OsDaysDate) || undefined,
    newYearBill: s.CheckBox_NewYear !== false,
    withUnadjust: s.CheckBox_Unadjust !== false,
    withLedgerBalance: Boolean(s.CheckBox_Ledger),
    withAddress: Boolean(s.CheckBox_Address),
    withPhone: Boolean(s.CheckBox_PhoneNum),
    withBroker: Boolean(s.CheckBox_Broker),
    withBrokerAddress: Boolean(s.CheckBox_BrokerAddr),
    lining: Boolean(s.CheckBox_Linning),
    recordLines: Boolean(s.CheckBox_Linning_Per_Record),
    onlyDirectBillClose: Boolean(s.CheckBox_OnlyDirectBillClose),
    onlyRgPending: Boolean(s.CheckBox_WithRg),
    dueDays: s.txt_Due_Days ? Number(s.txt_Due_Days) || undefined : undefined,
    dueDaysOp: s.cbo_DueDays,
    printout: s.cbo_printout,
    parties: s.DataGridView1 || [],
    brokers: s.ListView1 || [],
    stations: s.ListView2 || [],
    mainGroups: s.ListView3 || [],
    books: s.ListView4 || [],
    heads: s.ListView5 || [],
    hastes: s.ListView6 || [],
    salesMen: s.ListView7 || [],
    areas: s.ListView8 || [],
    states: s.ListView10 || [],
    remarks: s.ListView11 || [],
    msmeTypes: s.ListView12 || [],
  }),
  fallbackColumns: FALLBACKS,
});

export const OUTSTANDING_ZOOMS = [zoom('Sales'), zoom('Purchase'), zoom('Process'), zoom('Jobwork')];

/**
 * JSM: Others Reports › Others Reports › OutStanding PurchaseAll
 * (Rpt_OutstatingAllPurchase_Report, titled "Outstanding").
 *
 * The same older outstanding window as the Zoom ones — three Order By levels out of the same list
 * (Register, Party, Broker, Station, MainGroup, Haste, MonthWise and the ones this software does
 * not record) and a Summary tick — on the purchase side, so it reads that side's report. Its
 * screen carries ten ticked lists; the four this software can fill are wired, and the rest
 * (SalesMan, Area, Discount, Company, account head) are the ones the report already refuses to
 * group by, for want of anything to group on.
 */
export const outstandingPurchaseAll = {
  form: 'Rpt_OutstatingAllPurchase_Report',
  lists: {
    ListView0: 'parties', ListView1: 'brokers', ListView2: 'stations', ListView3: 'mainGroups', ListView4: 'books', ListView5: 'heads',
    ListView6: 'hastes', ListView7: 'salesMen', ListView8: 'areas',
  },
  defaults: ({ fyFrom, fyTo }) => ({
    txt_bill_dt_from: '01/04/2000',
    txt_bill_dt_to: fyTo,
    txt_OsDaysDate: fyTo,
    txt_rec_dt_from: fyFrom,
    txt_rec_dt_to: fyTo,
    Cbo_OrderBy1: 'Party',
    Cbo_OrderBy2: 'None',
    Cbo_OrderBy3: 'None',
    cbo_status: '1-Pending',
    CheckBox_NewYear: true,
    CheckBox_LastYear: true,
    CheckBox_Total: true,
    CheckBox_Address: true,
    CheckBox_Unadjust: true,
    CheckBox_Ledger: true,
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_bill_dt_from),
    to: toIsoDate(s.txt_bill_dt_to),
    fromText: s.txt_bill_dt_from,
    toText: s.txt_bill_dt_to,
    groupBy1: s.Cbo_OrderBy1,
    groupBy2: s.Cbo_OrderBy2,
    groupBy3: s.Cbo_OrderBy3,
    summary: Boolean(s.CheckBox_Summary),
    status: s.cbo_status,
    includeLastYear: s.CheckBox_LastYear !== false,
    onlyPartReceived: Boolean(s.CheckBox_OnlyPart),
    // the ticks JSM's Fill_String_For_Condition reads, and the print options it hands the report window
    asOn: toIsoDate(s.txt_OsDaysDate) || undefined,
    newYearBill: s.CheckBox_NewYear !== false,
    withUnadjust: s.CheckBox_Unadjust !== false,
    withLedgerBalance: Boolean(s.CheckBox_Ledger),
    withAddress: Boolean(s.CheckBox_Address),
    withPhone: Boolean(s.CheckBox_PhoneNum),
    withBroker: Boolean(s.CheckBox_Broker),
    withBrokerAddress: Boolean(s.CheckBox_BrokerAddr),
    lining: Boolean(s.CheckBox_Linning),
    recordLines: Boolean(s.CheckBox_Linning_Per_Record),
    onlyDirectBillClose: Boolean(s.CheckBox_OnlyDirectBillClose),
    onlyRgPending: Boolean(s.CheckBox_WithRg),
    dueDays: s.txt_Due_Days ? Number(s.txt_Due_Days) || undefined : undefined,
    dueDaysOp: s.cbo_DueDays,
    printout: s.cbo_printout,
    parties: s.ListView0 || [],
    brokers: s.ListView1 || [],
    stations: s.ListView2 || [],
    mainGroups: s.ListView3 || [],
    books: s.ListView4 || [],
    heads: s.ListView5 || [],
    hastes: s.ListView6 || [],
    salesMen: s.ListView7 || [],
    areas: s.ListView8 || [],
  }),
  fallbackColumns: FALLBACKS,
};
