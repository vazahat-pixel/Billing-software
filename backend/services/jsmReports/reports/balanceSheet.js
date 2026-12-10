'use strict';

/**
 * JSM: Reports › Final Reports › BalanceSheet (A_Final_BalanceSheet).
 *
 * Reuses financialReportsService.groupedTrialBalance() (the same JSM-head grouping already
 * verified against the owner's own printed Trial Balance, 03/11/2026 — CREDITORS FOR JOBWORK,
 * CREDITORS FOR PROCESS, BANK BALANCE, CASH-IN-HAND, SUNDRY DEBTORS/CREDITORS, DUTIES & TAXES,
 * PROVISIONS, ...) split by balance side: every Cr-balance group (excluding the P&L groups) is a
 * Liability, every Dr-balance group an Asset — and financialReportsService.profitAndLoss() for the
 * Net Profit/Loss plug, confirmed against the owner's own printed Balance Sheet (same date):
 * Liabilities total 4242770.36 + Net Profit 16339430.39 = Assets total 20582200.75.
 *
 * Only A-Group Wise + B-Double (the owner's own print) is wired — Alphabet/ScheduleWise and
 * Single are different physical layouts with no ground truth yet.
 */
const financialReportsService = require('../../financialReportsService');
const { jsmProfitAndLoss } = require('../finalAccounts');

const round2 = (n) => Number(Number(n || 0).toFixed(2));

// One side of JSM's double Balance Sheet: the accounts whose own balance is on that side, under their heads.
function splitByHead(groups, want, ticked = null, condensed = false, withStation = false) {
  const lines = [];
  let total = 0;
  for (const g of groups) {
    const matchingLines = g.lines
      .filter((l) => !ticked || ticked.has(l.name))
      .filter((l) => round2((l.debit || 0) - (l.credit || 0)) !== 0 && ((l.debit || 0) - (l.credit || 0) > 0) === (want === 'Dr'));
    if (matchingLines.length === 0) continue;
    let groupTotal = 0;
    const detailLines = [];
    for (const l of matchingLines) {
      const v = round2(Math.abs((l.debit || 0) - (l.credit || 0)));
      const label = withStation && l.station ? `${l.name} ( ${l.station} ) ` : l.name;
      detailLines.push({ type: 'detail', label, value: v, ledgerId: l.ledgerId, group: g.name });
      groupTotal += v;
    }
    const gt = round2(groupTotal);
    lines.push({ type: 'header', label: g.name, group: g.name, value: gt, count: detailLines.length });
    if (!condensed) {
      lines.push(...detailLines);
      lines.push({ type: 'total', label: '', value: gt, group: g.name });
    }
    total += gt;
  }
  return { lines, total: round2(total) };
}

/*
 * The other layouts, as JSM's own btn_ok_Click and its three report classes build them (read from
 * Jsm_Winsoft.exe, 01/12/2026):
 *  - order: 1-Group Wise = GRAC_HEAD, AC_NAME · 3-Schedule Wise = GRCHR_CODE (a text code, so "1",
 *    "10", "12" … "2" … "99"), GRAC_HEAD, AC_NAME · 2-Alphabet = AC_NAME only, no group headings.
 *  - Single (A_Class_BalanceSheet_SingleSideReport): one table ACCOUNT NAME | LIABILITIES | ASSETS; a
 *    credit balance goes under Liabilities, a debit one under Assets; a group total after each group
 *    (not for Alphabet); then Grand Total and "Diff Amt" (the P&L result) on the short side.
 *  - Double: Liabilities | Assets. NET PROFIT / NET LOSS and the TOTAL lines only with
 *    "With Net Profit Show" (T_WithProfit_YesNo = Y). "Only Summary" = group totals only.
 *  - "With Station" adds " ( station )" after the name; "Provisional" changes the title.
 */
// MST_ACG_MAST.GRCHR_CODE per JSM head (JSM's own group master); a head without one sorts as "99".
const SCHEDULE_CODE = {
  'CAPITAL ACCOUNT': '1',
  'SECURED LOANS': '2',
  'UNSECURED LOAN': '3',
  'SUNDRY CREDITORS': '4',
  'CREDITORS FOR BROKERAGE': '5',
  'CREDITORS FOR PROCESS': '7',
  'CREDITORS FOR JOBWORK': '8',
  'CREDITORS FOR SALARY': '10',
  PROVISIONS: '12',
  'CURRENT ASSETS': '13',
  INVESTMENTS: '14',
  'LOAN & ADVANCE (ASSETS)': '15',
  'SUNDRY DEBTORS': '16',
};
const scheduleOf = (head) => SCHEDULE_CODE[String(head || '').toUpperCase()] || '99';
const yes = (v) => v === true || v === 'true' || v === 'Y' || v === 1 || v === '1';

