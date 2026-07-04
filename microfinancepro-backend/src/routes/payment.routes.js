const express = require('express');
const router  = express.Router();
const { getPayments, recordPayment, initiateMpesaPayment, mpesaCallback, getPaymentStats } = require('../controllers/payment.controller');
const { authenticate, requirePermission, branchScope } = require('../middleware/auth.middleware');

// M-Pesa callback — no auth (called by Safaricom)
router.post('/mpesa/callback', mpesaCallback);

router.use(authenticate, branchScope);

router.get('/',            requirePermission('loans:read'),    getPayments);
router.get('/stats',       requirePermission('loans:read'),    getPaymentStats);
router.post('/',           requirePermission('payments:write'), recordPayment);
router.post('/mpesa/push', requirePermission('payments:write'), initiateMpesaPayment);

module.exports = router;
