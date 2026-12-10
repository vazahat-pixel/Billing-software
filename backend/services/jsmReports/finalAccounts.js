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

async function jsmProfitAndLoss(companyId, { from, to } = {}) {
  const balances = await ledgerEngine.computeBalances(companyId, { asOn: to, from, includeOpening: false });
  const rows = balances
    .filter((b) => b.ledger.group === 'Income' || b.ledger.group === 'Expenses')
    .map((b) => {
      const signed = Number(b.signedBalance || 0) + Number(ledgerEngine.signedOpening(b.ledger) || 0); // Dr +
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

module.exports = { jsmProfitAndLoss, isTrading };
