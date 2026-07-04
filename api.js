// ═══════════════════════════════════════════════════
// MicroFinancePro — API Service Layer
// Central Axios instance with auth, refresh, and error handling
// ═══════════════════════════════════════════════════

const API_BASE = window.MFP_API_URL || 'http://localhost:5000/api';

// ── TOKEN STORAGE ──
const TokenStore = {
  get access()  { return localStorage.getItem('mfp_access_token'); },
  get refresh() { return localStorage.getItem('mfp_refresh_token'); },
  set: (access, refresh) => {
    localStorage.setItem('mfp_access_token', access);
    if (refresh) localStorage.setItem('mfp_refresh_token', refresh);
  },
  clear: () => {
    localStorage.removeItem('mfp_access_token');
    localStorage.removeItem('mfp_refresh_token');
    localStorage.removeItem('mfp_user');
  },
};

// ── USER STORAGE ──
const UserStore = {
  get: () => { try { return JSON.parse(localStorage.getItem('mfp_user')||'null'); } catch { return null; } },
  set: (u) => localStorage.setItem('mfp_user', JSON.stringify(u)),
  clear: () => localStorage.removeItem('mfp_user'),
};

// ── CORE FETCH WRAPPER ──
let _refreshing = null; // prevent multiple simultaneous refresh calls

const request = async (method, path, data = null, options = {}) => {
  const url = `${API_BASE}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (TokenStore.access && !options.noAuth) {
    headers['Authorization'] = `Bearer ${TokenStore.access}`;
  }
  if (options.branchId) {
    headers['X-Branch-Id'] = options.branchId;
  }

  const config = {
    method,
    headers,
    ...(data && method !== 'GET' ? { body: JSON.stringify(data) } : {}),
  };

  // For file uploads
  if (options.formData) {
    delete headers['Content-Type'];
    config.body = options.formData;
  }

  let res = await fetch(url, config);

  // ── AUTO REFRESH on 401 TOKEN_EXPIRED ──
  if (res.status === 401) {
    const body = await res.clone().json().catch(() => ({}));
    if (body.code === 'TOKEN_EXPIRED' && TokenStore.refresh) {
      if (!_refreshing) {
        _refreshing = refreshTokens();
      }
      const refreshed = await _refreshing;
      _refreshing = null;

      if (refreshed) {
        headers['Authorization'] = `Bearer ${TokenStore.access}`;
        config.headers = headers;
        res = await fetch(url, config);
      } else {
        // Refresh failed — force logout
        TokenStore.clear();
        window.location.reload();
        return;
      }
    }
  }

  const json = await res.json().catch(() => ({ success: false, message: 'Invalid server response' }));

  if (!res.ok) {
    const err = new Error(json.message || `HTTP ${res.status}`);
    err.status  = res.status;
    err.code    = json.code;
    err.data    = json;
    throw err;
  }

  return json;
};

const refreshTokens = async () => {
  try {
    const res = await fetch(`${API_BASE}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: TokenStore.refresh }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (data.success) {
      TokenStore.set(data.data.accessToken, data.data.refreshToken);
      return true;
    }
    return false;
  } catch {
    return false;
  }
};

// ── SHORTHAND HTTP METHODS ──
const api = {
  get:    (path, opts)       => request('GET',    path, null, opts),
  post:   (path, data, opts) => request('POST',   path, data, opts),
  put:    (path, data, opts) => request('PUT',    path, data, opts),
  patch:  (path, data, opts) => request('PATCH',  path, data, opts),
  delete: (path, opts)       => request('DELETE', path, null, opts),
  upload: (path, formData)   => request('POST',   path, null, { formData }),
};

// ═══════════════════════════════════════════════════
// AUTH SERVICE
// ═══════════════════════════════════════════════════
const AuthService = {
  login: async (email, password) => {
    const res = await api.post('/auth/login', { email, password }, { noAuth: true });
    if (res.success) {
      TokenStore.set(res.data.accessToken, res.data.refreshToken);
      UserStore.set(res.data.user);
    }
    return res;
  },

  logout: async () => {
    try { await api.post('/auth/logout'); } catch {}
    TokenStore.clear();
    UserStore.clear();
  },

  changePassword: (currentPassword, newPassword) =>
    api.put('/auth/change-password', { currentPassword, newPassword }),

  getProfile: () => api.get('/auth/profile'),

  updateProfile: (data) => api.put('/auth/profile', data),

  isLoggedIn: () => !!TokenStore.access,
  currentUser: () => UserStore.get(),
};

