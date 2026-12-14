'use strict';

/** Full Excel Migration: a sheet that is wrong or unclear must stop the import and name the row, never become other figures. */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { buildJsmPackageFromSheets: conv, parseDate, resolveGroupCode } = require('../../services/migration/excelToJsm');

const acc = (n, g, o = '', s = '', x = {}) => ({ 'Account Name *': n, 'Group *': g, 'Opening Balance': o, 'Dr / Cr': s, ...x });
const Company = [{ 'Company Name': 'X', 'FY From': '2026-04-01', 'FY To': '2027-03-31', 'Short Code': '26-27' }];
const Accounts = [
  acc('ALPHA', 'Sundry Debtors', '', '', { GSTIN: '24AABCB1111A1Z5' }), acc('BETA', 'Sundry Debtors'), acc('SUP', 'Sundry Creditors'),
  acc('MILL', 'Process / Mill Party'), acc('HDFC', 'Bank Account'), acc('RENT', 'Indirect Expense'),
];
const sale = (n, p, x = {}) => ({ 'Bill No *': n, 'Bill Date *': '10/04/2026', 'Customer Name *': p, 'Item Name': 'I1', 'Qty / Mtrs *': 100, 'Rate *': 10, 'GST %': 5, 'Bill Taxable': 1000, CGST: 25, SGST: 25, 'Bill Net *': 1050, ...x });
const pur = (n, p, x = {}) => ({ 'Supplier Bill No *': n, 'Bill Date *': '10/04/2026', 'Supplier Name *': p, 'Item Name': 'I1', 'Qty / Mtrs *': 100, 'Rate *': 10, 'GST %': 5, 'Bill Taxable': 1000, CGST: 25, SGST: 25, 'Bill Net *': 1050, ...x });
const vou = (x) => ({ 'Voucher No *': 'V1', 'Date *': '15/04/2026', 'Type *': 'Receipt', 'Book Name *': 'HDFC', 'Party Name *': 'ALPHA', 'Amount *': 1050, ...x });
const mill = (t, ch, x = {}) => ({ 'Type *': `Mill ${t}`, 'Challan No *': ch, 'Date *': t === 'Issue' ? '08/04/2026' : '18/04/2026', 'Party Name *': 'MILL', 'Item Name *': 'GREY', 'Qty / Mtrs *': 100, Pcs: 1, ...x });
const run = (x, opts) => conv({ Company, Accounts, ...x }, opts);
const clean = (r) => { assert.deepEqual(r.errors, []); return r; };
const stops = (r, re) => assert.ok(r.errors.some((e) => re.test(e)), `expected ${re} in ${JSON.stringify(r.errors)}`);
const ledger = (t, name) => {
  const code = t.MST_AC_MAST.find((a) => a.AC_NAME === name)?.AC_CODE;
  return Math.round(t.T_TRANDATA.filter((p) => p.AC_CODE === code).reduce((s, p) => s + p.DR_AMOUNT - p.CR_AMOUNT, 0) * 100) / 100;
};

