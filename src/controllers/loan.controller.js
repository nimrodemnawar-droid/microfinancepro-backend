const { query, transaction } = require('../config/database');
const { logAudit } = require('../middleware/audit.middleware');
const { AppError } = require('../middleware/error.middleware');
const { generateCode } = require('../utils/helpers');
const { calculateRepaymentSchedule } = require('../utils/loan.utils');
const { sendLoanApprovalEmail, sendLoanRejectionEmail } = require('../utils/email.service');

// ── LIST LOANS ──
const getLoans = async (req, res, next) => {
  try {
    const { status, branch_id, officer_id, overdue_only, page = 1, limit = 50, search } = req.query;
    const offset = (page - 1) * limit;
    const params = [];
    const conditions = [];

    // Branch scope for non-admin roles
    if (req.branchFilter) {
      params.push(req.branchFilter);
      conditions.push(`l.branch_id = $${params.length}`);
    }
    if (branch_id) { params.push(branch_id); conditions.push(`l.branch_id = $${params.length}`); }
    if (status)    { params.push(status);    conditions.push(`l.status = $${params.length}`); }
    if (officer_id){ params.push(officer_id); conditions.push(`l.loan_officer_id = $${params.length}`); }
    if (overdue_only === 'true') conditions.push(`l.days_overdue > 0`);
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(c.full_name ILIKE $${params.length} OR l.loan_number ILIKE $${params.length})`);
    }

    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';

    params.push(limit, offset);
    const sql = `
      SELECT l.id, l.loan_number, l.status, l.principal_amount, l.outstanding_balance,
             l.monthly_instalment, l.next_due_date, l.days_overdue, l.total_paid,
             l.interest_rate, l.term_months, l.loan_type, l.disbursement_date,
             c.full_name AS customer_name, c.phone AS customer_phone, c.credit_score,
             b.name AS branch_name, s.full_name AS officer_name
      FROM loans l
        JOIN customers c ON l.customer_id = c.id
        LEFT JOIN branches b ON l.branch_id = b.id
        LEFT JOIN staff s ON l.loan_officer_id = s.id
      ${where}
      ORDER BY l.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`;

    const countSql = `SELECT COUNT(*) FROM loans l JOIN customers c ON l.customer_id=c.id ${where}`;
    const [data, count] = await Promise.all([
      query(sql, params),
      query(countSql, params.slice(0, -2)),
    ]);

    res.json({
      success: true,
      data: data.rows,
      pagination: { page: +page, limit: +limit, total: +count.rows[0].count },
    });
  } catch (err) { next(err); }
};

// ── GET SINGLE LOAN ──
const getLoan = async (req, res, next) => {
  try {
    const { id } = req.params;
    const [loan, schedule, payments, guarantors, collateral] = await Promise.all([
      query(`SELECT l.*, c.full_name AS customer_name, c.phone, c.national_id, c.credit_score,
                    b.name AS branch_name, s.full_name AS officer_name, p.name AS product_name
             FROM loans l
               JOIN customers c ON l.customer_id=c.id
               LEFT JOIN branches b ON l.branch_id=b.id
               LEFT JOIN staff s ON l.loan_officer_id=s.id
               LEFT JOIN loan_products p ON l.product_id=p.id
             WHERE l.id=$1`, [id]),
      query('SELECT * FROM repayment_schedule WHERE loan_id=$1 ORDER BY instalment_number', [id]),
      query(`SELECT p.*, s.full_name AS received_by_name
             FROM payments p LEFT JOIN staff s ON p.received_by=s.id
             WHERE p.loan_id=$1 ORDER BY p.payment_date DESC LIMIT 20`, [id]),
      query('SELECT * FROM loan_guarantors WHERE loan_id=$1', [id]),
      query('SELECT * FROM loan_collateral WHERE loan_id=$1', [id]),
    ]);

    if (!loan.rows[0]) throw new AppError('Loan not found.', 404);

    res.json({
      success: true,
      data: {
        ...loan.rows[0],
        repaymentSchedule: schedule.rows,
        payments: payments.rows,
        guarantors: guarantors.rows,
        collateral: collateral.rows,
      },
    });
  } catch (err) { next(err); }
};

// ── CREATE LOAN APPLICATION ──
const createLoan = async (req, res, next) => {
  try {
    const {
      customerId, productId, principalAmount, termMonths,
      interestRate, loanType, loanPurpose, disbursementMethod,
      guarantors = [], collateral = [],
    } = req.body;

    if (!customerId || !principalAmount || !termMonths || !interestRate) {
      throw new AppError('customerId, principalAmount, termMonths, and interestRate are required.', 400);
    }

    const customer = await query('SELECT * FROM customers WHERE id=$1 AND is_active=true', [customerId]);
    if (!customer.rows[0]) throw new AppError('Customer not found or inactive.', 404);

    const loanNumber = await generateCode('L', 'loans', 'loan_number');
    const monthlyInstalment = calculateRepaymentSchedule(principalAmount, interestRate, termMonths).monthlyPayment;

    const result = await transaction(async (client) => {
      // Insert loan
      const loan = await client.query(
        `INSERT INTO loans (loan_number, customer_id, product_id, branch_id, loan_officer_id,
           principal_amount, outstanding_balance, interest_rate, interest_type, term_months,
           monthly_instalment, loan_type, loan_purpose, disbursement_method,
           credit_score_at_application, status)
         VALUES ($1,$2,$3,$4,$5,$6,$6,$7,'reducing',$8,$9,$10,$11,$12,$13,'pending')
         RETURNING *`,
        [loanNumber, customerId, productId || null,
         req.user.branchId, req.user.id,
         principalAmount, interestRate, termMonths,
         monthlyInstalment, loanType || 'personal', loanPurpose,
         disbursementMethod || 'mpesa', customer.rows[0].credit_score]
      );

      const loanId = loan.rows[0].id;

      // Insert guarantors
      for (const g of guarantors) {
        await client.query(
          `INSERT INTO loan_guarantors (loan_id, full_name, national_id, phone, relationship, guarantee_amount)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [loanId, g.fullName, g.nationalId, g.phone, g.relationship, g.guaranteeAmount || principalAmount]
        );
      }

      // Insert collateral
      for (const c of collateral) {
        await client.query(
          `INSERT INTO loan_collateral (loan_id, collateral_type, description, estimated_value)
           VALUES ($1,$2,$3,$4)`,
          [loanId, c.type, c.description, c.value]
        );
      }

      return loan.rows[0];
    });

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'CREATE_LOAN', module: 'loans', recordId: result.id, recordType: 'loan',
      description: `New loan application ${loanNumber} for customer ${customerId} — KES ${principalAmount}`,
      ip: req.ip, branchId: req.user.branchId,
    });

    res.status(201).json({ success: true, message: 'Loan application created.', data: result });
  } catch (err) { next(err); }
};