// ═══════════════════════════════════════════════════
// DASHBOARD SERVICE
// ═══════════════════════════════════════════════════
const DashboardService = {
  get: () => api.get('/dashboard'),
};

// ═══════════════════════════════════════════════════
// CUSTOMER SERVICE
// ═══════════════════════════════════════════════════
const CustomerService = {
  list:   (params = {}) => api.get('/customers?' + new URLSearchParams(params)),
  get:    (id)          => api.get(`/customers/${id}`),
  stats:  ()            => api.get('/customers/stats'),
  create: (data)        => api.post('/customers', data),
  update: (id, data)    => api.put(`/customers/${id}`, data),
  verifyKYC: (id, status, notes) => api.patch(`/customers/${id}/kyc`, { status, notes }),
};

// ═══════════════════════════════════════════════════
// LOAN SERVICE
// ═══════════════════════════════════════════════════
const LoanService = {
  list:     (params = {}) => api.get('/loans?' + new URLSearchParams(params)),
  get:      (id)          => api.get(`/loans/${id}`),
  stats:    ()            => api.get('/loans/stats'),
  create:   (data)        => api.post('/loans', data),
  approve:  (id, action, rejectionReason) => api.patch(`/loans/${id}/approve`, { action, rejectionReason }),
  disburse: (id, data)    => api.patch(`/loans/${id}/disburse`, data),
  update:   (id, data)    => api.put(`/loans/${id}`, data),
};

// ═══════════════════════════════════════════════════
// PAYMENT SERVICE
// ═══════════════════════════════════════════════════
const PaymentService = {
  list:          (params = {}) => api.get('/payments?' + new URLSearchParams(params)),
  stats:         ()            => api.get('/payments/stats'),
  record:        (data)        => api.post('/payments', data),
  mpesaPush:     (data)        => api.post('/payments/mpesa/push', data),
};

// ═══════════════════════════════════════════════════
// SAVINGS SERVICE
// ═══════════════════════════════════════════════════
const SavingsService = {
  list:     (params = {}) => api.get('/savings?' + new URLSearchParams(params)),
  get:      (id)          => api.get(`/savings/${id}`),
  stats:    ()            => api.get('/savings/stats'),
  create:   (data)        => api.post('/savings', data),
  deposit:  (id, data)    => api.post(`/savings/${id}/deposit`, data),
  withdraw: (id, data)    => api.post(`/savings/${id}/withdraw`, data),
};

// ═══════════════════════════════════════════════════
// STAFF SERVICE
// ═══════════════════════════════════════════════════
const StaffService = {
  list:          (params = {}) => api.get('/staff?' + new URLSearchParams(params)),
  get:           (id)          => api.get(`/staff/${id}`),
  stats:         ()            => api.get('/staff/stats'),
  create:        (data)        => api.post('/staff', data),
  update:        (id, data)    => api.put(`/staff/${id}`, data),
  deactivate:    (id)          => api.delete(`/staff/${id}`),
  resetPassword: (id)          => api.post(`/staff/${id}/reset-password`),
};

// ═══════════════════════════════════════════════════
// BRANCH SERVICE
// ═══════════════════════════════════════════════════
const BranchService = {
  list:           ()          => api.get('/branches'),
  create:         (data)      => api.post('/branches', data),
  update:         (id, data)  => api.put(`/branches/${id}`, data),
  getPerformance: (id)        => api.get(`/branches/${id}/performance`),
};

// ═══════════════════════════════════════════════════
// ACCOUNTING SERVICE
// ═══════════════════════════════════════════════════
const AccountingService = {
  incomeStatement: (month, year) => api.get(`/accounting/income-statement?month=${month}&year=${year}`),
  balanceSheet:    ()            => api.get('/accounting/balance-sheet'),
  journals:        (params = {}) => api.get('/accounting/journals?' + new URLSearchParams(params)),
  createJournal:   (data)        => api.post('/accounting/journals', data),
  accounts:        ()            => api.get('/accounting/accounts'),
  createAccount:   (data)        => api.post('/accounting/accounts', data),
};