describe('Excel migration: unclear data stops the import', () => {
  it('dates', () => {
    assert.equal(parseDate('1-Apr-2026'), '2026-04-01');
    assert.equal(parseDate('01/04/26'), '2026-04-01');
    assert.equal(parseDate(46113), '2026-04-01');
    for (const bad of ['31/02/2026', '2026-13-01', '04/25/2026', 'soon', 12]) assert.equal(parseDate(bad), '', String(bad));
    stops(run({ Sales: [sale('S1', 'ALPHA', { 'Bill Date *': '31/02/2026' })] }), /Sales row 2: "Bill Date" is "31\/02\/2026"/);
    stops(run({ Sales: [sale('S1', 'ALPHA', { 'Bill Date *': '10/04/2025' })] }), /outside the financial year/);
    stops(conv({ Accounts, Sales: [sale('S1', 'ALPHA'), sale('S2', 'ALPHA', { 'Bill Date *': '10/04/2025' })] }), /2 financial years/);
  });

  it('numbers, row numbers and unknown sheets', () => {
    stops(run({ Sales: [sale('S1', 'ALPHA', { 'Bill Net *': 'abc' })] }), /Sales row 2: "Bill Net" is "abc"/);
    stops(run({ Sales: [sale('S1', 'ALPHA', { __row: 9, 'Rate *': '#REF!' })] }), /Sales row 9: "Rate" is "#REF!"/);
    stops(run({ 'Sales Register': [sale('S1', 'ALPHA')] }), /"Sales Register".*would not be imported/);
    clean(run({ Sales: [sale('S1', 'ALPHA', { 'Bill Net *': 'Rs. 1,050.00' })] }));
  });

  it('bill figures that do not add up are not hidden in round off', () => {
    stops(run({ Sales: [sale('S1', 'ALPHA', { 'Bill Net *': 10500 })] }), /add up to 1050 but the net amount is 10500/);
    stops(run({ Purchase: [pur('P1', 'SUP', { 'Bill Net *': 10500 })] }), /add up to 1050/);
    stops(run({ Sales: [sale('S1', 'ALPHA', { 'Qty / Mtrs *': 1000 })] }), /item lines come to 10000 but Bill Taxable is 1000/);
    stops(run({ Sales: [sale('S1', 'ALPHA'), sale('S1', 'BETA')] }), /bill S1 is also on Sales row 2/);
    const r = clean(run({ Sales: [sale('S1', 'ALPHA', { CGST: 25.2, SGST: 25.2, 'Bill Net *': 1050 })] }));
    assert.equal(r.tables.T_SALES[0].ROUND_OFF, -0.4);
  });

  it('account groups, opening sides and duplicates', () => {
    for (const [g, code] of [['Indirect Expense', 62], ['Direct Expenses', 60], ['Indirect Incomes', 52], ['Stock-in-Hand', 25], ['Current Liabilities', 6], ['Bank OD A/c', 12], ['Duties & Taxes', 4], ['Loans & Advances (Asset)', 23], ['Process / Mill Party', 38], ['Job Work Party', 48], ['Sales Accounts', 50], ['Blah', 0]]) assert.equal(resolveGroupCode(g), code, g);
    stops(run({ Accounts: [acc('Z', 'Blah')] }), /group "Blah" of "Z" is not understood/);
    stops(run({ Accounts: [acc('A', 'Sundry Debtors', 100, 'Dr'), acc('a', 'Sundry Debtors', 50, 'Dr')] }), /in the sheet twice/);
    const r = clean(run({ Accounts: [
      acc('P', 'Sundry Debtors', 1, 'Dr', { Broker: 'RAM' }), acc('RAM', 'Broker', 9000, 'Cr'), acc('Q', 'Sundry Creditors', 5000, 'Credit'),
      acc('R', 'Sundry Debtors', '5,000.00 Dr'), acc('S', 'Sundry Debtors', -300, 'Dr'), acc('T', 'Sundry Creditors', 70),
    ] }));
    const op = (n) => { const a = r.tables.MST_AC_MAST.find((x) => x.AC_NAME === n); return `${a.OP_BAL} ${a.OP_DRCR}`; };
    assert.deepEqual(['RAM', 'Q', 'R', 'S', 'T'].map(op), ['9000 Cr', '5000 Cr', '5000 Dr', '300 Cr', '70 Cr']);
  });

  it('a name missing from the Accounts sheet is pointed out', () => {
    const r = clean(run({ Sales: [sale('S1', 'ALPHAA')] }));
    assert.ok(r.warnings.some((w) => /SUNDRY DEBTORS: ALPHAA/.test(w)), JSON.stringify(r.warnings));
  });

  it('CGST + SGST or IGST from the states when only the GST % is given', () => {
    const only = { CGST: '', SGST: '', 'Bill Taxable': '', 'Bill Net *': '' };
    const withState = [acc('ALPHA', 'Sundry Debtors', '', '', { 'State Code': 27 })];
    const r = clean(run({ Accounts: withState, Sales: [sale('S1', 'ALPHA', only)] }, { companyStateCode: 24 }));
    assert.deepEqual([r.tables.T_SALES[0].IGST_AMT, r.tables.T_SALES[0].CGST_AMT, r.tables.T_SALES[0].NET_TOT], [50, 0, 1050]);
    const own = clean(run({ Accounts: withState, Sales: [sale('S1', 'ALPHA', only)] }, { companyStateCode: 27 }));
    assert.deepEqual([own.tables.T_SALES[0].IGST_AMT, own.tables.T_SALES[0].CGST_AMT], [0, 25]);
  });

  it('reverse charge GST is not owed to the supplier', () => {
    const r = clean(run({ Purchase: [pur('P1', 'SUP', { 'Reverse Charge': 'Yes', 'Bill Net *': 1000 })] }));
    assert.equal(r.tables.T_PURCHASE[0].NET_TOT, 1000);
    assert.equal(ledger(r.tables, 'SUP'), -1000);
    assert.equal(ledger(r.tables, 'GST PAYABLE (REVERSE CHARGE)'), -50);
  });
});

