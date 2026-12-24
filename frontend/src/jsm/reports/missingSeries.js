/**
 * JSM: Utilities › Missing Series (Stp_Missing_Sl_Cb_Entry). Pick Sales / Purchase / Cash-Bank / Process Issue /
 * Additional Job Issue and its book; OK lists the numbers missing from that book's series.
 * Receipt/Payment and (V)oucher/(C)heq are asked for Cash/Bank only.
 */
const COLUMNS = [
  { field: 'MODULE', caption: 'ENTRY', kind: 'C', len: 20 },
  { field: 'BOOK', caption: 'BOOK', kind: 'C', len: 26 },
  { field: 'REC_PAY', caption: 'REC/PAY', kind: 'C', len: 9 },
  { field: 'MISSING_NO', caption: 'MISSING NO', kind: 'C', len: 14 },
  { field: 'AFTER_NO', caption: 'AFTER NO', kind: 'C', len: 12 },
  { field: 'BEFORE_NO', caption: 'BEFORE NO', kind: 'C', len: 12 },
];

const isCashBank = (s) => s.cbo_Trans === 'Cash/Bank';
const booksOf = (s) => ['All', ...((s.__books || {})[s.cbo_Trans || 'Sales'] || [])];

export default {
  form: 'Stp_Missing_Sl_Cb_Entry',
  runButtons: ['btn_ok'],
  exitButtons: ['btn_Exit'],
  lists: {},
  defaults: () => ({ cbo_Trans: 'Sales', cbo_book: 'All', txt_recpay: 'R', txt_vou_cheq: 'V', txt_from: '', txt_to: '' }),
  optionDefaults: (opts) => ({ __books: opts.booksByModule || {} }),
  overrides: (s) => {
    const visible = isCashBank(s);
    return {
      cbo_book: { items: booksOf(s) },
      lbl_recpay: { visible }, txt_recpay: { visible, placeholder: 'R/P' },
      lbl_Vou_Cheq: { visible }, txt_vou_cheq: { visible, placeholder: 'V/C' },
    };
  },
  toParams: (s) => ({
    module: s.cbo_Trans || 'Sales',
    book: booksOf(s).includes(s.cbo_book) ? s.cbo_book : 'All',
    recPay: isCashBank(s) && /^[rp]/i.test(s.txt_recpay || '') ? s.txt_recpay[0].toUpperCase() : 'ALL',
    vouOrCheq: isCashBank(s) && /^c/i.test(s.txt_vou_cheq || '') ? 'C' : 'V',
    fromNo: String(s.txt_from || '').trim(),
    toNo: String(s.txt_to || '').trim(),
  }),
  fallbackColumns: { JSM_MISSING_SERIES: COLUMNS },
};
