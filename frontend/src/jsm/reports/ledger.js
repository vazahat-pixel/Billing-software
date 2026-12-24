import { toIsoDate } from '../winforms.js';

/**
 * JSM: Reports › Fas Reports › Ledger (A_AccountLedgerSingleSide) and Ledger T-Format /
 * Confirmation (A_AccountLedgerDoubleSide — same screen, two more menu entries onto it).
 * Date range, tick-list of accounts (ListView_Party), "With Narration 1/2" / "With Book (Print)"
 * checkboxes — matching the real form's controls (captured blueprint).
 *
 * "Ledger Interest" opens the same screen with its interest panel: see ledgerInterest below.
 */
function register(form, blueprintForm, title) {
  return {
    form,
    blueprintForm,
    apiForm: blueprintForm,
    title,
    // the right-hand list is the account heads (MST_ACG_MAST): ticking a head takes all its accounts
    lists: blueprintForm === 'A_AccountLedgerDoubleSide' ? { ListView_Party: 'parties', ListView_Group: 'heads' } : { ListView_Party: 'parties' },
    // JSM shows the From / To panel whenever the screen is opened from the menu, the interest panel only
    // for Ledger Interest
    overrides: () => ({ Panel2: { visible: true }, Panel3: { visible: false } }),
    defaults: ({ fyFrom, fyTo }) => ({
      txt_dt_from: fyFrom,
      txt_dt_to: fyTo,
      Check_HeadWise: true,
      CheckBox_Remark1: true,
      CheckBox_Remark2: true,
      CheckBox_WithBook_Print: true,
      Rdbtn_OrderAccont: true,
    }),
    toParams: (s) => ({
      ledgers: s.ListView_Party || [],
      heads: s.ListView_Group || [],
      from: toIsoDate(s.txt_dt_from),
      to: toIsoDate(s.txt_dt_to),
      fromText: s.txt_dt_from,
      toText: s.txt_dt_to,
      withNarration1: Boolean(s.CheckBox_Remark1),
      withNarration2: Boolean(s.CheckBox_Remark2),
      orderBy: s.Rdbtn_OrderHead ? 'Head' : 'Account',
      notZero: Boolean(s.Check_NotZero),
      // the Confirmation menu entry prints JSM's Confirmation Of Account letter
      ...(form.endsWith('_Confirmation') ? { confirmation: true } : {}),
    }),
  };
}

export const ledger = register('A_AccountLedgerSingleSide', 'A_AccountLedgerSingleSide', 'Account Ledger');
export const ledgerTFormat = register('A_AccountLedgerDoubleSide_TFormat', 'A_AccountLedgerDoubleSide', 'T-Format Ledger');
export const ledgerConfirmation = register('A_AccountLedgerDoubleSide_Confirmation', 'A_AccountLedgerDoubleSide', 'Confirmation Of Account');

export const LEDGER_REPORTS = [ledger, ledgerTFormat, ledgerConfirmation];

/**
 * Reports › Fas Reports › Ledger Interest: the same JSM screen opened with "INT" — its interest panel
 * (Int. Rate/Annum, T.D.S Per, Interest Date, Grace Days, Days of Year) shows, and Screen prints JSM's
 * Interest Ledger: a T-format per account with days and interest on each side, then Closing Bal.,
 * Interest Amt, Tds Less, Net Interest and Net Closing (backend reports/ledgerInterest.js).
 */
const C = (field, caption, len = 10) => ({ field, caption, kind: 'C', len });
const N = (field, caption, dec = 2) => ({ field, caption, kind: 'N', dec, len: 12 });
export const ledgerInterest = {
  form: 'A_AccountLedgerDoubleSide_Interest',
  blueprintForm: 'A_AccountLedgerDoubleSide',
  apiForm: 'A_AccountLedgerDoubleSide_Interest',
  title: 'Interest Ledger',
  lists: { ListView_Party: 'parties', ListView_Group: 'heads' },
  overrides: () => ({ Panel2: { visible: true }, Panel3: { visible: true } }),
  defaults: ({ fyFrom, fyTo }) => ({
    txt_dt_from: fyFrom,
    txt_dt_to: fyTo,
    txt_interestDate: fyTo,
    txt_InterestRate: '12.00',
    txt_TdsPer: '10.00',
    txt_grs_Dys: '0',
    txt_DayofYear: '365',
    Rdbtn_OrderAccont: true,
    cbo_printout: '1-Continue',
  }),
  toParams: (s) => ({
    ledgers: s.ListView_Party || [],
    heads: s.ListView_Group || [],
    from: toIsoDate(s.txt_dt_from),
    to: toIsoDate(s.txt_dt_to),
    interestDate: toIsoDate(s.txt_interestDate) || toIsoDate(s.txt_dt_to),
    rate: s.txt_InterestRate,
    tdsPer: s.txt_TdsPer,
    graceDays: s.txt_grs_Dys,
    daysOfYear: s.txt_DayofYear,
    withNarration1: Boolean(s.CheckBox_Remark1),
    withNarration2: Boolean(s.CheckBox_Remark2),
    notZero: Boolean(s.Check_NotZero),
    orderBy: s.Rdbtn_OrderHead ? 'head' : s.Rdbtn_OrderIndex ? 'index' : 'account',
    printout: s.cbo_printout,
  }),
  fallbackColumns: {
    JSM_INTEREST_LEDGER: [
      C('D_DATE', 'Date'), C('D_BILL', 'Bii/Vou', 18), N('D_AMT', 'Debit'), N('D_DAYS', 'Days', 0), N('D_INT', 'Interest'),
      C('C_DATE', 'Date'), C('C_BILL', 'Bii/Vou', 18), N('C_AMT', 'Credit'), N('C_DAYS', 'Days', 0), N('C_INT', 'Interest'),
    ],
  },
};
LEDGER_REPORTS.push(ledgerInterest);
