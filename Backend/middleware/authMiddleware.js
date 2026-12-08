const jwt = require('jsonwebtoken');
const { sql, getPool } = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'car-wash-secret-key-fallback';

// In-memory cache: userGroupId -> { expiresAt: number, permissions: Record<string, object> }
const permissionCache = new Map();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds

function invalidateGroupPermissionCache(userGroupId) {
  if (userGroupId) {
    permissionCache.delete(String(userGroupId).toUpperCase());
  } else {
    permissionCache.clear();
  }
}

/**
 * Load permissions map for a given UserGroupId from SQL Server (with 60s cache).
 * Returns: { [screenCode]: { canView, canAdd, canEdit, canDelete, canPrint, canApprove } }
 */
async function getPermissionsForGroup(userGroupId) {
  if (!userGroupId) return {};
  const cacheKey = String(userGroupId).toUpperCase();
  const cached = permissionCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.permissions;
  }

  const pool = await getPool();
  const result = await pool.request()
    .input('userGroupId', sql.UniqueIdentifier, userGroupId)
    .query(`
      SELECT
        s.ScreenCode,
        ISNULL(p.CanView, 0)    AS CanView,
        ISNULL(p.CanAdd, 0)     AS CanAdd,
        ISNULL(p.CanEdit, 0)    AS CanEdit,
        ISNULL(p.CanDelete, 0)  AS CanDelete,
        ISNULL(p.CanPrint, 0)   AS CanPrint,
        ISNULL(p.CanApprove, 0) AS CanApprove
      FROM dbo.ScreenMaster s
      LEFT JOIN dbo.UserGroupScreenPermission p
        ON s.ScreenId = p.ScreenId AND p.UserGroupId = @userGroupId
      WHERE s.IsActive = 1;
    `);

  const permissions = {};
  for (const row of result.recordset) {
    permissions[row.ScreenCode] = {
      canView: Boolean(row.CanView),
      canAdd: Boolean(row.CanAdd),
      canEdit: Boolean(row.CanEdit),
      canDelete: Boolean(row.CanDelete),
      canPrint: Boolean(row.CanPrint),
      canApprove: Boolean(row.CanApprove),
    };
  }

  permissionCache.set(cacheKey, {
    expiresAt: Date.now() + CACHE_TTL_MS,
    permissions,
  });

  return permissions;
}

/**
 * Strict JWT authentication middleware.
 * Rejects 401 if token is missing, invalid, or expired.
 */
function authenticateToken(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Please log in.',
      });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired session. Please log in again.',
    });
  }
}

/**
 * Action-level authorization middleware.
 * Usage: router.post('/', authenticateToken, authorizePermission('BO_USERS', 'canAdd'), handler)
 */
function authorizePermission(screenCode, action = 'canView') {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required.',
        });
      }

      const groupCode = String(req.user.userGroupCode || '').trim().toUpperCase();
      if (groupCode === 'ADMIN') {
        return next();
      }

      if (!req.user.userGroupId) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: no user group assigned.',
        });
      }

      const permissions = await getPermissionsForGroup(req.user.userGroupId);
      const hasAnyTrue = Object.values(permissions).some(
        (p) => p.canView || p.canAdd || p.canEdit || p.canDelete || p.canPrint || p.canApprove
      );

      // Backward compatibility: if no permissions have been configured yet for this Backoffice/Owner group, allow
      if (
        !hasAnyTrue &&
        (groupCode === 'OWNER' ||
          groupCode === 'BACKOFFICE' ||
          groupCode === 'BACK OFFICE' ||
          groupCode === 'GRP_003')
      ) {
        return next();
      }

      const screenPerm = permissions[screenCode];

      if (!screenPerm || !screenPerm[action]) {
        return res.status(403).json({
          success: false,
          message: `Access denied: insufficient permissions for ${screenCode} (${action}).`,
        });
      }

      return next();
    } catch (err) {
      console.error('[authorizePermission Error]', err);
      return res.status(500).json({
        success: false,
        message: 'Failed to verify permissions.',
      });
    }
  };
}

module.exports = {
  authenticateToken,
  authorizePermission,
  getPermissionsForGroup,
  invalidateGroupPermissionCache,
};