function orderGroups(groups, orderBy) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (orderBy === 'schedule') {
    // text order, as SQL Server sorts the varchar code
    return [...groups].sort((a, b) => (scheduleOf(a.name) < scheduleOf(b.name) ? -1 : scheduleOf(a.name) > scheduleOf(b.name) ? 1 : byName(a, b)));
  }
  return [...groups].sort(byName);
}

const nameWithStation = (l, withStation) => (withStation && l.station ? `${l.name} ( ${l.station} ) ` : l.name);

/** Alphabet (Double): every account on the side of its own balance, A–Z, no group headings. */
function alphabetSide(groups, want, ticked, withStation) {
  const rows = [];
  for (const g of groups) {
    for (const l of g.lines) {
      if (ticked && !ticked.has(l.name)) continue;
      const bal = round2((l.debit || 0) - (l.credit || 0));
      if (bal === 0) continue;
      if ((want === 'Dr') !== (bal > 0)) continue;
      rows.push({ type: 'detail', label: nameWithStation(l, withStation), value: round2(Math.abs(bal)), ledgerId: l.ledgerId, group: '', sortName: l.name });
    }
  }
  rows.sort((a, b) => a.sortName.localeCompare(b.sortName));
  const total = round2(rows.reduce((s, r) => s + r.value, 0));
  return { lines: rows.map(({ sortName, ...r }) => r), total };
}

/** JSM's single-side Balance Sheet: ACCOUNT NAME | LIABILITIES | ASSETS. */
function singleSide(groups, { orderBy, ticked, withStation }) {
  const lines = [];
  let liabTotal = 0;
  let assetTotal = 0;
  const accountRow = (l) => {
    const bal = round2((l.debit || 0) - (l.credit || 0));
    return { type: 'detail', label: nameWithStation(l, withStation), liab: bal < 0 ? round2(-bal) : 0, asset: bal > 0 ? bal : 0, ledgerId: l.ledgerId, sortName: l.name };
  };
  if (orderBy === 'alphabet') {
    const rows = [];
    for (const g of groups) for (const l of g.lines) if (!ticked || ticked.has(l.name)) rows.push(accountRow(l));
    rows.sort((a, b) => a.sortName.localeCompare(b.sortName));
    for (const r of rows) {
      if (!r.liab && !r.asset) continue;
      liabTotal += r.liab; assetTotal += r.asset;
      const { sortName, ...row } = r;
      lines.push(row);
    }
  } else {
    for (const g of orderGroups(groups, orderBy)) {
      const rows = g.lines.filter((l) => !ticked || ticked.has(l.name)).map(accountRow).filter((r) => r.liab || r.asset)
        .sort((a, b) => a.sortName.localeCompare(b.sortName));
      if (!rows.length) continue;
      lines.push({ type: 'header', label: g.name, group: g.name });
      let gl = 0; let ga = 0;
      for (const r of rows) {
        gl += r.liab; ga += r.asset;
        const { sortName, ...row } = r;
        lines.push({ ...row, group: g.name });
      }
      lines.push({ type: 'total', label: '', liab: round2(gl), asset: round2(ga), group: g.name });
      liabTotal += gl; assetTotal += ga;
    }
  }
  liabTotal = round2(liabTotal);
  assetTotal = round2(assetTotal);
  lines.push({ type: 'grand', label: 'Grand Total ', liab: liabTotal, asset: assetTotal });
  if (liabTotal !== assetTotal) {
    const diff = round2(Math.abs(liabTotal - assetTotal));
    // the difference sits on the shorter side, as JSM prints it
    lines.push({ type: 'grand', label: 'Diff Amt ', liab: liabTotal < assetTotal ? diff : 0, asset: liabTotal < assetTotal ? 0 : diff });
  }
  return { columns: ['ACCOUNT NAME', 'LIABILITIES', 'ASSETS'], lines };
}

