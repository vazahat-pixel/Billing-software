'use strict';

/**
 * JSM Trading & P&L (A_Class_ProfitandLossReport.ReportGenerate), read from Jsm_Winsoft.exe:
 *  - a ledger with a DEBIT balance is on Expenditure, a CREDIT balance on Income, whatever its group;
 *  - each side: OPENING STOCK (account code 1) first, then ORDER BY IDX_CD, AC_NAME (no index = 99 → A→Z);
 *  - Trading income: the sales book's account (book 1) first.
 * Pure — the ledger engine is stubbed, no database.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ledgerEngine = require('../../services/ledgerEngineService');
const { jsmProfitAndLoss } = require('../../services/jsmReports/finalAccounts');

const L = (name, group, head, extra = {}) => ({ _id: name, name, group, jsmHead: head, ...extra });
const rows = [
  // [ledger, signed period balance (Dr +)]
  [L('WAGES', 'Expenses', 'TRADING EXPENSE'), 500],
  [L('PURCHASE A/C', 'Expenses', 'TRADING EXPENSE', { jsmBookCd: 2 }), 9000],
  [L('OPENING STOCK', 'Expenses', 'TRADING EXPENSE', { code: '1' }), 3000],
  [L('JOBWORK CHARGES', 'Expenses', 'TRADING EXPENSE'), 700],
  [L('RATE DIFFERENCE', 'Income', 'TRADING INCOME'), 200], // income head with a DEBIT balance
  [L('SALES A/C', 'Income', 'TRADING INCOME', { jsmBookCd: 1 }), -20000],
  [L('ROUND OFF', 'Income', 'TRADING INCOME'), -3],
  [L('DISCOUNT RECEIVED', 'Income', 'TRADING INCOME'), -40],
  [L('TELEPHONE', 'Expenses', 'PROFIT & LOSS EXPENSE'), 300],
  [L('BANK CHARGES', 'Expenses', 'PROFIT & LOSS EXPENSE'), 100],
  [L('SALARY', 'Expenses', 'PROFIT & LOSS EXPENSE', { jsmIdxCd: 1 }), 800], // indexed: before A→Z
  [L('INTEREST', 'Expenses', 'PROFIT & LOSS EXPENSE'), -60], // expense head with a CREDIT balance
  [L('COMMISSION RECEIVED', 'Income', 'PROFIT & LOSS INCOME'), -90],
];

describe('JSM Profit & Loss — side by balance, JSM line order', () => {
  let saved;
  before(() => {
    saved = { computeBalances: ledgerEngine.computeBalances, signedOpening: ledgerEngine.signedOpening };
    ledgerEngine.computeBalances = async () => rows.map(([ledger, signedBalance]) => ({ ledger, signedBalance }));
    ledgerEngine.signedOpening = () => 0;
  });
  after(() => Object.assign(ledgerEngine, saved));

  it('Debit always Expenditure, Credit always Income', async () => {
    const pl = await jsmProfitAndLoss('x', {});
    const names = (list) => list.map((r) => r.ledger.name);
    assert.ok(names(pl.tradingExpense).includes('RATE DIFFERENCE'), 'debit income-head ledger is an expenditure');
    assert.ok(names(pl.otherIncome).includes('INTEREST'), 'credit expense-head ledger is an income');
    assert.equal(pl.tradingExpense.find((r) => r.ledger.name === 'RATE DIFFERENCE').amount, 200);
  });

  it('Opening Stock first, then index, then A→Z; sales book first on Trading income', async () => {
    const pl = await jsmProfitAndLoss('x', {});
    const names = (list) => list.map((r) => r.ledger.name);
    assert.deepEqual(names(pl.tradingExpense), ['OPENING STOCK', 'JOBWORK CHARGES', 'PURCHASE A/C', 'RATE DIFFERENCE', 'WAGES']);
    assert.deepEqual(names(pl.tradingIncome), ['SALES A/C', 'DISCOUNT RECEIVED', 'ROUND OFF']);
    assert.deepEqual(names(pl.otherExpense), ['SALARY', 'BANK CHARGES', 'TELEPHONE']);
    assert.deepEqual(names(pl.otherIncome), ['COMMISSION RECEIVED', 'INTEREST']);
  });
});
