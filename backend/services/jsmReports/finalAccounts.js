'use strict';

/**
 * Profit figures for JSM's Final Reports (Trading & P&L, Balance Sheet), the way JSM's own views build
 * them (APP_VW_FINAL_PROFIT_LOSS / APP_VW_FINAL_BALANCESHEET):
 *  - every Income / Expense ledger counts its movement in the period PLUS its opening balance — the
 *    opening of a P&L head is what was carried in (OPENING STOCK on the Trading side). The general
 *    financialReportsService.profitAndLoss() leaves openings out, which on an imported company dropped
 *    the whole Opening Stock and overstated the profit;
 *  - a ledger on its "wrong" side (an expense with a credit balance) is kept, as a negative line,
 *    instead of being dropped;
 *  - Trading Account = heads whose sub-group is Direct or Trading (JSM's TRADING EXPENSE / INCOME).
 * Read-only; used only by the JSM report screens.
 */
const ledgerEngine = require('../ledgerEngineService');

const round2 = (n) => Number(Number(n || 0).toFixed(2));
// JSM's own head decides (TRADING EXPENSE / INCOME vs PROFIT & LOSS ...); a ledger made here (no jsmHead) goes by its sub-group
const isTrading = (ledger) => (ledger.jsmHead
  ? /^TRADING\b/i.test(String(ledger.jsmHead).trim())
  : /\bdirect\b|trading/i.test(ledger.subGroup || ''));

// JSM's order (A_Class_ProfitandLossReport): on each side OPENING STOCK (account code 1) first, then
// ORDER BY IDX_CD, AC_NAME — IDX_CD is the account's index (0 = 99), so without an index it is A→Z.
// Trading income lists the sales book's account (book 1) before the others.
const isOpeningStock = (l) => /^OPENING\s*STOCK\b/i.test(String(l.name || '').trim()) || (String(l.code || '') === '1' && Boolean(l.jsmHead));
const idxOf = (l) => (Number(l.jsmIdxCd) > 0 ? Number(l.jsmIdxCd) : 99);
// JSM: ORDER BY (BOOK_CD = 1 ? 1 : 9), BOOK_CD — BOOK_CD is the account's book TYPE (1 = sales books,
// 4 = sales return, 0 = not a book); same type → A→Z. Companies imported before jsmBookCd was kept:
// the account named SALES BOOK is the sales book.
const bookCdOf = (l) => (l.jsmBookCd != null ? Number(l.jsmBookCd) || 0 : (/^SALES BOOK$/i.test(String(l.name || '').trim()) ? 1 : 0));
const bookRank = (l) => (bookCdOf(l) === 1 ? 1 : 9) * 1000 + bookCdOf(l);
const byJsmOrder = (a, b) => (Number(isOpeningStock(b.ledger)) - Number(isOpeningStock(a.ledger)))
  || idxOf(a.ledger) - idxOf(b.ledger)
  || String(a.ledger.name || '').localeCompare(String(b.ledger.name || ''), 'en', { sensitivity: 'base' });
// trading income is grouped by BOOK_CD, AC_NAME (no index): book order, then A→Z
const byJsmIncomeOrder = (a, b) => (bookRank(a.ledger) - bookRank(b.ledger))
  || String(a.ledger.name || '').localeCompare(String(b.ledger.name || ''), 'en', { sensitivity: 'base' });

/**
 * Bills saved in this software post to the internal "Sales A/c" / "Purchase A/c", while an imported
 * JSM company reports sales under its book accounts (SALES BOOK, GREY SALES, PURCHASE ACCOUNT ...).
 * For the P&L the internal account's amount is shown under the book the bill was saved in (its
 * bookId), so SALES BOOK grows with every new bill as in JSM. Report-only: postings are untouched
 * and the totals (gross / net profit) are the same either way.
 */
const FOLDS = [
  { system: 'Sales A/c', kind: 1, refType: 'SalesInvoice', model: 'Sales', fallback: /^SALES BOOK$/i },
  { system: 'Purchase A/c', kind: 2, refType: 'PurchaseBill', model: 'Purchase', fallback: /^PURCHASE (ACCOUNT|BOOK)$/i },
];

