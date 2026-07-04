const express = require('express');
const router  = express.Router();
const { authenticate, requirePermission, denyReadOnly } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const { generateCode } = require('../utils/helpers');
const { logAudit } = require('../middleware/audit.middleware');

router.use(authenticate);

// Income Statement
router.get('/income-statement', requirePermission('accounting:read'), async (req, res, next) => {
  try {
    const { month, year } = req.query;
    const startDate = `${year||new Date().getFullYear()}-${String(month||new Date().getMonth()+1).padStart(2,'0')}-01`;
    const data = await query(`
      SELECT
        COALESCE(SUM(amount) FILTER (WHERE payment_type='loan_repayment'),0)  AS interest_income,
        COALESCE(SUM(amount) FILTER (WHERE payment_type='fee'),0)             AS fee_income,
        COALESCE(SUM(amount) FILTER (WHERE payment_type='savings_deposit'),0) AS deposit_income
      FROM payments
      WHERE status='completed'
        AND payment_date >= $1::date
        AND payment_date < $1::date + INTERVAL '1 month'`, [startDate]);
    res.json({ success: true, data: data.rows[0] });
  } catch(err){ next(err); }
});

// Balance Sheet Summary
router.get('/balance-sheet', requirePermission('accounting:read'), async (req, res, next) => {
  try {
    const [assets, liabilities] = await Promise.all([
      query(`SELECT
        COALESCE(SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')),0) AS loan_portfolio,
        COALESCE(SUM(balance),0) AS savings_cash
        FROM loans, savings_accounts`),
      query(`SELECT COALESCE(SUM(balance),0) AS customer_savings FROM savings_accounts WHERE status='active'`),
    ]);
    res.json({ success: true, data: { assets: assets.rows[0], liabilities: liabilities.rows[0] } });
  } catch(err){ next(err); }
});

// Journal Entries
router.get('/journals', requirePermission('accounting:read'), async (req, res, next) => {
  try {
    const { page=1, limit=50 } = req.query;
    const offset = (page-1)*limit;
    const data = await query(
      `SELECT je.*, s.full_name AS created_by_name
       FROM journal_entries je LEFT JOIN staff s ON je.created_by=s.id
       ORDER BY je.created_at DESC LIMIT $1 OFFSET $2`, [limit, offset]);
    res.json({ success: true, data: data.rows });
  } catch(err){ next(err); }
});

router.post('/journals', denyReadOnly, requirePermission('accounting:write'), async (req, res, next) => {
  try {
    const { description, entryDate, lines } = req.body;
    if (!description || !lines?.length) {
      return res.status(400).json({ success:false, message:'Description and lines are required.' });
    }
    const ref = await generateCode('JE', 'journal_entries', 'entry_reference');
    const totalDebit  = lines.reduce((s,l) => s + (parseFloat(l.debit)||0), 0);
    const totalCredit = lines.reduce((s,l) => s + (parseFloat(l.credit)||0), 0);
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      return res.status(400).json({ success:false, message:`Journal must balance. Debit: ${totalDebit}, Credit: ${totalCredit}` });
    }
    const je = await query(
      `INSERT INTO journal_entries (entry_reference, description, entry_date, total_debit, total_credit, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [ref, description, entryDate||new Date(), totalDebit, totalCredit, req.user.id]
    );
    for (const line of lines) {
      await query(
        `INSERT INTO journal_lines (journal_id, account_id, debit_amount, credit_amount, description)
         VALUES ($1,$2,$3,$4,$5)`,
        [je.rows[0].id, line.accountId, line.debit||0, line.credit||0, line.description||null]
      );
    }
    await logAudit({ userId:req.user.id, email:req.user.email, role:req.user.role,
      action:'CREATE_JOURNAL', module:'accounting', description:`Journal entry ${ref} created`, ip:req.ip });
    res.status(201).json({ success:true, message:`Journal entry ${ref} created.` });
  } catch(err){ next(err); }
});

// Chart of Accounts
router.get('/accounts', requirePermission('accounting:read'), async (req, res, next) => {
  try {
    const data = await query('SELECT * FROM chart_of_accounts WHERE is_active=true ORDER BY account_code');
    res.json({ success: true, data: data.rows });
  } catch(err){ next(err); }
});

router.post('/accounts', denyReadOnly, requirePermission('accounting:write'), async (req, res, next) => {
  try {
    const { accountCode, accountName, accountType, parentId, description } = req.body;
    if (!accountCode || !accountName || !accountType) {
      return res.status(400).json({ success:false, message:'accountCode, accountName, accountType required.' });
    }
    const result = await query(
      `INSERT INTO chart_of_accounts (account_code, account_name, account_type, parent_id, description)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [accountCode, accountName, accountType, parentId||null, description||null]
    );
    res.status(201).json({ success:true, data: result.rows[0] });
  } catch(err){ next(err); }
});

module.exports = router;
