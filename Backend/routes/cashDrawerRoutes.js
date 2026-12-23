const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const { authenticateToken, authorizePermission } = require('../middleware/authMiddleware');
const {
  getConfig,
  updateConfig,
  openDrawer,
  getLogs,
  verifyAdminPassword,
} = require('../controllers/cashDrawerController');

const JWT_SECRET = process.env.JWT_SECRET || 'car-wash-secret-key-fallback';

function optionalAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      req.user = jwt.verify(authHeader.split(' ')[1], JWT_SECRET);
    }
  } catch (_) {}
  next();
}

// Public read so POS sidebar & Settlement auto-reflect ON/OFF without restart
router.get('/config', optionalAuth, getConfig);

// Backoffice update config (JWT + RBAC)
router.put('/config', authenticateToken, authorizePermission('BO_CASH_DRAWER', 'canEdit'), updateConfig);

// Open drawer (validated & audited)
router.post('/open', optionalAuth, openDrawer);

// Activity Logs (paginated & filtered)
router.get('/logs', optionalAuth, getLogs);

// Verify Admin password before viewing full activity audit logs
router.post('/verify-admin', optionalAuth, verifyAdminPassword);

module.exports = router;
