import { toIsoDate } from '../winforms.js';

/**
 * JSM: Others Reports › Brokreg Statment › Sales › Rec.Date Wise / Bill Date Wise and
 * Purchase › Bill Date Wise / Paid Date Wise.
 *
 * One JSM screen (A_BrokregStatment) serves all four entries — the side and the date it works on
 * are what the menu entry chooses — so each is its own config pointing at that screen and at its
 * own report. Its two layouts are built at run time, so the columns are the ones its own view and
 * its commission arithmetic name.
 */
// JSM's printout (A_Class_BrokregStatment): Party, Comp, Bill No, BillDate, TaxableAmt (Bill Amt on the other
// two bases), Paid.Amt, Commission, Rg.Amt, PaidDate, Cr Note (credit note + discount), Dys (bill to last receipt).
const COLUMNS = [
  { field: 'PARTY', caption: 'Party', kind: 'C', len: 22 },
  { field: 'CO_SHORT', caption: 'Comp', kind: 'C', len: 5 },
  { field: 'NCBILL_NO', caption: 'Bill No', kind: 'C', len: 8 },
  { field: 'BILL_DATE', caption: 'BillDate', kind: 'D', len: 10 },
  { field: 'TAXABLE_AMT', caption: 'TaxableAmt', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'PAID_AMT', caption: 'Paid.Amt', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'BROKREG_AMT', caption: 'Commission', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'RG_AMT', caption: 'Rg.Amt', kind: 'N', dec: 2, total: true, len: 10 },
  { field: 'REC_DATE', caption: 'PaidDate', kind: 'D', len: 10 },
  { field: 'CR_NOTE', caption: 'Cr Note', kind: 'N', dec: 2, total: true, len: 11 },
  { field: 'OS_DAYS', caption: 'Dys', kind: 'N', dec: 0, len: 5 },
];
const BILL_AMT_COLUMNS = COLUMNS.map((c) => (c.field === 'TAXABLE_AMT' ? { ...c, field: 'BILL_AMT', caption: 'Bill Amt' } : c));

// Summary (A_Class_BrokregStatment_Smry): one line per party under its broker.
const SUMMARY_COLUMNS = [
  { field: 'PARTY', caption: 'Party', kind: 'C', len: 30 },
  { field: 'TAXABLE_AMT', caption: 'TaxableAmt', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'PAID_AMT', caption: 'Paid.Amt', kind: 'N', dec: 2, total: true, len: 13 },
  { field: 'BROKREG_AMT', caption: 'Commission', kind: 'N', dec: 2, total: true, len: 12 },
  { field: 'RG_AMT', caption: 'Rg.Amt', kind: 'N', dec: 2, total: true, len: 10 },
  { field: 'PAID_INT', caption: 'PaidInt', kind: 'N', dec: 2, total: true, len: 10 },
  { field: 'CR_NOTE', caption: 'DrcrNote', kind: 'N', dec: 2, total: true, len: 11 },
];
const SUMMARY_BILL_AMT_COLUMNS = SUMMARY_COLUMNS.map((c) => (c.field === 'TAXABLE_AMT' ? { ...c, field: 'BILL_AMT', caption: 'Bill Amt' } : c));

const statement = (side) => ({
  form: `A_BrokregStatment_${side}`,
  blueprintForm: 'A_BrokregStatment',
  apiForm: `A_BrokregStatment_${side}`,
  lists: { ListView_Broker: 'brokers', ListView_Party: 'parties', ListView_Book: 'books' },
  // dates → Grey / Sale … book → Status → search → the boxes under the list → Screen (client, 17/12/2026)
  enterOrder: ['txt_dt_from', 'txt_dt_to', 'ListView_Book', 'cbo_status', 'txt_find1', ['Rdbtn_Date', 'Rdbtn_Party'],
    ['Rdbtn_OnPaid', 'Rdbtn_OnBill', 'Rdbtn_Taxable'], 'cbo_printout', 'txt_CommissionPer', 'txt_tds_onLimit', 'txt_TdsPer'],
  defaults: ({ fyFrom, fyTo }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    txt_CommissionPer: '2.00',
    txt_TdsPer: '0.00',
    Rdbtn_OnBill: true,
    Rdbtn_Date: true,
    cbo_status: 'Clear',
    CheckBox_NewYear: true,
    CheckBox_LastYear: false,
    txt_tds_onLimit: '0.00',
    Chk_GrandTotal: true,
  }),
  toParams: (s) => ({
    from: toIsoDate(s.txt_dt_from),
    to: toIsoDate(s.txt_dt_to),
    fromText: s.txt_dt_from,
    toText: s.txt_dt_to,
    base: s.Rdbtn_Taxable ? 'taxable' : (s.Rdbtn_OnPaid ? 'paid' : 'bill'),
    commissionPer: Number(String(s.txt_CommissionPer ?? '2').replace(/[^0-9.-]/g, '')) || 0,
    tdsPer: Number(String(s.txt_TdsPer ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    gstLess: Boolean(s.CheckBox_GstLess),
    order: s.Rdbtn_Party ? 'Party' : 'Date',
    summary: Boolean(s.CheckBox_Smry),
    status: s.cbo_status,
    // JSM: A.Q_TYPE IN ('' [,'2' New Year Bill] [,'1' Include Lastyear O/s.])
    newYear: Boolean(s.CheckBox_NewYear),
    includeLastYear: Boolean(s.CheckBox_LastYear),
    dalali: Boolean(s.CheckBox_Dalali),
    tdsLimit: Number(String(s.txt_tds_onLimit ?? '0').replace(/[^0-9.-]/g, '')) || 0,
    printout: s.cbo_printout,
    brokers: s.ListView_Broker || [],
    parties: s.ListView_Party || [],
    books: s.ListView_Book || [],
  }),
  fallbackColumns: {
    JSM_VW_BROKREG_STATEMENT: COLUMNS,
    JSM_VW_BROKREG_STATEMENT_BILLAMT: BILL_AMT_COLUMNS,
    JSM_VW_BROKREG_STATEMENT_SUMMARY: SUMMARY_COLUMNS,
    JSM_VW_BROKREG_STATEMENT_SUMMARY_BILLAMT: SUMMARY_BILL_AMT_COLUMNS,
  },
});

export const BROKERAGE_STATEMENTS = [
  statement('SalesBillDate'),
  statement('SalesRecDate'),
  statement('PurchaseBillDate'),
  statement('PurchasePaidDate'),
];
