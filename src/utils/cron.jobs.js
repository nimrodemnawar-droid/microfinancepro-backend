// ═══════════════════════════════════════════════════
// MicroFinancePro — Scheduled Cron Jobs
// Run automatically in the background
// ═══════════════════════════════════════════════════

const { query } = require('../config/database');
const { updateDaysOverdue } = require('./loan.utils');

// Simple interval-based scheduler (no external dependency)
const jobs = [];

const schedule = (name, intervalMs, fn) => {
  console.log(`  ✓ Scheduled: ${name} (every ${Math.round(intervalMs/60000)}min)`);
  const id = setInterval(async () => {
    try {
      await fn();
    } catch (err) {
      console.error(`[CRON ERROR] ${name}:`, err.message);
    }
  }, intervalMs);
  jobs.push({ name, id });
  return id;
};

// ── JOB 1: Update days_overdue on all active loans (every hour) ──
const updateOverdueLoans = async () => {
  await updateDaysOverdue(query);
  const updated = await query(
    `SELECT COUNT(*) FROM loans WHERE status='overdue'`
  );
  if (parseInt(updated.rows[0].count) > 0) {
    console.log(`[CRON] Updated overdue loans: ${updated.rows[0].count} accounts`);
  }
};

// ── JOB 2: Send morning SMS reminders (daily at 8:00 AM EAT) ──
const sendMorningReminders = async () => {
  const now = new Date();
  const hour = now.getHours(); // server time
  if (hour !== 5) return; // 5 UTC = 8 AM EAT

  // Due today reminders
  const dueToday = await query(`
    SELECT c.phone, c.full_name, c.id AS customer_id,
           l.loan_number, l.monthly_instalment, l.next_due_date
    FROM loans l JOIN customers c ON l.customer_id = c.id
    WHERE l.next_due_date = CURRENT_DATE
      AND l.status IN ('active','overdue')
      AND c.phone IS NOT NULL`);

  let sent = 0;
  for (const loan of dueToday.rows) {
    const msg = `Dear ${loan.full_name}, your loan instalment of KES ${Number(loan.monthly_instalment).toLocaleString()} is due TODAY. Pay via M-Pesa Paybill 247247, acc ${loan.loan_number}. - MicroFinancePro`;
    await query(
      `INSERT INTO sms_logs (customer_id, phone_number, message, template_name, status)
       VALUES ($1,$2,$3,'due_today_auto','queued')`,
      [loan.customer_id, loan.phone, msg]
    );
    sent++;
  }
  if (sent) console.log(`[CRON] Morning reminders queued: ${sent} messages`);
};

// ── JOB 3: Calculate and post monthly interest on savings (1st of month) ──
const postMonthlyInterest = async () => {
  const now = new Date();
  if (now.getDate() !== 1) return; // only run on 1st of month

  const accounts = await query(`
    SELECT id, balance, interest_rate, customer_id
    FROM savings_accounts
    WHERE status = 'active' AND interest_rate > 0
      AND (last_interest_date IS NULL OR last_interest_date < date_trunc('month', NOW()))
  `);

  let processed = 0;
  for (const acct of accounts.rows) {
    const monthlyRate   = parseFloat(acct.interest_rate) / 100 / 12;
    const interestAmount = parseFloat(acct.balance) * monthlyRate;
    if (interestAmount <= 0) continue;

    const newBalance = parseFloat(acct.balance) + interestAmount;
    await query(
      `UPDATE savings_accounts
       SET balance=$1, interest_earned=interest_earned+$2,
           last_interest_date=CURRENT_DATE, updated_at=NOW()
       WHERE id=$3`,
      [newBalance, interestAmount, acct.id]
    );
    processed++;
  }
  if (processed) console.log(`[CRON] Monthly interest posted: ${processed} accounts`);
};

// ── JOB 4: Flag dormant savings accounts (no activity > 90 days) ──
const flagDormantAccounts = async () => {
  const now = new Date();
  if (now.getDate() !== 1) return;

  const result = await query(`
    UPDATE savings_accounts
    SET status = 'dormant', updated_at = NOW()
    WHERE status = 'active'
      AND (last_transaction < NOW() - INTERVAL '90 days' OR last_transaction IS NULL)
      AND opened_date < NOW() - INTERVAL '90 days'
  `);
  if (result.rowCount) console.log(`[CRON] Flagged dormant accounts: ${result.rowCount}`);
};

