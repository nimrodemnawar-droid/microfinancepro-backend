const { query, transaction } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');
const { AppError } = require('../middleware/error.middleware');
const { generateCode } = require('../utils/helpers');

// ── LIST CUSTOMERS ──
const getCustomers = async (req, res, next) => {
  try {
    const { search, branch_id, segment, kyc_status, page = 1, limit = 50 } = req.query;
    const offset = (page - 1) * limit;
    const params = [];
    const conditions = [];

    if (req.branchFilter) {
      params.push(req.branchFilter);
      conditions.push(`c.branch_id = $${params.length}`);
    }
    if (branch_id)  { params.push(branch_id);  conditions.push(`c.branch_id = $${params.length}`); }
    if (segment)    { params.push(segment);     conditions.push(`c.segment = $${params.length}`); }
    if (kyc_status) { params.push(kyc_status);  conditions.push(`c.kyc_status = $${params.length}`); }
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(c.full_name ILIKE $${params.length} OR c.phone ILIKE $${params.length} OR c.national_id ILIKE $${params.length} OR c.customer_code ILIKE $${params.length})`);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    params.push(limit, offset);

    const sql = `
      SELECT c.id, c.customer_code, c.full_name, c.phone, c.email, c.national_id,
             c.county, c.segment, c.kyc_status, c.credit_score, c.risk_rating,
             c.is_active, c.created_at,
             b.name AS branch_name,
             (SELECT COUNT(*) FROM loans l WHERE l.customer_id=c.id AND l.status IN ('active','overdue')) AS active_loans,
             (SELECT COALESCE(SUM(sa.balance),0) FROM savings_accounts sa WHERE sa.customer_id=c.id AND sa.status='active') AS savings_balance
      FROM customers c
      LEFT JOIN branches b ON c.branch_id = b.id
      ${where}
      ORDER BY c.created_at DESC
      LIMIT $${params.length-1} OFFSET $${params.length}`;

    const countSql = `SELECT COUNT(*) FROM customers c ${where}`;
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

// ── GET SINGLE CUSTOMER ──
const getCustomer = async (req, res, next) => {
  try {
    const { id } = req.params;
    const [customer, loans, savings, docs, tickets] = await Promise.all([
      query(`
        SELECT c.*, b.name AS branch_name,
               s.full_name AS registered_by_name,
               v.full_name AS kyc_verified_by_name
        FROM customers c
          LEFT JOIN branches b ON c.branch_id=b.id
          LEFT JOIN staff s ON c.registered_by=s.id
          LEFT JOIN staff v ON c.kyc_verified_by=v.id
        WHERE c.id=$1`, [id]),
      query(`SELECT id, loan_number, status, principal_amount, outstanding_balance,
                    monthly_instalment, next_due_date, days_overdue, loan_type
             FROM loans WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 10`, [id]),
      query(`SELECT sa.*, sp.name AS product_name
             FROM savings_accounts sa LEFT JOIN savings_products sp ON sa.product_id=sp.id
             WHERE sa.customer_id=$1`, [id]),
      query('SELECT id, document_type, file_name, is_verified, created_at FROM documents WHERE customer_id=$1', [id]),
      query('SELECT id, ticket_number, category, subject, status, created_at FROM support_tickets WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 5', [id]),
    ]);

    if (!customer.rows[0]) throw new AppError('Customer not found.', 404);

    res.json({
      success: true,
      data: {
        ...customer.rows[0],
        loans: loans.rows,
        savingsAccounts: savings.rows,
        documents: docs.rows,
        tickets: tickets.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── CREATE CUSTOMER ──
const createCustomer = async (req, res, next) => {
  try {
    const {
      fullName, nationalId, passportNo, kraPin, dateOfBirth,
      gender, maritalStatus, phone, email, physicalAddress,
      county, town, occupation, employer, monthlyIncome,
      segment, branchId,
    } = req.body;

    if (!fullName || !phone) throw new AppError('Full name and phone are required.', 400);

    // Check duplicates
    if (nationalId) {
      const dup = await query('SELECT id FROM customers WHERE national_id=$1', [nationalId]);
      if (dup.rows.length) throw new AppError(`Customer with national ID ${nationalId} already exists.`, 409);
    }
    const dupPhone = await query('SELECT id FROM customers WHERE phone=$1', [phone]);
    if (dupPhone.rows.length) throw new AppError(`Customer with phone ${phone} already exists.`, 409);

    const customerCode = await generateCode('C', 'customers', 'customer_code');

    const result = await query(
      `INSERT INTO customers
         (customer_code, full_name, national_id, passport_no, kra_pin, date_of_birth,
          gender, marital_status, phone, email, physical_address, county, town,
          occupation, employer, monthly_income, segment, branch_id, registered_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING *`,
      [customerCode, fullName, nationalId||null, passportNo||null, kraPin||null,
       dateOfBirth||null, gender||null, maritalStatus||null, phone, email||null,
       physicalAddress||null, county||null, town||null, occupation||null,
       employer||null, monthlyIncome||null, segment||'borrower',
       branchId||req.user.branchId, req.user.id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'CREATE_CUSTOMER', module: 'customers', recordId: result.rows[0].id,
      description: `New customer registered: ${fullName} (${customerCode})`,
      ip: req.ip, branchId: req.user.branchId,
    });

    res.status(201).json({ success: true, message: 'Customer created.', data: result.rows[0] });
  } catch (err) { next(err); }
};

// ── UPDATE CUSTOMER ──
const updateCustomer = async (req, res, next) => {
  try {
    const { id } = req.params;
    const old = await query('SELECT * FROM customers WHERE id=$1', [id]);
    if (!old.rows[0]) throw new AppError('Customer not found.', 404);

    const {
      fullName, phone, email, physicalAddress, county, town,
      occupation, employer, monthlyIncome, segment, isActive,
    } = req.body;

    await query(
      `UPDATE customers SET
         full_name=COALESCE($1,full_name), phone=COALESCE($2,phone),
         email=COALESCE($3,email), physical_address=COALESCE($4,physical_address),
         county=COALESCE($5,county), town=COALESCE($6,town),
         occupation=COALESCE($7,occupation), employer=COALESCE($8,employer),
         monthly_income=COALESCE($9,monthly_income), segment=COALESCE($10,segment),
         is_active=COALESCE($11,is_active), updated_at=NOW()
       WHERE id=$12`,
      [fullName, phone, email, physicalAddress, county, town,
       occupation, employer, monthlyIncome, segment, isActive, id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'UPDATE_CUSTOMER', module: 'customers', recordId: id,
      description: `Customer ${old.rows[0].customer_code} updated`,
      oldValues: old.rows[0], newValues: req.body, ip: req.ip,
    });

    res.json({ success: true, message: 'Customer updated.' });
  } catch (err) { next(err); }
};

// ── VERIFY KYC ──
const verifyKYC = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body; // status: verified | rejected

    const customer = await query('SELECT * FROM customers WHERE id=$1', [id]);
    if (!customer.rows[0]) throw new AppError('Customer not found.', 404);

    await query(
      `UPDATE customers SET kyc_status=$1, kyc_verified_by=$2, kyc_verified_at=NOW(), updated_at=NOW() WHERE id=$3`,
      [status || 'verified', req.user.id, id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'KYC_VERIFY', module: 'compliance', recordId: id,
      description: `KYC ${status} for customer ${customer.rows[0].customer_code}`,
      ip: req.ip,
    });

    res.json({ success: true, message: `KYC status updated to: ${status}` });
  } catch (err) { next(err); }
};

// ── CUSTOMER STATISTICS ──
const getCustomerStats = async (req, res, next) => {
  try {
    const branchFilter = req.branchFilter ? `WHERE branch_id='${req.branchFilter}'` : '';
    const stats = await query(`
      SELECT
        COUNT(*)                                                    AS total_customers,
        COUNT(*) FILTER (WHERE kyc_status='pending')               AS kyc_pending,
        COUNT(*) FILTER (WHERE kyc_status='verified')              AS kyc_verified,
        COUNT(*) FILTER (WHERE segment='borrower')                 AS borrowers,
        COUNT(*) FILTER (WHERE segment='savings')                  AS savers,
        COUNT(*) FILTER (WHERE segment='both')                     AS both_products,
        COUNT(*) FILTER (WHERE created_at >= NOW()-INTERVAL '30 days') AS new_this_month,
        COUNT(*) FILTER (WHERE is_active=false)                    AS inactive
      FROM customers ${branchFilter}
    `);
    res.json({ success: true, data: stats.rows[0] });
  } catch (err) { next(err); }
};

module.exports = { getCustomers, getCustomer, createCustomer, updateCustomer, verifyKYC, getCustomerStats };
