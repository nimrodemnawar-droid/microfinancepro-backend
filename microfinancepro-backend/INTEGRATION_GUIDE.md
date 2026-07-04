# MicroFinancePro — Full Stack Integration Guide

This guide explains how to connect the **MicroFinancePro frontend** (HTML) to the **backend API** (Node.js + PostgreSQL).

---

## Architecture Overview

```
┌─────────────────────────────────────────┐
│         MicroFinancePro.html            │
│  (Frontend — runs in any browser)       │
│                                         │
│  window.MFP.Auth.login(email, pass)     │
│  window.MFP.Loans.list()                │
│  window.MFP.Customers.create(data)      │
│  window.MFP.Payments.record(data)       │
│  ...all 14 services                     │
└──────────────┬──────────────────────────┘
               │ HTTPS / fetch API
               ▼
┌─────────────────────────────────────────┐
│   MicroFinancePro Backend               │
│   Node.js + Express — port 5000         │
│                                         │
│   POST  /api/auth/login                 │
│   GET   /api/dashboard                  │
│   GET   /api/loans                      │
│   POST  /api/payments                   │
│   ...35 route files                     │
└──────────────┬──────────────────────────┘
               │ pg connection pool
               ▼
┌─────────────────────────────────────────┐
│   PostgreSQL 14+                        │
│   18 tables · migrations · seeds        │
└─────────────────────────────────────────┘
```

---

## Step 1 — Start the Backend

```bash
cd microfinancepro-backend
npm install
cp .env.example .env       # fill in DB credentials
psql -U postgres -c "CREATE DATABASE microfinancepro;"
npm run migrate            # create 18 tables
npm run seed               # load demo data
npm run dev                # starts on port 5000
```

Test it:
```
GET http://localhost:5000/health
→ { "status": "ok", "service": "MicroFinancePro API" }
```

---

## Step 2 — Configure the Frontend

Open `MicroFinancePro.html` in a text editor and find this line near the top of the last `<script>` block:

```javascript
window.MFP_API_URL = 'http://localhost:5000/api';
```

Change it to your backend URL if deploying:
```javascript
window.MFP_API_URL = 'https://your-backend.onrender.com/api';
```

---

## Step 3 — Open the Frontend

Just open `MicroFinancePro.html` in any browser. No build step needed.

```
double-click MicroFinancePro.html
```

Or serve it locally:
```bash
npx serve .
# or
python3 -m http.server 3000
```

---

## How It Works

### Login Flow

```
User enters credentials → doLogin() called
  → window.MFP.Auth.login(email, password)
    → POST /api/auth/login
      → Returns { accessToken, refreshToken, user }
        → Tokens stored in localStorage
        → Role-specific sidebar + dashboard rendered
```

If the backend is **offline**, the app automatically falls back to **demo mode** with local mock data. A toast notification informs the user.

### Auto Token Refresh

When an API call returns `401 TOKEN_EXPIRED`, the client automatically:
1. Calls `POST /api/auth/refresh` with the stored refresh token
2. Updates `localStorage` with the new access token
3. Retries the original failed request

No user action required.

### Session Persistence

If a valid token exists in `localStorage`, the user is automatically signed back in when they reopen the browser tab — no need to log in again.

---

## All Available API Services

Once logged in, all services are available via `window.MFP.*`:

