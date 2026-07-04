const bcrypt = require('bcryptjs');
const { query } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');
const { AppError } = require('../middleware/error.middleware');
const { generateCode } = require('../utils/helpers');
const { sendWelcomeEmail, sendPasswordResetEmail } = require('../utils/email.service');

// ── LIST STAFF ──
const getStaff = async (req, res, next) => {
  try {
    const { branch_id, role, is_active, search, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    const params = [];
    const conds  = [];

    if (req.branchFilter) {
      params.push(req.branchFilter);
      conds.push(`s.branch_id=$${params.length}`);
    }
    if (branch_id) { params.push(branch_id); conds.push(`s.branch_id=$${params.length}`); }
    if (role)      { params.push(role);      conds.push(`s.role=$${params.length}`); }
    if (is_active !== undefined) { params.push(is_active==='true'); conds.push(`s.is_active=$${params.length}`); }
    if (search) {
      params.push(`%${search}%`);
      conds.push(`(s.full_name ILIKE $${params.length} OR s.email ILIKE $${params.length})`);
    }

    const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
    params.push(limit, offset);

    const sql = `
      SELECT s.id, s.staff_code, s.full_name, s.email, s.phone, s.role,
             s.is_active, s.last_login, s.created_at, s.joined_date,
             b.name AS branch_name
      FROM staff s
      LEFT JOIN branches b ON s.branch_id=b.id
      ${where}
      ORDER BY s.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`;

    const countSql = `SELECT COUNT(*) FROM staff s ${where}`;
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

// ── GET SINGLE STAFF ──
const getStaffMember = async (req, res, next) => {
  try {
    const { id } = req.params;
    const result = await query(
      `SELECT s.*, b.name AS branch_name
       FROM staff s LEFT JOIN branches b ON s.branch_id=b.id
       WHERE s.id=$1`,
      [id]
    );
    if (!result.rows[0]) throw new AppError('Staff member not found.', 404);

    // Don't return sensitive fields
    const staff = result.rows[0];
    delete staff.password_hash;
    delete staff.refresh_token;

    res.json({ success: true, data: staff });
  } catch (err) { next(err); }
};

// ── CREATE STAFF ──
const createStaff = async (req, res, next) => {
  try {
    const { fullName, email, phone, role, branchId, nationalId, dateOfBirth, gender } = req.body;
    if (!fullName || !email || !role) throw new AppError('Full name, email, and role are required.', 400);

    const dup = await query('SELECT id FROM staff WHERE LOWER(email)=LOWER($1)', [email]);
    if (dup.rows.length) throw new AppError(`A staff member with email ${email} already exists.`, 409);

    const staffCode    = await generateCode('ST', 'staff', 'staff_code');
    const defaultPwd   = 'MFP@2026';
    const passwordHash = await bcrypt.hash(defaultPwd, parseInt(process.env.BCRYPT_ROUNDS) || 12);

    const result = await query(
      `INSERT INTO staff
         (staff_code, full_name, email, phone, role, branch_id, national_id,
          date_of_birth, gender, password_hash, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)
       RETURNING id, staff_code, full_name, email, phone, role, branch_id, created_at`,
      [staffCode, fullName, email.toLowerCase(), phone||null, role,
       branchId||null, nationalId||null, dateOfBirth||null, gender||null, passwordHash]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'CREATE_STAFF', module: 'staff', recordId: result.rows[0].id,
      description: `New staff added: ${fullName} (${role}) — ${staffCode}`,
      ip: req.ip,
    });

    // Send welcome email
    sendWelcomeEmail({ email, fullName, role, tempPassword: defaultPwd }).catch(console.error);

    res.status(201).json({
      success: true,
      message: `Staff member created. Temporary password: ${defaultPwd}`,
      data: result.rows[0],
    });
  } catch (err) { next(err); }
};

// ── UPDATE STAFF ──
const updateStaff = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { fullName, phone, role, branchId, isActive } = req.body;

    const old = await query('SELECT * FROM staff WHERE id=$1', [id]);
    if (!old.rows[0]) throw new AppError('Staff member not found.', 404);

    // Prevent demoting last super_admin
    if (old.rows[0].role === 'super_admin' && role && role !== 'super_admin') {
      const admins = await query(`SELECT COUNT(*) FROM staff WHERE role='super_admin' AND is_active=true`);
      if (+admins.rows[0].count <= 1) {
        throw new AppError('Cannot change role of the last Super Admin.', 400);
      }
    }

    await query(
      `UPDATE staff SET
         full_name=COALESCE($1,full_name), phone=COALESCE($2,phone),
         role=COALESCE($3,role), branch_id=COALESCE($4,branch_id),
         is_active=COALESCE($5,is_active), updated_at=NOW()
       WHERE id=$6`,
      [fullName, phone, role, branchId, isActive, id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'UPDATE_STAFF', module: 'staff', recordId: id,
      description: `Staff ${old.rows[0].staff_code} updated (role: ${old.rows[0].role} → ${role||old.rows[0].role})`,
      oldValues: { role: old.rows[0].role, isActive: old.rows[0].is_active },
      newValues: { role, isActive }, ip: req.ip,
    });

    res.json({ success: true, message: 'Staff member updated.' });
  } catch (err) { next(err); }
};

