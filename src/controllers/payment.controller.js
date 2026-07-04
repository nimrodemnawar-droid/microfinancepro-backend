const { query, transaction } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');
const { AppError } = require('../middleware/error.middleware');
const { generateCode } = require('../utils/helpers');
const { sendPaymentConfirmationEmail } = require('../utils/email.service');

// ── LIST PAYMENTS ──
const getPayments = async (req, res, next) => {
  try {
    const { loan_id, customer_id, type, channel, status, from_date, to_date, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    const params = [];
    const conds = [];

    if (req.branchFilter) {
      params.push(req.branchFilter);
      conds.push(`l.branch_id = $${params.length}`);
    }
    if (loan_id)     { params.push(loan_id);     conds.push(`p.loan_id=$${params.length}`); }
    if (customer_id) { params.push(customer_id); conds.push(`p.customer_id=$${params.length}`); }
    if (type)        { params.push(type);        conds.push(`p.payment_type=$${params.length}`); }
    if (channel)     { params.push(channel);     conds.push(`p.channel=$${params.length}`); }
    if (status)      { params.push(status);      conds.push(`p.status=$${params.length}`); }
    if (from_date)   { params.push(from_date);   conds.push(`p.payment_date >= $${params.length}`); }
    if (to_date)     { params.push(to_date);     conds.push(`p.payment_date <= $${params.length}::date + 1`); }

    const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
    params.push(limit, offset);

    const sql = `
      SELECT p.*, c.full_name AS customer_name, l.loan_number,
             s.full_name AS received_by_name
      FROM payments p
        LEFT JOIN customers c ON p.customer_id=c.id
        LEFT JOIN loans l ON p.loan_id=l.id
        LEFT JOIN staff s ON p.received_by=s.id
      ${where}
      ORDER BY p.payment_date DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`;

    const countSql = `SELECT COUNT(*) FROM payments p LEFT JOIN loans l ON p.loan_id=l.id ${where}`;
    const [data, count] = await Promise.all([
      query(sql, params),
      query(countSql, params.slice(0,-2)),
    ]);

    res.json({
      success: true,
      data: data.rows,
      pagination: { page: +page, limit: +limit, total: +count.rows[0].count },
    });
  } catch (err) { next(err); }
};

// ── RECORD MANUAL PAYMENT ──
const recordPayment = async (req, res, next) => {
  try {
    const {
      loanId, customerId, amount, channel,
      channelReference, paymentDate, notes,
    } = req.body;

    if (!loanId || !amount || !channel) {
      throw new AppError('loanId, amount, and channel are required.', 400);
    }
    if (amount <= 0) throw new AppError('Payment amount must be greater than zero.', 400);

    const loanResult = await query('SELECT * FROM loans WHERE id=$1', [loanId]);
    const loan = loanResult.rows[0];
    if (!loan) throw new AppError('Loan not found.', 404);
    if (!['active','overdue'].includes(loan.status)) {
      throw new AppError(`Cannot record payment for loan in status: ${loan.status}`, 400);
    }

    const ref = await generateCode('PAY', 'payments', 'reference_number');

    const result = await transaction(async (client) => {
      // Calculate principal / interest split using next due schedule
      const schedule = await client.query(
        `SELECT * FROM repayment_schedule
         WHERE loan_id=$1 AND is_paid=false ORDER BY due_date ASC LIMIT 1`,
        [loanId]
      );

      const due = schedule.rows[0];
      let principalPortion = 0;
      let interestPortion  = 0;
      let remaining        = parseFloat(amount);

      if (due) {
        interestPortion  = Math.min(remaining, parseFloat(due.interest_due - due.interest_paid));
        remaining       -= interestPortion;
        principalPortion = Math.min(remaining, parseFloat(due.principal_due - due.principal_paid));
      } else {
        // Extra payment — apply all to principal
        principalPortion = Math.min(remaining, parseFloat(loan.outstanding_balance));
      }

      const newBalance = Math.max(0, parseFloat(loan.outstanding_balance) - principalPortion);

      // Insert payment record
      const payment = await client.query(
        `INSERT INTO payments
           (reference_number, payment_type, channel, channel_reference,
            customer_id, loan_id, amount, principal_portion, interest_portion,
            balance_before, balance_after, status, payment_date, received_by, notes)
         VALUES ($1,'loan_repayment',$2,$3,$4,$5,$6,$7,$8,$9,$10,'completed',$11,$12,$13)
         RETURNING *`,
        [ref, channel, channelReference||null, customerId||loan.customer_id, loanId,
         amount, principalPortion, interestPortion,
         loan.outstanding_balance, newBalance,
         paymentDate||new Date(), req.user.id, notes||null]
      );

      // Update loan outstanding balance
      const daysOverdue = newBalance === 0 ? 0 : loan.days_overdue;
      const loanStatus  = newBalance === 0 ? 'closed' : (loan.days_overdue > 0 ? 'active' : loan.status);

      await client.query(
        `UPDATE loans SET
           outstanding_balance=$1, total_paid=total_paid+$2,
           status=$3, days_overdue=$4, updated_at=NOW()
         WHERE id=$5`,
        [newBalance, amount, loanStatus, daysOverdue, loanId]
      );

      // Mark schedule row as paid if fully covered
      if (due) {
        const newInstPaid = parseFloat(due.total_paid) + parseFloat(amount);
        const isPaid = newInstPaid >= parseFloat(due.total_due);
        await client.query(
          `UPDATE repayment_schedule SET
             interest_paid=interest_paid+$1, principal_paid=principal_paid+$2,
             total_paid=total_paid+$3, is_paid=$4, paid_at=CASE WHEN $4 THEN NOW() ELSE NULL END
           WHERE id=$5`,
          [interestPortion, principalPortion, amount, isPaid, due.id]
        );

        // Advance next_due_date on loan if this instalment is now paid
        if (isPaid) {
          const nextDue = await client.query(
            `SELECT due_date FROM repayment_schedule
             WHERE loan_id=$1 AND is_paid=false ORDER BY due_date ASC LIMIT 1`,
            [loanId]
          );
          if (nextDue.rows[0]) {
            await client.query(
              'UPDATE loans SET next_due_date=$1 WHERE id=$2',
              [nextDue.rows[0].due_date, loanId]
            );
          }
        }
      }

      return payment.rows[0];
    });

    // Send payment confirmation email
    const custRes = await query('SELECT email, full_name FROM customers WHERE id=$1', [loan.customer_id]);
    const custEmail = custRes.rows[0];
    if (custEmail?.email) {
      sendPaymentConfirmationEmail({
        customerEmail: custEmail.email, customerName: custEmail.full_name,
        amount, channel, reference: channelReference || result.reference_number,
        balance: result.balance_after, loanNumber: loan.loan_number,
      }).catch(console.error);
    }

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'RECORD_PAYMENT', module: 'payments', recordId: result.id,
      description: `Payment KES ${amount} recorded for loan ${loan.loan_number} via ${channel}`,
      ip: req.ip, branchId: req.user.branchId,
    });

    res.status(201).json({ success: true, message: 'Payment recorded successfully.', data: result });
  } catch (err) { next(err); }
};

