const GlobalMaster = require('../models/GlobalMaster');

const FIELDS = ['kind', 'name', 'code', 'module', 'sgstRate', 'cgstRate', 'igstRate', 'cessRate', 'sortOrder', 'isActive'];
const pick = (body = {}) => Object.fromEntries(FIELDS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
const who = (req) => String(req.user?.email || req.user?.name || req.user?._id || '');
const sortSpec = { kind: 1, module: 1, sortOrder: 1, name: 1 };

/** Super admin: every entry, active or not. ?kind=book|taxSlab */
exports.adminList = async (req, res) => {
  try {
    const q = req.query.kind ? { kind: req.query.kind } : {};
    res.json({ success: true, data: await GlobalMaster.find(q).sort(sortSpec).lean() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.adminCreate = async (req, res) => {
  try {
    const doc = await GlobalMaster.create({ ...pick(req.body), updatedBy: who(req) });
    res.status(201).json({ success: true, data: doc });
  } catch (err) {
    const msg = err.code === 11000 ? 'This name already exists' : err.message;
    res.status(400).json({ success: false, message: msg });
  }
};

exports.adminUpdate = async (req, res) => {
  try {
    const doc = await GlobalMaster.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    const body = pick(req.body);
    delete body.kind; // a book stays a book
    Object.assign(doc, body, { updatedBy: who(req) });
    await doc.save();
    res.json({ success: true, data: doc });
  } catch (err) {
    const msg = err.code === 11000 ? 'This name already exists' : err.message;
    res.status(400).json({ success: false, message: msg });
  }
};

/** Deleting only removes the choice for new entries; bills already saved keep their book / rate. */
exports.adminDelete = async (req, res) => {
  try {
    const doc = await GlobalMaster.findByIdAndDelete(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, data: { _id: doc._id } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

/** Any signed-in company user: the active entries. ?kind=book|taxSlab&module=sales */
exports.list = async (req, res) => {
  try {
    const q = { isActive: true };
    if (req.query.kind) q.kind = req.query.kind;
    if (req.query.module) q.module = req.query.module;
    res.json({ success: true, data: await GlobalMaster.find(q).sort(sortSpec).lean() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
