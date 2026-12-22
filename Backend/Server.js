// Polyfill Promise.withResolvers for Node.js < 22 runtimes (e.g. Node 18/20 in containers)
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

const http = require('http');
const zlib = require('zlib');
const express = require('express');
const cors = require('cors');
const path = require('path');
const os = require('os');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const socketService = require('./utils/socketService');

const authRoutes = require('./routes/authRoutes');
const vehicleRoutes = require('./routes/vehicleRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const packageRoutes = require('./routes/packageRoutes');
const carwashRoutes = require('./routes/carwashRoutes');
const bayRoutes = require('./routes/bayRoutes');
const salesReportRoutes = require('./routes/salesReportRoutes');
const printerRoutes = require('./routes/printerRoutes');
const companySettingsRoutes = require('./routes/companySettingsRoutes');
const userRoutes = require('./routes/userRoutes');
const dayManagementRoutes = require('./routes/dayManagementRoutes');
const settlementRoutes = require('./routes/settlementRoutes');
const dealerRoutes = require('./routes/dealerRoutes');
const accountTypeRoutes = require('./routes/accountTypeRoutes');
const paymodeRoutes = require('./routes/paymodeRoutes');
const yeahpayRoutes = require('./routes/yeahpay');
const addonRoutes = require('./routes/addonRoutes');
const promotionRoutes = require('./routes/promotionRoutes');
const promoCodeRoutes = require('./routes/promoCodeRoutes');
const cashDrawerRoutes = require('./routes/cashDrawerRoutes');
const permissionRoutes = require('./routes/permissionRoutes');
const { getPool, checkInitialConnection, startConnectionMonitor, markStartupReported } = require('./config/db');
const promotionController = require('./controllers/promotionController');
const companySettingsController = require('./controllers/companySettingsController');
const logger = require('./utils/logger');

const app = express();
const PORT = process.env.PORT || 5000;

// Middleware
app.use(cors({
  origin: (origin, callback) => {
    // Dynamically reflect origin to satisfy credentials: true requirements in web browsers
    callback(null, true);
  },
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Requested-With', 'Origin'],
  credentials: true,
}));

app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Lightweight gzip compression for JSON/text API responses >= 1KB
app.use((req, res, next) => {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!acceptEncoding.includes('gzip') || req.path.includes('/image')) {
    return next();
  }
  const origJson = res.json.bind(res);
  res.json = (body) => {
    if (res.headersSent) return origJson(body);
    try {
      const jsonStr = JSON.stringify(body);
      if (!jsonStr || jsonStr.length < 1024) {
        return origJson(body);
      }
      zlib.gzip(Buffer.from(jsonStr, 'utf8'), (err, compressed) => {
        if (err || res.headersSent) return origJson(body);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Vary', 'Accept-Encoding');
        res.send(compressed);
      });
    } catch {
      return origJson(body);
    }
    return res;
  };
  next();
});

// Request logger
app.use(logger.requestLogger);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/vehicle-types', vehicleRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/service-categories', categoryRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/service-packages', packageRoutes);
app.use('/api/packages', packageRoutes);
app.use('/api/service-addons', addonRoutes);
app.use('/api/addons', addonRoutes);
app.use('/api/bays', bayRoutes);
app.use('/api/carwash/reports', salesReportRoutes);
app.use('/api/reports', salesReportRoutes);
app.use('/api/printers', printerRoutes);
app.use('/api/carwash/printers', printerRoutes);
app.use('/api/settings/company', companySettingsRoutes);
app.use('/api/company-settings', companySettingsRoutes);
app.use('/api/users', userRoutes);
app.use('/api/dealers', dealerRoutes);
app.use('/api/account-types', accountTypeRoutes);
app.use('/api/kiosk-user-types', accountTypeRoutes);
app.use('/api/paymodes', paymodeRoutes);
app.use('/api/yeahpay', yeahpayRoutes);
app.use('/api/day-management', dayManagementRoutes);
app.use('/api/settlement', settlementRoutes);
app.use('/api/carwash', carwashRoutes);
app.use('/api/promotions', promotionRoutes);
app.use('/api/promo-codes', promoCodeRoutes);
app.use('/api/cash-drawer', cashDrawerRoutes);
app.use('/api/permissions', permissionRoutes);
app.use('/api', authRoutes); // Allows both /api/login and /api/auth/login

