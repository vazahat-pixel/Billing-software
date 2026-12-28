'use strict';

/**
 * JSM: Reports › Fas Reports › Ledger / Ledger T-Format / Confirmation
 * (A_AccountLedgerSingleSide / A_AccountLedgerDoubleSide — same screen shape, same data).
 *
 * One section per selected account: an OPENING BALANCE row, every posted entry in date order
 * with its running balance, then a CLOSING BALANCE row — exactly as JSM prints it when several
 * accounts are ticked (one after another, no merged totals). Built on
 * ledgerEngineService.getStatement(), the same engine behind this software's own Ledger
 * Statement screen, so these figures can never drift from what the rest of the app shows.
 *
 * Layout: JSM_VW_LEDGER_ACCOUNT (captured from STP_REPORT, mode D) — DATE, BILL NO, BOOK, DEBIT,
 * CREDIT, CLOSING, DRCR. REMARK_1 / REMARK_2 follow the screen's own "With Narration 1/2"
 * checkboxes (both checked by default, matching the captured runtime state).
 */
const ledgerEngine = require('../../ledgerEngineService');
const LedgerMaster = require('../../../models/LedgerMaster');

async function buildSection(companyId, name, p, statements) {
  const stmt = await ledgerEngine.getStatement(companyId, name, { from: p.from, to: p.to });
  if (statements) statements.push(stmt);

  const rows = [{
    GROUP1: stmt.ledgerName,
    ENT_DATE: p.from ? new Date(p.from) : null,
    NCBILL_NO: '',
    BOOK_name: 'OPENING BALANCE',
    REMARK_1: '',
    REMARK_2: '',
    DR_AMOUNT: stmt.openingBalanceType === 'Dr' ? stmt.openingBalance : 0,
    CR_AMOUNT: stmt.openingBalanceType === 'Cr' ? stmt.openingBalance : 0,
    CLOSING_BAL: stmt.openingBalance,
    CLOSING_DRCR: stmt.openingBalanceType,
  }];

  for (const line of stmt.statement) {
    rows.push({
      GROUP1: stmt.ledgerName,
      ENT_DATE: line.date ? new Date(line.date) : null,
      NCBILL_NO: line.billVoucherNo || '',
      BOOK_name: line.particulars || '',
      REMARK_1: p.withNarration1 === false ? '' : (line.narration || ''),
      REMARK_2: p.withNarration2 === false ? '' : (line.remarks || ''),
      DR_AMOUNT: line.debit || 0,
      CR_AMOUNT: line.credit || 0,
      CLOSING_BAL: line.runningBalance,
      CLOSING_DRCR: line.balanceType,
    });
  }

  rows.push({
    GROUP1: stmt.ledgerName,
    ENT_DATE: p.to ? new Date(p.to) : null,
    NCBILL_NO: '',
    BOOK_name: 'CLOSING BALANCE',
    __noTotal: true, // already the sum of the rows above: the grand total must not add it a second time
    REMARK_1: '',
    REMARK_2: '',
    DR_AMOUNT: stmt.closingBalanceType === 'Dr' ? stmt.closingBalance : 0,
    CR_AMOUNT: stmt.closingBalanceType === 'Cr' ? stmt.closingBalance : 0,
    CLOSING_BAL: stmt.closingBalance,
    CLOSING_DRCR: stmt.closingBalanceType,
  });

  return rows;
}