// ── APPROVE LOAN ──
const approveLoan = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { action, rejectionReason } = req.body; // action: 'approve' | 'reject'

    const loan = await query('SELECT * FROM loans WHERE id=$1', [id]);
    if (!loan.rows[0]) throw new AppError('Loan not found.', 404);
    if (!['pending','under_review'].includes(loan.rows[0].status)) {
      throw new AppError(`Loan cannot be approved in status: ${loan.rows[0].status}`, 400);
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    await query(
      `UPDATE loans SET status=$1, approved_by=$2, approval_date=CURRENT_DATE,
         rejection_reason=$3, updated_at=NOW() WHERE id=$4`,
      [newStatus, req.user.id, rejectionReason || null, id]
    );

    // Send email notification to customer
    const custResult = await query('SELECT email, full_name FROM customers WHERE id=$1', [loan.rows[0].customer_id]);
    const cust = custResult.rows[0];
    if (cust?.email) {
      if (action === 'approve') {
        sendLoanApprovalEmail({
          customerEmail: cust.email, customerName: cust.full_name,
          loanNumber: loan.rows[0].loan_number, amount: loan.rows[0].principal_amount,
          monthlyInstalment: loan.rows[0].monthly_instalment, term: loan.rows[0].term_months,
          disbursementMethod: loan.rows[0].disbursement_method,
        }).catch(console.error);
      } else {
        sendLoanRejectionEmail({
          customerEmail: cust.email, customerName: cust.full_name,
          loanNumber: loan.rows[0].loan_number, reason: rejectionReason,
        }).catch(console.error);
      }
    }

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: `LOAN_${action.toUpperCase()}`, module: 'loans', recordId: id,
      description: `Loan ${loan.rows[0].loan_number} ${action}d`,
      ip: req.ip,
    });

    res.json({ success: true, message: `Loan ${action}d successfully.` });
  } catch (err) { next(err); }
};