// ── M-PESA STK PUSH (initiate payment request) ──
const initiateMpesaPayment = async (req, res, next) => {
  try {
    const { phone, amount, loanId, accountRef } = req.body;
    if (!phone || !amount) throw new AppError('Phone and amount are required.', 400);

    // Get M-Pesa access token
    const tokenRes = await getMpesaToken();
    if (!tokenRes.success) throw new AppError('Failed to connect to M-Pesa. Try again.', 502);

    const timestamp = new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14);
    const paybill  = process.env.MPESA_PAYBILL;
    const passkey  = process.env.MPESA_PASSKEY;
    const password = Buffer.from(`${paybill}${passkey}${timestamp}`).toString('base64');
    const formattedPhone = phone.replace(/^0/, '254').replace(/^\+/, '');

    const axios = require('axios');
    const stkRes = await axios.post(
      'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest',
      {
        BusinessShortCode: paybill,
        Password: password,
        Timestamp: timestamp,
        TransactionType: 'CustomerPayBillOnline',
        Amount: Math.ceil(amount),
        PartyA: formattedPhone,
        PartyB: paybill,
        PhoneNumber: formattedPhone,
        CallBackURL: process.env.MPESA_CALLBACK_URL,
        AccountReference: accountRef || loanId?.slice(0,12) || 'MFPLOAN',
        TransactionDesc: 'Loan repayment — MicroFinancePro',
      },
      { headers: { Authorization: `Bearer ${tokenRes.token}` } }
    );

    res.json({
      success: true,
      message: 'STK push sent. Customer should complete payment on their phone.',
      data: { checkoutRequestId: stkRes.data.CheckoutRequestID },
    });
  } catch (err) { next(err); }
};

