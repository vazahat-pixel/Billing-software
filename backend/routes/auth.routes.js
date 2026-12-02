const express = require('express');
const router = express.Router();
const authController = require('../controllers/auth.controller');
const authMiddleware = require('../middlewares/auth.middleware');

router.post('/send-registration-otp', authController.sendRegistrationOtp);
router.post('/verify-registration-otp', authController.verifyRegistrationOtp);
router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/forgot-password', authController.forgotPassword);
router.post('/reset-password', authController.resetPassword);
router.post('/refresh', authController.refresh);
router.get('/me', authMiddleware, authController.getMe);
router.post('/change-password', authMiddleware, authController.changePassword);
router.post('/logout', authMiddleware, authController.logout);
router.post('/logout-all', authMiddleware, authController.logoutAll);
router.get('/companies', authMiddleware, authController.listCompanies);
router.post('/companies', authMiddleware, authController.createCompany);
router.post('/switch-company', authMiddleware, authController.switchCompany);
router.put('/company', authMiddleware, authController.updateCompany);
router.put('/companies/:id', authMiddleware, authController.updateCompany);
router.delete('/companies/:id', authMiddleware, authController.deleteCompany);

// Prevent unmatched /auth/* from falling through to global authMiddleware
router.use((req, res) => {
  res.status(405).json({ success: false, message: `Cannot ${req.method} ${req.path}` });
});

module.exports = router;