// ── DISBURSE LOAN ──
const disburseLoan = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { disbursementRef, disbursementDate } = req.body;

    const loanResult = await query('SELECT * FROM loans WHERE id=$1', [id]);
    const loan = loanResult.rows[0];
    if (!loan) throw new AppError('Loan not found.', 404);
    if (loan.status !== 'approved') throw new AppError('Loan must be approved before disbursement.', 400);

    const today = disbursementDate || new Date().toISOString().split('T')[0];
    const firstDue = new Date(today);
    firstDue.setMonth(firstDue.getMonth() + 1);
    const maturityDate = new Date(today);
    maturityDate.setMonth(maturityDate.getMonth() + loan.term_months);

    // Build repayment schedule
    const schedule = calculateRepaymentSchedule(
      loan.principal_amount, loan.interest_rate, loan.term_months, today
    );

    await transaction(async (client) => {
      // Update loan
      await client.query(
        `UPDATE loans SET status='active', disbursement_date=$1, disbursement_ref=$2,
           first_due_date=$3, next_due_date=$3, maturity_date=$4,
           disbursed_amount=$5, outstanding_balance=$5, updated_at=NOW()
         WHERE id=$6`,
        [today, disbursementRef, firstDue.toISOString().split('T')[0],
         maturityDate.toISOString().split('T')[0], loan.principal_amount, id]
      );

      // Insert repayment schedule
      for (const row of schedule.rows) {
        await client.query(
          `INSERT INTO repayment_schedule
             (loan_id, instalment_number, due_date, principal_due, interest_due, total_due, balance_after)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [id, row.instalment, row.dueDate, row.principal, row.interest, row.total, row.balanceAfter]
        );
      }

      // Record disbursement transaction
      const ref = `DISB-${Date.now()}`;
      await client.query(
        `INSERT INTO payments (reference_number, payment_type, channel, channel_reference, customer_id, loan_id,
           amount, status, received_by, notes)
         VALUES ($1,'loan_disbursement',$2,$3,$4,$5,$6,'completed',$7,'Loan disbursement')`,
        [ref, loan.disbursement_method || 'mpesa', disbursementRef, loan.customer_id, id,
         loan.principal_amount, req.user.id]
      );
    });

    res.json({ success: true, message: 'Loan disbursed and repayment schedule generated.' });
  } catch (err) { next(err); }
};

// ── UPDATE LOAN ──
const updateLoan = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, notes, nextDueDate } = req.body;

    const old = await query('SELECT * FROM loans WHERE id=$1', [id]);
    if (!old.rows[0]) throw new AppError('Loan not found.', 404);

    await query(
      `UPDATE loans SET status=COALESCE($1,status), notes=COALESCE($2,notes),
         next_due_date=COALESCE($3,next_due_date), updated_at=NOW() WHERE id=$4`,
      [status, notes, nextDueDate, id]
    );

    await logAudit({
      userId: req.user.id, email: req.user.email, role: req.user.role,
      action: 'UPDATE_LOAN', module: 'loans', recordId: id,
      description: `Loan ${old.rows[0].loan_number} updated`,
      oldValues: old.rows[0], newValues: req.body, ip: req.ip,
    });

    res.json({ success: true, message: 'Loan updated.' });
  } catch (err) { next(err); }
};

// ── LOAN STATISTICS ──
const getLoanStats = async (req, res, next) => {
  try {
    const branchFilter = req.branchFilter ? `AND branch_id='${req.branchFilter}'` : '';
    const stats = await query(`
      SELECT
        COUNT(*) FILTER (WHERE status='active')                        AS active_loans,
        COUNT(*) FILTER (WHERE status='overdue')                       AS overdue_loans,
        COUNT(*) FILTER (WHERE status='pending')                       AS pending_loans,
        SUM(outstanding_balance) FILTER (WHERE status IN ('active','overdue')) AS total_portfolio,
        SUM(outstanding_balance) FILTER (WHERE days_overdue>30)        AS par_30_amount,
        SUM(total_paid)                                                AS total_collected,
        AVG(interest_rate)                                             AS avg_interest_rate,
        COUNT(*) FILTER (WHERE disbursement_date >= CURRENT_DATE - INTERVAL '30 days') AS disbursed_last_30
      FROM loans WHERE 1=1 ${branchFilter}
    `);

    res.json({ success: true, data: stats.rows[0] });
  } catch (err) { next(err); }
};

module.exports = { getLoans, getLoan, createLoan, approveLoan, disburseLoan, updateLoan, getLoanStats };
