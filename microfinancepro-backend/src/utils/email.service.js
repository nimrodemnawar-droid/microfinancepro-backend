// ═══════════════════════════════════════════════════
// MicroFinancePro — Email Notification Service
// Uses Nodemailer with SendGrid or any SMTP provider
// ═══════════════════════════════════════════════════

const nodemailer = require('nodemailer');
require('dotenv').config();

// ── TRANSPORTER ──
const createTransporter = () => nodemailer.createTransport({
  host:   process.env.SMTP_HOST || 'smtp.sendgrid.net',
  port:   parseInt(process.env.SMTP_PORT) || 587,
  secure: false,
  auth: {
    user: process.env.SMTP_USER || 'apikey',
    pass: process.env.SMTP_PASS || '',
  },
});

const FROM = `"${process.env.EMAIL_FROM_NAME || 'MicroFinancePro'}" <${process.env.EMAIL_FROM || 'noreply@microfinancepro.co.ke'}>`;

// ── SEND SINGLE EMAIL ──
const sendEmail = async ({ to, subject, html, text }) => {
  try {
    const transporter = createTransporter();
    const info = await transporter.sendMail({ from: FROM, to, subject, html, text });
    console.log(`[EMAIL] Sent to ${to}: ${subject} (${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (err) {
    console.error(`[EMAIL] Failed to ${to}:`, err.message);
    return { success: false, error: err.message };
  }
};

// ── HTML WRAPPER ──
const wrapHTML = (title, body) => `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { font-family: 'DM Sans', Arial, sans-serif; background: #F5F6FA; margin: 0; padding: 0; color: #18191C; }
    .wrapper { max-width: 560px; margin: 32px auto; background: #fff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.08); }
    .header { background: linear-gradient(135deg, #185FA5, #0C3B6E); padding: 28px 32px; color: #fff; }
    .header h1 { font-size: 20px; margin: 0 0 4px; font-weight: 600; }
    .header p  { font-size: 12px; margin: 0; opacity: .7; }
    .body  { padding: 28px 32px; }
    .footer { background: #F5F6FA; padding: 18px 32px; font-size: 11px; color: #9CA3AF; text-align: center; }
    .btn { display: inline-block; padding: 10px 22px; background: #185FA5; color: #fff; border-radius: 8px; text-decoration: none; font-size: 13px; font-weight: 600; margin-top: 16px; }
    .kpi-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 16px 0; }
    .kpi { background: #F5F6FA; border-radius: 8px; padding: 12px; }
    .kpi-label { font-size: 11px; color: #6B7280; margin-bottom: 4px; }
    .kpi-value { font-size: 18px; font-weight: 700; color: #185FA5; }
    .divider { border: none; border-top: 0.5px solid #ECEEF4; margin: 20px 0; }
    .alert-box { background: #FAEEDA; border-left: 3px solid #BA7517; padding: 12px 16px; border-radius: 0 8px 8px 0; margin: 12px 0; font-size: 13px; color: #633806; }
    .success-box { background: #EAF3DE; border-left: 3px solid #1D9E75; padding: 12px 16px; border-radius: 0 8px 8px 0; margin: 12px 0; font-size: 13px; color: #27500A; }
    table.data { width: 100%; border-collapse: collapse; font-size: 12px; margin: 12px 0; }
    table.data th { background: #F5F6FA; padding: 8px 10px; text-align: left; color: #6B7280; font-weight: 500; }
    table.data td { padding: 8px 10px; border-bottom: 0.5px solid #ECEEF4; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      <h1>MicroFinancePro</h1>
      <p>Enterprise Microfinance Management System</p>
    </div>
    <div class="body">${body}</div>
    <div class="footer">
      © ${new Date().getFullYear()} MicroFinancePro Kenya Ltd. This email was generated automatically.<br>
      Do not reply to this email. For support, contact support@microfinancepro.co.ke
    </div>
  </div>
</body>
</html>`;

// ══════════════════════════════════════════════
// EMAIL TEMPLATES
// ══════════════════════════════════════════════

// 1. Welcome email for new staff
const sendWelcomeEmail = async ({ email, fullName, role, tempPassword }) => {
  const html = wrapHTML('Welcome to MicroFinancePro', `
    <h2 style="font-size:18px;margin-bottom:4px">Welcome, ${fullName}! 👋</h2>
    <p style="color:#6B7280;margin-bottom:20px">Your MicroFinancePro account has been created.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Your role</div><div class="kpi-value" style="font-size:14px">${role}</div></div>
      <div class="kpi"><div class="kpi-label">System</div><div class="kpi-value" style="font-size:14px">MicroFinancePro</div></div>
    </div>
    <hr class="divider">
    <p><strong>Your login credentials:</strong></p>
    <table class="data">
      <tr><th>Email</th><td>${email}</td></tr>
      <tr><th>Temporary password</th><td><code style="background:#F5F6FA;padding:2px 6px;border-radius:4px">${tempPassword}</code></td></tr>
    </table>
    <div class="alert-box">⚠️ You must change your password on first login. This temporary password expires in 24 hours.</div>
    <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}" class="btn">Login to MicroFinancePro →</a>
  `);
  return sendEmail({ to: email, subject: 'Welcome to MicroFinancePro — Your account is ready', html });
};

// 2. Loan approval notification
const sendLoanApprovalEmail = async ({ customerEmail, customerName, loanNumber, amount, monthlyInstalment, term, disbursementMethod }) => {
  const html = wrapHTML('Loan Approved', `
    <h2 style="font-size:18px;color:#1D9E75;margin-bottom:4px">✓ Your loan has been approved!</h2>
    <p style="color:#6B7280;margin-bottom:20px">Congratulations, ${customerName}. Your loan application has been approved.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Loan amount</div><div class="kpi-value">KES ${Number(amount).toLocaleString()}</div></div>
      <div class="kpi"><div class="kpi-label">Monthly instalment</div><div class="kpi-value">KES ${Number(monthlyInstalment).toLocaleString()}</div></div>
      <div class="kpi"><div class="kpi-label">Loan reference</div><div class="kpi-value" style="font-size:14px">${loanNumber}</div></div>
      <div class="kpi"><div class="kpi-label">Term</div><div class="kpi-value" style="font-size:14px">${term} months</div></div>
    </div>
    <div class="success-box">✅ Funds will be disbursed to your ${disbursementMethod === 'mpesa' ? 'M-Pesa' : 'bank account'} within 2 hours.</div>
    <p style="font-size:12px;color:#6B7280;margin-top:16px">Loan reference: <strong>${loanNumber}</strong>. Keep this for your records.</p>
  `);
  return sendEmail({ to: customerEmail, subject: `Loan Approved — KES ${Number(amount).toLocaleString()} | ${loanNumber}`, html });
};

// 3. Loan rejection notification
const sendLoanRejectionEmail = async ({ customerEmail, customerName, loanNumber, reason }) => {
  const html = wrapHTML('Loan Application Update', `
    <h2 style="font-size:18px;margin-bottom:4px">Loan application update</h2>
    <p style="color:#6B7280;margin-bottom:20px">Dear ${customerName}, we have reviewed your loan application.</p>
    <div class="alert-box">
      Unfortunately, your application <strong>${loanNumber}</strong> was not approved at this time.
      ${reason ? `<br><br>Reason: ${reason}` : ''}
    </div>
    <p>You may reapply after 30 days or visit your nearest branch for assistance.</p>
    <p style="font-size:12px;color:#6B7280;margin-top:16px">If you have questions, call us at 0800-MFP-HELP or visit any branch.</p>
  `);
  return sendEmail({ to: customerEmail, subject: `Loan Application Update — ${loanNumber}`, html });
};

// 4. Payment received confirmation
const sendPaymentConfirmationEmail = async ({ customerEmail, customerName, amount, channel, reference, balance, loanNumber }) => {
  const html = wrapHTML('Payment Received', `
    <h2 style="font-size:18px;color:#1D9E75;margin-bottom:4px">✓ Payment received</h2>
    <p style="color:#6B7280;margin-bottom:20px">Dear ${customerName}, we confirm receipt of your payment.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Amount paid</div><div class="kpi-value">KES ${Number(amount).toLocaleString()}</div></div>
      <div class="kpi"><div class="kpi-label">Outstanding balance</div><div class="kpi-value">KES ${Number(balance).toLocaleString()}</div></div>
      <div class="kpi"><div class="kpi-label">Payment method</div><div class="kpi-value" style="font-size:14px;text-transform:capitalize">${channel}</div></div>
      <div class="kpi"><div class="kpi-label">Reference</div><div class="kpi-value" style="font-size:13px">${reference}</div></div>
    </div>
    <div class="success-box">✅ Payment applied to loan <strong>${loanNumber}</strong>. Thank you!</div>
    ${balance <= 0 ? '<div class="success-box" style="margin-top:8px">🎉 Your loan is fully paid off! Congratulations.</div>' : ''}
  `);
  return sendEmail({ to: customerEmail, subject: `Payment Confirmed — KES ${Number(amount).toLocaleString()} | ${loanNumber}`, html });
};

// 5. Monthly statement
const sendMonthlyStatement = async ({ customerEmail, customerName, month, year, loans, savings, totalPaid }) => {
  const loanRows = loans.map(l =>
    `<tr><td>${l.loan_number}</td><td>KES ${Number(l.outstanding_balance).toLocaleString()}</td><td>${l.next_due_date}</td><td>${l.status}</td></tr>`
  ).join('');
  const savingsRows = savings.map(s =>
    `<tr><td>${s.account_number}</td><td>KES ${Number(s.balance).toLocaleString()}</td><td>${s.interest_rate}%</td></tr>`
  ).join('');

  const html = wrapHTML(`Statement — ${month} ${year}`, `
    <h2 style="font-size:18px;margin-bottom:4px">Monthly statement — ${month} ${year}</h2>
    <p style="color:#6B7280;margin-bottom:20px">Dear ${customerName}, here is your account summary.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Total paid this month</div><div class="kpi-value">KES ${Number(totalPaid).toLocaleString()}</div></div>
      <div class="kpi"><div class="kpi-label">Active loans</div><div class="kpi-value">${loans.length}</div></div>
    </div>
    ${loans.length ? `<hr class="divider"><p><strong>Loans</strong></p>
    <table class="data"><thead><tr><th>Loan #</th><th>Balance</th><th>Next Due</th><th>Status</th></tr></thead>
    <tbody>${loanRows}</tbody></table>` : ''}
    ${savings.length ? `<hr class="divider"><p><strong>Savings accounts</strong></p>
    <table class="data"><thead><tr><th>Account #</th><th>Balance</th><th>Rate</th></tr></thead>
    <tbody>${savingsRows}</tbody></table>` : ''}
    <p style="font-size:12px;color:#6B7280;margin-top:20px">For full statements, log in to the customer portal or visit any branch.</p>
  `);
  return sendEmail({ to: customerEmail, subject: `Your MicroFinancePro Statement — ${month} ${year}`, html });
};

// 6. Password reset email
const sendPasswordResetEmail = async ({ email, fullName, tempPassword }) => {
  const html = wrapHTML('Password Reset', `
    <h2 style="font-size:18px;margin-bottom:4px">Password reset</h2>
    <p style="color:#6B7280;margin-bottom:20px">Dear ${fullName}, your password has been reset by an administrator.</p>
    <table class="data">
      <tr><th>New temporary password</th><td><code style="background:#F5F6FA;padding:2px 6px;border-radius:4px;font-size:15px">${tempPassword}</code></td></tr>
    </table>
    <div class="alert-box">⚠️ You must change this password immediately upon login.</div>
    <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}" class="btn">Login now →</a>
  `);
  return sendEmail({ to: email, subject: 'MicroFinancePro — Password Reset', html });
};

// 7. Overdue loan alert to manager
const sendOverdueAlertEmail = async ({ managerEmail, managerName, branchName, overdueLoans, totalOverdue }) => {
  const rows = overdueLoans.slice(0, 10).map(l =>
    `<tr><td>${l.loan_number}</td><td>${l.customer_name}</td><td>KES ${Number(l.outstanding_balance).toLocaleString()}</td><td>${l.days_overdue} days</td></tr>`
  ).join('');
  const html = wrapHTML('Overdue Loans Alert', `
    <h2 style="font-size:18px;margin-bottom:4px">⚠️ Overdue loans alert — ${branchName}</h2>
    <p style="color:#6B7280;margin-bottom:20px">Dear ${managerName}, the following loans require your immediate attention.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Overdue loans</div><div class="kpi-value" style="color:#E24B4A">${overdueLoans.length}</div></div>
      <div class="kpi"><div class="kpi-label">Total overdue amount</div><div class="kpi-value" style="color:#E24B4A">KES ${Number(totalOverdue).toLocaleString()}</div></div>
    </div>
    <table class="data"><thead><tr><th>Loan #</th><th>Customer</th><th>Balance</th><th>Days Overdue</th></tr></thead>
    <tbody>${rows}</tbody></table>
    ${overdueLoans.length > 10 ? `<p style="font-size:11px;color:#6B7280">Showing 10 of ${overdueLoans.length} overdue loans. Log in for the full list.</p>` : ''}
    <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}" class="btn">View collections dashboard →</a>
  `);
  return sendEmail({ to: managerEmail, subject: `Overdue Loans Alert — ${overdueLoans.length} loans | ${branchName}`, html });
};

// 8. AML flag alert to compliance
const sendAMLAlertEmail = async ({ complianceEmail, flagType, customerName, amount, description }) => {
  const html = wrapHTML('AML Alert', `
    <h2 style="font-size:18px;color:#E24B4A;margin-bottom:4px">🚨 AML flag raised</h2>
    <p style="color:#6B7280;margin-bottom:20px">An AML flag has been automatically raised and requires immediate review.</p>
    <table class="data">
      <tr><th>Flag type</th><td>${flagType}</td></tr>
      <tr><th>Customer</th><td>${customerName}</td></tr>
      <tr><th>Amount involved</th><td>KES ${Number(amount||0).toLocaleString()}</td></tr>
      <tr><th>Description</th><td>${description}</td></tr>
      <tr><th>Raised at</th><td>${new Date().toLocaleString('en-KE')}</td></tr>
    </table>
    <div class="alert-box">This flag must be reviewed and resolved within 24 hours as per AML/CFT policy.</div>
    <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}" class="btn">Review AML flag →</a>
  `);
  return sendEmail({ to: complianceEmail, subject: `🚨 AML Alert — ${flagType} | ${customerName}`, html });
};

// 9. CBK regulatory reminder
const sendCBKReminderEmail = async ({ ceoEmail, ceoName, dueDate, daysLeft }) => {
  const html = wrapHTML('CBK Return Due', `
    <h2 style="font-size:18px;margin-bottom:4px">📋 CBK quarterly return due soon</h2>
    <p style="color:#6B7280;margin-bottom:20px">Dear ${ceoName}, your CBK quarterly regulatory return is due soon.</p>
    <div class="kpi-grid">
      <div class="kpi"><div class="kpi-label">Due date</div><div class="kpi-value" style="color:#BA7517">${dueDate}</div></div>
      <div class="kpi"><div class="kpi-label">Days remaining</div><div class="kpi-value" style="color:${daysLeft <= 7 ? '#E24B4A' : '#BA7517'}">${daysLeft} days</div></div>
    </div>
    ${daysLeft <= 7 ? '<div class="alert-box">⚠️ URGENT: Less than 7 days remaining. Submit immediately to avoid CBK penalties.</div>' : ''}
    <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}" class="btn">Generate CBK report →</a>
  `);
  return sendEmail({ to: ceoEmail, subject: `CBK Quarterly Return Due in ${daysLeft} Days`, html });
};

module.exports = {
  sendEmail,
  sendWelcomeEmail,
  sendLoanApprovalEmail,
  sendLoanRejectionEmail,
  sendPaymentConfirmationEmail,
  sendMonthlyStatement,
  sendPasswordResetEmail,
  sendOverdueAlertEmail,
  sendAMLAlertEmail,
  sendCBKReminderEmail,
};
