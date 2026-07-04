// ═══════════════════════════════════════════════════
// MicroFinancePro — API Configuration
// Set your backend URL here before deploying
// ═══════════════════════════════════════════════════

const MFP_CONFIG = {
  // Change this to your deployed backend URL
  API_URL: 'http://localhost:5000/api',

  // Timeouts
  REQUEST_TIMEOUT_MS: 15000,

  // Auto-refresh dashboard every N minutes
  DASHBOARD_REFRESH_MINS: 5,

  // Max file upload size (MB)
  MAX_UPLOAD_MB: 10,

  // Supported file types
  ALLOWED_FILE_TYPES: ['.pdf', '.jpg', '.jpeg', '.png', '.docx', '.xlsx'],

  // Demo mode — set to true to use mock data only
  DEMO_MODE: false,
};

window.MFP_API_URL = MFP_CONFIG.API_URL;
window.MFP_CONFIG  = MFP_CONFIG;
