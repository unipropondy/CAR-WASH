const express = require('express');
const router = express.Router();
const userController = require('../controllers/userController');
const { authenticateToken, authorizePermission } = require('../middleware/authMiddleware');

// 1. User Groups CRUD
router.get('/groups', authenticateToken, authorizePermission('BO_USER_GROUPS', 'canView'), userController.getUserGroups);
router.post('/groups', authenticateToken, authorizePermission('BO_USER_GROUPS', 'canAdd'), userController.createUserGroup);
router.put('/groups/:id', authenticateToken, authorizePermission('BO_USER_GROUPS', 'canEdit'), userController.updateUserGroup);
router.delete('/groups/:id', authenticateToken, authorizePermission('BO_USER_GROUPS', 'canDelete'), userController.deleteUserGroup);

// 2. GET /api/users - List users with search
router.get('/', authenticateToken, authorizePermission('BO_USERS', 'canView'), userController.getUsers);

// 3. POST /api/users - Create new user
router.post('/', authenticateToken, authorizePermission('BO_USERS', 'canAdd'), userController.createUser);

// 4. PUT /api/users/:id - Update user
router.put('/:id', authenticateToken, authorizePermission('BO_USERS', 'canEdit'), userController.updateUser);

// 5. DELETE /api/users/:id - Disable or delete user
router.delete('/:id', authenticateToken, authorizePermission('BO_USERS', 'canDelete'), userController.deleteUser);

module.exports = router;

