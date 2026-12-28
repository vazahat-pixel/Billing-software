const mongoose = require('mongoose');

/**
 * Platform-wide masters the super admin keeps for EVERY company:
 *  - kind 'book'    : a book (module sales / purchase / receipt ...) that shows in every company's
 *                     Book Selection next to the company's own books;
 *  - kind 'taxSlab' : a GST slab (name + SGST / CGST / IGST / Cess %) every company's item master
 *                     offers. Changing a rate here changes the choice offered; items already saved
 *                     keep the rate they were saved with (no silent change to existing bills).
 *  - kind 'billType': a bill Type (INVOICE (IN STATE), UNREGISTERED ...) offered in every company's bill Type list;
 *  - kind 'bankName': a bank name offered in every company's bank lists (party bank, bank master).
 * Not company data: no companyId. Companies only read the active ones.
 */
const BOOK_MODULES = ['sales', 'purchase', 'receipt', 'payment', 'millIssue', 'millRec', 'jobIssue', 'jobRec', 'ledger'];

const globalMasterSchema = new mongoose.Schema({
  kind: { type: String, required: true, enum: ['book', 'taxSlab', 'billType', 'bankName'] },
  name: { type: String, required: true, trim: true, uppercase: true, maxlength: 80 },
  code: { type: String, trim: true, default: '', maxlength: 20 },
  module: { type: String, enum: [...BOOK_MODULES, ''], default: '' },
  sgstRate: { type: Number, default: 0, min: 0, max: 100 },
  cgstRate: { type: Number, default: 0, min: 0, max: 100 },
  igstRate: { type: Number, default: 0, min: 0, max: 100 },
  cessRate: { type: Number, default: 0, min: 0, max: 100 },
  sortOrder: { type: Number, default: 100 },
  isActive: { type: Boolean, default: true },
  updatedBy: { type: String, default: '' },
}, { timestamps: true });

globalMasterSchema.pre('validate', function check(next) {
  if (this.kind === 'book' && !this.module) return next(new Error('Book needs a module (sales, purchase ...)'));
  if (this.kind === 'billType' || this.kind === 'bankName') this.module = '';
  if (this.kind === 'taxSlab') {
    this.module = '';
    // IGST = SGST + CGST unless given; SGST / CGST = half of IGST unless given
    if (!this.igstRate && (this.sgstRate || this.cgstRate)) this.igstRate = Number(this.sgstRate || 0) + Number(this.cgstRate || 0);
    if (this.igstRate && !this.sgstRate && !this.cgstRate) { this.sgstRate = this.igstRate / 2; this.cgstRate = this.igstRate / 2; }
  }
  return next();
});

globalMasterSchema.index({ kind: 1, module: 1, name: 1 }, { unique: true });

module.exports = mongoose.model('GlobalMaster', globalMasterSchema);
module.exports.BOOK_MODULES = BOOK_MODULES;
