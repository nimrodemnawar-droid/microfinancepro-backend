const express = require('express');
const router  = express.Router();
const { authenticate, requirePermission, branchScope, denyReadOnly } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const { generateCode } = require('../utils/helpers');

router.use(authenticate, branchScope);

router.get('/stats', requirePermission('savings:read'), async (req, res, next) => {
  try {
    const stats = await query(`SELECT
      COUNT(*) AS total_accounts,
      COALESCE(SUM(balance),0) AS total_balance,
      COUNT(*) FILTER (WHERE status='active') AS active,
      COUNT(*) FILTER (WHERE maturity_date BETWEEN CURRENT_DATE AND CURRENT_DATE+30) AS maturing_soon
    FROM savings_accounts`);
    res.json({ success:true, data: stats.rows[0] });
  } catch(err){ next(err); }
});

router.get('/', requirePermission('savings:read'), async (req, res, next) => {
  try {
    const { customer_id, status, page=1, limit=50 } = req.query;
    const offset=(page-1)*limit; const params=[]; const conds=[];
    if (req.branchFilter) { params.push(req.branchFilter); conds.push(`sa.branch_id=$${params.length}`); }
    if (customer_id) { params.push(customer_id); conds.push(`sa.customer_id=$${params.length}`); }
    if (status)      { params.push(status);      conds.push(`sa.status=$${params.length}`); }
    const where=conds.length?'WHERE '+conds.join(' AND '):'';
    params.push(limit,offset);
    const data = await query(`
      SELECT sa.*, c.full_name AS customer_name, c.phone, sp.name AS product_name
      FROM savings_accounts sa
        JOIN customers c ON sa.customer_id=c.id
        LEFT JOIN savings_products sp ON sa.product_id=sp.id
      ${where} ORDER BY sa.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`, params);
    const count = await query(
      `SELECT COUNT(*) FROM savings_accounts sa JOIN customers c ON sa.customer_id=c.id ${where}`,
      params.slice(0,-2));
    res.json({ success:true, data:data.rows, pagination:{ page:+page, limit:+limit, total:+count.rows[0].count } });
  } catch(err){ next(err); }
});

router.get('/:id', requirePermission('savings:read'), async (req, res, next) => {
  try {
    const data = await query(`
      SELECT sa.*, c.full_name AS customer_name, sp.name AS product_name
      FROM savings_accounts sa
        JOIN customers c ON sa.customer_id=c.id
        LEFT JOIN savings_products sp ON sa.product_id=sp.id
      WHERE sa.id=$1`, [req.params.id]);
    if (!data.rows[0]) return res.status(404).json({ success:false, message:'Account not found.' });
    const txns = await query(
      `SELECT * FROM payments WHERE savings_account_id=$1 ORDER BY payment_date DESC LIMIT 20`,
      [req.params.id]);
    res.json({ success:true, data:{ ...data.rows[0], transactions: txns.rows } });
  } catch(err){ next(err); }
});

router.post('/', denyReadOnly, requirePermission('savings:deposit'), async (req, res, next) => {
  try {
    const { customerId, productId, openingBalance, interestRate, branchId, maturityDate, targetAmount } = req.body;
    if (!customerId) return res.status(400).json({ success:false, message:'customerId is required.' });
    const accNo = await generateCode('SAV', 'savings_accounts', 'account_number');
    const result = await query(
      `INSERT INTO savings_accounts
         (account_number, customer_id, product_id, branch_id, balance, interest_rate, maturity_date, target_amount, opened_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [accNo, customerId, productId||null, branchId||req.user.branchId,
       openingBalance||0, interestRate||5, maturityDate||null, targetAmount||null, req.user.id]);
    res.status(201).json({ success:true, message:'Savings account opened.', data: result.rows[0] });
  } catch(err){ next(err); }
});

router.post('/:id/deposit', denyReadOnly, requirePermission('savings:deposit'), async (req, res, next) => {
  try {
    const { amount, channel, reference, notes } = req.body;
    if (!amount || amount<=0) return res.status(400).json({ success:false, message:'Valid amount required.' });
    const acct = await query('SELECT * FROM savings_accounts WHERE id=$1', [req.params.id]);
    if (!acct.rows[0]) return res.status(404).json({ success:false, message:'Account not found.' });
    const newBal = parseFloat(acct.rows[0].balance) + parseFloat(amount);
    await query('UPDATE savings_accounts SET balance=$1, last_transaction=NOW(), updated_at=NOW() WHERE id=$2',
      [newBal, req.params.id]);
    const ref = await generateCode('DEP', 'payments', 'reference_number');
    await query(
      `INSERT INTO payments
         (reference_number, payment_type, channel, channel_reference, customer_id,
          savings_account_id, amount, balance_before, balance_after, status, received_by, notes)
       VALUES ($1,'savings_deposit',$2,$3,$4,$5,$6,$7,$8,'completed',$9,$10)`,
      [ref, channel||'cash', reference||null, acct.rows[0].customer_id,
       req.params.id, acct.rows[0].balance, newBal, req.user.id, notes||null]);
    res.json({ success:true, message:`KES ${amount} deposited. New balance: KES ${newBal}`, data:{ newBalance: newBal } });
  } catch(err){ next(err); }
});

router.post('/:id/withdraw', denyReadOnly, requirePermission('savings:deposit'), async (req, res, next) => {
  try {
    const { amount, channel, reference, notes } = req.body;
    if (!amount || amount<=0) return res.status(400).json({ success:false, message:'Valid amount required.' });
    const acct = await query('SELECT * FROM savings_accounts WHERE id=$1', [req.params.id]);
    if (!acct.rows[0]) return res.status(404).json({ success:false, message:'Account not found.' });
    if (parseFloat(acct.rows[0].balance) < parseFloat(amount)) {
      return res.status(400).json({ success:false, message:'Insufficient balance.' });
    }
    const newBal = parseFloat(acct.rows[0].balance) - parseFloat(amount);
    await query('UPDATE savings_accounts SET balance=$1, last_transaction=NOW(), updated_at=NOW() WHERE id=$2',
      [newBal, req.params.id]);
    const ref = await generateCode('WTH', 'payments', 'reference_number');
    await query(
      `INSERT INTO payments
         (reference_number, payment_type, channel, channel_reference, customer_id,
          savings_account_id, amount, balance_before, balance_after, status, received_by, notes)
       VALUES ($1,'savings_withdrawal',$2,$3,$4,$5,$6,$7,$8,'completed',$9,$10)`,
      [ref, channel||'cash', reference||null, acct.rows[0].customer_id,
       req.params.id, acct.rows[0].balance, newBal, req.user.id, notes||null]);
    res.json({ success:true, message:`KES ${amount} withdrawn. New balance: KES ${newBal}`, data:{ newBalance: newBal } });
  } catch(err){ next(err); }
});

module.exports = router;
