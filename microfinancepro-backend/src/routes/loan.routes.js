const express = require('express');
const router  = express.Router();
const { getLoans, getLoan, createLoan, approveLoan, disburseLoan, updateLoan, getLoanStats } = require('../controllers/loan.controller');
const { authenticate, requirePermission, branchScope, denyReadOnly } = require('../middleware/auth.middleware');

router.use(authenticate, branchScope);

router.get('/',          requirePermission('loans:read'),  getLoans);
router.get('/stats',     requirePermission('loans:read'),  getLoanStats);
router.get('/:id',       requirePermission('loans:read'),  getLoan);
router.post('/',         denyReadOnly, requirePermission('loans:apply'),   createLoan);
router.patch('/:id/approve', denyReadOnly, requirePermission('loans:approve'), approveLoan);
router.patch('/:id/disburse', denyReadOnly, requirePermission('loans:approve'), disburseLoan);
router.put('/:id',       denyReadOnly, requirePermission('loans:approve'), updateLoan);

module.exports = router;
