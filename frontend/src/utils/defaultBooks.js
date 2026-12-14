/** System default books — mirrors backend bookController DEFAULT_BOOKS */

const DEFAULT_BOOKS = {
  sales: [
    { name: 'GREY SALES', code: '96' },
    { name: 'SALES BOOK', code: '101' }
  ],
  purchase: [
    { name: 'GREY PURCHASE', code: '97' },
    { name: 'PURCHASE BOOK', code: '102' }
  ],
  receipt: [
    { name: 'BANK RECEIPT BOOK', code: '103' },
    { name: 'CASH RECEIPT BOOK', code: '113' }
  ],
  payment: [
    { name: 'BANK PAYMENT BOOK', code: '104' },
    { name: 'CASH PAYMENT BOOK', code: '114' }
  ],
  millIssue: [{ name: 'PROCESS ISSUE BOOK', code: '105' }],
  millRec: [{ name: 'PROCESS RECEIVE BOOK', code: '106' }],
  jobIssue: [{ name: 'JOB WORK ISSUE BOOK', code: '107' }],
  jobRec: [{ name: 'JOB WORK RECEIVE BOOK', code: '108' }],
  ledger: [{ name: 'LEDGER BOOK', code: '109' }]
};

export const getDefaultBooksForModule = (moduleName) => {
  const list = DEFAULT_BOOKS[moduleName] || [];
  return list.map((b) => ({
    ...b,
    module: moduleName,
    id: `default-${moduleName}-${b.code}`,
    _id: `default-${moduleName}-${b.code}`
  }));
};

/**
 * JSM keeps its books as accounts: MST_AC_MAST.BOOK_CD says what kind of book an account is
 * (1 sales, 2 purchase ...). The importer stores it on the ledger as jsmBookCd, with the JSM
 * account code as the ledger code — so an imported company has its own books (GREY PURCHASE 98,
 * OTHER PURCHASE 82, PACKING PURCHASE 149, PURCHASE ACCOUNT 103) without any Book rows.
 */
const JSM_BOOK_KIND = { sales: 1, purchase: 2 };

export const jsmBooksFromLedgers = (moduleName, ledgers) => {
  const kind = JSM_BOOK_KIND[moduleName];
  if (!kind || !Array.isArray(ledgers)) return [];
  return ledgers
    .filter((l) => Number(l.jsmBookCd) === kind && l.isActive !== false && String(l.name || '').trim())
    .map((l) => ({
      _id: `jsm_book_${l._id || l.id}`,
      id: `jsm_book_${l._id || l.id}`,
      name: String(l.name).trim(),
      code: String(l.code || ''),
      module: moduleName,
      ledgerId: l._id || l.id,
    }));
};

/**
 * Books offered for a module, as JSM's Book Selection lists them: an imported company's own JSM
 * books (plus any book made for this company), A→Z; otherwise the saved books, else the defaults.
 */
const dedupeByName = (list) => {
  const seen = new Set();
  const out = [];
  for (const b of list) {
    const k = String(b.name || '').trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(b);
  }
  return out;
};

/** globalBooks: books the super admin added for every company (utils/globalMasters globalBooksFor). */
export const getBooksForModule = (moduleName, storeBooks = [], ledgers = [], globalBooks = []) => {
  const own = (storeBooks || []).filter((b) => b.module === moduleName);
  const jsm = jsmBooksFromLedgers(moduleName, ledgers);
  const extra = (globalBooks || []).filter((b) => b.module === moduleName);
  if (jsm.length) {
    return dedupeByName([...jsm, ...own.filter((x) => x.companyId), ...extra])
      .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }
  const base = own.length ? own : getDefaultBooksForModule(moduleName);
  return extra.length ? dedupeByName([...base, ...extra]) : base;
};

export default DEFAULT_BOOKS;
