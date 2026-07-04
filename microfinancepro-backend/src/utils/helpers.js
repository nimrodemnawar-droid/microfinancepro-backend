// ═══════════════════════════════════════
// GENERAL HELPERS
// ═══════════════════════════════════════
const { query } = require('../config/database');

/**
 * Generate a sequential unique code e.g. C-28814, L-44201, ST-001
 * @param {string} prefix  - e.g. 'C', 'L', 'ST'
 * @param {string} table   - DB table name
 * @param {string} column  - Column to check for uniqueness
 */
const generateCode = async (prefix, table, column) => {
  const result = await query(
    `SELECT ${column} FROM ${table} WHERE ${column} ILIKE $1 ORDER BY created_at DESC LIMIT 1`,
    [`${prefix}-%`]
  );
  let nextNum = 10001;
  if (result.rows[0]) {
    const last = result.rows[0][column];
    const num  = parseInt(last.split('-').pop()) || 10000;
    nextNum = num + 1;
  }
  return `${prefix}-${nextNum}`;
};

/**
 * Format a number as Kenya Shillings
 */
const formatKES = (amount) => {
  return `KES ${Number(amount || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Get date N months from a given date
 */
const addMonths = (date, months) => {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
};

/**
 * Format date as YYYY-MM-DD
 */
const toDateString = (date) => {
  return new Date(date).toISOString().split('T')[0];
};

/**
 * Sanitise string — strip HTML tags
 */
const sanitise = (str) => {
  if (typeof str !== 'string') return str;
  return str.replace(/<[^>]*>/g, '').trim();
};

/**
 * Paginate query helper
 */
const paginate = (page, limit) => ({
  limit:  Math.min(parseInt(limit) || 50, 200),
  offset: ((parseInt(page) || 1) - 1) * (parseInt(limit) || 50),
});

module.exports = { generateCode, formatKES, addMonths, toDateString, sanitise, paginate };