async function run(companyId, p = {}) {
  const names = [...new Set((p.ledgers || []).map((n) => String(n || '').trim()).filter(Boolean))];
  // a ticked account head brings in every account under it (JSM's ListView_Group)
  if (Array.isArray(p.heads) && p.heads.length) {
    const heads = new Set(p.heads.map((h) => String(h).trim().toUpperCase()));
    const all = await require('../../financialReportsService')._jsmRows(companyId, { asOn: p.to, includeOpening: true });
    for (const r of all) if (heads.has(String(r.head).toUpperCase()) && !names.includes(r.name)) names.push(r.name);
  }
  if (!names.length) {
    const err = new Error('Select at least one account');
    err.status = 400;
    throw err;
  }

  // JSM prints the accounts in name order, not in the order they were ticked
  // (`ORDER BY AC_NAME, ENT_DATE, …` — A_AccountLedgerSingleSide.LedgerExportToExcel). Its
  // HeadWise and IndexWise orders put GRAC_HEAD / GRCHR_CODE ahead of the name; neither is
  // wired here yet, so the screen always prints JSM's default Account order.
  names.sort((a, b) => a.toUpperCase().localeCompare(b.toUpperCase()));
  if (p.orderBy === 'Head') {
    // HeadWise: GRAC_HEAD ahead of the account name
    const all = await require('../../financialReportsService')._jsmRows(companyId, { asOn: p.to, includeOpening: true });
    const headOf = new Map(all.map((r) => [r.name, String(r.head || '')]));
    names.sort((a, b) => (headOf.get(a) || '').localeCompare(headOf.get(b) || '') || a.toUpperCase().localeCompare(b.toUpperCase()));
  }

  let sections = [];
  const statements = [];
  for (const name of names) sections.push(await buildSection(companyId, name, p, statements));
  // "Only L.Bal Not Equal Zero": an account whose closing balance is nil is left out
  if (p.notZero) sections = sections.filter((s) => s.some((r) => Math.abs(Number(r.CLOSING_BAL || 0)) > 0.005));

  return {
    rows: sections.flat(),
    grid: {
      layout: 'JSM_VW_LEDGER_ACCOUNT',
      variant: 1,
      groupColumns: [],
      groupDisplays: [],
      captions: {},
      title: names.length === 1 ? `Ledger : ${names[0]}` : 'Account Ledger',
      period: `DATE : FROM ${p.fromText || p.from || ''}  TO  ${p.toText || p.to || ''}`,
      pageWise: false,
      ...(p.confirmation ? { print: await confirmationLetters(companyId, statements.filter((s) => !p.notZero || Math.abs(Number(s.closingBalance || 0)) > 0.005), p) } : {}),
    },
  };
}

/**
 * JSM's Confirmation Of Account (typed letter, one per account): To / From, the request, the account as two sides —
 * Particulars (Cr.) on the left, Particulars (Dr.) on the right, the opening on its own side — Total, the Closing Balance
 * on the smaller side so both come to the same figure, and the signature block.
 */
