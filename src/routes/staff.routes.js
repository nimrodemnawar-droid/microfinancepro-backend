const express = require('express');
const router  = express.Router();
const { getStaff, getStaffMember, createStaff, updateStaff, deactivateStaff, resetStaffPassword, getStaffStats } = require('../controllers/staff.controller');
const { authenticate, requireRole, denyReadOnly } = require('../middleware/auth.middleware');

router.use(authenticate);

router.get('/',                requireRole('super_admin','ceo','branch_manager'), getStaff);
router.get('/stats',           requireRole('super_admin','ceo'), getStaffStats);
router.get('/:id',             requireRole('super_admin','ceo','branch_manager'), getStaffMember);
router.post('/',               denyReadOnly, requireRole('super_admin','ceo'), createStaff);
router.put('/:id',             denyReadOnly, requireRole('super_admin','ceo','branch_manager'), updateStaff);
router.delete('/:id',          denyReadOnly, requireRole('super_admin','ceo'), deactivateStaff);
router.post('/:id/reset-password', denyReadOnly, requireRole('super_admin','ceo'), resetStaffPassword);

module.exports = router;