// ── JOB 5: Auto-flag AML suspicious transactions ──
const runAMLScan = async () => {
  const now = new Date();
  if (now.getHours() !== 1) return; // run at 1 AM daily

  // Flag: single transaction > KES 1M
  const largeTxns = await query(`
    SELECT p.id AS transaction_id, p.customer_id, p.amount
    FROM payments p
    WHERE p.amount > 1000000
      AND p.payment_date::date = CURRENT_DATE
      AND NOT EXISTS (
        SELECT 1 FROM aml_flags f WHERE f.transaction_id = p.id
      )`);

  for (const txn of largeTxns.rows) {
    await query(
      `INSERT INTO aml_flags (customer_id, flag_type, description, amount, transaction_id, raised_by)
       VALUES ($1,'large_transaction','Single transaction exceeding KES 1,000,000',$2,$3,'system')`,
      [txn.customer_id, txn.amount, txn.transaction_id]
    );
  }

  // Flag: 3+ transactions from same customer in 1 day totalling > KES 500K
  const structuring = await query(`
    SELECT customer_id, SUM(amount) AS total, COUNT(*) AS txn_count
    FROM payments
    WHERE payment_date::date = CURRENT_DATE AND status = 'completed'
    GROUP BY customer_id
    HAVING COUNT(*) >= 3 AND SUM(amount) > 500000`);

  for (const s of structuring.rows) {
    const exists = await query(
      `SELECT 1 FROM aml_flags WHERE customer_id=$1 AND created_at::date=CURRENT_DATE AND flag_type='structuring'`,
      [s.customer_id]
    );
    if (!exists.rows.length) {
      await query(
        `INSERT INTO aml_flags (customer_id, flag_type, description, amount, raised_by)
         VALUES ($1,'structuring','Multiple transactions suggesting structuring — ${s.txn_count} txns totalling KES ${Number(s.total).toLocaleString()}',$2,'system')`,
        [s.customer_id, s.total]
      );
    }
  }

  if (largeTxns.rows.length + structuring.rows.length > 0) {
    console.log(`[CRON] AML scan: ${largeTxns.rows.length} large txns, ${structuring.rows.length} structuring flags`);
  }
};

// ── JOB 6: Clean up expired refresh tokens ──
const cleanExpiredTokens = async () => {
  await query(`
    UPDATE staff SET refresh_token = NULL
    WHERE refresh_token IS NOT NULL
      AND last_login < NOW() - INTERVAL '7 days'`);
};

// ── JOB 7: Generate daily notifications for managers ──
const generateDailyAlerts = async () => {
  const now = new Date();
  if (now.getHours() !== 6) return; // 6 UTC = 9 AM EAT

  // Get all branch managers and above
  const managers = await query(`
    SELECT id FROM staff
    WHERE role IN ('super_admin','ceo','branch_manager') AND is_active=true`);

  const overdueCount = await query(
    `SELECT COUNT(*) FROM loans WHERE status='overdue'`);
  const kycPending = await query(
    `SELECT COUNT(*) FROM customers WHERE kyc_status='pending'`);
  const dueToday = await query(
    `SELECT COUNT(*), COALESCE(SUM(monthly_instalment),0) AS amount FROM loans WHERE next_due_date=CURRENT_DATE AND status IN ('active','overdue')`);

  for (const mgr of managers.rows) {
    if (parseInt(overdueCount.rows[0].count) > 0) {
      await query(
        `INSERT INTO notifications (staff_id, type, title, body, action_url)
         VALUES ($1,'warn','Daily Alert: Overdue Loans',
           '${overdueCount.rows[0].count} loans are currently overdue. Review and take action.',
           '/collections')`,
        [mgr.id]
      );
    }
    if (parseInt(dueToday.rows[0].count) > 0) {
      await query(
        `INSERT INTO notifications (staff_id, type, title, body, action_url)
         VALUES ($1,'info','Repayments Due Today',
           '${dueToday.rows[0].count} loans due today totalling KES ${Number(dueToday.rows[0].amount).toLocaleString()}.',
           '/loans')`,
        [mgr.id]
      );
    }
  }
  console.log(`[CRON] Daily alerts sent to ${managers.rows.length} managers`);
};

// ── START ALL JOBS ──
const startCronJobs = () => {
  console.log('\n[CRON] Starting scheduled jobs...');

  schedule('Update overdue loans',     60 * 60 * 1000,       updateOverdueLoans);    // hourly
  schedule('Morning SMS reminders',    60 * 60 * 1000,       sendMorningReminders);  // hourly check
  schedule('Monthly interest posting', 24 * 60 * 60 * 1000,  postMonthlyInterest);   // daily
  schedule('Flag dormant accounts',    24 * 60 * 60 * 1000,  flagDormantAccounts);   // daily
  schedule('AML scan',                 60 * 60 * 1000,       runAMLScan);            // hourly check
  schedule('Clean expired tokens',     24 * 60 * 60 * 1000,  cleanExpiredTokens);    // daily
  schedule('Generate daily alerts',    60 * 60 * 1000,       generateDailyAlerts);   // hourly check

  // Run overdue update immediately on startup
  updateOverdueLoans().catch(console.error);

  console.log(`[CRON] ${jobs.length} jobs running\n`);
};

const stopCronJobs = () => {
  jobs.forEach(j => clearInterval(j.id));
  console.log('[CRON] All jobs stopped.');
};

module.exports = { startCronJobs, stopCronJobs };