// ═══════════════════════════════════════════════════
// REPORT SERVICE
// ═══════════════════════════════════════════════════
const ReportService = {
  loanPortfolio:    (params = {}) => api.get('/reports/loan-portfolio?' + new URLSearchParams(params)),
  collections:      (params = {}) => api.get('/reports/collections?' + new URLSearchParams(params)),
  par:              ()            => api.get('/reports/par'),
  savings:          ()            => api.get('/reports/savings'),
  branchPerformance: ()           => api.get('/reports/branch-performance'),
  staffPerformance:  ()           => api.get('/reports/staff-performance'),
  cbkRegulatory:    ()            => api.get('/reports/cbk-regulatory'),
};

// ═══════════════════════════════════════════════════
// SMS SERVICE
// ═══════════════════════════════════════════════════
const SMSService = {
  send:      (phone, message, customerId, templateName) =>
               api.post('/sms/send', { phone, message, customerId, templateName }),
  bulk:      (recipients, message, templateName) =>
               api.post('/sms/bulk', { recipients, message, templateName }),
  reminders: (type, message) => api.post('/sms/reminders', { type, message }),
  logs:      (params = {})   => api.get('/sms/logs?' + new URLSearchParams(params)),
  stats:     ()              => api.get('/sms/stats'),
};

// ═══════════════════════════════════════════════════
// COMPLIANCE SERVICE
// ═══════════════════════════════════════════════════
const ComplianceService = {
  auditLog:   (params = {}) => api.get('/compliance/audit-log?' + new URLSearchParams(params)),
  aml:        (params = {}) => api.get('/compliance/aml?' + new URLSearchParams(params)),
  createAml:  (data)        => api.post('/compliance/aml', data),
  updateAml:  (id, data)    => api.patch(`/compliance/aml/${id}`, data),
  kycSummary: ()            => api.get('/compliance/kyc-summary'),
  checklist:  ()            => api.get('/compliance/checklist'),
};

// ═══════════════════════════════════════════════════
// DOCUMENT SERVICE
// ═══════════════════════════════════════════════════
const DocumentService = {
  list:   (params = {}) => api.get('/documents?' + new URLSearchParams(params)),
  stats:  ()            => api.get('/documents/stats'),
  upload: (formData)    => api.upload('/documents', formData),
  verify: (id, verified) => api.patch(`/documents/${id}/verify`, { verified }),
  delete: (id)          => api.delete(`/documents/${id}`),
};

// ═══════════════════════════════════════════════════
// NOTIFICATION SERVICE
// ═══════════════════════════════════════════════════
const NotificationService = {
  list:       (unreadOnly = false) => api.get(`/notifications?unread_only=${unreadOnly}`),
  markRead:   (id)                 => api.patch(`/notifications/${id}/read`),
  markAllRead: ()                  => api.patch('/notifications/read-all'),
  create:     (data)               => api.post('/notifications', data),
  delete:     (id)                 => api.delete(`/notifications/${id}`),
};

// ═══════════════════════════════════════════════════
// EMAIL SERVICE
// ═══════════════════════════════════════════════════
const EmailService = {
  test:            (to)     => api.post('/email/test', { to }),
  sendMonthlyStmt: (data)   => api.post('/email/statements/monthly', data),
  alertsOverdue:   ()       => api.post('/email/alerts/overdue'),
  alertsAML:       ()       => api.post('/email/alerts/aml'),
  alertsCBK:       ()       => api.post('/email/alerts/cbk'),
  send:            (data)   => api.post('/email/send', data),
  stats:           ()       => api.get('/email/stats'),
};

// ═══════════════════════════════════════════════════
// M-PESA SERVICE
// ═══════════════════════════════════════════════════
const MpesaService = {
  status:      ()       => api.get('/mpesa/status'),
  reconcile:   ()       => api.post('/mpesa/reconcile'),
  transactions:(params) => api.get('/mpesa/transactions?' + new URLSearchParams(params)),
};

// ═══════════════════════════════════════════════════
// EXPORT ALL SERVICES
// ═══════════════════════════════════════════════════
window.MFP = {
  api,
  TokenStore,
  UserStore,
  Auth:         AuthService,
  Dashboard:    DashboardService,
  Customers:    CustomerService,
  Loans:        LoanService,
  Payments:     PaymentService,
  Savings:      SavingsService,
  Staff:        StaffService,
  Branches:     BranchService,
  Accounting:   AccountingService,
  Reports:      ReportService,
  SMS:          SMSService,
  Compliance:   ComplianceService,
  Documents:    DocumentService,
  Notifications: NotificationService,
  Email:        EmailService,
  Mpesa:        MpesaService,
};

console.log('MicroFinancePro API services loaded. Use window.MFP.*');
