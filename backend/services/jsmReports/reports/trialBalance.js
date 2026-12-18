'use strict';

/**
 * JSM: Reports › Final Reports › Trail Balance (Rpt_Trail_Bal_101).
 *
 * Every layout below is read from JSM's own print templates (JS_Final_Reports\Cry_Trail_Bal_*.rpt) and from
 * Rpt_Trail_Bal_101.Genrate_Reports, which picks the template:
 *
 *   A  Current  = opening balance + every movement up to "To" (TMP_VW_TR_BAL).
 *      Opening  = the opening balances alone, "Upto Date" the day before the year starts.
 *   B  1 Double              LIABILITIES (credit balances) | ASSETS (debit balances), then Credit / Debit Total, Diff.Amt
 *      2 Single              Account | Debit | Credit, Grand Total, Diff.Amt
 *      3 Single + group total   the same with a total under each head
 *      4 Summary             Opening Dr/Cr | Current Debit/Credit | Closing Dr/Cr, a total under each head
 *      5 Double Group        Double with a total under each head
 *   C  1 Group (GRAC_HEAD) · 2 Alphabet (no heads) · 3 Schedule (GRCHR_CODE), accounts A–Z inside.
 *
 * The tick-list is the account HEADS (MST_ACG_MAST): `A.grac_code in (...)`; none ticked = all.
 * Without "With Zero Balance" an account shows when its balance is not zero (Summary: or it moved in the period).
 */
const financialReportsService = require('../../financialReportsService');
const ledgerEngine = require('../../ledgerEngineService');
const { scheduleOf } = require('../scheduleCodes');

const round2 = (n) => Number(Number(n || 0).toFixed(2));
const dayBefore = (iso) => {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};
const dmy = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');

/** Every account with its head, its closing (or opening) balance and, for Summary, the period's columns. */
async function accountRows(companyId, { opening, from, to, summary }) {
  const closing = await financialReportsService._jsmRows(companyId, { asOn: to, includeOpening: true });
  if (!opening && !summary) return closing.map((r) => ({ ...r, bal: round2(r.debit - r.credit) }));

  // Opening = what stood before "From": JSM keeps it as the account's own opening balance.
  const before = await ledgerEngine.computeBalances(companyId, { asOn: from ? dayBefore(from) : undefined, includeOpening: true, openingOf: from || undefined });
  const openOf = new Map(before.map((b) => [String(b.ledgerId), b.signedBalance]));
  if (opening) return closing.map((r) => ({ ...r, bal: round2(openOf.get(r.ledgerId)) }));

  const moved = await ledgerEngine.computeBalances(companyId, { from, asOn: to, includeOpening: false });
  const moveOf = new Map(moved.map((b) => [String(b.ledgerId), b]));
  return closing.map((r) => ({
    ...r,
    bal: round2(r.debit - r.credit),
    open: round2(openOf.get(r.ledgerId)),
    curDr: moveOf.get(r.ledgerId)?.totalDr || 0,
    curCr: moveOf.get(r.ledgerId)?.totalCr || 0,
  }));
}

function groupKey(orderBy) {
  if (orderBy === '3') return (r) => scheduleOf(r.head);
  if (orderBy === '2') return () => '';
  return (r) => r.head;
}

/** Heads in text order (as SQL Server sorts them), accounts A–Z inside each. */
function ordered(rows, orderBy) {
  const key = groupKey(orderBy);
  const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return rows
    .map((r) => ({ ...r, g: key(r) }))
    .sort((a, b) => text(a.g, b.g) || text(a.name.toUpperCase(), b.name.toUpperCase()));
}

function doubleSide(rows, { credit, withHeads, withTotals }) {
  const lines = [];
  let total = 0;
  let head = null;
  let headTotal = 0;
  const closeHead = () => {
    if (withTotals && head !== null) lines.push({ type: 'total', label: 'Totals :-', value: round2(headTotal), group: head });
  };
  for (const r of rows) {
    if (withHeads && r.g !== head) {
      closeHead();
      head = r.g;
      headTotal = 0;
      lines.push({ type: 'header', label: r.g, group: r.g });
    }
    const value = Math.abs(r.bal);
    lines.push({ type: 'detail', label: r.name, value, ledgerId: r.ledgerId, group: withHeads ? r.g : '' });
    headTotal += value;
    total += value;
  }
  closeHead();
  return { title: credit ? 'LIABILITIES' : 'ASSETS', amountTitle: credit ? 'CREDIT' : 'DEBIT', lines, total: round2(total) };
}

