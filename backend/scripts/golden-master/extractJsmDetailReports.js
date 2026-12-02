/**
 * Read-only golden data for JSM detail-register reports: the view's rows for one company plus the output
 * of JSM's own ORDER BY / filters for a few settings. One fixture per report in tests/golden/fixtures.
 *   node scripts/golden-master/extractJsmDetailReports.js --server .\JSMR2 --db JsmSql2_DEMO2026 --co SC27
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const SERVER = arg('server', '.\\JSMR2');
const DB = arg('db', 'JsmSql2_DEMO2026');
const CO = arg('co', 'SC27');
const SEP = '\u0001';
if (!/^[A-Za-z0-9_]+$/.test(CO)) throw new Error('--co must be alphanumeric');

const REPORTS = {
  jobReceiptSummary: {
    view: 'JSM_VW_JOBWORK_RECEIPT_SUMMARY',
    date: 'BILL_DATE',
    cols: ['BOOK', 'PARTY', 'BROKER', 'MSME_TYPE', 'MONTH', 'MONTH_NO', 'YEAR_NO', 'SRAL_NO', 'NCBILL_NO', 'BILL_DATE', 'TO_REC_QTY', 'NET_TOT'],
    key: ['NCBILL_NO', 'BILL_DATE', 'PARTY', 'TO_REC_QTY', 'NET_TOT'],
    fix: 'BOOK AS XBOOK, PARTY AS XPARTY, BROKER AS XBROKER, MSME_TYPE AS XMSME_TYPE, BOOK AS XREGISTER, MONTH AS XMONTH, CONVERT(date, BILL_dATE) AS XDateWise',
    filters: { parties: 'PARTY', brokers: 'BROKER', books: 'BOOK', msmeTypes: 'MSME_TYPE' },
    x: { Register: 'XREGISTER', Party: 'XPARTY', Broker: 'XBROKER', MSME_Type: 'XMSME_TYPE', Month: 'XMONTH', DateWise: 'XDateWise' },
    orderFn: (o1, o2, x1, x2) => (o1 === 'Month' ? ['YEAR_NO,MONTH_NO ASC', x1, x2] : o2 === 'Month' ? [x1, 'YEAR_NO,MONTH_NO ASC', x2] : [x1, x2]),
    tieBreak: 'BILL_DATE,SRAL_NO,NCBILL_NO',
    scenarios: [
      { name: 'register', params: { orderBy1: 'Register' } },
      { name: 'party + month', params: { orderBy1: 'Party', orderBy2: 'Month' } },
      { name: 'month + party', params: { orderBy1: 'Month', orderBy2: 'Party' } },
      { name: 'broker + datewise', params: { orderBy1: 'Broker', orderBy2: 'DateWise' } },
    ],
  },
  processReceiptSummary: {
    view: 'JSM_VW_PROCESS_RECEIPT_SUMMARY',
    date: 'BILL_DATE',
    cols: ['BOOK', 'MILL', 'MSME_TYPE', 'MONTH', 'MONTH_NO', 'YEAR_NO', 'SGC', 'SRAL_NO', 'NCBILL_NO', 'BILL_DATE', 'TO_REC_QTY', 'NET_TOT'],
    key: ['NCBILL_NO', 'BILL_DATE', 'MILL', 'TO_REC_QTY', 'NET_TOT'],
    fix: 'ENT_NO AS XENT_NO, CO_ENT_NO AS XCO_ENT_NO, BOOK AS XBOOK, MILL AS XMILL, MSME_TYPE AS XMSME_TYPE, BOOK AS XREGISTER, MONTH AS XMONTH, cast(bill_date as date) AS XDateWise',
    filters: { mills: 'MILL', msmeTypes: 'MSME_TYPE' },
    extraWhere: "A.sgc <> 'x'",
    x: { Register: 'XREGISTER', Mill: 'XMILL', Msme_Type: 'XMSME_TYPE', Month: 'XMONTH', Book: 'XBOOK', DateWise: 'XDateWise' },
    orderFn: (o1, o2, x1, x2) => (o1 === 'Month' ? ['YEAR_NO,MONTH_NO ASC', x1, x2] : o2 === 'Month' ? [x1, 'YEAR_NO,MONTH_NO ASC', x2] : [x1, x2]),
    tieBreak: 'BILL_DATE,SRAL_NO,NCBILL_NO',
    scenarios: [
      { name: 'register', params: { orderBy1: 'Register' } },
      { name: 'mill + month', params: { orderBy1: 'Mill', orderBy2: 'Month' } },
      { name: 'month + mill', params: { orderBy1: 'Month', orderBy2: 'Mill' } },
      { name: 'book + datewise', params: { orderBy1: 'Book', orderBy2: 'DateWise' } },
    ],
  },
  jobReceiptDetail: {
    view: 'JSM_VW_JOBWORK_RECEIPT_DETAIL',
    date: 'BILL_DATE',
    cols: ['BOOK', 'PARTY', 'BROKER', 'ITEM', 'RECITEM', 'IT_RATE', 'IT_DESC1', 'SRAL_NO', 'NCBILL_NO', 'BILL_DATE', 'REC_PCS'],
    key: ['NCBILL_NO', 'BILL_DATE', 'PARTY', 'ITEM', 'REC_PCS'],
    fix: 'BOOK AS XREGISTER, PARTY AS XPARTY, BROKER AS XBROKER, ITEM AS XITEM, RECITEM AS XRECITEM, IT_RATE AS XRATE',
    filters: { parties: 'PARTY', brokers: 'BROKER', items: 'ITEM' },
    x: { Register: 'XREGISTER', Party: 'XPARTY', Broker: 'XBROKER', Item: 'XITEM', RecItem: 'XRECITEM', Rate: 'XRATE' },
    tieBreak: 'BILL_DATE,SRAL_NO,NCBILL_NO',
    scenarios: [
      { name: 'register', params: { orderBy1: 'Register' } },
      { name: 'party + recitem', params: { orderBy1: 'Party', orderBy2: 'RecItem' } },
      { name: 'rate', params: { orderBy1: 'Rate' } },
    ],
  },
  processReceiptDetail: {
    view: 'JSM_VW_PROCESS_RECEIPT_DETAIL',
    date: 'BILL_DATE',
    cols: ['BOOK', 'MILL', 'GREYITEM', 'FINISHITEM', 'IT_RATE', 'IT_DESC1', 'SRAL_NO', 'NCBILL_NO', 'BILL_DATE', 'REC_QTY'],
    key: ['NCBILL_NO', 'BILL_DATE', 'MILL', 'GREYITEM', 'REC_QTY'],
    fix: 'BOOK AS XREGISTER, MILL AS XMILL, GREYITEM AS XGREYITEM, FINISHITEM AS XFINISHITEM, IT_RATE AS XRATE, IT_DESC1 AS XIT_DESC1',
    filters: { mills: 'MILL', greyItems: 'GREYITEM', finishItems: 'FINISHITEM' },
    x: { Register: 'XREGISTER', Mill: 'XMILL', GreyItem: 'XGREYITEM', FinishItem: 'XFINISHITEM', Rate: 'XRATE' },
    tieBreak: 'BILL_DATE,SRAL_NO,NCBILL_NO',
    scenarios: [
      { name: 'register', params: { orderBy1: 'Register' } },
      { name: 'mill + greyitem', params: { orderBy1: 'Mill', orderBy2: 'GreyItem' } },
      { name: 'rate', params: { orderBy1: 'Rate' } },
    ],
  },
  jobSend: {
    view: 'JSM_VW_JOBWORK_ISSUE',
    date: 'CHLN_DATE',
    cols: ['BOOK', 'PARTY', 'BROKER', 'ITEM', 'NCCHLN_NO', 'CHLN_NO', 'CHLN_DATE', 'ISS_PCS', 'ISS_QTY'],
    key: ['NCCHLN_NO', 'CHLN_DATE', 'PARTY', 'ITEM', 'ISS_QTY'],
    fix: 'BOOK AS XREGISTER, PARTY AS XPARTY, BROKER AS XBROKER, ITEM AS XITEM, BOOK AS XBOOK',
    filters: { parties: 'PARTY', brokers: 'BROKER', items: 'ITEM', books: 'BOOK' },
    x: { Register: 'XREGISTER', Party: 'XPARTY', Broker: 'XBROKER', Item: 'XITEM', Book: 'XBOOK' },
    tieBreak: 'CHLN_DATE,CHLN_NO,NCCHLN_NO',
    scenarios: [
      { name: 'register', params: { orderBy1: 'Register' } },
      { name: 'party + item', params: { orderBy1: 'Party', orderBy2: 'Item' } },
      { name: 'item, one party', params: { orderBy1: 'Item', parties: ['__FIRST_PARTY__'] } },
    ],
  },
};

function query(sql, cols) {
  const out = execFileSync('sqlcmd', ['-S', SERVER, '-E', '-d', DB, '-h', '-1', '-W', '-s', SEP, '-Q', `SET NOCOUNT ON; ${sql}`],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (/^Msg \d+/m.test(out)) throw new Error(out.split(/\r?\n/).filter(Boolean).pop());
  return out.split(/\r?\n/).filter((l) => l.includes(SEP)).map((line) => {
    const c = line.split(SEP);
    return Object.fromEntries(cols.map((k, i) => [k, (c[i] ?? '').trim()]));
  });
}
const sel = (c, date) => (c === date ? `CONVERT(varchar(10), ${c}, 120)` : `ISNULL(CONVERT(varchar(100), ${c}), '')`);
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

for (const [name, r] of Object.entries(REPORTS)) {
  const rows = query(`SELECT ${r.cols.map((c) => sel(c, r.date)).join(', ')} FROM ${r.view} WHERE CO_PATH='${CO}'`, r.cols);
  const firstParty = rows[0]?.PARTY;
  for (const row of rows) if ('SRAL_NO' in row) row.SRAL_NO = row.SRAL_NO;
  const scenarios = r.scenarios.map((s) => {
    const p = { from: '2026-04-01', to: '2027-03-31', orderBy2: 'None', ...s.params };
    for (const k of Object.keys(p)) if (Array.isArray(p[k])) p[k] = p[k].map((v) => (v === '__FIRST_PARTY__' ? firstParty : v));
    const where = [`A.CO_PATH IN ('${CO}')`, `(A.${r.date} >='${p.from}' AND A.${r.date} <='${p.to}')`,
      ...Object.entries(r.filters).map(([param, f]) => (p[param]?.length ? `A.${f} IN (${p[param].map(q).join(',')})` : `A.${f} NOT IN ('X9999')`)),
      ...(r.extraWhere ? [r.extraWhere] : [])];
    const x1 = r.x[p.orderBy1];
    const x2 = p.orderBy2 !== 'None' ? r.x[p.orderBy2] : null;
    const order = [...(r.orderFn ? r.orderFn(p.orderBy1, p.orderBy2, x1, x2) : [x1, x2]), r.tieBreak].filter(Boolean).join(',');
    try {
      const expected = query(`SELECT ${r.key.map((c) => sel(c, r.date)).join(', ')}, ${r.fix} FROM ${r.view} A WHERE ${where.join(' AND ')} ORDER BY ${order}`, r.key);
      return { name: s.name, params: p, expected };
    } catch (e) {
      return { name: s.name, params: p, expectedError: e.message };
    }
  });
  const out = path.join(__dirname, '../../tests/golden/fixtures', `jsm_${CO.toLowerCase()}_${name}.json`);
  fs.writeFileSync(out, `${JSON.stringify({ report: name, key: r.key, dateField: r.date, rows, scenarios }, null, 1)}\n`);
  console.log(`wrote ${out}: ${rows.length} rows, ${scenarios.length} scenarios`);
}