// ── M-PESA CALLBACK (Safaricom calls this after payment) ──
const mpesaCallback = async (req, res, next) => {
  try {
    const { Body } = req.body;
    const stk = Body?.stkCallback;

    // Always respond 200 to Safaricom immediately
    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

    if (!stk || stk.ResultCode !== 0) return; // Failed payment

    const items = stk.CallbackMetadata?.Item || [];
    const get   = (name) => items.find(i=>i.Name===name)?.Value;

    const amount       = get('Amount');
    const mpesaRef     = get('MpesaReceiptNumber');
    const phone        = get('PhoneNumber');
    const accountRef   = get('AccountReference'); // loan number or loan_id

    if (!amount || !mpesaRef) return;

    // Find loan by account reference
    const loanResult = await query(
      'SELECT * FROM loans WHERE loan_number ILIKE $1 OR id::text ILIKE $1',
      [accountRef]
    );
    if (!loanResult.rows[0]) {
      console.warn('M-Pesa callback: loan not found for ref', accountRef);
      return;
    }

    const loan = loanResult.rows[0];
    const ref  = await generateCode('MPE', 'payments', 'reference_number');

    // Auto-record the payment
    await query(
      `INSERT INTO payments
         (reference_number, payment_type, channel, channel_reference,
          customer_id, loan_id, amount, status, notes)
       VALUES ($1,'loan_repayment','mpesa',$2,$3,$4,$5,'completed','M-Pesa auto-reconciled')`,
      [ref, mpesaRef, loan.customer_id, loan.id, amount]
    );

    // Update loan balance
    const newBalance = Math.max(0, parseFloat(loan.outstanding_balance) - parseFloat(amount));
    await query(
      `UPDATE loans SET outstanding_balance=$1, total_paid=total_paid+$2,
         status=CASE WHEN $1=0 THEN 'closed' ELSE 'active' END, updated_at=NOW()
       WHERE id=$3`,
      [newBalance, amount, loan.id]
    );

    console.log(`✓ M-Pesa payment auto-reconciled: KES ${amount} for loan ${loan.loan_number}`);
  } catch (err) {
    console.error('M-Pesa callback error:', err.message);
  }
};

// ── HELPER: Get M-Pesa token ──
const getMpesaToken = async () => {
  try {
    const axios = require('axios');
    const key    = process.env.MPESA_CONSUMER_KEY;
    const secret = process.env.MPESA_CONSUMER_SECRET;
    const auth   = Buffer.from(`${key}:${secret}`).toString('base64');
    const baseUrl = process.env.MPESA_ENV === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';

    const res = await axios.get(
      `${baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
      { headers: { Authorization: `Basic ${auth}` } }
    );
    return { success: true, token: res.data.access_token };
  } catch (err) {
    return { success: false, error: err.message };
  }
};

// ── PAYMENT SUMMARY STATS ──
const getPaymentStats = async (req, res, next) => {
  try {
    const stats = await query(`
      SELECT
        SUM(amount) FILTER (WHERE payment_date::date = CURRENT_DATE)         AS collected_today,
        COUNT(*) FILTER (WHERE payment_date::date = CURRENT_DATE)            AS transactions_today,
        SUM(amount) FILTER (WHERE payment_date >= date_trunc('month',NOW())) AS collected_this_month,
        SUM(amount) FILTER (WHERE channel='mpesa')                           AS mpesa_total,
        SUM(amount) FILTER (WHERE channel='cash')                            AS cash_total,
        SUM(amount) FILTER (WHERE channel='bank')                            AS bank_total,
        COUNT(*) FILTER (WHERE status='failed')                              AS failed_today,
        COUNT(*) FILTER (WHERE status='pending')                             AS pending_count
      FROM payments
      WHERE payment_type='loan_repayment'
    `);
    res.json({ success: true, data: stats.rows[0] });
  } catch (err) { next(err); }
};

module.exports = {
  getPayments, recordPayment, initiateMpesaPayment,
  mpesaCallback, getPaymentStats,
};
