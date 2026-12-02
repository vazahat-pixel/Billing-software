const mongoose = require('mongoose');

/**
 * A receipt / payment carried in from an earlier year that was never adjusted against a bill
 * (JSM T_UNADJUST, STATUS = 'P'). Its money is already in the party's opening balance — this only
 * lets the Outstanding report list it as JSM does ("Unadj" line, balance -REC_AMT); nothing posts from it.
 */
const OpeningUnadjustedSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true, index: true },
  partyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Party', index: true },
  partyLedgerId: { type: mongoose.Schema.Types.ObjectId, ref: 'LedgerMaster' },
  voucherNo: { type: String, default: '' },
  date: { type: Date },
  amount: { type: Number, default: 0 },
  bookName: { type: String, default: '' },
  remark: { type: String, default: '' },
  /** JSM STATUS (P = pending: the sales outstanding lists it) and ACC_BILL (A: the purchase outstanding lists it). */
  status: { type: String, default: '' },
  accBill: { type: String, default: '' },
  isDeleted: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = mongoose.models.OpeningUnadjusted || mongoose.model('OpeningUnadjusted', OpeningUnadjustedSchema);