describe('Excel migration: vouchers', () => {
  const Sales = [sale('S1', 'ALPHA'), sale('S2', 'ALPHA')];
  it('Bank Receipt is a receipt; a type that is neither stops', () => {
    assert.equal(clean(run({ Vouchers: [vou({ 'Type *': 'Bank Receipt' })] })).tables.T_CASH_MN[0].REC_PAY, 'R');
    stops(run({ Vouchers: [vou({ 'Type *': 'Contra' })] }), /Use Receipt or Payment/);
  });
  it('never settles another party\'s bill', () => {
    stops(run({ Sales: [sale('S1', 'ALPHA')], Vouchers: [vou({ 'Party Name *': 'BETA', 'Bill No': 'S1' })] }), /"S1" not found for "BETA" - that number belongs to ALPHA/);
  });
  it('total repeated on every row, own amount on every row, and unclear', () => {
    const two = (a, b) => run({ Sales, Vouchers: [vou({ 'Bill No': 'S1', ...a }), vou({ 'Bill No': 'S2', ...b })] });
    stops(two({ 'Amount *': 2100 }, { 'Amount *': 2100 }), /no Bill Adjust Amt/);
    const rep = { 'Amount *': 2100, 'Bill Adjust Amt': 1050 };
    assert.equal(clean(two(rep, rep)).tables.T_CASH_MN[0].REC_AMT, 2100);
    const own = { 'Amount *': 1050, 'Bill Adjust Amt': 1050 };
    assert.equal(clean(two(own, own)).tables.T_CASH_MN[0].REC_AMT, 2100);
    assert.equal(clean(two({ 'Amount *': 1050 }, { 'Amount *': 900 })).tables.T_CASH_MN[0].REC_AMT, 1950);
  });
  it('what no bill takes stays on account', () => {
    const r = clean(run({ Sales, Vouchers: [vou({ 'Amount *': 1500, 'Bill No': 'S1', 'Bill Adjust Amt': 1050 })] }));
    assert.ok(r.warnings.some((w) => /450 is not against any bill; kept on account/.test(w)));
    assert.equal(ledger(r.tables, 'ALPHA'), 2100 - 1500);
  });
  it('a blank book, or a party as book, stops', () => {
    stops(run({ Accounts: [...Accounts, acc('SBI', 'Bank Account')], Vouchers: [vou({ 'Book Name *': '' })] }), /Book Name is blank/);
    stops(run({ Vouchers: [vou({ 'Book Name *': 'SUP' })] }), /not a bank or cash account/);
  });
});

