const express = require('express');
const router = express.Router();
const accountingController = require('../controllers/accountingController');
const { guard } = require('../utils/featureGuard');
const { requirePermission } = require('../middlewares/permission.middleware');

router.use(guard('accounting'));

const read = requirePermission('accounting', 'read');
const write = requirePermission('accounting', 'create');

// Ledger Routes
router.post('/ledgers', write, accountingController.createLedger);
router.get('/ledgers', read, accountingController.listLedgers);
// the opening of the current year of a company imported from several JSM years (null for any other company)
router.get('/ledgers/year-opening', read, accountingController.yearOpening);
router.get('/ledgers/:id/statement', read, accountingController.getLedgerStatement);

// Payment & Receipt Voucher Routes
router.post('/payments', write, accountingController.createPaymentVoucher);
router.post('/receipts', write, accountingController.createReceiptVoucher);
router.get('/payments', read, accountingController.listVouchers);
// Bank reconciliation: set / remove the bank clear date of vouchers (nothing else is changed).
router.put('/payments/clear-dates', requirePermission('accounting', 'update'), accountingController.setVoucherClearDates);
// Edit a posted voucher — reverses and re-posts atomically, keeping the voucher number.
router.put('/payments/:id', requirePermission('accounting', 'update'), accountingController.updateVoucher);
router.post('/payments/:id/reverse', write, accountingController.reverseVoucher);

// Financial Reports
router.get('/trial-balance', read, accountingController.getTrialBalance);
router.get('/trial-balance/grouped', read, accountingController.getGroupedTrialBalance);
router.get('/profit-loss', read, accountingController.getProfitLoss);
router.get('/balance-sheet', read, accountingController.getBalanceSheet);
router.get('/reports/final-heads', read, accountingController.getFinalHeads);
router.post('/reports/group-list', read, accountingController.getJsmGroupList);
router.post('/reports/trial-balance', read, accountingController.getJsmTrialBalance);
router.post('/reports/profit-loss', read, accountingController.getJsmProfitLoss);
router.post('/reports/balance-sheet', read, accountingController.getJsmBalanceSheet);
router.get('/outstanding', read, accountingController.getOutstandingReport);

// Manual Journal Entries
router.post('/journal', write, accountingController.createJournalEntry);
router.get('/entries', read, accountingController.listEntries);

module.exports = router;
