// ═══════════════════════════════════════
// ERROR HANDLER MIDDLEWARE
// ═══════════════════════════════════════
const errorHandler = (err, req, res, next) => {
  console.error(`[ERROR] ${req.method} ${req.path}:`, err.message);

  // Validation errors from express-validator
  if (err.type === 'validation') {
    return res.status(400).json({ success: false, message: 'Validation failed', errors: err.errors });
  }

  // PostgreSQL errors
  if (err.code) {
    switch (err.code) {
      case '23505': // unique_violation
        return res.status(409).json({ success: false, message: 'Record already exists: ' + (err.detail || '') });
      case '23503': // foreign_key_violation
        return res.status(400).json({ success: false, message: 'Referenced record does not exist.' });
      case '23502': // not_null_violation
        return res.status(400).json({ success: false, message: `Field "${err.column}" is required.` });
      case '22P02': // invalid_text_representation
        return res.status(400).json({ success: false, message: 'Invalid UUID or data format.' });
      default:
        break;
    }
  }

  const status  = err.statusCode || err.status || 500;
  const message = err.message || 'Internal server error';

  res.status(status).json({
    success: false,
    message,
    ...(process.env.NODE_ENV === 'development' ? { stack: err.stack } : {}),
  });
};

// ── CUSTOM ERROR CLASS ──
class AppError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'AppError';
  }
}

module.exports = { errorHandler, AppError };
