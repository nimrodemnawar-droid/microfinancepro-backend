const express = require('express');
const router  = express.Router();
const { authenticate, requireRole, denyReadOnly } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');

router.use(authenticate);

// ── AUDIT LOG ──
router.get('/audit-log', requireRole('super_admin','ceo','auditor'), async (req, res, next) => {
  try {
    const { module, user_id, from_date, to_date, page=1, limit=50 } = req.query;
    const offset=(page-1)*limit; const params=[]; const conds=[];
    if (module)    { params.push(module);    conds.push(`a.module=$${params.length}`); }
    if (user_id)   { params.push(user_id);   conds.push(`a.user_id=$${params.length}`); }
    if (from_date) { params.push(from_date); conds.push(`a.created_at>=$${params.length}`); }
    if (to_date)   { params.push(to_date);   conds.push(`a.created_at<=$${params.length}::date+1`); }
    const where=conds.length?'WHERE '+conds.join(' AND '):'';
    params.push(limit,offset);
    const data = await query(`
      SELECT a.*, s.full_name AS user_name, b.name AS branch_name
      FROM audit_log a
        LEFT JOIN staff s ON a.user_id=s.id
        LEFT JOIN branches b ON a.branch_id=b.id
      ${where} ORDER BY a.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`, params);
    const count = await query(`SELECT COUNT(*) FROM audit_log a ${where}`, params.slice(0,-2));
    res.json({ success:true, data:data.rows, pagination:{ page:+page, limit:+limit, total:+count.rows[0].count } });
  } catch(err){ next(err); }
});

// ── AML FLAGS ──
router.get('/aml', requireRole('super_admin','ceo','auditor','compliance_officer'), async (req, res, next) => {
  try {
    const { status, page=1, limit=50 } = req.query;
    const params=[]; const conds=[];
    if (status) { params.push(status); conds.push(`f.status=$${params.length}`); }
    const where=conds.length?'WHERE '+conds.join(' AND '):'';
    params.push(limit,(page-1)*limit);
    const data = await query(`
      SELECT f.*, c.full_name AS customer_name, c.phone,
             s.full_name AS assigned_to_name
      FROM aml_flags f
        LEFT JOIN customers c ON f.customer_id=c.id
        LEFT JOIN staff s ON f.assigned_to=s.id
      ${where} ORDER BY f.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`, params);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

router.post('/aml', denyReadOnly, requireRole('super_admin','ceo','auditor'), async (req, res, next) => {
  try {
    const { customerId, flagType, description, amount, transactionId } = req.body;
    if (!customerId || !flagType) return res.status(400).json({ success:false, message:'customerId and flagType required.' });
    const result = await query(
      `INSERT INTO aml_flags (customer_id, flag_type, description, amount, transaction_id, raised_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [customerId, flagType, description||null, amount||null, transactionId||null, req.user.id]
    );
    await logAudit({ userId:req.user.id, email:req.user.email, role:req.user.role,
      action:'CREATE_AML_FLAG', module:'compliance', recordId:result.rows[0].id,
      description:`AML flag raised: ${flagType} for customer ${customerId}`, ip:req.ip });
    res.status(201).json({ success:true, data: result.rows[0] });
  } catch(err){ next(err); }
});

router.patch('/aml/:id', denyReadOnly, requireRole('super_admin','ceo','auditor'), async (req, res, next) => {
  try {
    const { status, investigationNotes, actionTaken } = req.body;
    await query(
      `UPDATE aml_flags SET status=COALESCE($1,status),
         investigation_notes=COALESCE($2,investigation_notes),
         action_taken=COALESCE($3,action_taken),
         resolved_by=CASE WHEN $1 IN ('cleared','reported') THEN $4 ELSE resolved_by END,
         resolved_at=CASE WHEN $1 IN ('cleared','reported') THEN NOW() ELSE resolved_at END,
         updated_at=NOW()
       WHERE id=$5`,
      [status, investigationNotes, actionTaken, req.user.id, req.params.id]
    );
    res.json({ success:true, message:'AML flag updated.' });
  } catch(err){ next(err); }
});

// ── KYC SUMMARY ──
router.get('/kyc-summary', async (req, res, next) => {
  try {
    const data = await query(`
      SELECT
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE kyc_status='pending')  AS pending,
        COUNT(*) FILTER (WHERE kyc_status='verified') AS verified,
        COUNT(*) FILTER (WHERE kyc_status='rejected') AS rejected,
        COUNT(*) FILTER (WHERE kyc_status='expired')  AS expired
      FROM customers WHERE is_active=true`);
    const recent = await query(`
      SELECT c.customer_code, c.full_name, c.phone, c.kyc_status, c.created_at
      FROM customers c WHERE c.kyc_status='pending' ORDER BY c.created_at DESC LIMIT 10`);
    res.json({ success:true, data:{ summary:data.rows[0], recentPending:recent.rows } });
  } catch(err){ next(err); }
});

// ── COMPLIANCE CHECKLIST ──
router.get('/checklist', async (req, res, next) => {
  try {
    const [kycPct, amlOpen, cbkDue] = await Promise.all([
      query(`SELECT ROUND(100.0*COUNT(*) FILTER (WHERE kyc_status='verified')/NULLIF(COUNT(*),0),1) AS pct FROM customers`),
      query(`SELECT COUNT(*) AS count FROM aml_flags WHERE status IN ('open','in_review')`),
      query(`SELECT 1`), // placeholder for CBK return due date logic
    ]);
    res.json({ success:true, data:{
      kycCompliancePct: +kycPct.rows[0].pct,
      openAmlFlags:     +amlOpen.rows[0].count,
      cbkReturnDue:     '2026-07-01',
      items:[
        { name:'CBK prudential guidelines',    status:'compliant' },
        { name:'KYC / CDD requirements',       status: +kycPct.rows[0].pct >= 99 ? 'compliant':'action_needed' },
        { name:'AML/CFT policy',               status: +amlOpen.rows[0].count === 0 ? 'compliant':'action_needed' },
        { name:'Quarterly CBK return',         status:'due_soon' },
        { name:'Kenya Data Protection Act',    status:'compliant' },
        { name:'FATF recommendations',         status:'compliant' },
      ]
    }});
  } catch(err){ next(err); }
});

module.exports = router;
