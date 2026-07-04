const express = require('express');
const router  = express.Router();
const { authenticate, requirePermission, denyReadOnly, branchScope } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');

router.use(authenticate, branchScope);

// ── SEND SINGLE SMS ──
router.post('/send', denyReadOnly, requirePermission('sms:send'), async (req, res, next) => {
  try {
    const { phone, message, customerId, templateName } = req.body;
    if (!phone || !message) return res.status(400).json({ success:false, message:'Phone and message are required.' });

    const result = await sendSMS(phone, message);

    await query(
      `INSERT INTO sms_logs (customer_id, phone_number, message, template_name, status, provider_ref, sent_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [customerId||null, phone, message, templateName||null,
       result.success?'sent':'failed', result.ref||null, req.user.id]
    );

    res.json({ success: result.success, message: result.success ? 'SMS sent.' : 'SMS failed to send.', data: result });
  } catch(err){ next(err); }
});

// ── SEND BULK SMS ──
router.post('/bulk', denyReadOnly, requirePermission('sms:send'), async (req, res, next) => {
  try {
    const { recipients, message, templateName } = req.body;
    // recipients: [{ phone, customerId }]
    if (!recipients?.length || !message) {
      return res.status(400).json({ success:false, message:'recipients[] and message are required.' });
    }
    if (recipients.length > 5000) {
      return res.status(400).json({ success:false, message:'Max 5,000 recipients per campaign.' });
    }

    let sent = 0, failed = 0;
    for (const r of recipients) {
      const result = await sendSMS(r.phone, message);
      await query(
        `INSERT INTO sms_logs (customer_id, phone_number, message, template_name, status, provider_ref, sent_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [r.customerId||null, r.phone, message, templateName||null,
         result.success?'sent':'failed', result.ref||null, req.user.id]
      );
      result.success ? sent++ : failed++;
    }

    await logAudit({ userId:req.user.id, email:req.user.email, role:req.user.role,
      action:'BULK_SMS', module:'sms', description:`Bulk SMS: ${sent} sent, ${failed} failed`, ip:req.ip });

    res.json({ success:true, message:`Bulk SMS complete: ${sent} sent, ${failed} failed.`, data:{ sent, failed } });
  } catch(err){ next(err); }
});

// ── SEND REMINDER TO ALL OVERDUE / DUE TODAY ──
router.post('/reminders', denyReadOnly, requirePermission('sms:send'), async (req, res, next) => {
  try {
    const { type, message } = req.body; // type: 'overdue' | 'due_today' | 'due_week'
    const branchId = req.branchFilter;
    const branchCond = branchId ? `AND l.branch_id='${branchId}'` : '';

    let loanFilter = '';
    if (type === 'overdue')    loanFilter = `l.status='overdue'`;
    else if (type === 'due_today') loanFilter = `l.next_due_date=CURRENT_DATE AND l.status='active'`;
    else if (type === 'due_week')  loanFilter = `l.next_due_date BETWEEN CURRENT_DATE AND CURRENT_DATE+7 AND l.status='active'`;
    else return res.status(400).json({ success:false, message:"type must be 'overdue', 'due_today', or 'due_week'" });

    const loans = await query(`
      SELECT c.phone, c.full_name, c.id AS customer_id,
             l.loan_number, l.outstanding_balance, l.monthly_instalment, l.next_due_date
      FROM loans l JOIN customers c ON l.customer_id=c.id
      WHERE ${loanFilter} ${branchCond} AND c.phone IS NOT NULL`, []);

    if (!loans.rows.length) return res.json({ success:true, message:'No matching loans found.', data:{ sent:0 } });

    let sent = 0;
    const templateMsg = message || `Dear {name}, your loan instalment of KES {amount} is due on {date}. Pay via M-Pesa Paybill 247247, acc {loanno}. - MicroFinancePro`;

    for (const loan of loans.rows) {
      const personalised = templateMsg
        .replace('{name}', loan.full_name)
        .replace('{amount}', Number(loan.monthly_instalment).toLocaleString())
        .replace('{date}', loan.next_due_date)
        .replace('{loanno}', loan.loan_number)
        .replace('{balance}', Number(loan.outstanding_balance).toLocaleString());

      const result = await sendSMS(loan.phone, personalised);
      await query(
        `INSERT INTO sms_logs (customer_id, phone_number, message, template_name, status, sent_by)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [loan.customer_id, loan.phone, personalised, `reminder_${type}`, result.success?'sent':'failed', req.user.id]
      );
      if (result.success) sent++;
    }

    res.json({ success:true, message:`${sent} of ${loans.rows.length} reminders sent.`, data:{ total: loans.rows.length, sent } });
  } catch(err){ next(err); }
});

// ── SMS LOGS ──
router.get('/logs', requirePermission('sms:send'), async (req, res, next) => {
  try {
    const { page=1, limit=50, status, customer_id } = req.query;
    const offset=(page-1)*limit;
    const params=[]; const conds=[];
    if (status)      { params.push(status);      conds.push(`sl.status=$${params.length}`); }
    if (customer_id) { params.push(customer_id); conds.push(`sl.customer_id=$${params.length}`); }
    const where = conds.length?'WHERE '+conds.join(' AND '):'';
    params.push(limit,offset);
    const data = await query(`
      SELECT sl.*, c.full_name AS customer_name, s.full_name AS sent_by_name
      FROM sms_logs sl
        LEFT JOIN customers c ON sl.customer_id=c.id
        LEFT JOIN staff s ON sl.sent_by=s.id
      ${where} ORDER BY sl.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`, params);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

// ── SMS STATS ──
router.get('/stats', requirePermission('sms:send'), async (req, res, next) => {
  try {
    const stats = await query(`SELECT
      COUNT(*) AS total_sent,
      COUNT(*) FILTER (WHERE status='delivered') AS delivered,
      COUNT(*) FILTER (WHERE status='failed') AS failed,
      COUNT(*) FILTER (WHERE created_at::date=CURRENT_DATE) AS sent_today,
      COALESCE(SUM(cost),0) AS total_cost
    FROM sms_logs`);
    res.json({ success:true, data: stats.rows[0] });
  } catch(err){ next(err); }
});

// ── HELPER: Africa's Talking SMS sender ──
const sendSMS = async (phone, message) => {
  try {
    // Format phone for Kenya
    const formatted = phone.replace(/^0/, '+254').replace(/^\+?254/, '+254');
    const AT = require('africastalking')({ apiKey: process.env.AT_API_KEY, username: process.env.AT_USERNAME });
    const result = await AT.SMS.send({ to: [formatted], message, from: process.env.AT_SENDER_ID });
    const rec = result.SMSMessageData?.Recipients?.[0];
    return { success: rec?.status === 'Success', ref: rec?.messageId, cost: rec?.cost };
  } catch (err) {
    // Fallback — log and continue (don't crash the app)
    console.error('SMS send error:', err.message);
    return { success: false, error: err.message };
  }
};

module.exports = router;
