const jsmReports = require('../services/jsmReports');
const Party = require('../models/Party');
const Item = require('../models/Item');
const Book = require('../models/Book');
const companyGroupService = require('../services/companyGroupService');

/**
 * JSM fills a report screen's Party / Broker / Item / City / State / Book tick-lists from the masters,
 * so they are never blank. Our reports build them from the documents they cover; when a company has
 * none of those (no orders, slips, challans yet) the list came back empty. Only such empty lists are
 * filled here — a list a report fills itself is left exactly as it was, so no filter changes meaning.
 */
async function fillEmptyLists(companyId, reportId, data) {
  if (!data || typeof data !== 'object') return data;
  const empty = (k) => Array.isArray(data[k]) && data[k].length === 0;
  const want = ['parties', 'brokers', 'items', 'stations', 'states', 'registers'].filter(empty);
  if (!want.length) return data;
  const uniq = (list) => [...new Set(list.map((v) => String(v ?? '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const live = { companyId, isDeleted: { $ne: true } };
  const needParties = want.some((k) => ['parties', 'brokers', 'stations', 'states'].includes(k));
  const parties = needParties ? await Party.find(live).select('name type city state').lean() : [];
  if (empty('parties')) data.parties = uniq(parties.filter((p) => p.type !== 'Broker').map((p) => p.name));
  if (empty('brokers')) data.brokers = uniq(parties.filter((p) => p.type === 'Broker').map((p) => p.name));
  if (empty('stations')) data.stations = uniq(parties.map((p) => p.city));
  if (empty('states')) data.states = uniq(parties.map((p) => p.state));
  if (empty('items')) data.items = uniq((await Item.find(live).select('name').lean()).map((i) => i.name));
  if (empty('registers')) {
    const module = /purch/i.test(reportId) ? 'purchase' : 'sales';
    // Imported bills carry the JSM book's name; bills made here carry a Book id — the register rows
    // resolve both, so the books are taken from there, with the Book masters added.
    const { loadSalesRegisterRows, loadPurchaseRegisterRows } = require('../services/jsmReports/sources/billRegister');
    const rows = await (module === 'purchase' ? loadPurchaseRegisterRows : loadSalesRegisterRows)(companyId);
    const { DEFAULT_BOOKS } = require('./bookController');
    const masters = (await Book.find({ $or: [{ companyId }, { companyId: null }], isDeleted: { $ne: true }, module }).select('name').lean()).map((b) => b.name);
    const defaults = (DEFAULT_BOOKS?.[module] || []).map((b) => b.name);
    data.registers = uniq([...rows.map((r) => r.REGISTER), ...masters, ...defaults]);
  }
  return data;
}

/**
 * JSM's party tick-lists show each account's address and city beside its name. The names stay the
 * list's values (and the filter's); this only adds what to print next to them.
 */
async function addPartyInfo(companyId, data) {
  if (!data || !Array.isArray(data.parties) || !data.parties.length || data.partyInfo) return data;
  const names = data.parties.map((n) => String(n ?? '').trim()).filter(Boolean);
  const rows = await Party.find({ companyId, isDeleted: { $ne: true }, name: { $in: names } })
    .select('name address city').lean();
  const info = {};
  for (const p of rows) info[p.name] = [String(p.address || '').replace(/\s+/g, ' ').trim(), String(p.city || '').trim()];
  data.partyInfo = info;
  return data;
}


/**
 * JSM's Company box: the report over the companies ticked there (or "All"). Only companies of the login's own
 * group are ever read. One company runs as always; several run one by one and print company by company, under a
 * COMPANY heading with its total and one GRAND TOTAL over all of them.
 */
async function pickedCompanies(req, wanted) {
  if (!wanted || (Array.isArray(wanted) && !wanted.length)) return [];
  const { companies } = await companyGroupService.listForUser(req.user);
  const ids = wanted === 'all' ? null : new Set([].concat(wanted).map(String));
  return companies.filter((c) => !ids || ids.has(String(c.id)));
}

async function runReport(req, params) {
  const report = jsmReports.get(req.params.reportId);
  const { companies: wanted, ...rest } = params || {};
  const companies = await pickedCompanies(req, wanted);
  if (!companies.length) return report.run(req.companyId, rest);
  if (companies.length === 1) return report.run(companies[0].id, rest);
  const rows = [];
  let grid = null;
  for (const c of companies) {
    const one = await report.run(c.id, rest);
    if (!Array.isArray(one?.rows) || one.single || one.left) {
      const err = new Error('This report prints one company at a time. Tick one company.');
      err.status = 400;
      throw err;
    }
    grid = grid || one.grid;
    for (const r of one.rows) rows.push({ ...r, XCOMPANY: c.name });
  }
  return {
    rows,
    grid: {
      ...grid,
      groupColumns: ['XCOMPANY', ...(grid?.groupColumns || [])],
      groupDisplays: ['COMPANY', ...(grid?.groupDisplays || [])],
    },
  };
}

function send(res, err) {
  res.status(err.status || 500).json({ success: false, message: err.message });
}

exports.run = async (req, res) => {
  try {
    let params = {};
    if (req.method === 'POST' && req.body && typeof req.body === 'object') {
      params = req.body;
    } else if (req.query.q) {
      try { params = JSON.parse(req.query.q); } catch (_) {
        return res.status(400).json({ success: false, message: 'Invalid report parameters' });
      }
    }
    const data = await runReport(req, params);
    res.json({ success: true, data });
  } catch (err) {
    send(res, err);
  }
};

exports.options = async (req, res) => {
  try {
    const report = jsmReports.get(req.params.reportId);
    const raw = report.options ? await report.options(req.companyId) : {};
    const data = await addPartyInfo(req.companyId, await fillEmptyLists(req.companyId, req.params.reportId, raw));
    if (data && typeof data === 'object' && !data.companies) {
      data.companies = (await companyGroupService.listForUser(req.user)).companies.map((c) => ({ id: String(c.id), name: c.name, year: c.year }));
    }
    res.json({ success: true, data });
  } catch (err) {
    send(res, err);
  }
};
