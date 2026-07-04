# MicroFinancePro — Backend API

Enterprise-grade REST API for the MicroFinancePro Microfinance Management System.
Built with **Node.js + Express + PostgreSQL**.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 18+ |
| Framework | Express 4 |
| Database | PostgreSQL 14+ |
| Auth | JWT (access + refresh tokens) |
| Payments | M-Pesa Daraja API, Airtel Money |
| SMS | Africa's Talking |
| File storage | Local disk / AWS S3 |
| Security | Helmet, CORS, Rate limiting, bcrypt |

---

## Project Structure

```
microfinancepro-backend/
├── src/
│   ├── server.js                  # App entry point
│   ├── config/
│   │   └── database.js            # PostgreSQL connection pool
│   ├── controllers/
│   │   ├── auth.controller.js     # Login, logout, tokens
│   │   ├── customer.controller.js # Customer CRUD + KYC
│   │   ├── loan.controller.js     # Full loan lifecycle
│   │   ├── payment.controller.js  # Payments + M-Pesa
│   │   ├── staff.controller.js    # Staff management + RBAC
│   │   └── dashboard.controller.js# Role-specific dashboards
│   ├── middleware/
│   │   ├── auth.middleware.js     # JWT verify + RBAC
│   │   ├── audit.middleware.js    # Auto audit logging
│   │   └── error.middleware.js    # Global error handler
│   ├── routes/
│   │   ├── auth.routes.js
│   │   ├── loan.routes.js
│   │   ├── customer.routes.js
│   │   ├── payment.routes.js
│   │   ├── staff.routes.js
│   │   ├── savings.routes.js
│   │   ├── branch.routes.js
│   │   ├── accounting.routes.js
│   │   ├── report.routes.js
│   │   ├── sms.routes.js
│   │   ├── compliance.routes.js
│   │   ├── mpesa.routes.js
│   │   ├── document.routes.js
│   │   ├── notification.routes.js
│   │   └── dashboard.routes.js
│   └── utils/
│       ├── helpers.js             # Code generation, formatting
│       └── loan.utils.js          # Loan calculations
├── migrations/
│   ├── 001_initial_schema.sql     # Full DB schema
│   └── run.js                     # Migration runner
├── seeds/
│   └── run.js                     # Demo data seeder
├── uploads/                        # File uploads (git-ignored)
├── .env.example                   # Environment template
├── package.json
└── README.md
```

---

## Quick Start

### 1. Prerequisites

- Node.js 18+
- PostgreSQL 14+
- npm or yarn

### 2. Clone and install

```bash
git clone https://github.com/yourorg/microfinancepro-backend.git
cd microfinancepro-backend
npm install
```

### 3. Configure environment

```bash
cp .env.example .env
# Edit .env with your database credentials and API keys
```

Minimum required `.env` values:
```env
DB_HOST=localhost
DB_NAME=microfinancepro
DB_USER=postgres
DB_PASSWORD=your_password
JWT_SECRET=your_minimum_32_char_secret_key_here
JWT_REFRESH_SECRET=another_minimum_32_char_secret_key
```

### 4. Create the database

```bash
psql -U postgres -c "CREATE DATABASE microfinancepro;"
```

### 5. Run migrations

```bash
npm run migrate
```

### 6. Seed demo data

```bash
npm run seed
```

### 7. Start the server

```bash
# Development (auto-restart)
npm run dev

# Production
npm start
```

Server runs on `http://localhost:5000`

---

## API Reference

### Base URL
```
http://localhost:5000/api
```

### Authentication

All endpoints (except `/api/auth/login` and `/api/payments/mpesa/callback`) require a Bearer token:
```
Authorization: Bearer <your_access_token>
```

---

### Auth Endpoints

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| POST | `/auth/login` | Login and get tokens | No |
| POST | `/auth/refresh` | Refresh access token | No |
| POST | `/auth/logout` | Invalidate token | Yes |
| PUT | `/auth/change-password` | Change own password | Yes |
| GET | `/auth/profile` | Get own profile | Yes |
| PUT | `/auth/profile` | Update own profile | Yes |

**Login request:**
```json
POST /api/auth/login
{
  "email": "james.mutua@mfp.ke",
  "password": "Admin@2026"
}
```

