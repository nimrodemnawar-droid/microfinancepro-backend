const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { query, transaction } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');
const { sendWelcomeEmail, sendPasswordResetEmail } = require('../utils/email.service');
const { AppError } = require('../middleware/error.middleware');

// ── GENERATE TOKENS ──
const generateTokens = (user) => {
  const payload = { id: user.id, email: user.email, role: user.role };
  const accessToken = jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
  });
  const refreshToken = jwt.sign(payload, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  });
  return { accessToken, refreshToken };
};

// ── LOGIN ──
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) throw new AppError('Email and password are required.', 400);

    // Get staff member
    const result = await query(
      `SELECT s.*, b.name AS branch_name
       FROM staff s
       LEFT JOIN branches b ON s.branch_id = b.id
       WHERE LOWER(s.email) = LOWER($1)`,
      [email]
    );

    const staff = result.rows[0];

    // Check account locked
    if (staff?.locked_until && new Date(staff.locked_until) > new Date()) {
      const mins = Math.ceil((new Date(staff.locked_until) - new Date()) / 60000);
      throw new AppError(`Account locked. Try again in ${mins} minute(s).`, 423);
    }

    // Check credentials
    const validPassword = staff && await bcrypt.compare(password, staff.password_hash);

    if (!staff || !validPassword) {
      // Increment login attempts
      if (staff) {
        const attempts = (staff.login_attempts || 0) + 1;
        const maxAttempts = parseInt(process.env.MAX_LOGIN_ATTEMPTS) || 5;
        const lockUntil = attempts >= maxAttempts
          ? new Date(Date.now() + (parseInt(process.env.LOCKOUT_DURATION_MINS) || 30) * 60000)
          : null;

        await query(
          'UPDATE staff SET login_attempts = $1, locked_until = $2 WHERE id = $3',
          [attempts, lockUntil, staff.id]
        );
      }
      throw new AppError('Invalid email or password.', 401);
    }

    if (!staff.is_active) throw new AppError('Your account has been deactivated.', 403);

    // Generate tokens
    const { accessToken, refreshToken } = generateTokens(staff);

    // Update last login and reset attempts
    await query(
      'UPDATE staff SET last_login=$1, login_attempts=0, locked_until=NULL, refresh_token=$2 WHERE id=$3',
      [new Date(), refreshToken, staff.id]
    );

    // Audit log
    await logAudit({
      userId: staff.id, email: staff.email, role: staff.role,
      action: 'LOGIN', module: 'auth',
      description: `Staff login: ${staff.full_name}`,
      ip: req.ip, branchId: staff.branch_id,
    });

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        accessToken,
        refreshToken,
        user: {
          id:             staff.id,
          name:           staff.full_name,
          email:          staff.email,
          role:           staff.role,
          branchId:       staff.branch_id,
          branchName:     staff.branch_name,
          mustChangePwd:  staff.must_change_password,
        },
      },
    });
  } catch (err) { next(err); }
};

// ── REFRESH TOKEN ──
const refreshToken = async (req, res, next) => {
  try {
    const { refreshToken: token } = req.body;
    if (!token) throw new AppError('Refresh token required.', 400);

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
    } catch {
      throw new AppError('Invalid or expired refresh token.', 401);
    }

    const result = await query(
      'SELECT id, full_name, email, role, branch_id, is_active, refresh_token FROM staff WHERE id=$1',
      [decoded.id]
    );
    const staff = result.rows[0];
    if (!staff || staff.refresh_token !== token) throw new AppError('Refresh token invalid.', 401);
    if (!staff.is_active) throw new AppError('Account deactivated.', 403);

    const { accessToken, refreshToken: newRefresh } = generateTokens(staff);
    await query('UPDATE staff SET refresh_token=$1 WHERE id=$2', [newRefresh, staff.id]);

    res.json({ success: true, data: { accessToken, refreshToken: newRefresh } });
  } catch (err) { next(err); }
};

// ── LOGOUT ──
const logout = async (req, res, next) => {
  try {
    await query('UPDATE staff SET refresh_token=NULL WHERE id=$1', [req.user.id]);
    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'LOGOUT', module: 'auth',
      description: `Staff logout: ${req.user.name}`, ip: req.ip,
    });
    res.json({ success: true, message: 'Logged out successfully.' });
  } catch (err) { next(err); }
};

// ── CHANGE PASSWORD ──
const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) throw new AppError('Both current and new passwords are required.', 400);
    if (newPassword.length < 8) throw new AppError('New password must be at least 8 characters.', 400);

    const result = await query('SELECT password_hash FROM staff WHERE id=$1', [req.user.id]);
    const staff  = result.rows[0];

    const valid = await bcrypt.compare(currentPassword, staff.password_hash);
    if (!valid) throw new AppError('Current password is incorrect.', 400);

    const hash = await bcrypt.hash(newPassword, parseInt(process.env.BCRYPT_ROUNDS) || 12);
    await query(
      'UPDATE staff SET password_hash=$1, must_change_password=false, updated_at=NOW() WHERE id=$2',
      [hash, req.user.id]
    );

    res.json({ success: true, message: 'Password changed successfully.' });
  } catch (err) { next(err); }
};

// ── GET PROFILE ──
const getProfile = async (req, res, next) => {
  try {
    const result = await query(
      `SELECT s.id, s.staff_code, s.full_name, s.email, s.phone, s.role,
              s.branch_id, b.name AS branch_name, s.last_login, s.created_at
       FROM staff s LEFT JOIN branches b ON s.branch_id = b.id
       WHERE s.id=$1`,
      [req.user.id]
    );
    res.json({ success: true, data: result.rows[0] });
  } catch (err) { next(err); }
};

// ── UPDATE PROFILE ──
const updateProfile = async (req, res, next) => {
  try {
    const { fullName, phone } = req.body;
    await query(
      'UPDATE staff SET full_name=$1, phone=$2, updated_at=NOW() WHERE id=$3',
      [fullName, phone, req.user.id]
    );
    res.json({ success: true, message: 'Profile updated.' });
  } catch (err) { next(err); }
};

module.exports = { login, refreshToken, logout, changePassword, getProfile, updateProfile };
