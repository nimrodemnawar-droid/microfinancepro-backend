const express = require('express');
const router  = express.Router();
const { getDashboard } = require('../controllers/dashboard.controller');
const { authenticate, branchScope } = require('../middleware/auth.middleware');

router.use(authenticate, branchScope);
router.get('/', getDashboard);

module.exports = router;
