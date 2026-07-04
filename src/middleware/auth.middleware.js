const jwt = require('jsonwebtoken');
const { query } = require('../config/database');

// Pages/actions each role can access
const ROLE_PERMISSIONS = {
  super_admin: {
    pages: ['*'],
    actions: ['*'],
  },
  ceo: {
    pages: ['dashboard','loans','savings','customers','collections','accounting','reports','compliance','branches','staff','analytics'],
    actions: ['loans:read','loans:approve','loans:write_off','customers:read','customers:write','accounting:read','reports:read','staff:read','staff:write','branches:read'],
  },
  branch_manager: {
    pages: ['dashboard','loans','savings','customers','collections','reports','branches','sms'],
    actions: ['loans:read','loans:approve','customers:read','customers:write','sms:send','branches:read'],
    branch_scoped: true,
  },
  loan_officer: {
    pages: ['dashboard','loans','customers','ai','sms'],
    actions: ['loans:read','loans:apply','customers:read','customers:write_own','sms:send'],
    branch_scoped: true,
  },
  accountant: {
    pages: ['dashboard','accounting','reports','savings'],
    actions: ['accounting:read','accounting:write','reports:read','savings:read'],
  },
  recovery_officer: {
    pages: ['dashboard','collections','loans','customers','sms'],
    actions: ['collections:read','collections:write','loans:read','customers:read','sms:send'],
    branch_scoped: true,
  },
  auditor: {
    pages: ['dashboard','compliance','reports','loans','accounting'],
    actions: ['compliance:read','reports:read','loans:read','accounting:read','audit:read'],
    read_only: true,
  },
  cashier: {
    pages: ['dashboard','loans','savings','customers'],
    actions: ['loans:read','payments:write','savings:read','savings:deposit','customers:read'],
    branch_scoped: true,
  },
  customer_support: {
    pages: ['dashboard','customers','portal','documents'],
    actions: ['customers:read','customers:write','tickets:read','tickets:write','documents:read'],
    branch_scoped: true,
  },
};

// ── VERIFY JWT TOKEN ──
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'No token provided. Please log in.' });
    }

    const token = authHeader.split(' ')[1];
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({ success: false, message: 'Session expired. Please log in again.', code: 'TOKEN_EXPIRED' });
      }
      return res.status(401).json({ success: false, message: 'Invalid token.' });
    }

    // Load fresh staff data from DB
    const result = await query(
      `SELECT s.id, s.full_name, s.email, s.role, s.branch_id, s.is_active,
              s.must_change_password, b.name AS branch_name
       FROM staff s
       LEFT JOIN branches b ON s.branch_id = b.id
       WHERE s.id = $1`,
      [decoded.id]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ success: false, message: 'User not found.' });
    }

    const staff = result.rows[0];
    if (!staff.is_active) {
      return res.status(403).json({ success: false, message: 'Your account has been deactivated. Contact your administrator.' });
    }

    req.user = {
      id:          staff.id,
      name:        staff.full_name,
      email:       staff.email,
      role:        staff.role,
      branchId:    staff.branch_id,
      branchName:  staff.branch_name,
      mustChangePwd: staff.must_change_password,
    };

    next();
  } catch (err) {
    next(err);
  }
};

// ── REQUIRE SPECIFIC ROLE(S) ──
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Not authenticated.' });
  if (roles.includes(req.user.role) || req.user.role === 'super_admin') {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: `Access denied. Required role: ${roles.join(' or ')}. Your role: ${req.user.role}.`,
    code: 'INSUFFICIENT_ROLE',
  });
};

// ── REQUIRE ACTION PERMISSION ──
const requirePermission = (action) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Not authenticated.' });

  const perms = ROLE_PERMISSIONS[req.user.role];
  if (!perms) return res.status(403).json({ success: false, message: 'Role not configured.' });

  const hasAll    = perms.actions.includes('*');
  const hasAction = perms.actions.includes(action);

  if (hasAll || hasAction) return next();

  return res.status(403).json({
    success: false,
    message: `Your role (${req.user.role}) does not have permission to perform: ${action}`,
    code: 'INSUFFICIENT_PERMISSION',
  });
};

// ── READ-ONLY GUARD ──
const denyReadOnly = (req, res, next) => {
  const perms = ROLE_PERMISSIONS[req.user?.role];
  if (perms?.read_only && ['POST','PUT','PATCH','DELETE'].includes(req.method)) {
    return res.status(403).json({
      success: false,
      message: 'Auditors have read-only access. No changes allowed.',
      code: 'READ_ONLY',
    });
  }
  next();
};

// ── BRANCH SCOPE FILTER ──
// Adds branchFilter to req — branch_managers and below only see their branch
const branchScope = (req, res, next) => {
  const perms = ROLE_PERMISSIONS[req.user?.role];
  if (perms?.branch_scoped && req.user.role !== 'super_admin' && req.user.role !== 'ceo') {
    req.branchFilter = req.user.branchId;
  } else {
    req.branchFilter = req.headers['x-branch-id'] || null; // optional filter from frontend
  }
  next();
};

module.exports = {
  authenticate,
  requireRole,
  requirePermission,
  denyReadOnly,
  branchScope,
  ROLE_PERMISSIONS,
};