describe('Excel migration: mill, notes, opening bills', () => {
  it('one mill bill over two challans is one bill, paid in full', () => {
    const r = clean(run({
      Mill_Job: [mill('Receive', 'C1', { 'Bill No': 'M1', 'Taxable Charges': 1000, 'Net Bill Amt': 1000 }), mill('Receive', 'C2', { 'Bill No': 'M1', 'Taxable Charges': 1000, 'Net Bill Amt': 1000 }), mill('Issue', 'C1'), mill('Issue', 'C2')],
      Vouchers: [vou({ 'Type *': 'Payment', 'Party Name *': 'MILL', 'Amount *': 2000, 'Bill No': 'M1' })],
    }));
    assert.equal(r.tables.I_MILL_GP.length, 1);
    assert.equal(r.tables.I_MILL_GP[0].NET_TOT, 2000);
    assert.deepEqual(r.tables.I_MILL_IT.map((l) => l.SND_ENTNO), [1, 2]);
    assert.equal(ledger(r.tables, 'MILL'), 0);
  });
  it('a receive with no issue row is last year\'s challan, not challan no. 1', () => {
    const r = clean(run({ Mill_Job: [mill('Issue', 'C1'), mill('Receive', '1')] }));
    assert.equal(r.tables.I_MILL_IT[0].SND_ENTNO, 900001);
    assert.equal(r.tables.I_MILL_IT[0].XL_CHLN, '1');
    stops(run({ Mill_Job: [mill('Issue', 'C1'), mill('Receive', 'C1', { 'Item Name *': 'OTHER' })] }), /Write the same item/);
  });
  it('TDS of a mill bill written in a voucher stops', () => {
    stops(run({ Mill_Job: [mill('Issue', 'C1'), mill('Receive', 'C1', { 'Bill No': 'M1', 'Taxable Charges': 1000, 'Net Bill Amt': 1000 })], Vouchers: [vou({ 'Type *': 'Payment', 'Party Name *': 'MILL', 'Amount *': 980, TDS: 20, 'Bill No': 'M1' })] }), /goes in Mill_Job/);
  });
  it('note side comes from the party; rows of one note make one note', () => {
    const note = (x) => ({ 'Type *': 'Credit Note', 'Note / Return No *': 'N1', 'Date *': '20/04/2026', 'Party Name *': 'ALPHA', 'Original Bill No': 'S1', 'Taxable *': 100, CGST: 2.5, SGST: 2.5, 'Net Amount *': 105, ...x });
    const r = clean(run({ Sales: [sale('S1', 'ALPHA')], Notes_Returns: [note(), note()] }));
    assert.equal(r.tables.T_JV_GST.length, 1);
    assert.deepEqual([r.tables.T_JV_GST[0].SL_PU, r.tables.T_JV_GST[0].NET_AMOUNT, r.tables.T_JV_GST_BILL[0].ADJUST], ['S', 210, 210]);
    assert.equal(ledger(r.tables, 'ALPHA'), 1050 - 210);
    const ret = clean(run({ Sales: [sale('S1', 'ALPHA')], Notes_Returns: [note({ 'Type *': 'Sales Return', 'Item Name': 'I1', Qty: 10 }), note({ 'Type *': 'Sales Return', 'Item Name': 'I2', Qty: 10 })] }));
    assert.equal(ret.tables.T_SL_RETU.length, 1);
    assert.equal(ret.tables.T_SLR_ITEM.length, 2);
    stops(run({ Notes_Returns: [note({ 'Type *': 'Note' })] }), /not understood/);
  });
  it('opening bills: type, date and pending', () => {
    const ob = (x) => ({ 'Type *': 'Sales', 'Party Name *': 'ALPHA', 'Bill No *': 'O1', 'Bill Date *': '15/03/2026', 'Bill Amount *': 1000, 'Pending Amount *': 400, ...x });
    assert.equal(clean(run({ Opening_Bills: [ob({ 'Type *': 'Job Work', 'Party Name *': 'JW' })] })).tables.T_OS_BILL[0].SPO, 'W');
    assert.equal(clean(run({ Opening_Bills: [ob({ 'Type *': 'Mill', 'Party Name *': 'MILL' })] })).tables.T_OS_BILL[0].SPO, 'J');
    stops(run({ Opening_Bills: [ob({ 'Bill Date *': '15/04/2026' })] }), /inside the year being imported/);
    stops(run({ Opening_Bills: [ob({ 'Pending Amount *': 5000 })] }), /between 0 and the Bill Amount/);
    stops(run({ Opening_Bills: [ob(), ob()] }), /in the sheet twice/);
    stops(run({ Opening_Bills: [ob({ 'Type *': 'Other' })] }), /not understood/);
  });
  it('journal lines', () => {
    const jv = (n, s, a) => ({ 'Voucher No *': 'J1', 'Date *': '30/04/2026', 'Account Name *': n, 'Dr / Cr *': s, 'Amount *': a });
    stops(run({ Journal_Contra: [jv('RENT', 'Dr', 100), jv('HDFC', 'Cr', 90)] }), /does not balance/);
    stops(run({ Journal_Contra: [jv('RENT', 'Both', 100)] }), /Dr \/ Cr/);
    assert.equal(ledger(clean(run({ Journal_Contra: [jv('RENT', 'Debit', 100), jv('ALPHA', 'Credit', 100)] })).tables, 'ALPHA'), -100);
  });
});
