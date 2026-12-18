const Sales = require('../models/Sales');
const Purchase = require('../models/Purchase');
const PaymentVoucher = require('../models/PaymentVoucher');
const Job = require('../models/Job');
const Book = require('../models/Book');

/**
 * Missing Series — read-only voucher/bill/challan number gap detector matching JSM Stp_Missing_Sl_Cb_Entry.
 * Checks sequences per Book (and Receipt/Payment side for Cash/Bank) without mixing books or carried/opening bills.
 */
const NUM_SUFFIX = /^(.*?)(\d+)$/;
const MODULES = ['Sales', 'Purchase', 'Cash/Bank', 'Process Issue', 'Additional Job Issue'];
const BOOK_MODULE_KEY = {
  Sales: 'sales',
  Purchase: 'purchase',
  'Cash/Bank': 'cashBank',
  'Process Issue': 'millIssue',
  'Additional Job Issue': 'jobIssue',
};

function splitPrefixNumber(voucherNo) {
  const m = NUM_SUFFIX.exec(String(voucherNo || '').trim());
  if (!m) return null;
  return { prefix: m[1], num: parseInt(m[2], 10), width: m[2].length };
}

/** Most missing numbers listed per scan; the count stays exact. A stray cheque no. or a huge "To No" leaves millions of holes. */
const MAX_LISTED = 5000;

/** Gaps per prefix: { gaps (first `limit`, ascending), total (exact count) }. */
function scanGaps(voucherNos, { from, to, limit = MAX_LISTED } = {}) {
  const byPrefix = new Map();
  for (const vNo of voucherNos) {
    const parsed = splitPrefixNumber(vNo);
    if (!parsed || !Number.isSafeInteger(parsed.num)) continue;
    if (!byPrefix.has(parsed.prefix)) byPrefix.set(parsed.prefix, []);
    byPrefix.get(parsed.prefix).push(parsed.num);
  }

  const bound = (v) => Math.min(Math.max(Math.floor(Number(v)) || 0, 0), Number.MAX_SAFE_INTEGER - 1);
  const fromN = bound(from);
  const toN = bound(to);
  const gaps = [];
  let total = 0;
  for (const prefix of [...byPrefix.keys()].sort((a, b) => a.localeCompare(b))) {
    const sorted = [...new Set(byPrefix.get(prefix))].sort((a, b) => a - b);
    if (!fromN && !toN && sorted.length < 2) continue;
    const lo = fromN || sorted[0];
    const hi = toN || sorted[sorted.length - 1];
    if (lo > hi) continue;

    const inside = sorted.filter((n) => n >= lo && n <= hi);
    total += hi - lo + 1 - inside.length;

    // walk the stretches between existing numbers
    let prev = sorted.filter((n) => n < lo).pop() ?? null;
    let start = lo;
    for (const next of [...inside, null]) {
      const end = next === null ? hi : next - 1;
      const after = next ?? sorted.find((n) => n > hi) ?? null;
      for (let missing = start; missing <= end && gaps.length < limit; missing++) {
        gaps.push({ prefix, missingNumber: missing, betweenAfter: prev ?? lo, betweenBefore: after ?? hi });
      }
      if (next !== null) { prev = next; start = next + 1; }
    }
  }
  return { gaps, total };
}

function findGapsInList(voucherNos, opts) {
  return scanGaps(voucherNos, opts).gaps;
}

const normBook = (b, fallback) => String(b || '').trim() || fallback;
const isJobWork = (j) => j.workKind === 'Job' || (!j.workKind && j.processType === 'Job Work');

function scanGrouped(entries, { from, to } = {}) {
  const groups = new Map();
  for (const e of entries) {
    const k = `${e.module}|${e.book}|${e.recPay || ''}`;
    if (!groups.has(k)) groups.set(k, { module: e.module, book: e.book, recPay: e.recPay || '', nos: [] });
    groups.get(k).nos.push(e.no);
  }
  const rows = [];
  let total = 0;
  const ordered = [...groups.values()].sort((a, b) => (
    a.module.localeCompare(b.module) || a.book.localeCompare(b.book) || a.recPay.localeCompare(b.recPay)
  ));
  for (const g of ordered) {
    const found = scanGaps(g.nos, { from, to, limit: MAX_LISTED - rows.length });
    total += found.total;
    for (const gap of found.gaps) {
      rows.push({
        ...gap,
        module: g.module,
        book: g.book,
        recPay: g.recPay,
        displayNo: `${gap.prefix}${gap.missingNumber}`,
      });
    }
  }
  return { rows, total };
}

/**
 * A company imported from several JSM years keeps every year's bills; JSM checks one year at a time, and the older
 * years' numbers carry a suffix there (1/SCC24) that would read as gaps. Start date of the current year (its
 * JSM-YEAROPEN entry), or null for any other company — whose scan is unchanged.
 */
async function currentImportedYearStart(companyId) {
  const AccountingEntry = require('../models/AccountingEntry');
  const yo = await AccountingEntry.findOne({ companyId, entryNo: /^JSM-YEAROPEN-/, entryDate: { $lte: new Date() }, isReversed: { $ne: true } })
    .sort({ entryDate: -1 }).select('entryDate').lean();
  return yo ? yo.entryDate : null;
}

