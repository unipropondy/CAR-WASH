const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const {
  getPaymodes,
  createOrder,
  updatePayment,
  updateStatus,
  getOrders,
  getOrderById,
  getOrderHistory,
  getAllOrderAuditLogs,
  exportCarWashData,
} = require('../controllers/carwashOrderController');
const {
  getBays,
  getBayById,
  createBay,
  updateBay,
  updateBayStatus,
  assignBay,
  releaseBay,
  updateLayout,
  deleteBay,
} = require('../controllers/bayMasterController');
const {
  requestHelp,
  getActiveHelpRequests,
  resolveHelpRequest,
  clearAllHelpRequests,
} = require('../controllers/helpNotificationController');
const { processOrderPayment } = require('../controllers/yeahpayController');
const {
  getOrderAddons,
  addPendingOrderAddons,
  payOrderAddonsDirect,
  payOrderAddonsYeahPay,
  getAddonCollectionsReport,
} = require('../controllers/orderAddonController');
const {
  getAddons,
  createAddon,
  updateAddon,
  deleteAddon,
} = require('../controllers/addonMasterController');
const {
  applyPromoToOrder,
  removePromoFromOrder,
} = require('../controllers/promoCodeController');

const JWT_SECRET = process.env.JWT_SECRET || 'car-wash-secret-key-fallback';

// Optional auth middleware for POS actions
function optionalAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, JWT_SECRET);
      req.user = decoded;
    }
  } catch (err) {
    // Session token invalid or expired; proceed without req.user
  }
  next();
}

// 1. GET /api/carwash/paymodes - Fetch active payment modes
router.get('/paymodes', getPaymodes);

// 2. POST /api/carwash/orders - Kiosk customer booking (saves customer details)
router.post('/orders', createOrder);

// 3. GET /api/carwash/orders - Fetch orders for Staff POS queue
router.get('/orders', optionalAuth, getOrders);

// 4. GET /api/carwash/orders/:id - Fetch single order details
router.get('/orders/:id', optionalAuth, getOrderById);

// 5. PUT /api/carwash/orders/:id/payment - Update payment mode / confirm payment
router.put('/orders/:id/payment', optionalAuth, updatePayment);

// 5a. Promo Code Apply / Remove on Order
router.post('/orders/:id/apply-promo', optionalAuth, applyPromoToOrder);
router.post('/orders/:id/remove-promo', optionalAuth, removePromoFromOrder);

// 5b. POST /api/carwash/payments/yeahpay - Process YeahPay Smart Terminal Payment
router.post('/payments/yeahpay', optionalAuth, processOrderPayment);

// 5c. Additional Services (Add-ons) & Combined Additional Payment Routes
router.get('/orders/:id/addons', optionalAuth, getOrderAddons);
router.post('/orders/:id/addons/pending', optionalAuth, addPendingOrderAddons);
router.post('/orders/:id/addons/payment', optionalAuth, payOrderAddonsDirect);
router.post('/orders/:id/addons/yeahpay', optionalAuth, payOrderAddonsYeahPay);
router.get('/reports/addon-collections', optionalAuth, getAddonCollectionsReport);

// 6. PUT /api/carwash/orders/:id/status - Update order status (Cashier operations)
router.put('/orders/:id/status', optionalAuth, updateStatus);

// 7. GET /api/carwash/orders/:id/history - Get complete audit status history
router.get('/orders/:id/history', optionalAuth, getOrderHistory);

// 7b. GET /api/carwash/audit - Retrieve complete audit logs across all orders
router.get('/audit', optionalAuth, getAllOrderAuditLogs);

// 7c. GET /api/carwash/export - Export orders/transactions to CSV or JSON
router.get('/export', optionalAuth, exportCarWashData);

// ================= BAY MANAGEMENT (BayMaster ONLY) =================
// 8. GET /api/carwash/bays - Fetch all bays from dbo.BayMaster
router.get('/bays', optionalAuth, getBays);

// 9. PUT /api/carwash/bays/layout - Update bay layout positions
router.put('/bays/layout', optionalAuth, updateLayout);

// 10. GET /api/carwash/bays/:id - Fetch single bay by BayId or BayNumber
router.get('/bays/:id', optionalAuth, getBayById);

// 11. POST /api/carwash/bays - Create new bay in dbo.BayMaster
router.post('/bays', optionalAuth, createBay);

// 12. PUT /api/carwash/bays/:id - Update bay properties
router.put('/bays/:id', optionalAuth, updateBay);

// 13. PUT /api/carwash/bays/:id/status - Update bay status
router.put('/bays/:id/status', optionalAuth, updateBayStatus);

// 14. PUT /api/carwash/bays/:id/assign - Assign customer and vehicle in dbo.BayMaster
router.put('/bays/:id/assign', optionalAuth, assignBay);

// 15. PUT /api/carwash/bays/:id/release - Release bay to AVAILABLE
router.put('/bays/:id/release', optionalAuth, releaseBay);

// 15b. DELETE /api/carwash/bays/:id - Deactivate bay
router.delete('/bays/:id', optionalAuth, deleteBay);

// ================= KIOSK HELP & NOTIFICATIONS =================
// 16. POST /api/carwash/help - Kiosk customer requests assistance
router.post('/help', requestHelp);

// 17. GET /api/carwash/help - POS queries active help requests
router.get('/help', optionalAuth, getActiveHelpRequests);

// 18. PUT /api/carwash/help/:id/resolve - Cashier resolves help request
router.put('/help/:id/resolve', optionalAuth, resolveHelpRequest);

// 19. DELETE /api/carwash/help - Clear all help requests
router.delete('/help', optionalAuth, clearAllHelpRequests);

// ================= À LA CARTE / ADD-ON SERVICES =================
// 20. GET /api/carwash/addons - List add-on services
router.get('/addons', getAddons);

// 21. POST /api/carwash/addons - Create add-on service
router.post('/addons', optionalAuth, createAddon);

// 22. PUT /api/carwash/addons/:id - Update add-on service
router.put('/addons/:id', optionalAuth, updateAddon);

// 23. DELETE /api/carwash/addons/:id - Delete add-on service
router.delete('/addons/:id', optionalAuth, deleteAddon);

module.exports = router;

