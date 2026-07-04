// ══════════════════════════════════════
// src/routes/mpesa.routes.js
// ══════════════════════════════════════
const express = require('express');
const mpesaRouter = express.Router();
const { authenticate, requirePermission } = require('../middleware/auth.middleware');
const { query } = require('../config/database');

// Status check — get live M-Pesa reconciliation stats
mpesaRouter.get('/status', authenticate, async (req, res, next) => {
  try {
    const stats = await query(`
      SELECT
        COALESCE(SUM(amount) FILTER (WHERE channel='mpesa' AND status='completed' AND payment_date::date=CURRENT_DATE),0) AS mpesa_today,
        COUNT(*) FILTER (WHERE channel='mpesa' AND payment_date::date=CURRENT_DATE)  AS mpesa_txn_today,
        COUNT(*) FILTER (WHERE channel='mpesa' AND status='failed')                  AS mpesa_failed,
        COUNT(*) FILTER (WHERE channel='mpesa' AND status='pending')                 AS mpesa_pending
      FROM payments`);
    res.json({ success:true, data:{ ...stats.rows[0], paybill: process.env.MPESA_PAYBILL, status:'connected' }});
  } catch(err){ next(err); }
});

// Manual reconcile — match pending M-Pesa payments to loans
mpesaRouter.post('/reconcile', authenticate, requirePermission('payments:write'), async (req, res, next) => {
  try {
    const pending = await query(`SELECT * FROM payments WHERE channel='mpesa' AND status='pending' LIMIT 100`);
    let matched = 0;
    for (const p of pending.rows) {
      if (p.loan_id) {
        await query(`UPDATE payments SET status='completed' WHERE id=$1`, [p.id]);
        await query(`UPDATE loans SET outstanding_balance=GREATEST(0,outstanding_balance-$1),
          total_paid=total_paid+$1, updated_at=NOW() WHERE id=$2`, [p.amount, p.loan_id]);
        matched++;
      }
    }
    res.json({ success:true, message:`Reconciliation complete. ${matched} transactions matched.`, data:{ matched, total: pending.rows.length }});
  } catch(err){ next(err); }
});

// Transaction history
mpesaRouter.get('/transactions', authenticate, async (req, res, next) => {
  try {
    const { page=1, limit=50 } = req.query;
    const data = await query(`
      SELECT p.*, c.full_name AS customer_name, l.loan_number
      FROM payments p
        LEFT JOIN customers c ON p.customer_id=c.id
        LEFT JOIN loans l ON p.loan_id=l.id
      WHERE p.channel='mpesa'
      ORDER BY p.payment_date DESC
      LIMIT $1 OFFSET $2`, [limit, (page-1)*limit]);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

module.exports = mpesaRouter;
