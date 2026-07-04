// ═══════════════════════════════════════
// src/routes/auth.routes.js
// ═══════════════════════════════════════
const express = require('express');
const router  = express.Router();
const { login, refreshToken, logout, changePassword, getProfile, updateProfile } = require('../controllers/auth.controller');
const { authenticate } = require('../middleware/auth.middleware');

router.post('/login',          login);
router.post('/refresh',        refreshToken);
router.post('/logout',         authenticate, logout);
router.put('/change-password', authenticate, changePassword);
router.get('/profile',         authenticate, getProfile);
router.put('/profile',         authenticate, updateProfile);

module.exports = router;