async function foldSystemIntoBooks(companyId, balances, { from, to }) {
  const mongoose = require('mongoose');
  const AccountingEntry = require('../../models/AccountingEntry');
  const { LIVE_ENTRY_FILTER } = require('../ledgerEngineService');
  if (!/^[0-9a-f]{24}$/i.test(String(companyId))) return balances; // no real company (unit fixtures)
  for (const f of FOLDS) {
    const sys = balances.find((b) => String(b.ledger.name || '').trim().toLowerCase() === f.system.toLowerCase());
    if (!sys || Math.abs(Number(sys.signedBalance || 0)) < 0.005) continue;
    const books = balances.filter((b) => Number(b.ledger.jsmBookCd) === f.kind);
    if (!books.length) continue; // not an imported JSM company: keep "Sales A/c" as it is
    const bookByName = new Map(books.map((b) => [String(b.ledger.name || '').trim().toUpperCase(), b]));
    const fallback = books.length === 1 ? books[0] : books.find((b) => f.fallback.test(String(b.ledger.name || '').trim()));

    const match = { companyId: new mongoose.Types.ObjectId(String(companyId)), ...LIVE_ENTRY_FILTER, refType: f.refType };
    if (from || to) {
      match.entryDate = {};
      if (from) match.entryDate.$gte = new Date(from);
      if (to) match.entryDate.$lte = new Date(`${String(to).slice(0, 10)}T23:59:59.999Z`);
    }
    const perDoc = await AccountingEntry.aggregate([
      { $match: match },
      { $unwind: '$lines' },
      { $match: { 'lines.ledgerId': sys.ledgerId } },
      { $group: { _id: '$refId', signed: { $sum: { $cond: [{ $eq: ['$lines.type', 'Dr'] }, '$lines.amount', { $multiply: ['$lines.amount', -1] }] } } } },
    ]);
    if (!perDoc.length) continue;
    const Model = require(`../../models/${f.model}`);
    const docs = await Model.find({ companyId, _id: { $in: perDoc.map((d) => d._id).filter(Boolean) } }).select('bookId').lean();
    const bookOf = new Map(docs.map((d) => [String(d._id), String(d.bookId || '').trim().toUpperCase()]));
    for (const d of perDoc) {
      const name = bookOf.get(String(d._id)) || '';
      const target = (name && bookByName.get(name)) || fallback;
      if (!target) continue;
      const amt = round2(d.signed);
      target.signedBalance = round2(Number(target.signedBalance || 0) + amt);
      sys.signedBalance = round2(Number(sys.signedBalance || 0) - amt);
    }
  }
  return balances;
}

/**
 * Several JSM years imported into one company: each later year has an opening entry (JSM-YEAROPEN-…) that closes the year
 * before. A P&L head's opening for a period is then its balance as that year opened (JSM's OP_BAL of the year: OPENING STOCK,
 * the rest nil), not the first year's master opening. Null when the company has no such entry on or before "from".
 */
async function yearOpenings(companyId, from) {
  if (!from || !/^[0-9a-f]{24}$/i.test(String(companyId))) return null;
  const AccountingEntry = require('../../models/AccountingEntry');
  const fromDay = new Date(`${String(from instanceof Date ? from.toISOString() : from).slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(+fromDay)) return null;
  const yo = await AccountingEntry.findOne({ companyId, entryNo: ledgerEngine.YEAR_OPENING_NO, entryDate: { $lte: fromDay }, isReversed: { $ne: true } })
    .sort({ entryDate: -1 }).select('entryDate').lean();
  if (!yo) return null;
  const start = new Date(yo.entryDate); const dayBefore = new Date(start.getTime() - 86400000).toISOString().slice(0, 10);
  const rows = await ledgerEngine.computeBalances(companyId, { asOn: dayBefore, includeOpening: true, openingOf: start });
  return new Map(rows.map((b) => [String(b.ledgerId), Number(b.signedBalance || 0)]));
}

async function jsmProfitAndLoss(companyId, { from, to } = {}) {
  const carried = await yearOpenings(companyId, from);
  const openingOf = (ledger) => (carried ? Number(carried.get(String(ledger._id)) || 0) : Number(ledgerEngine.signedOpening(ledger) || 0));
  const balances = await foldSystemIntoBooks(
    companyId,
    await ledgerEngine.computeBalances(companyId, { asOn: to, from, includeOpening: false }),
    { from, to },
  );
  const rows = balances
    .filter((b) => b.ledger.group === 'Income' || b.ledger.group === 'Expenses')
    .map((b) => {
      const signed = Number(b.signedBalance || 0) + openingOf(b.ledger); // Dr +
      return {
        ledger: b.ledger,
        signed: round2(signed),
        // Debit (signed > 0) always on Expenditure; Credit (signed < 0) always on Income.
        amount: round2(Math.abs(signed)),
      };
    })
    .filter((r) => r.amount > 0.004);

  const income = rows.filter((r) => r.signed < 0).sort(byJsmOrder);
  const expenses = rows.filter((r) => r.signed > 0).sort(byJsmOrder);
  const sum = (list) => round2(list.reduce((s, r) => s + r.amount, 0));
  const tradingIncome = income.filter((r) => isTrading(r.ledger)).sort(byJsmIncomeOrder);
  const tradingExpense = expenses.filter((r) => isTrading(r.ledger));
  const totalIncome = sum(income);
  const totalExpenses = sum(expenses);
  return {
    tradingIncome,
    tradingExpense,
    otherIncome: income.filter((r) => !isTrading(r.ledger)),
    otherExpense: expenses.filter((r) => !isTrading(r.ledger)),
    totalIncome,
    totalExpenses,
    grossProfit: round2(sum(tradingIncome) - sum(tradingExpense)),
    netProfit: round2(totalIncome - totalExpenses),
  };
}

module.exports = { jsmProfitAndLoss, isTrading, yearOpenings };
