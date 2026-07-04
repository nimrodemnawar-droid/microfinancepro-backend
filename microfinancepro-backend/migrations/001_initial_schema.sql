-- ═══════════════════════════════════════════════════════════════
-- MicroFinancePro — Complete Database Schema
-- Migration: 001_initial_schema
-- ═══════════════════════════════════════════════════════════════

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ─────────────────────────────────────────
-- BRANCHES
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS branches (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name        VARCHAR(100) NOT NULL UNIQUE,
  town        VARCHAR(100),
  county      VARCHAR(100),
  address     TEXT,
  phone       VARCHAR(20),
  email       VARCHAR(100),
  manager_id  UUID,              -- FK added after staff table
  is_active   BOOLEAN DEFAULT true,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- STAFF (USERS)
-- ─────────────────────────────────────────
CREATE TYPE staff_role AS ENUM (
  'super_admin','ceo','branch_manager','loan_officer',
  'accountant','recovery_officer','auditor','cashier','customer_support'
);

CREATE TABLE IF NOT EXISTS staff (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  staff_code          VARCHAR(20) UNIQUE,
  full_name           VARCHAR(150) NOT NULL,
  email               VARCHAR(150) NOT NULL UNIQUE,
  phone               VARCHAR(20),
  password_hash       VARCHAR(255) NOT NULL,
  role                staff_role NOT NULL DEFAULT 'loan_officer',
  branch_id           UUID REFERENCES branches(id),
  national_id         VARCHAR(30),
  date_of_birth       DATE,
  gender              VARCHAR(10),
  is_active           BOOLEAN DEFAULT true,
  must_change_password BOOLEAN DEFAULT true,
  last_login          TIMESTAMPTZ,
  login_attempts      INTEGER DEFAULT 0,
  locked_until        TIMESTAMPTZ,
  refresh_token       TEXT,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- Add manager FK to branches
ALTER TABLE branches ADD CONSTRAINT fk_branch_manager
  FOREIGN KEY (manager_id) REFERENCES staff(id) ON DELETE SET NULL;

-- ─────────────────────────────────────────
-- CUSTOMERS
-- ─────────────────────────────────────────
CREATE TYPE kyc_status AS ENUM ('pending','verified','rejected','expired');
CREATE TYPE customer_segment AS ENUM ('borrower','savings','both','dormant');
CREATE TYPE gender_type AS ENUM ('male','female','other');
CREATE TYPE marital_status AS ENUM ('single','married','divorced','widowed');

CREATE TABLE IF NOT EXISTS customers (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_code   VARCHAR(20) UNIQUE,
  full_name       VARCHAR(150) NOT NULL,
  national_id     VARCHAR(30) UNIQUE,
  passport_no     VARCHAR(30),
  kra_pin         VARCHAR(20),
  date_of_birth   DATE,
  gender          gender_type,
  marital_status  marital_status,
  phone           VARCHAR(20) NOT NULL,
  email           VARCHAR(150),
  physical_address TEXT,
  county          VARCHAR(80),
  town            VARCHAR(80),
  gps_lat         DECIMAL(10,8),
  gps_lng         DECIMAL(11,8),
  occupation      VARCHAR(100),
  employer        VARCHAR(150),
  monthly_income  DECIMAL(15,2),
  segment         customer_segment DEFAULT 'borrower',
  kyc_status      kyc_status DEFAULT 'pending',
  kyc_verified_by UUID REFERENCES staff(id),
  kyc_verified_at TIMESTAMPTZ,
  credit_score    INTEGER DEFAULT 0,
  risk_rating     VARCHAR(20) DEFAULT 'unrated',
  branch_id       UUID REFERENCES branches(id),
  registered_by   UUID REFERENCES staff(id),
  portal_access   BOOLEAN DEFAULT false,
  portal_password_hash VARCHAR(255),
  is_active       BOOLEAN DEFAULT true,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- LOAN PRODUCTS
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS loan_products (
  id                    UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name                  VARCHAR(100) NOT NULL,
  code                  VARCHAR(20) UNIQUE,
  description           TEXT,
  min_amount            DECIMAL(15,2) NOT NULL DEFAULT 1000,
  max_amount            DECIMAL(15,2) NOT NULL DEFAULT 1000000,
  min_term_months       INTEGER NOT NULL DEFAULT 1,
  max_term_months       INTEGER NOT NULL DEFAULT 60,
  interest_rate         DECIMAL(6,3) NOT NULL,
  interest_type         VARCHAR(20) DEFAULT 'reducing',  -- reducing / flat
  processing_fee_pct    DECIMAL(5,3) DEFAULT 1.0,
  processing_fee_flat   DECIMAL(10,2) DEFAULT 0,
  late_penalty_pct      DECIMAL(5,3) DEFAULT 5.0,
  requires_guarantor    BOOLEAN DEFAULT false,
  requires_collateral   BOOLEAN DEFAULT false,
  min_credit_score      INTEGER DEFAULT 0,
  is_group_loan         BOOLEAN DEFAULT false,
  is_active             BOOLEAN DEFAULT true,
  created_at            TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- LOANS
-- ─────────────────────────────────────────
CREATE TYPE loan_status AS ENUM (
  'pending','under_review','approved','rejected',
  'disbursed','active','overdue','restructured',
  'closed','written_off','legal'
);
CREATE TYPE disbursement_method AS ENUM ('mpesa','airtel','bank','cash');

CREATE TABLE IF NOT EXISTS loans (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  loan_number         VARCHAR(30) UNIQUE,
  customer_id         UUID NOT NULL REFERENCES customers(id),
  product_id          UUID REFERENCES loan_products(id),
  branch_id           UUID REFERENCES branches(id),
  loan_officer_id     UUID REFERENCES staff(id),
  principal_amount    DECIMAL(15,2) NOT NULL,
  disbursed_amount    DECIMAL(15,2),
  outstanding_balance DECIMAL(15,2),
  interest_rate       DECIMAL(6,3) NOT NULL,
  interest_type       VARCHAR(20) DEFAULT 'reducing',
  term_months         INTEGER NOT NULL,
  monthly_instalment  DECIMAL(15,2),
  loan_purpose        TEXT,
  loan_type           VARCHAR(50),
  status              loan_status DEFAULT 'pending',
  application_date    DATE DEFAULT CURRENT_DATE,
  approval_date       DATE,
  approved_by         UUID REFERENCES staff(id),
  disbursement_date   DATE,
  disbursement_method disbursement_method DEFAULT 'mpesa',
  disbursement_ref    VARCHAR(100),
  first_due_date      DATE,
  next_due_date       DATE,
  maturity_date       DATE,
  days_overdue        INTEGER DEFAULT 0,
  times_overdue       INTEGER DEFAULT 0,
  processing_fee      DECIMAL(10,2) DEFAULT 0,
  total_interest      DECIMAL(15,2) DEFAULT 0,
  total_paid          DECIMAL(15,2) DEFAULT 0,
  total_penalties     DECIMAL(10,2) DEFAULT 0,
  credit_score_at_application INTEGER,
  notes               TEXT,
  rejection_reason    TEXT,
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- LOAN GUARANTORS
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS loan_guarantors (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  loan_id     UUID NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES customers(id),
  full_name   VARCHAR(150),
  national_id VARCHAR(30),
  phone       VARCHAR(20),
  relationship VARCHAR(50),
  guarantee_amount DECIMAL(15,2),
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- LOAN COLLATERAL
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS loan_collateral (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  loan_id         UUID NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  collateral_type VARCHAR(80),
  description     TEXT,
  estimated_value DECIMAL(15,2),
  verified        BOOLEAN DEFAULT false,
  verified_by     UUID REFERENCES staff(id),
  verified_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- REPAYMENT SCHEDULE
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS repayment_schedule (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  loan_id           UUID NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  instalment_number INTEGER NOT NULL,
  due_date          DATE NOT NULL,
  principal_due     DECIMAL(15,2) NOT NULL,
  interest_due      DECIMAL(15,2) NOT NULL,
  total_due         DECIMAL(15,2) NOT NULL,
  principal_paid    DECIMAL(15,2) DEFAULT 0,
  interest_paid     DECIMAL(15,2) DEFAULT 0,
  penalty_paid      DECIMAL(15,2) DEFAULT 0,
  total_paid        DECIMAL(15,2) DEFAULT 0,
  balance_after     DECIMAL(15,2),
  is_paid           BOOLEAN DEFAULT false,
  paid_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- PAYMENTS / TRANSACTIONS
-- ─────────────────────────────────────────
CREATE TYPE payment_type AS ENUM (
  'loan_repayment','loan_disbursement',
  'savings_deposit','savings_withdrawal',
  'penalty','fee','reversal'
);
CREATE TYPE payment_channel AS ENUM ('mpesa','airtel','bank','cash','internal');
CREATE TYPE payment_status AS ENUM ('pending','completed','failed','reversed');

CREATE TABLE IF NOT EXISTS payments (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  reference_number  VARCHAR(50) UNIQUE,
  payment_type      payment_type NOT NULL,
  channel           payment_channel NOT NULL,
  channel_reference VARCHAR(100),    -- e.g. M-Pesa transaction code
  customer_id       UUID REFERENCES customers(id),
  loan_id           UUID REFERENCES loans(id),
  savings_account_id UUID,           -- FK added after savings table
  amount            DECIMAL(15,2) NOT NULL,
  principal_portion DECIMAL(15,2) DEFAULT 0,
  interest_portion  DECIMAL(15,2) DEFAULT 0,
  penalty_portion   DECIMAL(15,2) DEFAULT 0,
  fee_portion       DECIMAL(15,2) DEFAULT 0,
  balance_before    DECIMAL(15,2),
  balance_after     DECIMAL(15,2),
  status            payment_status DEFAULT 'pending',
  payment_date      TIMESTAMPTZ DEFAULT NOW(),
  received_by       UUID REFERENCES staff(id),
  notes             TEXT,
  reversal_reason   TEXT,
  reversed_by       UUID REFERENCES staff(id),
  reversed_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- SAVINGS PRODUCTS
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS savings_products (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name              VARCHAR(100) NOT NULL,
  code              VARCHAR(20) UNIQUE,
  description       TEXT,
  interest_rate     DECIMAL(6,3) DEFAULT 0,
  interest_frequency VARCHAR(20) DEFAULT 'monthly',  -- daily/monthly/annually
  min_balance       DECIMAL(15,2) DEFAULT 0,
  min_deposit       DECIMAL(15,2) DEFAULT 0,
  max_balance       DECIMAL(15,2),
  withdrawal_limit_per_day DECIMAL(15,2),
  is_fixed_deposit  BOOLEAN DEFAULT false,
  min_term_months   INTEGER,
  max_term_months   INTEGER,
  is_active         BOOLEAN DEFAULT true,
  created_at        TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- SAVINGS ACCOUNTS
-- ─────────────────────────────────────────
CREATE TYPE savings_status AS ENUM ('active','dormant','closed','frozen');

CREATE TABLE IF NOT EXISTS savings_accounts (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_number    VARCHAR(30) UNIQUE,
  customer_id       UUID NOT NULL REFERENCES customers(id),
  product_id        UUID REFERENCES savings_products(id),
  branch_id         UUID REFERENCES branches(id),
  balance           DECIMAL(15,2) DEFAULT 0,
  interest_earned   DECIMAL(15,2) DEFAULT 0,
  interest_rate     DECIMAL(6,3),
  status            savings_status DEFAULT 'active',
  opened_date       DATE DEFAULT CURRENT_DATE,
  maturity_date     DATE,
  last_transaction  TIMESTAMPTZ,
  last_interest_date DATE,
  target_amount     DECIMAL(15,2),  -- for target savings
  target_date       DATE,
  is_joint          BOOLEAN DEFAULT false,
  opened_by         UUID REFERENCES staff(id),
  notes             TEXT,
  created_at        TIMESTAMPTZ DEFAULT NOW(),
  updated_at        TIMESTAMPTZ DEFAULT NOW()
);

-- Add FK from payments to savings
ALTER TABLE payments ADD CONSTRAINT fk_payment_savings
  FOREIGN KEY (savings_account_id) REFERENCES savings_accounts(id);

-- ─────────────────────────────────────────
-- CHART OF ACCOUNTS
-- ─────────────────────────────────────────
CREATE TYPE account_type AS ENUM ('asset','liability','equity','income','expense');

CREATE TABLE IF NOT EXISTS chart_of_accounts (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_code  VARCHAR(20) UNIQUE NOT NULL,
  account_name  VARCHAR(150) NOT NULL,
  account_type  account_type NOT NULL,
  parent_id     UUID REFERENCES chart_of_accounts(id),
  description   TEXT,
  is_active     BOOLEAN DEFAULT true,
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- JOURNAL ENTRIES
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS journal_entries (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entry_reference VARCHAR(30) UNIQUE,
  description     TEXT NOT NULL,
  entry_date      DATE DEFAULT CURRENT_DATE,
  total_debit     DECIMAL(15,2) DEFAULT 0,
  total_credit    DECIMAL(15,2) DEFAULT 0,
  is_posted       BOOLEAN DEFAULT false,
  posted_by       UUID REFERENCES staff(id),
  posted_at       TIMESTAMPTZ,
  source_type     VARCHAR(50),   -- loan_disbursement, repayment, etc.
  source_id       UUID,
  created_by      UUID REFERENCES staff(id),
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  journal_id      UUID NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id      UUID NOT NULL REFERENCES chart_of_accounts(id),
  debit_amount    DECIMAL(15,2) DEFAULT 0,
  credit_amount   DECIMAL(15,2) DEFAULT 0,
  description     TEXT,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- AML MONITORING
-- ─────────────────────────────────────────
CREATE TYPE aml_status AS ENUM ('open','in_review','cleared','escalated','reported');

CREATE TABLE IF NOT EXISTS aml_flags (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id     UUID REFERENCES customers(id),
  flag_type       VARCHAR(100) NOT NULL,
  description     TEXT,
  transaction_id  UUID REFERENCES payments(id),
  amount          DECIMAL(15,2),
  status          aml_status DEFAULT 'open',
  raised_by       VARCHAR(50) DEFAULT 'system',  -- system or staff id
  assigned_to     UUID REFERENCES staff(id),
  investigation_notes TEXT,
  action_taken    VARCHAR(100),
  resolved_by     UUID REFERENCES staff(id),
  resolved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- AUDIT TRAIL
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS audit_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID REFERENCES staff(id),
  user_email  VARCHAR(150),
  user_role   VARCHAR(50),
  action      VARCHAR(100) NOT NULL,
  module      VARCHAR(50),
  record_type VARCHAR(50),
  record_id   UUID,
  description TEXT,
  old_values  JSONB,
  new_values  JSONB,
  ip_address  VARCHAR(45),
  user_agent  TEXT,
  branch_id   UUID REFERENCES branches(id),
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- SMS LOGS
-- ─────────────────────────────────────────
CREATE TYPE sms_status AS ENUM ('queued','sent','delivered','failed');

CREATE TABLE IF NOT EXISTS sms_logs (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id     UUID REFERENCES customers(id),
  phone_number    VARCHAR(20) NOT NULL,
  message         TEXT NOT NULL,
  template_name   VARCHAR(80),
  campaign_id     UUID,
  status          sms_status DEFAULT 'queued',
  provider_ref    VARCHAR(100),
  cost            DECIMAL(8,4) DEFAULT 0,
  sent_at         TIMESTAMPTZ,
  delivered_at    TIMESTAMPTZ,
  error_message   TEXT,
  sent_by         UUID REFERENCES staff(id),
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- NOTIFICATIONS
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS notifications (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  staff_id    UUID REFERENCES staff(id),
  type        VARCHAR(20) DEFAULT 'info',  -- info/warn/danger/ok
  title       VARCHAR(200) NOT NULL,
  body        TEXT,
  action_url  VARCHAR(200),
  is_read     BOOLEAN DEFAULT false,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- DOCUMENTS
-- ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS documents (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  customer_id     UUID REFERENCES customers(id),
  loan_id         UUID REFERENCES loans(id),
  document_type   VARCHAR(80) NOT NULL,
  file_name       VARCHAR(255) NOT NULL,
  file_path       VARCHAR(500),
  file_url        VARCHAR(500),
  mime_type       VARCHAR(100),
  file_size_kb    INTEGER,
  is_verified     BOOLEAN DEFAULT false,
  verified_by     UUID REFERENCES staff(id),
  verified_at     TIMESTAMPTZ,
  signed          BOOLEAN DEFAULT false,
  signed_at       TIMESTAMPTZ,
  uploaded_by     UUID REFERENCES staff(id),
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- SUPPORT TICKETS
-- ─────────────────────────────────────────
CREATE TYPE ticket_status AS ENUM ('open','in_progress','resolved','closed','escalated');

CREATE TABLE IF NOT EXISTS support_tickets (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  ticket_number   VARCHAR(20) UNIQUE,
  customer_id     UUID REFERENCES customers(id),
  category        VARCHAR(80),
  subject         VARCHAR(200) NOT NULL,
  description     TEXT NOT NULL,
  status          ticket_status DEFAULT 'open',
  priority        VARCHAR(20) DEFAULT 'normal',
  assigned_to     UUID REFERENCES staff(id),
  channel         VARCHAR(20) DEFAULT 'portal',
  resolution      TEXT,
  resolved_by     UUID REFERENCES staff(id),
  resolved_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  updated_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ─────────────────────────────────────────
-- INDEXES (performance)
-- ─────────────────────────────────────────
CREATE INDEX idx_loans_customer       ON loans(customer_id);
CREATE INDEX idx_loans_status         ON loans(status);
CREATE INDEX idx_loans_branch         ON loans(branch_id);
CREATE INDEX idx_loans_officer        ON loans(loan_officer_id);
CREATE INDEX idx_loans_next_due       ON loans(next_due_date);
CREATE INDEX idx_payments_customer    ON payments(customer_id);
CREATE INDEX idx_payments_loan        ON payments(loan_id);
CREATE INDEX idx_payments_date        ON payments(payment_date);
CREATE INDEX idx_savings_customer     ON savings_accounts(customer_id);
CREATE INDEX idx_customers_phone      ON customers(phone);
CREATE INDEX idx_customers_national_id ON customers(national_id);
CREATE INDEX idx_customers_branch     ON customers(branch_id);
CREATE INDEX idx_audit_user           ON audit_log(user_id);
CREATE INDEX idx_audit_module         ON audit_log(module);
CREATE INDEX idx_audit_created        ON audit_log(created_at);
CREATE INDEX idx_repay_loan           ON repayment_schedule(loan_id);
CREATE INDEX idx_repay_due_date       ON repayment_schedule(due_date);

-- ─────────────────────────────────────────
-- UPDATED_AT TRIGGER
-- ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_branches_updated     BEFORE UPDATE ON branches     FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_staff_updated        BEFORE UPDATE ON staff        FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_customers_updated    BEFORE UPDATE ON customers    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_loans_updated        BEFORE UPDATE ON loans        FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_savings_updated      BEFORE UPDATE ON savings_accounts FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_aml_updated          BEFORE UPDATE ON aml_flags    FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER trg_tickets_updated      BEFORE UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ─────────────────────────────────────────
-- VIEWS
-- ─────────────────────────────────────────
CREATE OR REPLACE VIEW v_loan_summary AS
SELECT
  l.id, l.loan_number, l.status, l.principal_amount, l.outstanding_balance,
  l.monthly_instalment, l.next_due_date, l.days_overdue, l.total_paid,
  c.full_name AS customer_name, c.phone AS customer_phone,
  c.credit_score, c.national_id,
  b.name AS branch_name,
  s.full_name AS officer_name,
  p.name AS product_name, p.interest_rate
FROM loans l
  JOIN customers c ON l.customer_id = c.id
  LEFT JOIN branches b ON l.branch_id = b.id
  LEFT JOIN staff s ON l.loan_officer_id = s.id
  LEFT JOIN loan_products p ON l.product_id = p.id;

CREATE OR REPLACE VIEW v_par_report AS
SELECT
  b.name AS branch,
  COUNT(l.id) FILTER (WHERE l.status IN ('active','overdue')) AS total_active_loans,
  SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')) AS total_portfolio,
  COUNT(l.id) FILTER (WHERE l.days_overdue > 30) AS loans_par30,
  SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue > 30) AS amount_par30,
  ROUND(
    100.0 * SUM(l.outstanding_balance) FILTER (WHERE l.days_overdue > 30)
    / NULLIF(SUM(l.outstanding_balance) FILTER (WHERE l.status IN ('active','overdue')), 0), 2
  ) AS par30_pct
FROM loans l
  JOIN branches b ON l.branch_id = b.id
WHERE l.status IN ('active','overdue','restructured')
GROUP BY b.id, b.name;

COMMENT ON TABLE loans IS 'Core loan ledger — one row per loan application';
COMMENT ON TABLE payments IS 'All financial transactions — repayments, deposits, disbursements';
COMMENT ON TABLE audit_log IS 'Immutable audit trail — all system actions logged here';
