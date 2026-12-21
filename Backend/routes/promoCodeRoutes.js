const express = require('express');
const router = express.Router();
const { authenticateToken, authorizePermission } = require('../middleware/authMiddleware');
const {
  listPromoCodes,
  getPromoCodeById,
  createPromoCode,
  updatePromoCode,
  togglePromoCode,
  validatePromoCodeEndpoint,
} = require('../controllers/promoCodeController');

// Public validation endpoint (Kiosk & POS)
router.post('/validate', validatePromoCodeEndpoint);

// Backoffice CRUD endpoints (protected by existing JWT auth & RBAC)
router.get('/', authenticateToken, authorizePermission('BO_PROMO_CODES', 'canView'), listPromoCodes);
router.get('/:id', authenticateToken, authorizePermission('BO_PROMO_CODES', 'canView'), getPromoCodeById);
router.post('/', authenticateToken, authorizePermission('BO_PROMO_CODES', 'canAdd'), createPromoCode);
router.put('/:id', authenticateToken, authorizePermission('BO_PROMO_CODES', 'canEdit'), updatePromoCode);
router.patch('/:id/toggle', authenticateToken, authorizePermission('BO_PROMO_CODES', 'canEdit'), togglePromoCode);

module.exports = router;
