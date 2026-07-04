const { query } = require('../config/database');
const { AppError } = require('../middleware/error.middleware');

// ── MASTER DASHBOARD (Super Admin / CEO) ──
const getFullDashboard = async (req, res, next) => {
  try {
    const [portfolio, revenue, collections, customers, par, branches, recentLoans, recentPayments, alerts] = await Promise.all([

      // Loan portfolio
      query(`SELECT
        COUNT(*) FILTER (WHERE status='active')        AS active_loans,
        COUNT(*) FILTER (WHERE status='overdue')       AS overdue_loans,
        COUNT(*) FILTER (WHERE status='pending')       AS pending_loans,
        COALESCE(SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')),0) AS total_portfolio,
        COALESCE(SUM(principal_amount) FILTER (WHERE disbursement_date >= date_trunc('month',NOW())),0) AS disbursed_this_month,
        COALESCE(SUM(total_paid) FILTER (WHERE updated_at >= date_trunc('month',NOW())),0) AS collected_this_month
      FROM loans`),

      // Revenue (accounting)
      query(`SELECT
        COALESCE(SUM(amount) FILTER (WHERE payment_type='loan_repayment' AND payment_date >= date_trunc('month',NOW()) AND status='completed'),0) AS revenue_this_month,
        COALESCE(SUM(amount) FILTER (WHERE payment_type='loan_repayment' AND payment_date >= date_trunc('month',NOW())-INTERVAL '1 month' AND payment_date < date_trunc('month',NOW()) AND status='completed'),0) AS revenue_last_month
      FROM payments`),

      // Collections today
      query(`SELECT
        COALESCE(SUM(amount) FILTER (WHERE payment_date::date=CURRENT_DATE AND status='completed'),0) AS collected_today,
        COUNT(*) FILTER (WHERE payment_date::date=CURRENT_DATE AND status='completed')                AS transactions_today,
        COUNT(*) FILTER (WHERE payment_date::date=CURRENT_DATE AND status='failed')                  AS failed_today
      FROM payments WHERE payment_type='loan_repayment'`),

      // Customers
      query(`SELECT
        COUNT(*) AS total_customers,
        COUNT(*) FILTER (WHERE kyc_status='pending') AS kyc_pending,
        COUNT(*) FILTER (WHERE created_at >= NOW()-INTERVAL '30 days') AS new_this_month
      FROM customers WHERE is_active=true`),

      // PAR by branch
      query(`SELECT b.name AS branch,
        COALESCE(ROUND(100.0 *
          SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30) /
          NULLIF(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')),0),2),0) AS par30_pct
        FROM loans l JOIN branches b ON l.branch_id=b.id
        WHERE l.status IN ('active','overdue','restructured')
        GROUP BY b.id, b.name ORDER BY par30_pct DESC`),

      // Branch performance
      query(`SELECT b.name, COUNT(l.id) AS active_loans,
        COALESCE(SUM(l.outstanding_balance),0) AS portfolio
        FROM branches b LEFT JOIN loans l ON l.branch_id=b.id AND l.status IN ('active','overdue')
        WHERE b.is_active=true GROUP BY b.id, b.name ORDER BY portfolio DESC`),

      // Recent loan applications
      query(`SELECT l.loan_number, l.status, l.principal_amount, l.created_at,
               c.full_name AS customer_name, c.credit_score
             FROM loans l JOIN customers c ON l.customer_id=c.id
             ORDER BY l.created_at DESC LIMIT 8`),

      // Recent payments
      query(`SELECT p.reference_number, p.amount, p.channel, p.payment_date, p.status,
               c.full_name AS customer_name, l.loan_number
             FROM payments p
               LEFT JOIN customers c ON p.customer_id=c.id
               LEFT JOIN loans l ON p.loan_id=l.id
             WHERE p.payment_type='loan_repayment'
             ORDER BY p.payment_date DESC LIMIT 8`),

      // Alerts / notifications
      query(`SELECT * FROM notifications WHERE staff_id=$1 AND is_read=false ORDER BY created_at DESC LIMIT 10`, [req.user.id]),
    ]);

    const portfolioData    = portfolio.rows[0];
    const revenueData      = revenue.rows[0];
    const collectionsData  = collections.rows[0];
    const customersData    = customers.rows[0];

    // Calculate growth
    const revenueGrowth = revenueData.revenue_last_month > 0
      ? (((revenueData.revenue_this_month - revenueData.revenue_last_month) / revenueData.revenue_last_month) * 100).toFixed(1)
      : 0;

    res.json({
      success: true,
      data: {
        kpis: {
          totalCustomers:      +customersData.total_customers,
          kycPending:          +customersData.kyc_pending,
          newCustomersThisMonth: +customersData.new_this_month,
          activeLoans:         +portfolioData.active_loans,
          overdueLoans:        +portfolioData.overdue_loans,
          pendingLoans:        +portfolioData.pending_loans,
          totalPortfolio:      +portfolioData.total_portfolio,
          disbursedThisMonth:  +portfolioData.disbursed_this_month,
          collectedThisMonth:  +portfolioData.collected_this_month,
          revenueThisMonth:    +revenueData.revenue_this_month,
          revenueLastMonth:    +revenueData.revenue_last_month,
          revenueGrowthPct:    +revenueGrowth,
          collectedToday:      +collectionsData.collected_today,
          transactionsToday:   +collectionsData.transactions_today,
        },
        parByBranch:    par.rows,
        branchPerf:     branches.rows,
        recentLoans:    recentLoans.rows,
        recentPayments: recentPayments.rows,
        alerts:         alerts.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── BRANCH MANAGER DASHBOARD ──
const getBranchDashboard = async (req, res, next) => {
  try {
    const branchId = req.user.branchId;
    if (!branchId) throw new AppError('Branch not assigned.', 400);

    const [portfolio, collections, staff, upcoming] = await Promise.all([
      query(`SELECT
        COUNT(*) FILTER (WHERE status='active')    AS active_loans,
        COUNT(*) FILTER (WHERE status='overdue')   AS overdue_loans,
        COALESCE(SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')),0) AS portfolio,
        COALESCE(ROUND(100.0 *
          SUM(outstanding_balance) FILTER (WHERE days_overdue>30) /
          NULLIF(SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')),0),2),0) AS par30
        FROM loans WHERE branch_id=$1`, [branchId]),

      query(`SELECT COALESCE(SUM(amount),0) AS collected_today, COUNT(*) AS txn_today
        FROM payments WHERE payment_date::date=CURRENT_DATE AND status='completed'
        AND loan_id IN (SELECT id FROM loans WHERE branch_id=$1)`, [branchId]),

      query(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE is_active=true) AS active
        FROM staff WHERE branch_id=$1`, [branchId]),

      query(`SELECT l.loan_number, l.monthly_instalment, l.next_due_date,
               c.full_name AS customer_name, c.phone
             FROM loans l JOIN customers c ON l.customer_id=c.id
             WHERE l.branch_id=$1 AND l.status IN ('active','overdue')
               AND l.next_due_date BETWEEN CURRENT_DATE AND CURRENT_DATE+7
             ORDER BY l.next_due_date ASC LIMIT 10`, [branchId]),
    ]);

    res.json({
      success: true,
      data: {
        portfolio: portfolio.rows[0],
        collections: collections.rows[0],
        staff: staff.rows[0],
        upcomingRepayments: upcoming.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── LOAN OFFICER DASHBOARD ──
const getLoanOfficerDashboard = async (req, res, next) => {
  try {
    const officerId = req.user.id;

    const [myLoans, schedule, performance] = await Promise.all([
      query(`SELECT l.id, l.loan_number, l.status, l.outstanding_balance,
               l.monthly_instalment, l.next_due_date, l.days_overdue,
               c.full_name AS customer_name, c.phone, c.credit_score
             FROM loans l JOIN customers c ON l.customer_id=c.id
             WHERE l.loan_officer_id=$1 AND l.status IN ('active','overdue','pending')
             ORDER BY l.next_due_date ASC LIMIT 20`, [officerId]),

      query(`SELECT COUNT(*) AS due_today,
               COALESCE(SUM(monthly_instalment),0) AS amount_due_today
             FROM loans WHERE loan_officer_id=$1
               AND next_due_date=CURRENT_DATE AND status IN ('active','overdue')`, [officerId]),

      query(`SELECT COUNT(*) AS total_managed,
               COUNT(*) FILTER (WHERE status='active') AS active,
               COUNT(*) FILTER (WHERE status='overdue') AS overdue,
               COALESCE(SUM(total_paid),0) AS total_collected
             FROM loans WHERE loan_officer_id=$1`, [officerId]),
    ]);

    res.json({
      success: true,
      data: {
        myLoans: myLoans.rows,
        schedule: schedule.rows[0],
        performance: performance.rows[0],
      },
    });
  } catch (err) { next(err); }
};

// ── ACCOUNTANT DASHBOARD ──
const getAccountantDashboard = async (req, res, next) => {
  try {
    const [income, expenses, balances, recentJournals] = await Promise.all([
      query(`SELECT
        COALESCE(SUM(amount) FILTER (WHERE payment_type='loan_repayment' AND payment_date>=date_trunc('month',NOW())),0) AS interest_income,
        COALESCE(SUM(amount) FILTER (WHERE payment_type='fee'),0) AS fee_income
        FROM payments WHERE status='completed'`),

      query(`SELECT 0 AS staff_salaries, 0 AS operational_costs`), // pull from journal entries in full impl

      query(`SELECT COALESCE(SUM(balance),0) AS total_savings FROM savings_accounts WHERE status='active'`),

      query(`SELECT je.entry_reference, je.description, je.entry_date, je.total_debit, je.total_credit, je.is_posted
             FROM journal_entries je ORDER BY je.created_at DESC LIMIT 8`),
    ]);

    res.json({
      success: true,
      data: {
        income: income.rows[0],
        expenses: expenses.rows[0],
        totalSavings: +balances.rows[0].total_savings,
        recentJournals: recentJournals.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── RECOVERY OFFICER DASHBOARD ──
const getRecoveryDashboard = async (req, res, next) => {
  try {
    const branchId = req.user.branchId;
    const branchCond = branchId ? `AND l.branch_id='${branchId}'` : '';

    const [overdue, stats, todayFollowups] = await Promise.all([
      query(`SELECT l.id, l.loan_number, l.outstanding_balance, l.days_overdue, l.status,
               c.full_name AS customer_name, c.phone, b.name AS branch_name
             FROM loans l JOIN customers c ON l.customer_id=c.id
               LEFT JOIN branches b ON l.branch_id=b.id
             WHERE l.status='overdue' ${branchCond}
             ORDER BY l.days_overdue DESC LIMIT 20`),

      query(`SELECT
        COUNT(*) FILTER (WHERE status='overdue') AS total_overdue,
        COALESCE(SUM(outstanding_balance) FILTER (WHERE status='overdue'),0) AS overdue_amount,
        COUNT(*) FILTER (WHERE status='legal') AS in_legal
        FROM loans WHERE 1=1 ${branchCond.replace('AND l.','AND ')}`),

      query(`SELECT COUNT(*) AS due_calls FROM loans
        WHERE status='overdue' AND days_overdue % 7 = 0 ${branchCond.replace('AND l.','AND ')}`),
    ]);

    res.json({
      success: true,
      data: {
        overdueLoans: overdue.rows,
        stats: stats.rows[0],
        todayFollowups: todayFollowups.rows[0],
      },
    });
  } catch (err) { next(err); }
};

// ── CASHIER DASHBOARD ──
const getCashierDashboard = async (req, res, next) => {
  try {
    const branchId = req.user.branchId;
    const branchCond = branchId ? `AND l.branch_id='${branchId}'` : '';

    const [todayDue, todayCollected, recentTxns] = await Promise.all([
      query(`SELECT COUNT(*) AS due_count, COALESCE(SUM(monthly_instalment),0) AS due_amount
             FROM loans l WHERE next_due_date=CURRENT_DATE AND status IN ('active','overdue') ${branchCond}`),

      query(`SELECT COALESCE(SUM(amount),0) AS collected, COUNT(*) AS count
             FROM payments WHERE payment_date::date=CURRENT_DATE AND status='completed' AND payment_type='loan_repayment'`),

      query(`SELECT p.reference_number, p.amount, p.channel, p.payment_date,
               c.full_name AS customer_name, l.loan_number
             FROM payments p
               LEFT JOIN customers c ON p.customer_id=c.id
               LEFT JOIN loans l ON p.loan_id=l.id
             WHERE p.payment_date::date=CURRENT_DATE
             ORDER BY p.payment_date DESC LIMIT 10`),
    ]);

    res.json({
      success: true,
      data: {
        todayDue: todayDue.rows[0],
        todayCollected: todayCollected.rows[0],
        recentTransactions: recentTxns.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── CUSTOMER SUPPORT DASHBOARD ──
const getSupportDashboard = async (req, res, next) => {
  try {
    const [tickets, recentCustomers, kycPending] = await Promise.all([
      query(`SELECT t.*, c.full_name AS customer_name, c.phone
             FROM support_tickets t LEFT JOIN customers c ON t.customer_id=c.id
             WHERE t.status IN ('open','in_progress','escalated')
             ORDER BY t.created_at DESC LIMIT 15`),

      query(`SELECT id, customer_code, full_name, phone, kyc_status, created_at
             FROM customers ORDER BY created_at DESC LIMIT 8`),

      query(`SELECT COUNT(*) AS count FROM customers WHERE kyc_status='pending'`),
    ]);

    res.json({
      success: true,
      data: {
        openTickets: tickets.rows,
        recentCustomers: recentCustomers.rows,
        kycPending: +kycPending.rows[0].count,
      },
    });
  } catch (err) { next(err); }
};

// ── AUDITOR DASHBOARD ──
const getAuditorDashboard = async (req, res, next) => {
  try {
    const [auditLog, amlFlags, compliance, par] = await Promise.all([
      query(`SELECT a.*, s.full_name AS user_name
             FROM audit_log a LEFT JOIN staff s ON a.user_id=s.id
             ORDER BY a.created_at DESC LIMIT 20`),
      query(`SELECT * FROM aml_flags WHERE status IN ('open','in_review','escalated') ORDER BY created_at DESC`),
      query(`SELECT COUNT(*) FILTER (WHERE kyc_status='pending') AS kyc_pending,
               COUNT(*) FILTER (WHERE kyc_status='verified') AS kyc_verified
             FROM customers`),
      query(`SELECT b.name, ROUND(100.0*SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue>30)/
               NULLIF(SUM(l.outstanding_balance),0),2) AS par30
             FROM loans l JOIN branches b ON l.branch_id=b.id
             WHERE l.status IN ('active','overdue') GROUP BY b.name`),
    ]);

    res.json({
      success: true,
      data: {
        recentAuditLog: auditLog.rows,
        amlFlags: amlFlags.rows,
        compliance: compliance.rows[0],
        parByBranch: par.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── ROUTE DISPATCHER — returns right dashboard based on role ──
const getDashboard = async (req, res, next) => {
  const role = req.user.role;
  const dispatchers = {
    super_admin:      getFullDashboard,
    ceo:              getFullDashboard,
    branch_manager:   getBranchDashboard,
    loan_officer:     getLoanOfficerDashboard,
    accountant:       getAccountantDashboard,
    recovery_officer: getRecoveryDashboard,
    cashier:          getCashierDashboard,
    customer_support: getSupportDashboard,
    auditor:          getAuditorDashboard,
  };
  const fn = dispatchers[role];
  if (!fn) return next(new AppError('No dashboard configured for your role.', 400));
  return fn(req, res, next);
};

module.exports = { getDashboard };