async function run(companyId, p = {}) {
  const orderBy = ['alphabet', 'schedule'].includes(p.orderBy) ? p.orderBy : 'group';
  const format = p.format === 'single' ? 'single' : 'double';
  // the form leaves "With Net Profit Show" ticked unless the operator clears it (absent = shown, as before)
  const withProfit = p.withProfit === undefined ? true : yes(p.withProfit);
  const withStation = yes(p.withStation);
  const asOn = p.to || p.from;
  const asOnText = p.toText || p.to || p.fromText || p.from || '';
  const title = yes(p.provisional) ? 'Provisional Balance Sheet' : 'Balance Sheet';
  const period = `${yes(p.provisional) ? 'PROVISIONAL  BALANCE SHEET AS ON DATE' : 'As On'} : ${asOnText}`;

  // Each account under its own JSM head (MST_ACG_MAST.GRAC_HEAD, kept on imported ledgers as jsmHead) — the
  // same rows the Final Reports window uses. Income / Expense accounts stay off (they are the Net Profit line).
  const [rows, pl] = await Promise.all([
    financialReportsService._jsmRows(companyId, { asOn, includeOpening: true }),
    jsmProfitAndLoss(companyId, { from: p.from, to: asOn }),
  ]);
  const byHead = new Map();
  for (const r of rows) {
    if (!r.hasBalance || r.group === 'Income' || r.group === 'Expenses') continue;
    if (!byHead.has(r.head)) byHead.set(r.head, []);
    byHead.get(r.head).push({ ledgerId: r.ledgerId, name: r.name, debit: r.debit, credit: r.credit, station: r.station });
  }
  const tb = {
    groups: [...byHead.entries()]
      .map(([name, lines]) => ({ name, lines: lines.sort((a, b) => a.name.localeCompare(b.name)) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };

  const ticked = Array.isArray(p.accounts) && p.accounts.length ? new Set(p.accounts) : null;
  const isCondensed = yes(p.condensed) || p.detail === false || yes(p.summary);

  if (format === 'single' && !isCondensed) {
    return { single: singleSide(tb.groups, { orderBy, ticked, withStation }), title, period };
  }

  let liab;
  let asset;
  if (orderBy === 'alphabet' && !isCondensed) {
    liab = alphabetSide(tb.groups, 'Cr', ticked, withStation);
    asset = alphabetSide(tb.groups, 'Dr', ticked, withStation);
  } else {
    // JSM (A_Class_BalanceSheet_DoubleSideReport): each ACCOUNT goes to the side of its own balance —
    // HAVING SUM(DR-CR) > 0 = Assets, < 0 = Liabilities — under its head; a head with accounts on both sides
    // shows on both. Schedule Wise = the same heads in JSM's schedule order.
    const ordered = orderGroups(tb.groups, orderBy === 'schedule' ? 'schedule' : 'group');
    liab = splitByHead(ordered, 'Cr', ticked, isCondensed, withStation);
    asset = splitByHead(ordered, 'Dr', ticked, isCondensed, withStation);
  }
  if (!withProfit) {
    return { left: { title: 'LIABILITIES', lines: liab.lines }, right: { title: 'ASSETS', lines: asset.lines }, title, period };
  }
  const netProfit = pl.netProfit;
  const netProfitSide = netProfit >= 0 ? 'left' : 'right';
  const netProfitLabel = netProfit >= 0 ? 'NET PROFIT' : 'NET LOSS';
  const netProfitValue = round2(Math.abs(netProfit));

  const left = [...liab.lines];
  const right = [...asset.lines];
  if (netProfitSide === 'left') left.push({ type: 'grand', label: netProfitLabel, value: netProfitValue });
  else right.push({ type: 'grand', label: netProfitLabel, value: netProfitValue });
  const totalLeft = round2(liab.total + (netProfitSide === 'left' ? netProfitValue : 0));
  const totalRight = round2(asset.total + (netProfitSide === 'right' ? netProfitValue : 0));
  left.push({ type: 'grand', label: 'TOTAL', value: totalLeft });
  right.push({ type: 'grand', label: 'TOTAL', value: totalRight });

  return {
    left: { title: 'LIABILITIES', lines: left },
    right: { title: 'ASSETS', lines: right },
    title,
    period,
  };
}

async function options(companyId) {
  const LedgerMaster = require('../../../models/LedgerMaster');
  const ledgers = await LedgerMaster.find({
    companyId,
    isActive: { $ne: false },
    group: { $nin: ['Income', 'Expenses'] },
  }).select('name').lean();
  return { accounts: [...new Set(ledgers.map((l) => l.name).filter(Boolean))].sort((a, b) => a.localeCompare(b)) };
}

module.exports = { run, options };
