const express = require('express');
const router  = express.Router();
const { authenticate, requirePermission, branchScope } = require('../middleware/auth.middleware');
const { query } = require('../config/database');

router.use(authenticate, branchScope);

// ── LOAN PORTFOLIO REPORT ──
router.get('/loan-portfolio', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const { branch_id, from_date, to_date } = req.query;
    const branchId = req.branchFilter || branch_id;
    const params = []; const conds = [];
    if (branchId)  { params.push(branchId);  conds.push(`l.branch_id=$${params.length}`); }
    if (from_date) { params.push(from_date);  conds.push(`l.disbursement_date>=$${params.length}`); }
    if (to_date)   { params.push(to_date);    conds.push(`l.disbursement_date<=$${params.length}`); }
    const where = conds.length ? 'WHERE '+conds.join(' AND ') : '';
    const data = await query(`
      SELECT
        COUNT(*) FILTER (WHERE l.status='active')    AS active_count,
        COUNT(*) FILTER (WHERE l.status='overdue')   AS overdue_count,
        COUNT(*) FILTER (WHERE l.status='closed')    AS closed_count,
        COUNT(*) FILTER (WHERE l.status='written_off') AS written_off_count,
        COALESCE(SUM(l.principal_amount),0)          AS total_disbursed,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0) AS total_outstanding,
        COALESCE(SUM(l.total_paid),0)                AS total_collected,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30),0) AS par30_amount,
        ROUND(AVG(l.interest_rate),2)                AS avg_interest_rate,
        ROUND(100.0*SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30)/
          NULLIF(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0),2) AS par30_pct
      FROM loans l ${where}`, params);

    const byType = await query(`
      SELECT l.loan_type,
        COUNT(*) AS count,
        COALESCE(SUM(l.outstanding_balance),0) AS portfolio
      FROM loans l ${where}
      GROUP BY l.loan_type ORDER BY portfolio DESC`, params);

    const byBranch = await query(`
      SELECT b.name AS branch,
        COUNT(l.id) FILTER (WHERE l.status IN ('active','overdue')) AS active_loans,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0) AS portfolio,
        ROUND(100.0*SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30)/
          NULLIF(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0),2) AS par30
      FROM loans l JOIN branches b ON l.branch_id=b.id ${where}
      GROUP BY b.id,b.name ORDER BY portfolio DESC`, params);

    res.json({ success:true, data:{ summary:data.rows[0], byType:byType.rows, byBranch:byBranch.rows } });
  } catch(err){ next(err); }
});

// ── COLLECTIONS REPORT ──
router.get('/collections', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const { from_date, to_date, branch_id } = req.query;
    const start = from_date || new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0];
    const end   = to_date   || new Date().toISOString().split('T')[0];
    const branchId = req.branchFilter || branch_id;
    const params = [start, end]; const conds = [];
    if (branchId) { params.push(branchId); conds.push(`l.branch_id=$${params.length}`); }
    const where = conds.length ? 'AND '+conds.join(' AND ') : '';

    const data = await query(`
      SELECT
        COALESCE(SUM(p.amount),0)              AS total_collected,
        COUNT(p.id)                            AS total_transactions,
        COALESCE(SUM(p.amount) FILTER (WHERE p.channel='mpesa'),0)  AS mpesa_amount,
        COALESCE(SUM(p.amount) FILTER (WHERE p.channel='cash'),0)   AS cash_amount,
        COALESCE(SUM(p.amount) FILTER (WHERE p.channel='bank'),0)   AS bank_amount,
        COALESCE(SUM(p.amount) FILTER (WHERE p.channel='airtel'),0) AS airtel_amount,
        COUNT(p.id) FILTER (WHERE p.status='failed')                AS failed_count
      FROM payments p LEFT JOIN loans l ON p.loan_id=l.id
      WHERE p.payment_type='loan_repayment'
        AND p.payment_date BETWEEN $1 AND $2::date+1 ${where}`, params);

    const daily = await query(`
      SELECT DATE(p.payment_date) AS date,
        COALESCE(SUM(p.amount),0) AS amount, COUNT(*) AS transactions
      FROM payments p LEFT JOIN loans l ON p.loan_id=l.id
      WHERE p.payment_type='loan_repayment' AND p.status='completed'
        AND p.payment_date BETWEEN $1 AND $2::date+1 ${where}
      GROUP BY DATE(p.payment_date) ORDER BY date`, params);

    res.json({ success:true, data:{ summary:data.rows[0], daily:daily.rows } });
  } catch(err){ next(err); }
});

