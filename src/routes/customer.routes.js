const express = require('express');
const router  = express.Router();
const { getCustomers, getCustomer, createCustomer, updateCustomer, verifyKYC, getCustomerStats } = require('../controllers/customer.controller');
const { authenticate, requirePermission, branchScope, denyReadOnly } = require('../middleware/auth.middleware');

router.use(authenticate, branchScope);

router.get('/',          requirePermission('customers:read'),  getCustomers);
router.get('/stats',     requirePermission('customers:read'),  getCustomerStats);
router.get('/:id',       requirePermission('customers:read'),  getCustomer);
router.post('/',         denyReadOnly, requirePermission('customers:write'), createCustomer);
router.put('/:id',       denyReadOnly, requirePermission('customers:write'), updateCustomer);
router.patch('/:id/kyc', denyReadOnly, requirePermission('customers:write'), verifyKYC);

module.exports = router;
