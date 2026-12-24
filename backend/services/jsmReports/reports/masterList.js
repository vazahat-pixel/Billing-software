'use strict';

/**
 * JSM: Others Reports › Master List › Account (Rpt_Account_ReportRpt) and
 *      Others Reports › Master List › Item (Rpt_Item_Mst_Report).
 *
 * The two master listings, on JSM's own views — JSM_VW_MASTER_ACCOUNT_REPORT and
 * JSM_VW_MASTER_ITEM_REPORT. Each screen's Order By names the column it lists by, and JSM titles
 * the window "<Order By> Wise Account Report" / "… Item Report" (Fill_String_For_Period).
 */
const { orderRows, inList, round } = require('../jcEngine');

/** JSM's Order By choices on the Account list -> the column each one sorts and heads by. */
const ACCOUNT_ORDER = {
  Account: 'ACCOUNT',
  AccountHead: 'ACCOUNTHEAD',
  Station: 'STATION',
  MainGroup: 'MAINGROUP',
  Broker: 'BROKER',
  Area: 'AREA_NAME',
  Transport: 'TRANSPORT',
  SalesMan: 'SALESMAN',
  State: 'STATE',
  Msme_Type: 'MSME_TYPE',
};
const ITEM_ORDER = { Item: 'ITEM', Category: 'CATEGORY', Unit: 'UNIT' };

function orderOf(raw, table, fallback) {
  const name = String(raw ?? '').trim() || fallback;
  if (!(name in table)) {
    const err = new Error(`Unknown Order By: ${name}`);
    err.status = 400;
    throw err;
  }
  return { name, field: table[name] };
}

/** Parties and the ledgers that are not a party, as JSM's one account master lists them. */
async function accountRows(companyId) {
  const Party = require('../../../models/Party');
  const LedgerMaster = require('../../../models/LedgerMaster');
  const companyGroupService = require('../../companyGroupService');
  const masterCompanyId = await companyGroupService.masterId(companyId);

  const [parties, ledgers] = await Promise.all([
    Party.find({ companyId: masterCompanyId })
      .select('name group mainGroupId city state address pincode gstin pan mobile email brokerId transport areaName msmeType udyamAadhar salesMan')
      .lean(),
    LedgerMaster.find({ companyId, isActive: true, linkedPartyId: { $in: [null, undefined] } })
      .select('name group jsmHead jsmIdxCd accountType isSystemLedger openingBalance').lean(),
  ]);
  const brokerIds = [...new Set(parties.map((x) => String(x.brokerId || '')).filter((x) => /^[0-9a-f]{24}$/i.test(x)))];
  const brokerName = new Map(brokerIds.length ? (await Party.find({ _id: { $in: brokerIds } }).select('name').lean()).map((b) => [String(b._id), b.name]) : []);
  const mainName = new Map(parties.map((x) => [String(x._id), x.name]));
  // JSM has no accounts of its own making: a ledger this software set up is listed only once an entry uses it
  const AccountingEntry = require('../../../models/AccountingEntry');
  const system = ledgers.filter((l) => l.isSystemLedger && l.jsmIdxCd == null && !l.jsmHead && !Number(l.openingBalance));
  const used = new Set((system.length ? await AccountingEntry.distinct('lines.ledgerId', { companyId, 'lines.ledgerId': { $in: system.map((l) => l._id) } }) : []).map(String));
  const hidden = new Set(system.map((l) => String(l._id)).filter((id) => !used.has(id)));
  // one account, one line: a bank kept both as a party and as its ledger is the same account
  const partyNames = new Set(parties.map((x) => String(x.name || '').trim().toUpperCase()));

  const rows = parties.map((p) => ({
    ACCOUNT: p.name || '',
    // an imported party's group is JSM's whole chain ("CREDITORS FOR JOBWORK > SUNDRY CREDITORS"); JSM prints its own head
    ACCOUNTHEAD: String(p.group || '').split(' > ')[0],
    ADDRESS: p.address || '',
    PHONENO: p.mobile || '',
    PINCODE: p.pincode || '',
    STATION: p.city || '',
    STATE: p.state || '',
    GSTIN_NO: p.gstin || '',
    PAN_NO: p.pan || '',
    EMAIL: p.email || '',
    MAINGROUP: mainName.get(String(p.mainGroupId || '')) || p.mainGroupId || '',
    MSME_TYPE: p.msmeType || '',
    MSME_NO: p.udyamAadhar || '',
    BROKER: brokerName.get(String(p.brokerId || '')) || '',
    AREA_NAME: p.areaName || '',
    SALESMAN: p.salesMan || '',
    TRANSPORT: p.transport || '',
  }));

  for (const l of ledgers) {
    if (hidden.has(String(l._id)) || partyNames.has(String(l.name || '').trim().toUpperCase())) continue;
    rows.push({
      ACCOUNT: l.name || '',
      ACCOUNTHEAD: l.jsmHead || l.group || '',
      ADDRESS: '', PHONENO: '', PINCODE: '', STATION: '', STATE: '',
      GSTIN_NO: '', PAN_NO: '', EMAIL: '', MAINGROUP: '',
      MSME_TYPE: '', MSME_NO: '', BROKER: '', AREA_NAME: '', SALESMAN: '', TRANSPORT: '',
    });
  }
  return rows;
}