**Login response:**
```json
{
  "success": true,
  "data": {
    "accessToken": "eyJ...",
    "refreshToken": "eyJ...",
    "user": {
      "id": "uuid",
      "name": "James Mutua",
      "email": "james.mutua@mfp.ke",
      "role": "super_admin",
      "branchId": "uuid",
      "branchName": "Nairobi HQ"
    }
  }
}
```

---

### Dashboard

| Method | Endpoint | Description | Roles |
|---|---|---|---|
| GET | `/dashboard` | Role-specific dashboard | All |

Returns different data shapes per role automatically.

---

### Customers

| Method | Endpoint | Description | Min Role |
|---|---|---|---|
| GET | `/customers` | List customers (paginated) | All |
| GET | `/customers/stats` | Customer statistics | All |
| GET | `/customers/:id` | Get customer + full history | All |
| POST | `/customers` | Create customer | loan_officer+ |
| PUT | `/customers/:id` | Update customer | loan_officer+ |
| PATCH | `/customers/:id/kyc` | Verify/reject KYC | branch_manager+ |

**Query params for GET /customers:**
- `search` — name, phone, or ID
- `branch_id` — filter by branch
- `segment` — borrower / savings / both
- `kyc_status` — pending / verified
- `page`, `limit`

---

### Loans

| Method | Endpoint | Description | Min Role |
|---|---|---|---|
| GET | `/loans` | List loans (paginated) | All |
| GET | `/loans/stats` | Portfolio statistics | All |
| GET | `/loans/:id` | Loan detail + schedule + payments | All |
| POST | `/loans` | Create loan application | loan_officer+ |
| PATCH | `/loans/:id/approve` | Approve or reject loan | branch_manager+ |
| PATCH | `/loans/:id/disburse` | Disburse approved loan | branch_manager+ |
| PUT | `/loans/:id` | Update loan details | branch_manager+ |

**Create loan request:**
```json
POST /api/loans
{
  "customerId": "uuid",
  "productId": "uuid",
  "principalAmount": 150000,
  "termMonths": 12,
  "interestRate": 18,
  "loanType": "business",
  "loanPurpose": "Stock restocking",
  "disbursementMethod": "mpesa",
  "guarantors": [
    { "fullName": "James Otieno", "nationalId": "28441892", "phone": "0722000001", "relationship": "spouse" }
  ]
}
```

---

### Payments

| Method | Endpoint | Description | Min Role |
|---|---|---|---|
| GET | `/payments` | List transactions | All |
| GET | `/payments/stats` | Payment statistics | All |
| POST | `/payments` | Record manual payment | cashier+ |
| POST | `/payments/mpesa/push` | Initiate M-Pesa STK push | cashier+ |
| POST | `/payments/mpesa/callback` | M-Pesa webhook (no auth) | Public |

**Record payment:**
```json
POST /api/payments
{
  "loanId": "uuid",
  "amount": 18500,
  "channel": "mpesa",
  "channelReference": "MPE8821KL",
  "paymentDate": "2026-05-30"
}
```

---

### Savings

| Method | Endpoint | Description |
|---|---|---|
| GET | `/savings` | List accounts |
| GET | `/savings/stats` | Portfolio stats |
| GET | `/savings/:id` | Account + transactions |
| POST | `/savings` | Open new account |
| POST | `/savings/:id/deposit` | Record deposit |
| POST | `/savings/:id/withdraw` | Record withdrawal |

---

### Staff

| Method | Endpoint | Description | Min Role |
|---|---|---|---|
| GET | `/staff` | List staff | branch_manager+ |
| GET | `/staff/stats` | Staff statistics | ceo+ |
| GET | `/staff/:id` | Staff member detail | branch_manager+ |
| POST | `/staff` | Add staff member | ceo+ |
| PUT | `/staff/:id` | Update staff / change role | ceo+ |
| DELETE | `/staff/:id` | Deactivate staff | ceo+ |
| POST | `/staff/:id/reset-password` | Reset password | ceo+ |

---

### Reports

| Method | Endpoint | Roles |
|---|---|---|
| GET | `/reports/loan-portfolio` | All |
| GET | `/reports/collections` | All |
| GET | `/reports/par` | All |
| GET | `/reports/savings` | All |
| GET | `/reports/branch-performance` | ceo+ |
| GET | `/reports/staff-performance` | ceo+ |
| GET | `/reports/cbk-regulatory` | auditor+ |

