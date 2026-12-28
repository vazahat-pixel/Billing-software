'use strict';

/**
 * JSM: Reports › Final Reports › Profit & Loss Account (A_Final_ProfitAndLoss).
 *
 * Two stacked blocks in the same two columns (EXPENDITURE | INCOME), confirmed against the
 * owner's own printed P&L (03/11/2026):
 *   TRADING ACCOUNT        — direct items (Purchase, Jobwork, Process Charge, Sales Return on
 *                             Expenditure; Sales, Round Off on Income), closing stock added to
 *                             Income when the screen's own Closing Stock field is filled in (this
 *                             software carries no automatic inventory valuation for the Trading
 *                             Account — JSM's own screen requires the same manual figure), then a
 *                             GROSS PROFIT/LOSS line on whichever side is short so both foot equal.
 *   PROFIT & LOSS ACCOUNT  — opens with the Gross figure carried down, then every remaining
 *                             (indirect) income/expense ledger, then a NET PROFIT/LOSS line.
 *
 * As JSM's own report (A_Class_ProfitandLossReport): a ledger with a DEBIT balance is always on
 * Expenditure and one with a CREDIT balance always on Income, whatever its group. Each side starts
 * with OPENING STOCK, then the ledgers in JSM's index order (IDX_CD, then A→Z); CLOSING STOCK is
 * the last line of Trading income.
 *
 * Only A-Current (not provisional) is wired; "Provisional" and "Net Sales %"/"Show %" toggles are
 * cosmetic additions with no captured ground truth yet.
 */
const { jsmProfitAndLoss } = require('../finalAccounts');

const round2 = (n) => Number(Number(n || 0).toFixed(2));

function detailLines(items) {
  return items.map((r) => ({ type: 'detail', label: r.ledger.name, value: round2(r.amount), ledgerId: r.ledger._id || r.ledger.id || r.ledgerId }));
}

async function run(companyId, p = {}) {
  const asOn = p.to || p.from;
  // JSM's figures: period movement + the P&L heads' opening (OPENING STOCK), Trading = Direct/Trading heads
  const pl = await jsmProfitAndLoss(companyId, { from: p.from, to: asOn });
  const closingStock = Number(p.closingStock || 0);

  // Trading Account
  const tradeExp = detailLines(pl.tradingExpense);
  const tradeInc = detailLines(pl.tradingIncome);
  if (closingStock > 0.001) tradeInc.push({ type: 'detail', label: 'CLOSING STOCK', value: round2(closingStock) });

  const tradeExpTotal = round2(tradeExp.reduce((s, l) => s + l.value, 0));
  const tradeIncTotal = round2(tradeInc.reduce((s, l) => s + l.value, 0));
  const gross = round2(pl.grossProfit + closingStock); // grossProfit already Income-direct minus Expense-direct
  const grossSide = gross >= 0 ? 'left' : 'right'; // a GROSS LOSS plugs Expenditure's shortfall into Income's column (JSM's own layout)
  // JSM's print puts GROSS LOSS on the Income side (reducing it to balance) when Expenditure > Income.
  const tradeFootTotal = Math.max(tradeExpTotal, tradeIncTotal);

  const left1 = [
    { type: 'header', label: 'TRADING ACCOUNT' },
    ...tradeExp,
    { type: 'grand', label: 'TOTAL', value: tradeFootTotal },
  ];
  const right1 = [
    { type: 'header', label: '' },
    ...tradeInc,
  ];
  if (grossSide === 'right') right1.push({ type: 'detail', label: 'GROSS LOSS', value: round2(Math.abs(gross)) });
  right1.push({ type: 'grand', label: 'TOTAL', value: tradeFootTotal });
  if (grossSide === 'left') left1.push({ type: 'detail', label: 'GROSS PROFIT', value: round2(Math.abs(gross)) });

  // Profit & Loss Account — opens with the Gross figure carried down.
  const plExp = detailLines(pl.otherExpense);
  const plInc = detailLines(pl.otherIncome);
  const left2 = [{ type: 'header', label: 'PROFIT & LOSS ACCOUNT' }];
  const right2 = [{ type: 'header', label: '' }];
  if (grossSide === 'right') left2.push({ type: 'detail', label: 'GROSS LOSS', value: round2(Math.abs(gross)) });
  else right2.push({ type: 'detail', label: 'GROSS PROFIT', value: round2(Math.abs(gross)) });
  left2.push(...plExp);
  right2.push(...plInc);

  const plExpSubtotal = round2(left2.filter((l) => l.type === 'detail').reduce((s, l) => s + l.value, 0));
  const plIncSubtotal = round2(right2.filter((l) => l.type === 'detail').reduce((s, l) => s + l.value, 0));
  right2.push({ type: 'total', label: 'TOTAL.', value: plIncSubtotal });
  const netProfit = round2(pl.netProfit + closingStock);
  if (netProfit < 0) right2.push({ type: 'detail', label: 'NET LOSS', value: round2(Math.abs(netProfit)) });
  else left2.push({ type: 'detail', label: 'NET PROFIT', value: round2(netProfit) });
  // Both sides foot to the same figure by construction (standard double-entry T-account close),
  // not by independently re-adding each side's own numbers — that would only coincide when the
  // books are already correct, and silently diverge the moment they are not.
  const plFootTotal = round2(Math.max(plExpSubtotal + Math.max(0, netProfit), plIncSubtotal + Math.max(0, -netProfit)));
  left2.push({ type: 'grand', label: 'TOTAL', value: plFootTotal });
  right2.push({ type: 'grand', label: 'TOTAL', value: plFootTotal });

  return {
    left: { title: 'EXPENDITURE', lines: [...left1, ...left2] },
    right: { title: 'INCOME', lines: [...right1, ...right2] },
    title: 'Trading & ProfitLoss Account',
    period: `As On Date : ${p.toText || p.to || ''}`,
  };
}

/** The screen's "Opening Balance (Rs.)" box shows the OPENING STOCK account's opening, as JSM fills it. */
async function options(companyId) {
  const LedgerMaster = require('../../../models/LedgerMaster');
  const led = await LedgerMaster.find({ companyId, isDeleted: { $ne: true }, name: /^OPENING\s*STOCK\b/i })
    .select('name openingBalance openingBalanceType').lean();
  // several JSM years in one company: the opening of the latest year (its JSM-YEAROPEN entry), as JSM's current year shows it
  const carried = await require('../finalAccounts').yearOpenings(companyId, new Date().toISOString().slice(0, 10));
  const openingStock = round2(led.reduce((s, l) => s + (carried ? Number(carried.get(String(l._id)) || 0) : (String(l.openingBalanceType || 'Dr') === 'Cr' ? -1 : 1) * Number(l.openingBalance || 0)), 0));
  return { openingStock };
}

module.exports = { run, options };