async function itemRows(companyId) {
  const Item = require('../../../models/Item');
  const items = await Item.find({ companyId })
    .select('name group unit hsnCode gstRate salesRate purchaseRate openingQty openingPcs minLevel maxLevel jsmOpening')
    .lean();
  return items.map((i) => ({
    ITEM: i.name || '',
    ITEM_NAME: i.name || '',
    CATEGORY: i.group || '',
    UNIT: i.unit || '',
    HSN_CODE: i.hsnCode || '',
    TAX_RATE: round(Number(i.gstRate || 0)),
    SL_RATE: round(Number(i.salesRate || 0)),
    PU_RATE: round(Number(i.purchaseRate || 0)),
    OP_PCS: Number(i.openingPcs || 0),
    // JSM's item master OP_QTY is the finish opening (the grey one is G_OP_QTY), kept apart by the JSM import
    OP_QTY: round(Number(i.jsmOpening && i.jsmOpening.qty != null ? i.jsmOpening.qty : (i.openingQty || 0))),
    MIN_LEVEL: Number(i.minLevel || 0),
    MAX_LEVEL: Number(i.maxLevel || 0),
  }));
}

function listReport({ load, table, fallback, view, noun }) {
  async function run(companyId, p = {}, deps = {}) {
    const by = orderOf(p.orderBy, table, fallback);
    let rows = deps.rows || await load(companyId);
    if (Array.isArray(p.accounts) && p.accounts.length) rows = inList(rows, 'ACCOUNT', p.accounts);
    if (Array.isArray(p.items) && p.items.length) rows = inList(rows, 'ITEM', p.items);

    return {
      rows: orderRows(rows, [by.field]),
      grid: {
        layout: view,
        variant: 1,
        groupColumns: [],
        groupDisplays: [],
        captions: {},
        title: `${by.name} Wise ${noun} Report`,
        period: '',
        pageWise: p.printout === '2-PageWise',
      },
    };
  }

  async function options(companyId, p = {}, deps = {}) {
    const rows = deps.rows || await load(companyId);
    const u = (f) => [...new Set(rows.map((r) => r[f]).filter((v) => String(v ?? '').trim()))]
      .sort((a, b) => String(a).localeCompare(String(b)));
    return { accounts: u('ACCOUNT'), items: u('ITEM'), heads: u('ACCOUNTHEAD'), categories: u('CATEGORY') };
  }

  return { run, options };
}

module.exports = {
  account: listReport({
    load: accountRows, table: ACCOUNT_ORDER, fallback: 'Account',
    view: 'JSM_VW_MASTER_ACCOUNT_REPORT', noun: 'Account',
  }),
  item: listReport({
    load: itemRows, table: ITEM_ORDER, fallback: 'Item',
    view: 'JSM_VW_MASTER_ITEM_REPORT', noun: 'Item',
  }),
};