// ── DEACTIVATE STAFF ──
const deactivateStaff = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id === req.user.id) throw new AppError('You cannot deactivate your own account.', 400);

    const old = await query('SELECT * FROM staff WHERE id=$1', [id]);
    if (!old.rows[0]) throw new AppError('Staff member not found.', 404);

    await query(
      `UPDATE staff SET is_active=false, refresh_token=NULL, updated_at=NOW() WHERE id=$1`, [id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'DEACTIVATE_STAFF', module: 'staff', recordId: id,
      description: `Staff ${old.rows[0].staff_code} (${old.rows[0].full_name}) deactivated`,
      ip: req.ip,
    });

    res.json({ success: true, message: 'Staff member deactivated.' });
  } catch (err) { next(err); }
};

// ── RESET STAFF PASSWORD ──
const resetStaffPassword = async (req, res, next) => {
  try {
    const { id } = req.params;
    const staff = await query('SELECT * FROM staff WHERE id=$1', [id]);
    if (!staff.rows[0]) throw new AppError('Staff member not found.', 404);

    const newPwd  = 'MFP@Reset' + Math.floor(1000+Math.random()*9000);
    const hash    = await bcrypt.hash(newPwd, parseInt(process.env.BCRYPT_ROUNDS)||12);

    await query(
      'UPDATE staff SET password_hash=$1, must_change_password=true, updated_at=NOW() WHERE id=$2',
      [hash, id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'RESET_PASSWORD', module: 'staff', recordId: id,
      description: `Password reset for ${staff.rows[0].full_name}`, ip: req.ip,
    });

    // Send password reset email
    sendPasswordResetEmail({ email: staff.rows[0].email, fullName: staff.rows[0].full_name, tempPassword: newPwd }).catch(console.error);

    res.json({
      success: true,
      message: 'Password reset. Staff must change password on next login.',
      data: { temporaryPassword: newPwd },
    });
  } catch (err) { next(err); }
};

// ── STAFF STATS ──
const getStaffStats = async (req, res, next) => {
  try {
    const stats = await query(`
      SELECT
        COUNT(*) AS total_staff,
        COUNT(*) FILTER (WHERE is_active=true) AS active_staff,
        COUNT(*) FILTER (WHERE last_login >= NOW()-INTERVAL '1 day') AS online_today,
        COUNT(DISTINCT role) AS roles_count
      FROM staff
    `);

    const byRole = await query(`
      SELECT role, COUNT(*) AS count FROM staff WHERE is_active=true GROUP BY role ORDER BY count DESC
    `);

    res.json({ success: true, data: { ...stats.rows[0], byRole: byRole.rows } });
  } catch (err) { next(err); }
};

module.exports = { getStaff, getStaffMember, createStaff, updateStaff, deactivateStaff, resetStaffPassword, getStaffStats };
