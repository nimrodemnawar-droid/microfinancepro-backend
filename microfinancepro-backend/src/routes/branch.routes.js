// ── BRANCH ROUTES ──
const express = require('express');
const { authenticate, requireRole, denyReadOnly } = require('../middleware/auth.middleware');
const { query } = require('../config/database');
const { generateCode } = require('../utils/helpers');
const { logAudit } = require('../middleware/audit.middleware');

const branchRouter = express.Router();
branchRouter.use(authenticate);

branchRouter.get('/', async (req,res,next) => {
  try {
    const data = await query(`SELECT b.*, s.full_name AS manager_name,
      COUNT(DISTINCT st.id) AS staff_count,
      COUNT(DISTINCT l.id) FILTER (WHERE l.status IN ('active','overdue')) AS active_loans
    FROM branches b
      LEFT JOIN staff s ON b.manager_id=s.id
      LEFT JOIN staff st ON st.branch_id=b.id
      LEFT JOIN loans l ON l.branch_id=b.id
    WHERE b.is_active=true GROUP BY b.id, s.full_name ORDER BY b.name`);
    res.json({ success:true, data: data.rows });
  } catch(err){ next(err); }
});

branchRouter.post('/', denyReadOnly, requireRole('super_admin','ceo'), async (req,res,next) => {
  try {
    const { name, town, county, address, phone, email, managerId } = req.body;
    if (!name) return res.status(400).json({ success:false, message:'Branch name is required.' });
    const result = await query(
      `INSERT INTO branches (name,town,county,address,phone,email,manager_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [name,town||null,county||null,address||null,phone||null,email||null,managerId||null]
    );
    await logAudit({ userId:req.user.id, email:req.user.email, role:req.user.role, action:'CREATE_BRANCH', module:'branches', description:`Branch created: ${name}`, ip:req.ip });
    res.status(201).json({ success:true, message:'Branch created.', data: result.rows[0] });
  } catch(err){ next(err); }
});

branchRouter.put('/:id', denyReadOnly, requireRole('super_admin','ceo','branch_manager'), async (req,res,next) => {
  try {
    const { name, town, county, address, phone, managerId, isActive } = req.body;
    await query(`UPDATE branches SET name=COALESCE($1,name), town=COALESCE($2,town),
      county=COALESCE($3,county), address=COALESCE($4,address), phone=COALESCE($5,phone),
      manager_id=COALESCE($6,manager_id), is_active=COALESCE($7,is_active), updated_at=NOW()
      WHERE id=$8`, [name,town,county,address,phone,managerId,isActive,req.params.id]);
    res.json({ success:true, message:'Branch updated.' });
  } catch(err){ next(err); }
});

branchRouter.get('/:id/performance', async (req,res,next) => {
  try {
    const { id } = req.params;
    const [loans, payments, staff] = await Promise.all([
      query(`SELECT COUNT(*) FILTER (WHERE status='active') AS active, COUNT(*) FILTER (WHERE status='overdue') AS overdue,
        COALESCE(SUM(outstanding_balance),0) AS portfolio,
        ROUND(100.0*SUM(outstanding_balance) FILTER (WHERE days_overdue>30)/NULLIF(SUM(outstanding_balance),0),2) AS par30
        FROM loans WHERE branch_id=$1`, [id]),
      query(`SELECT COALESCE(SUM(p.amount),0) AS collected_month FROM payments p
        JOIN loans l ON p.loan_id=l.id WHERE l.branch_id=$1 AND p.payment_date>=date_trunc('month',NOW()) AND p.status='completed'`, [id]),
      query(`SELECT COUNT(*) AS count FROM staff WHERE branch_id=$1 AND is_active=true`, [id]),
    ]);
    res.json({ success:true, data:{ loans:loans.rows[0], payments:payments.rows[0], staff:staff.rows[0] }});
  } catch(err){ next(err); }
});

module.exports = branchRouter;