// ── PAR REPORT ──
router.get('/par', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const data = await query(`
      SELECT b.name AS branch,
        COUNT(l.id) FILTER (WHERE l.days_overdue BETWEEN 1 AND 30)  AS par1_30_count,
        COUNT(l.id) FILTER (WHERE l.days_overdue BETWEEN 31 AND 60) AS par31_60_count,
        COUNT(l.id) FILTER (WHERE l.days_overdue BETWEEN 61 AND 90) AS par61_90_count,
        COUNT(l.id) FILTER (WHERE l.days_overdue > 90)              AS par90_plus_count,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue BETWEEN 1 AND 30),0)  AS par1_30_amt,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue BETWEEN 31 AND 60),0) AS par31_60_amt,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue BETWEEN 61 AND 90),0) AS par61_90_amt,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue > 90),0)              AS par90_plus_amt,
        COALESCE(SUM(l.outstanding_balance),0)                                                  AS total_portfolio,
        ROUND(100.0*SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30)/
          NULLIF(SUM(l.outstanding_balance),0),2) AS par30_pct
      FROM loans l JOIN branches b ON l.branch_id=b.id
      WHERE l.status IN ('active','overdue')
      GROUP BY b.id,b.name ORDER BY par30_pct DESC`);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

// ── SAVINGS REPORT ──
router.get('/savings', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const data = await query(`
      SELECT
        COUNT(*) AS total_accounts,
        COUNT(*) FILTER (WHERE status='active') AS active_accounts,
        COALESCE(SUM(balance),0) AS total_balance,
        COALESCE(SUM(balance) FILTER (WHERE status='active'),0) AS active_balance,
        COALESCE(SUM(interest_earned),0) AS total_interest_paid,
        COUNT(*) FILTER (WHERE maturity_date BETWEEN CURRENT_DATE AND CURRENT_DATE+30) AS maturing_soon
      FROM savings_accounts`);
    res.json({ success:true, data: data.rows[0] });
  } catch(err){ next(err); }
});

// ── BRANCH PERFORMANCE REPORT ──
router.get('/branch-performance', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const data = await query(`
      SELECT b.name AS branch, b.id AS branch_id,
        COUNT(DISTINCT c.id) AS total_customers,
        COUNT(DISTINCT l.id) FILTER (WHERE l.status IN ('active','overdue')) AS active_loans,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0) AS portfolio,
        COALESCE(SUM(p.amount) FILTER (WHERE p.payment_date>=date_trunc('month',NOW()) AND p.status='completed'),0) AS revenue_this_month,
        ROUND(100.0*SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30)/
          NULLIF(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0),2) AS par30,
        COUNT(DISTINCT st.id) AS staff_count
      FROM branches b
        LEFT JOIN customers c ON c.branch_id=b.id
        LEFT JOIN loans l ON l.branch_id=b.id
        LEFT JOIN payments p ON p.loan_id=l.id
        LEFT JOIN staff st ON st.branch_id=b.id AND st.is_active=true
      WHERE b.is_active=true
      GROUP BY b.id, b.name
      ORDER BY portfolio DESC`);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

// ── STAFF PERFORMANCE REPORT ──
router.get('/staff-performance', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const data = await query(`
      SELECT s.full_name AS officer, s.role, b.name AS branch,
        COUNT(l.id) FILTER (WHERE l.status IN ('active','overdue')) AS active_loans,
        COALESCE(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0) AS portfolio_managed,
        COUNT(l.id) FILTER (WHERE l.status='overdue') AS overdue_count,
        COALESCE(SUM(l.principal_amount) FILTER (WHERE l.disbursement_date>=date_trunc('month',NOW())),0) AS disbursed_this_month,
        ROUND(100.0*COUNT(l.id) FILTER (WHERE l.status='overdue')/
          NULLIF(COUNT(l.id) FILTER (WHERE l.status IN ('active','overdue')),0),2) AS overdue_rate
      FROM staff s
        LEFT JOIN branches b ON s.branch_id=b.id
        LEFT JOIN loans l ON l.loan_officer_id=s.id
      WHERE s.role='loan_officer' AND s.is_active=true
      GROUP BY s.id, s.full_name, s.role, b.name
      ORDER BY portfolio_managed DESC`);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

// ── REGULATORY (CBK) REPORT ──
router.get('/cbk-regulatory', requirePermission('reports:read'), async (req, res, next) => {
  try {
    const [portfolio, par, savings, customers] = await Promise.all([
      query(`SELECT COUNT(*) AS total_loans, COALESCE(SUM(outstanding_balance),0) AS gross_portfolio,
               COALESCE(SUM(principal_amount),0) AS total_disbursed FROM loans`),
      query(`SELECT ROUND(100.0*SUM(outstanding_balance) FILTER (WHERE days_overdue>30)/
               NULLIF(SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')),0),2) AS par30,
               ROUND(100.0*SUM(outstanding_balance) FILTER (WHERE days_overdue>90)/
               NULLIF(SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')),0),2) AS par90
             FROM loans`),
      query(`SELECT COUNT(*) AS accounts, COALESCE(SUM(balance),0) AS total_deposits FROM savings_accounts WHERE status='active'`),
      query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE kyc_status='verified') AS kyc_verified FROM customers WHERE is_active=true`),
    ]);
    res.json({ success:true, data:{ portfolio:portfolio.rows[0], par:par.rows[0], savings:savings.rows[0], customers:customers.rows[0] } });
  } catch(err){ next(err); }
});

module.exports = router;