async function confirmationLetters(companyId, statements, p) {
  const T = require('../textPrint');
  const Party = require('../../../models/Party');
  const co = await T.companyHead(companyId);
  const W = 110;
  const lines = [];
  const L = (text, o = {}) => lines.push({ text, ...o });
  const pair = (a, b) => `${T.padR(a, 54)}${b}`;
  const toD = p.to ? new Date(p.to) : new Date();
  const fy = toD.getUTCMonth() >= 3 ? toD.getUTCFullYear() : toD.getUTCFullYear() - 1;
  const side = (x) => (x ? `${T.padR(T.ddmmyy(x.date), 9)}${T.padR(x.part, 16)} ${T.padR(x.bill, 6)} ${T.padR(x.chq, 7)}${T.padL(T.money(x.amt), 12)}` : ' '.repeat(52));
  let n = 0;
  for (const s of statements) {
    n += 1;
    // eslint-disable-next-line no-await-in-loop
    const party = s.ledger?.linkedPartyId ? await Party.findById(s.ledger.linkedPartyId).select('address address2 address3 city pan gstin').lean().catch(() => null) : null;
    const cr = []; const dr = [];
    const ob = Number(s.openingBalance || 0);
    if (ob) (s.openingBalanceType === 'Cr' ? cr : dr).push({ date: p.from, part: 'OPENING BALANCE', bill: '', chq: '', amt: ob });
    for (const l of s.statement || []) {
      const row = { date: l.date, part: String(l.particulars || '').slice(0, 16), bill: String(l.billVoucherNo || ''), chq: String(l.chequeNo || '') };
      if (Number(l.credit)) cr.push({ ...row, amt: Number(l.credit) });
      if (Number(l.debit)) dr.push({ ...row, amt: Number(l.debit) });
    }
    const tCr = cr.reduce((t, x) => t + x.amt, 0); const tDr = dr.reduce((t, x) => t + x.amt, 0);
    const close = Math.abs(tDr - tCr); const grand = Math.max(tDr, tCr);
    L(T.padL(`PageNo. ${n}`, W), { page: n > 1 });
    L(pair(`To: ${s.ledgerName}`, `From: ${co.name}`), { bold: true });
    const toAddr = [party?.address, party?.address2, party?.address3].map((x) => String(x || '').trim()).filter(Boolean);
    const fromAddr = co.address;
    for (let k = 0; k < Math.max(toAddr.length, fromAddr.length, 1); k += 1) L(pair(`    ${toAddr[k] || ''}`, `      ${fromAddr[k] || ''}`));
    L(pair(`    ${party?.city || ''}`, ''));
    L('');
    L(pair(`    PAN : ${party?.pan || ''}`, `      PAN : ${co.pan}`));
    L(pair(`    GSTIN NO: ${party?.gstin || ''}`, `      GSTIN NO: ${co.gstin}`));
    L('');
    L(pair('    Dear Sir/Madam', `      Date : ${T.dmy(new Date())}`));
    L('');
    L(`${' '.repeat(36)}Sub : Confirmation Of Account`, { bold: true });
    L('');
    L('   Given below is the details of your account as standing in my/our books of Account during the');
    L(`period ${T.dmy(p.from)} To ${T.dmy(p.to)}`);
    L(`A.Y. :${fy + 1}-${fy + 2}${' '.repeat(12)}Please Confirm & Oblige.`, { bold: true });
    L('Kindly return one copy standing your I.T.Permanent A/c No.,duly signed and sealed by you in');
    L('confirmation of the same. Please note that if no reply is received from you within 15 days, it');
    L('will be assumed that you have accepted the balance as shown below :');
    L('-'.repeat(W));
    L(` Date     Particulars(Cr). Bill/Vno Chq.No      Amount | Date     Particulars(Dr). Bill/Vno Chq.No      Amount`);
    L('-'.repeat(W));
    for (let k = 0; k < Math.max(cr.length, dr.length); k += 1) L(`${side(cr[k])} | ${side(dr[k])}`);
    L('-'.repeat(W));
    L(`${T.padR('', 9)}${T.padR('Total', 31)}${T.padL(T.money(tCr), 12)} | ${T.padR('', 9)}${T.padR('Total', 31)}${T.padL(T.money(tDr), 12)}`, { bold: true });
    if (close > 0.004) {
      const left = tDr > tCr; // a debit balance closes on the credit side
      L(`${T.padR('', 9)}${T.padR(left ? 'Closing Balance' : '', 31)}${T.padL(left ? T.money(close) : '', 12)} | ${T.padR('', 9)}${T.padR(left ? '' : 'Closing Balance', 31)}${T.padL(left ? '' : T.money(close), 12)}`, { bold: true });
    }
    L('-'.repeat(W));
    L(`${' '.repeat(40)}${T.padL(T.money(grand), 12)} | ${' '.repeat(40)}${T.padL(T.money(grand), 12)}`, { bold: true });
    L('='.repeat(W));
    L('Yours faithfully');
    L(pair('I/We hereby confirm the above', `${' '.repeat(18)}For,${co.name}`));
    L('statement of a/c. is true & correct.');
    L('');
    L('');
    L(pair('Sd-__________________', `${' '.repeat(26)}Auth.Signatory`));
    L('');
    L('Place_______________');
    L('');
    L('Ward________________');
  }
  return { title: 'Confirmation Of Account', filename: 'Confirmation Of Account', width: W, lines };
}

async function options(companyId) {
  const ledgers = await LedgerMaster.find({ companyId, isActive: true }).select('name accountType').lean();
  const names = (pick) => [...new Set(ledgers.filter(pick).map((l) => l.name).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
  const rows = await require('../../financialReportsService')._jsmRows(companyId, { includeOpening: true });
  return {
    heads: [...new Set(rows.map((r) => r.head).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    parties: names(() => true),
    groups: [...new Set(ledgers.map((l) => l.accountType).filter(Boolean))].sort(),
  };
}

module.exports = { run, options };