---

### SMS

| Method | Endpoint | Min Role |
|---|---|---|
| POST | `/sms/send` | Send single SMS | recovery_officer+ |
| POST | `/sms/bulk` | Send bulk campaign | recovery_officer+ |
| POST | `/sms/reminders` | Auto loan reminders | recovery_officer+ |
| GET | `/sms/logs` | SMS send history | recovery_officer+ |
| GET | `/sms/stats` | Delivery statistics | recovery_officer+ |

**Send reminders:**
```json
POST /api/sms/reminders
{
  "type": "overdue",
  "message": "Dear {name}, your loan {loanno} is overdue. Pay KES {amount} now."
}
```
Types: `overdue` | `due_today` | `due_week`

---

### Compliance

| Method | Endpoint |
|---|---|
| GET | `/compliance/audit-log` |
| GET | `/compliance/aml` |
| POST | `/compliance/aml` |
| PATCH | `/compliance/aml/:id` |
| GET | `/compliance/kyc-summary` |
| GET | `/compliance/checklist` |

---

### Accounting

| Method | Endpoint |
|---|---|
| GET | `/accounting/income-statement` |
| GET | `/accounting/balance-sheet` |
| GET | `/accounting/journals` |
| POST | `/accounting/journals` |
| GET | `/accounting/accounts` |
| POST | `/accounting/accounts` |

---

## Role Permissions Summary

| Role | Can do |
|---|---|
| **super_admin** | Everything |
| **ceo** | Read/write all except system settings |
| **branch_manager** | Loans, customers, staff (own branch only) |
| **loan_officer** | Create loans, manage own customers |
| **accountant** | Accounting, reports, savings (read) |
| **recovery_officer** | Collections, send SMS, overdue loans |
| **auditor** | Read-only: compliance, reports, audit log |
| **cashier** | Record payments and deposits |
| **customer_support** | Edit customers, resolve tickets, documents |

Branch-scoped roles (branch_manager, loan_officer, recovery_officer, cashier, customer_support) automatically filter all queries to their assigned branch.

---

## M-Pesa Integration

### STK Push (request payment from customer)
```json
POST /api/payments/mpesa/push
{
  "phone": "0712345678",
  "amount": 18500,
  "loanId": "uuid",
  "accountRef": "L-44201"
}
```

### Callback (Safaricom calls your server after payment)
```
POST /api/payments/mpesa/callback
```
This endpoint is public (no auth). Safaricom sends the payment result here.
Set `MPESA_CALLBACK_URL` in your `.env` to your public URL.

---

## Security

- All passwords hashed with **bcrypt** (12 rounds)
- JWT tokens expire in **8 hours** (configurable)
- Refresh tokens expire in **7 days**
- **5 failed login attempts** locks account for 30 minutes
- Every state-changing request is logged to `audit_log`
- Branch-scoped roles **cannot access other branch data**
- Auditors are **read-only** — all POST/PUT/DELETE return 403

---

## Environment Variables

See `.env.example` for all available variables with descriptions.

| Variable | Required | Description |
|---|---|---|
| `DB_*` | Yes | PostgreSQL connection |
| `JWT_SECRET` | Yes | Min 32 chars |
| `JWT_REFRESH_SECRET` | Yes | Min 32 chars |
| `MPESA_*` | For M-Pesa | Safaricom Daraja credentials |
| `AT_API_KEY` | For SMS | Africa's Talking key |
| `SMTP_*` | For email | SendGrid or SMTP |

---

## Deployment

### Render / Railway / Fly.io

1. Push to GitHub
2. Connect repo in your platform
3. Set environment variables
4. Set start command: `npm start`
5. Provision a PostgreSQL instance
6. Run `npm run migrate` then `npm run seed`

### Docker

```dockerfile
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 5000
CMD ["npm", "start"]
```

### PM2 (VPS)

```bash
npm install -g pm2
pm2 start src/server.js --name microfinancepro-api
pm2 save && pm2 startup
```

---

## Demo Credentials

All accounts use password: **Admin@2026**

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

## License

Proprietary — MicroFinancePro Kenya Ltd. All rights reserved.