async function run(companyId, p = {}) {
  const opening = Boolean(p.opening);
  const format = String(p.format || '2').split('-')[0];
  const orderBy = String(p.orderBy || '1').split('-')[0];
  const summary = format === '4' && !opening;
  const to = p.to || p.from;

  let rows = await accountRows(companyId, { opening, from: p.from, to, summary });
  const heads = Array.isArray(p.heads) && p.heads.length ? new Set(p.heads) : null;
  const accounts = Array.isArray(p.accounts) && p.accounts.length ? new Set(p.accounts) : null;
  if (heads) rows = rows.filter((r) => heads.has(r.head));
  if (accounts) rows = rows.filter((r) => accounts.has(r.name));
  if (!p.withZero) rows = rows.filter((r) => r.bal !== 0 || (summary && (r.open !== 0 || r.curDr !== 0 || r.curCr !== 0)));
  // 5-Double Group is always head-wise; 3 and 4 have only JSM's group-wise template
  rows = ordered(rows, ['3', '4', '5'].includes(format) ? '1' : orderBy);

  const title = opening ? 'Opening Trial Balance Report' : 'Trial Balance Report';
  const period = opening
    ? `PERIOD : Upto Date ${p.from ? dmy(dayBefore(p.from)) : ''}`
    : `PERIOD : ${p.fromText || dmy(p.from)} To ${p.toText || dmy(to)}`;

  const totalDr = round2(rows.reduce((s, r) => s + (r.bal > 0 ? r.bal : 0), 0));
  const totalCr = round2(rows.reduce((s, r) => s + (r.bal < 0 ? -r.bal : 0), 0));
  const diff = round2(totalDr - totalCr);
  // JSM prints Diff.Amt on the short side
  const diffDr = diff < 0 ? round2(-diff) : 0;
  const diffCr = diff > 0 ? diff : 0;

  if (format === '1' || format === '5') {
    const withHeads = format === '5' || orderBy !== '2';
    const opts = { withHeads, withTotals: format === '5' };
    const left = doubleSide(rows.filter((r) => r.bal < 0), { credit: true, ...opts });
    const right = doubleSide(rows.filter((r) => r.bal > 0), { credit: false, ...opts });
    left.lines.push({ type: 'grand', label: 'Credit Total   :', value: totalCr });
    right.lines.push({ type: 'grand', label: 'Debit Total   :', value: totalDr });
    if (diff !== 0) {
      left.lines.push({ type: 'grand', label: 'Diff.Amt :', value: diffCr });
      right.lines.push({ type: 'grand', label: 'Diff.Amt :', value: diffDr });
    }
    return { left, right, title, period };
  }

  const hasHeads = orderBy !== '2' || format !== '2';
  const grid = {
    layout: summary ? 'JSM_VW_TR_BAL_SUMMARY' : 'JSM_VW_TR_BAL',
    variant: 1,
    groupColumns: hasHeads ? ['GROUP1'] : [],
    groupDisplays: [],
    captions: {},
    title,
    period,
    pageWise: false,
    // only 3-Group Wise Total and 4-Summary print a total under each head
    hideGroupTotals: !(format === '3' || summary),
    plainHeads: true,
    footerLines: diff !== 0 ? [{ label: 'Diff.Amt :', values: summary ? { CL_DR: diffDr, CL_CR: diffCr } : { DR_AMOUNT: diffDr, CR_AMOUNT: diffCr } }] : [],
  };
  return {
    rows: rows.map((r) => ({
      GROUP1: r.g,
      AC_NAME: r.name,
      LEDGER_ID: r.ledgerId,
      ...(summary ? {
        OP_DR: r.open > 0 ? r.open : 0,
        OP_CR: r.open < 0 ? -r.open : 0,
        TR_DEBIT: r.curDr,
        TR_CREDIT: r.curCr,
        CL_DR: r.bal > 0 ? r.bal : 0,
        CL_CR: r.bal < 0 ? -r.bal : 0,
      } : {
        DR_AMOUNT: r.bal > 0 ? r.bal : 0,
        CR_AMOUNT: r.bal < 0 ? -r.bal : 0,
      }),
    })),
    grid,
  };
}

async function options(companyId) {
  const rows = await financialReportsService._jsmRows(companyId, { includeOpening: true });
  const sorted = (list) => [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { heads: sorted(rows.map((r) => r.head)), accounts: sorted(rows.map((r) => r.name)) };
}

module.exports = { run, options };
