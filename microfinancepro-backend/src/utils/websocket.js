// ═══════════════════════════════════════════════════
// MicroFinancePro — WebSocket Real-time Server
// Pushes live updates to connected dashboards
// ═══════════════════════════════════════════════════

const { WebSocketServer, WebSocket } = require('ws');
const jwt = require('jsonwebtoken');
const { query } = require('../config/database');

let wss = null;

// Connected clients: Map<staffId, Set<WebSocket>>
const clients = new Map();

// ── INIT WEBSOCKET SERVER ──
const initWebSocket = (server) => {
  wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    // Authenticate via token in query string: /ws?token=xxx
    const url    = new URL(req.url, 'http://localhost');
    const token  = url.searchParams.get('token');

    let user = null;
    try {
      user = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      ws.close(4001, 'Unauthorized');
      return;
    }

    // Register client
    if (!clients.has(user.id)) clients.set(user.id, new Set());
    clients.get(user.id).add(ws);

    console.log(`[WS] Connected: ${user.email} (${user.role}) — ${clients.size} total clients`);

    // Send initial connection confirmation
    send(ws, { type: 'connected', message: 'Real-time updates active', role: user.role });

    // Send live stats immediately on connect
    broadcastStatsToUser(user.id, user.role);

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        handleClientMessage(ws, user, msg);
      } catch {}
    });

    ws.on('close', () => {
      clients.get(user.id)?.delete(ws);
      if (clients.get(user.id)?.size === 0) clients.delete(user.id);
      console.log(`[WS] Disconnected: ${user.email}`);
    });

    ws.on('error', (err) => {
      console.error(`[WS] Error for ${user.email}:`, err.message);
    });
  });

  console.log('✓ WebSocket server ready at /ws');
  return wss;
};

// ── SEND TO ONE CLIENT ──
const send = (ws, data) => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
};

// ── BROADCAST TO ALL CLIENTS OF A USER ──
const sendToUser = (staffId, data) => {
  const userClients = clients.get(staffId);
  if (!userClients) return;
  userClients.forEach(ws => send(ws, data));
};

// ── BROADCAST TO ALL CLIENTS OF A ROLE ──
const broadcastToRole = async (role, data) => {
  try {
    const staff = await query(
      `SELECT id FROM staff WHERE role=$1 AND is_active=true`, [role]
    );
    staff.rows.forEach(s => sendToUser(s.id, data));
  } catch {}
};

// ── BROADCAST TO ALL CONNECTED CLIENTS ──
const broadcastToAll = (data) => {
  clients.forEach((userClients) => {
    userClients.forEach(ws => send(ws, data));
  });
};

// ── HANDLE CLIENT MESSAGES ──
const handleClientMessage = (ws, user, msg) => {
  switch (msg.type) {
    case 'ping':
      send(ws, { type: 'pong', timestamp: Date.now() });
      break;
    case 'subscribe':
      // Client requesting a specific data channel
      send(ws, { type: 'subscribed', channel: msg.channel });
      break;
    default:
      break;
  }
};

// ── PUSH LIVE STATS TO USER ──
const broadcastStatsToUser = async (staffId, role) => {
  try {
    const stats = await getLiveStats(role);
    sendToUser(staffId, { type: 'dashboard_update', data: stats });
  } catch {}
};

// ── GET LIVE STATS (role-filtered) ──
const getLiveStats = async (role) => {
  const [payments, loans, notifications] = await Promise.all([
    query(`SELECT
      COALESCE(SUM(amount) FILTER (WHERE payment_date::date=CURRENT_DATE AND status='completed'),0) AS collected_today,
      COUNT(*) FILTER (WHERE payment_date::date=CURRENT_DATE) AS txn_today,
      COUNT(*) FILTER (WHERE status='pending') AS pending_txn
      FROM payments WHERE payment_type='loan_repayment'`),
    query(`SELECT
      COUNT(*) FILTER (WHERE status='overdue') AS overdue,
      COUNT(*) FILTER (WHERE status='pending') AS pending_approval
      FROM loans`),
    query(`SELECT COUNT(*) AS unread FROM notifications WHERE is_read=false`),
  ]);

  return {
    collectedToday:  +payments.rows[0].collected_today,
    txnToday:        +payments.rows[0].txn_today,
    pendingTxn:      +payments.rows[0].pending_txn,
    overdueLoans:    +loans.rows[0].overdue,
    pendingApproval: +loans.rows[0].pending_approval,
    unreadAlerts:    +notifications.rows[0].unread,
    timestamp:       new Date().toISOString(),
  };
};

// ── NOTIFY: NEW PAYMENT RECEIVED ──
const notifyPaymentReceived = async (payment, loanNumber, customerName) => {
  const data = {
    type: 'payment_received',
    message: `Payment of KES ${Number(payment.amount).toLocaleString()} received from ${customerName}`,
    data: { amount: payment.amount, channel: payment.channel, loanNumber, ref: payment.reference_number },
    timestamp: new Date().toISOString(),
  };
  // Notify managers and cashiers
  await broadcastToRole('super_admin', data);
  await broadcastToRole('ceo', data);
  await broadcastToRole('branch_manager', data);
  await broadcastToRole('cashier', data);
};

// ── NOTIFY: LOAN APPROVED ──
const notifyLoanApproved = async (loan, customerName) => {
  const data = {
    type: 'loan_approved',
    message: `Loan ${loan.loan_number} approved for ${customerName} — KES ${Number(loan.principal_amount).toLocaleString()}`,
    data: { loanId: loan.id, loanNumber: loan.loan_number, amount: loan.principal_amount },
    timestamp: new Date().toISOString(),
  };
  await broadcastToRole('super_admin', data);
  await broadcastToRole('ceo', data);
  // Also notify the loan officer
  if (loan.loan_officer_id) sendToUser(loan.loan_officer_id, data);
};

// ── NOTIFY: AML FLAG RAISED ──
const notifyAMLFlag = async (flag) => {
  const data = {
    type: 'aml_flag',
    severity: 'danger',
    message: `AML flag raised: ${flag.flag_type}`,
    data: { flagId: flag.id, customerId: flag.customer_id },
    timestamp: new Date().toISOString(),
  };
  await broadcastToRole('super_admin', data);
  await broadcastToRole('ceo', data);
  await broadcastToRole('auditor', data);
};

// ── NOTIFY: NEW CUSTOMER REGISTERED ──
const notifyNewCustomer = async (customer) => {
  const data = {
    type: 'new_customer',
    message: `New customer registered: ${customer.full_name} (${customer.customer_code})`,
    data: { customerId: customer.id, kycStatus: customer.kyc_status },
    timestamp: new Date().toISOString(),
  };
  await broadcastToRole('super_admin', data);
  await broadcastToRole('branch_manager', data);
};

// ── LIVE DASHBOARD REFRESH (called every 60 seconds from cron) ──
const broadcastLiveDashboard = async () => {
  if (!wss || clients.size === 0) return;
  const stats = await getLiveStats('all');
  broadcastToAll({ type: 'stats_update', data: stats });
};

// ── GET CONNECTION COUNT ──
const getConnectionCount = () => {
  let count = 0;
  clients.forEach(s => count += s.size);
  return count;
};

module.exports = {
  initWebSocket,
  sendToUser,
  broadcastToRole,
  broadcastToAll,
  broadcastLiveDashboard,
  notifyPaymentReceived,
  notifyLoanApproved,
  notifyAMLFlag,
  notifyNewCustomer,
  getConnectionCount,
};