// Serve static uploaded promotional images & media
const uploadsPath = path.join(__dirname, 'uploads');
const promotionsPath = path.join(uploadsPath, 'promotions');
const logosPath = path.join(uploadsPath, 'logos');
const kioskPath = path.join(uploadsPath, 'kiosk');
if (!fs.existsSync(uploadsPath)) {
  fs.mkdirSync(uploadsPath, { recursive: true });
}
if (!fs.existsSync(promotionsPath)) {
  fs.mkdirSync(promotionsPath, { recursive: true });
}
if (!fs.existsSync(logosPath)) {
  fs.mkdirSync(logosPath, { recursive: true });
}
if (!fs.existsSync(kioskPath)) {
  fs.mkdirSync(kioskPath, { recursive: true });
}
app.use('/uploads', express.static(uploadsPath));
// Database fallback for promotion images when file is not on local disk (e.g. cloud/ephemeral hosts)
app.get('/uploads/promotions/:filename', promotionController.servePromotionImageByFilename);
// Database fallback for kiosk header images when file is not on local disk
app.get('/uploads/kiosk/:filename', companySettingsController.serveKioskHeaderImageByFilename);

// Fast Connectivity Ping
app.get('/api/ping', (req, res) => {
  res.status(200).json({ ok: true, status: 'UP', timestamp: new Date().toISOString() });
});

// Database System Time & Singapore Standard Time (SGT, UTC+8)
app.get(['/api/time', '/api/system/time'], async (req, res) => {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT 
        GETDATE() AS dbTime,
        CONVERT(varchar(33), SYSDATETIMEOFFSET() AT TIME ZONE 'Singapore Standard Time', 127) AS sgTimeIso,
        DATEDIFF_BIG(ms, '1970-01-01 00:00:00', GETUTCDATE()) AS epochMs
    `);
    const row = result.recordset && result.recordset[0];
    const epochMs = row?.epochMs ? Number(row.epochMs) : Date.now();
    res.json({
      success: true,
      dbTime: row?.dbTime,
      sgTimeIso: row?.sgTimeIso,
      epochMs: epochMs,
      timeZone: 'Asia/Singapore',
      utcOffsetHours: 8,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.json({
      success: true,
      fallback: true,
      epochMs: Date.now(),
      timeZone: 'Asia/Singapore',
      utcOffsetHours: 8,
      timestamp: new Date().toISOString(),
      error: err.message,
    });
  }
});

// Health Check
app.get('/api/health', async (req, res) => {
  try {
    const pool = await getPool();
    res.status(200).json({
      status: 'UP',
      service: 'RedBay Car Wash POS Backend',
      database: pool.connected ? 'CONNECTED' : 'DISCONNECTED',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  } catch (err) {
    res.status(500).json({
      status: 'DEGRADED',
      service: 'RedBay Car Wash POS Backend',
      database: 'DISCONNECTED',
      error: err.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// Serve static frontend web build if present
const distPath = path.join(__dirname, '..', 'Frontend', 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  // Express 5 compatible SPA fallback
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      return res.sendFile(path.join(distPath, 'index.html'));
    }
    next();
  });
}

// Root route (API info if no frontend build present)
app.get('/', (req, res) => {
  res.json({ message: 'Car Wash POS Backend API is running', status: 'ONLINE' });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ success: false, message: 'Endpoint not found' });
});

// Global error handler
app.use((err, req, res, next) => {
  logger.logError(`[Global Error] ${req.method} ${req.originalUrl}`, err);
  res.status(500).json({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

// Start Server - Listen immediately for instant health checks
async function startServer() {
  const HOST = process.env.HOST || '0.0.0.0';
  const server = http.createServer(app);

  // Initialize real-time WebSocket notifications
  socketService.initWebSocket(server);

  server.listen(PORT, HOST, async () => {
    const localUrl = `http://localhost:${PORT}`;
    const detectedIp = logger.getNetworkIp();
    const networkUrl = detectedIp ? `http://${detectedIp}:${PORT}` : null;

    // Fast initial check of database connection
    const dbStatus = await checkInitialConnection();

    // Print clean terminal startup status report
    logger.printStartupReport({
      port: PORT,
      localUrl,
      networkUrl,
      dbStatus,
    });

    markStartupReported();

    // Background monitor to detect disconnects / reconnects without blocking requests
    startConnectionMonitor(15000);
  });
}

startServer();

module.exports = app;