async function scan(companyId, opts = {}) {
  const yearStart = await currentImportedYearStart(companyId);
  const since = (field) => (yearStart ? { [field]: { $gte: yearStart } } : {});
  const [sales, purchases, vouchers, jobs, books] = await Promise.all([
    Sales.find({ companyId, ...since('date'), isDeleted: { $ne: true }, status: { $ne: 'cancelled' }, type: { $ne: 'Opening Bill' }, jsmCarried: { $ne: true }, lastYear: { $ne: 'LAST' } })
      .select('invoiceNo bookId').lean(),
    Purchase.find({ companyId, ...since('date'), isDeleted: { $ne: true }, status: { $ne: 'cancelled' }, type: { $ne: 'Opening Bill' }, jsmCarried: { $ne: true }, lastYear: { $ne: 'LAST' } })
      .select('invoiceNo jsmSralNo bookId').lean(),
    PaymentVoucher.find({ companyId, ...since('date'), isDeleted: { $ne: true }, status: 'Posted' })
      .select('voucherNo chequeNo voucherType bookName').lean(),
    Job.find({ companyId, ...since('issueDate'), isDeleted: { $ne: true }, status: { $ne: 'Cancelled' }, jsmCarried: { $ne: true }, lastYear: { $ne: 'LAST' } })
      .select('workKind processType challanNo jobCardNo bookName').lean(),
    Book.find({ companyId }).select('name module type').lean(),
  ]);

  const bookNameById = new Map(books.map((b) => [String(b._id), b.name]));
  const resolveBook = (val, fallback) => normBook(bookNameById.get(String(val || '')) || val, fallback);

  const salesEntries = sales.map((s) => ({
    module: 'Sales',
    book: resolveBook(s.bookId, 'SALES BOOK'),
    recPay: '',
    no: s.invoiceNo,
  }));
  const purchaseEntries = purchases.map((p) => ({
    module: 'Purchase',
    book: resolveBook(p.bookId, 'PURCHASE ACCOUNT'),
    recPay: '',
    no: p.jsmSralNo != null && Number(p.jsmSralNo) > 0 ? String(p.jsmSralNo) : p.invoiceNo,
  }));

  const vouOrCheq = String(opts.vouOrCheq || 'V').toUpperCase();
  const voucherEntries = vouchers.map((v) => ({
    module: 'Cash/Bank',
    book: normBook(v.bookName, 'CASH/BANK'),
    recPay: v.voucherType === 'Receipt' ? 'R' : 'P',
    no: vouOrCheq === 'C' ? v.chequeNo : v.voucherNo,
  }));

  const processEntries = [];
  const jobEntries = [];
  for (const j of jobs) {
    const isJ = isJobWork(j);
    const entry = {
      module: isJ ? 'Additional Job Issue' : 'Process Issue',
      book: normBook(j.bookName, isJ ? 'JOBWORK BOOK' : 'PROCESS CHARGE'),
      recPay: '',
      no: j.challanNo || j.jobCardNo,
    };
    if (isJ) jobEntries.push(entry);
    else processEntries.push(entry);
  }

  const allEntries = [...salesEntries, ...purchaseEntries, ...voucherEntries, ...processEntries, ...jobEntries];
  const booksByModule = {};
  for (const mod of MODULES) {
    const set = new Set(allEntries.filter((e) => e.module === mod).map((e) => e.book));
    for (const b of books) {
      if (b.module === BOOK_MODULE_KEY[mod] || (mod === 'Cash/Bank' && /cash|bank/i.test(String(b.module || b.type || '')))) {
        if (b.name) set.add(b.name);
      }
    }
    booksByModule[mod] = [...set].filter(Boolean).sort((a, b) => a.localeCompare(b));
  }

  const modFilter = String(opts.module || 'All').trim();
  const bookFilter = String(opts.book || '').trim();
  const recPayFilter = String(opts.recPay || '').trim().toUpperCase();
  const rangeOpts = { from: opts.from, to: opts.to };

  const filtered = allEntries.filter((e) => {
    if (modFilter && modFilter !== 'All' && e.module !== modFilter) return false;
    if (bookFilter && bookFilter !== 'All' && e.book !== bookFilter) return false;
    if (recPayFilter && recPayFilter !== 'ALL' && e.module === 'Cash/Bank' && e.recPay !== recPayFilter) return false;
    return true;
  });

  const { rows, total } = scanGrouped(filtered, rangeOpts);
  const salesGaps = scanGrouped(salesEntries);
  const purchaseGaps = scanGrouped(purchaseEntries);

  return {
    modules: MODULES,
    booksByModule,
    rows,
    totalDocs: filtered.length,
    totalGaps: total,
    truncated: total > rows.length,
    sales: { total: sales.length, gaps: salesGaps.rows, gapCount: salesGaps.total },
    purchase: { total: purchases.length, gaps: purchaseGaps.rows, gapCount: purchaseGaps.total },
    scannedAt: new Date(),
  };
}

module.exports = { scan, scanGaps, findGapsInList, splitPrefixNumber };
