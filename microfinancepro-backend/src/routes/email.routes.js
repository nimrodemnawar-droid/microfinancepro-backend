const express = require('express');
const router  = express.Router();
const { authenticate, requireRole } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const {
  sendEmail, sendWelcomeEmail, sendLoanApprovalEmail,
  sendPaymentConfirmationEmail, sendMonthlyStatement,
  sendOverdueAlertEmail, sendAMLAlertEmail, sendCBKReminderEmail,
} = require('../utils/email.service');

router.use(authenticate);

// ── TEST EMAIL (Super Admin only) ──
router.post('/test', requireRole('super_admin'), async (req, res, next) => {
  try {
    const { to } = req.body;
    if (!to) return res.status(400).json({ success: false, message: 'Recipient email required.' });
    const result = await sendEmail({
      to,
      subject: 'MicroFinancePro — Email Test',
      html: '<h2>Email system working!</h2><p>This is a test email from MicroFinancePro.</p>',
      text: 'Email system working! This is a test from MicroFinancePro.',
    });
    res.json({ success: result.success, message: result.success ? 'Test email sent.' : 'Failed: ' + result.error });
  } catch (err) { next(err); }
});

// ── SEND MONTHLY STATEMENTS TO ALL CUSTOMERS ──
router.post('/statements/monthly', requireRole('super_admin', 'ceo', 'accountant'), async (req, res, next) => {
  try {
    const { month, year } = req.body;
    const monthName = new Date(`${year}-${month}-01`).toLocaleString('en-KE', { month: 'long' });

    // Get all customers with email addresses
    const customers = await query(
      `SELECT id, full_name, email FROM customers WHERE email IS NOT NULL AND is_active=true LIMIT 100`
    );

    let sent = 0, failed = 0;
    for (const cust of customers.rows) {
      const [loans, savings, payments] = await Promise.all([
        query(`SELECT loan_number, outstanding_balance, next_due_date, status FROM loans WHERE customer_id=$1 AND status IN ('active','overdue')`, [cust.id]),
        query(`SELECT account_number, balance, interest_rate FROM savings_accounts WHERE customer_id=$1 AND status='active'`, [cust.id]),
        query(`SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE customer_id=$1 AND status='completed' AND EXTRACT(MONTH FROM payment_date)=$2 AND EXTRACT(YEAR FROM payment_date)=$3`, [cust.id, month, year]),
      ]);

      const result = await sendMonthlyStatement({
        customerEmail: cust.email,
        customerName: cust.full_name,
        month: monthName,
        year,
        loans: loans.rows,
        savings: savings.rows,
        totalPaid: payments.rows[0]?.total || 0,
      });
      result.success ? sent++ : failed++;
    }

    res.json({ success: true, message: `Monthly statements sent: ${sent} delivered, ${failed} failed.`, data: { sent, failed, total: customers.rows.length } });
  } catch (err) { next(err); }
});

// ── SEND OVERDUE ALERTS TO BRANCH MANAGERS ──
router.post('/alerts/overdue', requireRole('super_admin', 'ceo'), async (req, res, next) => {
  try {
    const branches = await query(`SELECT id, name FROM branches WHERE is_active=true`);
    let sent = 0;

    for (const branch of branches.rows) {
      const [manager, overdueLoans] = await Promise.all([
        query(`SELECT s.full_name, s.email FROM staff s JOIN branches b ON b.manager_id=s.id WHERE b.id=$1`, [branch.id]),
        query(`SELECT l.loan_number, l.outstanding_balance, l.days_overdue, c.full_name AS customer_name
               FROM loans l JOIN customers c ON l.customer_id=c.id
               WHERE l.branch_id=$1 AND l.status='overdue' ORDER BY l.days_overdue DESC`, [branch.id]),
      ]);

      if (!manager.rows[0]?.email || !overdueLoans.rows.length) continue;

      const totalOverdue = overdueLoans.rows.reduce((s, l) => s + parseFloat(l.outstanding_balance), 0);
      const result = await sendOverdueAlertEmail({
        managerEmail: manager.rows[0].email,
        managerName: manager.rows[0].full_name,
        branchName: branch.name,
        overdueLoans: overdueLoans.rows,
        totalOverdue,
      });
      if (result.success) sent++;
    }

    res.json({ success: true, message: `Overdue alerts sent to ${sent} branch managers.` });
  } catch (err) { next(err); }
});

// ── SEND AML ALERT ──
router.post('/alerts/aml', requireRole('super_admin', 'ceo'), async (req, res, next) => {
  try {
    const { flagId } = req.body;
    if (!flagId) return res.status(400).json({ success: false, message: 'flagId required.' });

    const flag = await query(`
      SELECT f.*, c.full_name AS customer_name
      FROM aml_flags f LEFT JOIN customers c ON f.customer_id=c.id
      WHERE f.id=$1`, [flagId]);

    if (!flag.rows[0]) return res.status(404).json({ success: false, message: 'Flag not found.' });

    const complianceStaff = await query(`SELECT email FROM staff WHERE role IN ('super_admin','auditor') AND is_active=true`);
    let sent = 0;
    for (const s of complianceStaff.rows) {
      const result = await sendAMLAlertEmail({
        complianceEmail: s.email,
        flagType: flag.rows[0].flag_type,
        customerName: flag.rows[0].customer_name,
        amount: flag.rows[0].amount,
        description: flag.rows[0].description,
      });
      if (result.success) sent++;
    }

    res.json({ success: true, message: `AML alert sent to ${sent} compliance officers.` });
  } catch (err) { next(err); }
});

// ── SEND CBK REMINDER ──
router.post('/alerts/cbk', requireRole('super_admin'), async (req, res, next) => {
  try {
    const { dueDate } = req.body;
    const due = new Date(dueDate || '2026-07-01');
    const daysLeft = Math.ceil((due - new Date()) / (1000 * 60 * 60 * 24));

    const ceos = await query(`SELECT full_name, email FROM staff WHERE role IN ('super_admin','ceo') AND is_active=true`);
    let sent = 0;
    for (const ceo of ceos.rows) {
      const result = await sendCBKReminderEmail({
        ceoEmail: ceo.email,
        ceoName: ceo.full_name,
        dueDate: due.toLocaleDateString('en-KE'),
        daysLeft,
      });
      if (result.success) sent++;
    }

    res.json({ success: true, message: `CBK reminder sent to ${sent} executives.` });
  } catch (err) { next(err); }
});

// ── CUSTOM EMAIL (Super Admin) ──
router.post('/send', requireRole('super_admin', 'ceo'), async (req, res, next) => {
  try {
    const { to, subject, body } = req.body;
    if (!to || !subject || !body) return res.status(400).json({ success: false, message: 'to, subject, and body required.' });
    const result = await sendEmail({ to, subject, html: `<div style="font-family:Arial;padding:20px">${body}</div>` });
    res.json({ success: result.success, message: result.success ? 'Email sent.' : 'Failed: ' + result.error });
  } catch (err) { next(err); }
});

// ── EMAIL STATS (from sms_logs table, reuse pattern) ──
router.get('/stats', requireRole('super_admin', 'ceo', 'accountant'), async (req, res, next) => {
  try {
    // Track email sends via audit log
    const stats = await query(`
      SELECT COUNT(*) AS emails_today
      FROM audit_log
      WHERE action LIKE '%EMAIL%' AND created_at::date = CURRENT_DATE`);
    res.json({ success: true, data: { emailsToday: +stats.rows[0].emails_today, provider: process.env.SMTP_HOST || 'SendGrid' } });
  } catch (err) { next(err); }
});

module.exports = router;
