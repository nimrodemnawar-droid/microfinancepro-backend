const { query } = require('../config/database');

// Auto-logs every state-changing API call to the audit_log table
const auditMiddleware = (req, res, next) => {
  // Only log mutating methods
  if (!['POST','PUT','PATCH','DELETE'].includes(req.method)) return next();

  const originalJson = res.json.bind(res);

  res.json = function (body) {
    // Log after response — don't block the request
    if (req.user && res.statusCode < 400) {
      const module = req.path.split('/')[1] || 'unknown';
      const action = `${req.method}:${req.path}`;

      query(
        `INSERT INTO audit_log
           (user_id, user_email, user_role, action, module, description, ip_address, user_agent, branch_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          req.user.id,
          req.user.email,
          req.user.role,
          action,
          module,
          `${req.method} ${req.path} — ${res.statusCode}`,
          req.ip || req.connection?.remoteAddress,
          req.headers['user-agent']?.substring(0, 200),
          req.user.branchId || null,
        ]
      ).catch(() => {}); // fire-and-forget, never block request
    }
    return originalJson(body);
  };

  next();
};

// Manual audit log entry (call from controllers when needed)
const logAudit = async ({ userId, email, role, action, module, description, oldValues, newValues, recordId, recordType, ip, branchId }) => {
  try {
    await query(
      `INSERT INTO audit_log
         (user_id, user_email, user_role, action, module, description, old_values, new_values, record_id, record_type, ip_address, branch_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [userId, email, role, action, module, description,
       oldValues ? JSON.stringify(oldValues) : null,
       newValues ? JSON.stringify(newValues) : null,
       recordId || null, recordType || null, ip || null, branchId || null]
    );
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
};

module.exports = { auditMiddleware, logAudit };
