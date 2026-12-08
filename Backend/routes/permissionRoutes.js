const express = require('express');
const router = express.Router();
const permissionController = require('../controllers/permissionController');
const { authenticateToken, authorizePermission } = require('../middleware/authMiddleware');

router.get('/screens', authenticateToken, permissionController.getScreens);
router.get('/my', authenticateToken, permissionController.getMyPermissions);
router.get(
  '/group/:userGroupId',
  authenticateToken,
  authorizePermission('BO_PERMISSIONS', 'canView'),
  permissionController.getGroupPermissions
);
router.put(
  '/group/:userGroupId',
  authenticateToken,
  authorizePermission('BO_PERMISSIONS', 'canEdit'),
  permissionController.updateGroupPermissions
);

module.exports = router;
