const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const { startCronJobs } = require('./utils/cron.jobs');
const { initWebSocket, broadcastLiveDashboard } = require('./utils/websocket');
const path = require('path');
require('dotenv').config();

const { testConnection } = require('./config/database');

// Route imports
const authRoutes       = require('./routes/auth.routes');
const customerRoutes   = require('./routes/customer.routes');
const loanRoutes       = require('./routes/loan.routes');
const paymentRoutes    = require('./routes/payment.routes');
const savingsRoutes    = require('./routes/savings.routes');
const staffRoutes      = require('./routes/staff.routes');
const branchRoutes     = require('./routes/branch.routes');
const accountingRoutes = require('./routes/accounting.routes');
const reportRoutes     = require('./routes/report.routes');
const smsRoutes        = require('./routes/sms.routes');
const complianceRoutes = require('./routes/compliance.routes');
const dashboardRoutes  = require('./routes/dashboard.routes');
const mpesaRoutes      = require('./routes/mpesa.routes');
const documentRoutes   = require('./routes/document.routes');
const notificationRoutes = require('./routes/notification.routes');
const emailRoutes      = require('./routes/email.routes');
const licenseRoutes    = require('./routes/license.routes');

const { errorHandler } = require('./middleware/error.middleware');
const { auditMiddleware } = require('./middleware/audit.middleware');

const app = express();
const PORT = process.env.PORT || 5000;

// ── SECURITY & MIDDLEWARE ──
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }, contentSecurityPolicy: false, crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

app.use(cors({
  origin: ['http://localhost:5000', 'http://127.0.0.1:5000', process.env.FRONTEND_URL || 'http://localhost:3000', 'null'],
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization','X-Branch-Id'],
}));

app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// ── RATE LIMITING ──
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,
  message: { success: false, message: 'Too many requests, please try again later.' },
});
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { success: false, message: 'Too many login attempts, please try again in 15 minutes.' },
});
app.use('/api/', globalLimiter);
app.use('/api/auth/login', authLimiter);

// ── STATIC FILES ──
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));


// ── AUDIT MIDDLEWARE ──
app.use('/api/', auditMiddleware);

// ── HEALTH CHECK ──
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'MicroFinancePro API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV,
  });
});

// ── API ROUTES ──
app.use('/api/auth',          authRoutes);
app.use('/api/dashboard',     dashboardRoutes);
app.use('/api/customers',     customerRoutes);
app.use('/api/loans',         loanRoutes);
app.use('/api/payments',      paymentRoutes);
app.use('/api/savings',       savingsRoutes);
app.use('/api/staff',         staffRoutes);
app.use('/api/branches',      branchRoutes);
app.use('/api/accounting',    accountingRoutes);
app.use('/api/reports',       reportRoutes);
app.use('/api/sms',           smsRoutes);
app.use('/api/compliance',    complianceRoutes);
app.use('/api/mpesa',         mpesaRoutes);
app.use('/api/documents',     documentRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/email',         emailRoutes);
app.use('/api/license',       licenseRoutes);

// ── FRONTEND ──
app.use(express.static(path.join(__dirname, '..')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'MicroFinancePro.html')));

// ── 404 HANDLER ──
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.method} ${req.path} not found`,
  });
});

// ── ERROR HANDLER ──
app.use(errorHandler);

// ── START SERVER ──
const startServer = async () => {
  const dbOk = await testConnection();
  if (!dbOk && process.env.NODE_ENV === 'production') {
    console.error('Cannot start server: database connection failed');
    process.exit(1);
  }
  const server = app.listen(PORT, () => {
    console.log(`\n🚀 MicroFinancePro API running on port ${PORT}`);
    console.log(`   Environment : ${process.env.NODE_ENV}`);
    console.log(`   Health check: http://localhost:${PORT}/health`);
    console.log(`   API base    : http://localhost:${PORT}/api`);
    console.log(`   WebSocket   : ws://localhost:${PORT}/ws\n`);
  });

  // WebSocket server
  initWebSocket(server);

  // Cron jobs
  if (process.env.NODE_ENV !== 'test') {
    startCronJobs();
    // Broadcast live dashboard every 60 seconds
    setInterval(broadcastLiveDashboard, 60000);
  }
};

startServer();

module.exports = app;