```javascript
// Auth
window.MFP.Auth.login(email, password)
window.MFP.Auth.logout()
window.MFP.Auth.changePassword(current, newPwd)
window.MFP.Auth.getProfile()

// Dashboard (role-specific)
window.MFP.Dashboard.get()

// Customers
window.MFP.Customers.list({ search: 'Grace', page: 1, limit: 20 })
window.MFP.Customers.get('customer-uuid')
window.MFP.Customers.create({ fullName, phone, nationalId, branchId, ... })
window.MFP.Customers.update('uuid', { phone: '0712-000-000' })
window.MFP.Customers.verifyKYC('uuid', 'verified')
window.MFP.Customers.stats()

// Loans
window.MFP.Loans.list({ status: 'overdue', branch_id: 'uuid' })
window.MFP.Loans.get('loan-uuid')
window.MFP.Loans.create({ customerId, principalAmount, termMonths, interestRate, ... })
window.MFP.Loans.approve('uuid', 'approve')
window.MFP.Loans.approve('uuid', 'reject', 'Insufficient credit score')
window.MFP.Loans.disburse('uuid', { disbursementRef: 'MPE001' })
window.MFP.Loans.stats()

// Payments
window.MFP.Payments.record({ loanId, amount, channel: 'mpesa', channelReference: 'MPE8821KL' })
window.MFP.Payments.mpesaPush({ phone: '0712345678', amount: 18500, loanId: 'uuid' })
window.MFP.Payments.stats()

// Savings
window.MFP.Savings.list()
window.MFP.Savings.create({ customerId, interestRate: 5, openingBalance: 1000 })
window.MFP.Savings.deposit('account-uuid', { amount: 5000, channel: 'mpesa' })
window.MFP.Savings.withdraw('account-uuid', { amount: 2000 })

// Staff
window.MFP.Staff.list({ role: 'loan_officer' })
window.MFP.Staff.create({ fullName, email, phone, role, branchId })
window.MFP.Staff.update('uuid', { role: 'branch_manager' })
window.MFP.Staff.deactivate('uuid')
window.MFP.Staff.resetPassword('uuid')

// Reports
window.MFP.Reports.loanPortfolio()
window.MFP.Reports.collections({ from_date: '2026-01-01', to_date: '2026-05-31' })
window.MFP.Reports.par()
window.MFP.Reports.branchPerformance()
window.MFP.Reports.cbkRegulatory()

// SMS
window.MFP.SMS.reminders('due_today')
window.MFP.SMS.reminders('overdue')
window.MFP.SMS.bulk([{ phone: '0712345678', customerId: 'uuid' }], 'Your payment is due today.')

// Compliance
window.MFP.Compliance.auditLog({ module: 'loans', page: 1 })
window.MFP.Compliance.aml({ status: 'open' })
window.MFP.Compliance.checklist()

// Notifications
window.MFP.Notifications.list()
window.MFP.Notifications.markAllRead()

// M-Pesa
window.MFP.Mpesa.status()
window.MFP.Mpesa.reconcile()
```

---

## Deploying to Production

### Backend — Render.com (free tier)

1. Push `microfinancepro-backend/` to GitHub
2. Create a new **Web Service** on Render
3. Build command: `npm install`
4. Start command: `npm start`
5. Add all `.env` variables in Render's Environment tab
6. Create a PostgreSQL database on Render
7. Run migrations: in Render Shell: `npm run migrate && npm run seed`

Your backend URL will be: `https://microfinancepro-api.onrender.com`

### Frontend — Netlify Drop

1. Go to https://app.netlify.com/drop
2. Drag and drop `MicroFinancePro.html`
3. Update `window.MFP_API_URL` to your Render backend URL
4. Done — your app is live at `https://random-name.netlify.app`

### CORS Configuration

When deploying, update `FRONTEND_URL` in your backend `.env`:
```env
FRONTEND_URL=https://your-app.netlify.app
```

---

## Demo Credentials (after seeding)

Password for all accounts: **Admin@2026**

| Role | Email |
|---|---|
| Super Admin | james.mutua@mfp.ke |
| CEO | sarah.njeri@mfp.ke |
| Branch Manager | c.waweru@mfp.ke |
| Loan Officer | b.maina@mfp.ke |
| Accountant | f.njoroge@mfp.ke |
| Recovery Officer | e.mwangi@mfp.ke |
| Auditor | p.achieng@mfp.ke |
| Cashier | m.kamau@mfp.ke |
| Customer Support | r.otieno@mfp.ke |

---

## Troubleshooting

| Issue | Solution |
|---|---|
| `CORS error` | Make sure `FRONTEND_URL` in backend `.env` matches your frontend origin |
| `401 Unauthorized` | Token expired — refresh the page (auto-refresh handles this) |
| `502 Bad Gateway` | Backend is starting up — wait 30 seconds and retry |
| `DB connection failed` | Check `DB_HOST`, `DB_NAME`, `DB_PASSWORD` in `.env` |
| App loads but shows demo mode | Backend offline or `MFP_API_URL` is wrong |
| SMS not sending | Check `AT_API_KEY` and `AT_USERNAME` in `.env` |
| M-Pesa not working | Check `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_PASSKEY` |

---

## Security Checklist Before Going Live

- [ ] Change all JWT secrets to random 64-char strings
- [ ] Set `NODE_ENV=production`
- [ ] Enable `DB_SSL=true` if using cloud PostgreSQL
- [ ] Set strong `DB_PASSWORD`
- [ ] Use real M-Pesa production keys (`MPESA_ENV=production`)
- [ ] Configure real SendGrid API key for emails
- [ ] Set `FRONTEND_URL` to your actual frontend domain
- [ ] Enable HTTPS on both frontend and backend
- [ ] Back up the database regularly
