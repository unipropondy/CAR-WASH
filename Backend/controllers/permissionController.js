const { sql, getPool } = require('../config/db');
const {
  getPermissionsForGroup,
  invalidateGroupPermissionCache,
} = require('../middleware/authMiddleware');
const { broadcastEvent } = require('../utils/socketService');

/**
 * GET /api/permissions/screens
 * List all active screens in hierarchical display order
 */
async function getScreens(req, res) {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        ScreenId,
        ScreenCode,
        ScreenName,
        ModuleName,
        ParentScreenId,
        RoutePath,
        DisplayOrder,
        IsActive
      FROM dbo.ScreenMaster
      WHERE IsActive = 1
      ORDER BY DisplayOrder ASC, ScreenName ASC;
    `);

    const screens = result.recordset.map((row) => ({
      screenId: row.ScreenId,
      screenCode: row.ScreenCode,
      screenName: row.ScreenName,
      moduleName: row.ModuleName,
      parentScreenId: row.ParentScreenId,
      routePath: row.RoutePath,
      displayOrder: row.DisplayOrder,
      isActive: Boolean(row.IsActive),
    }));

    return res.status(200).json({
      success: true,
      count: screens.length,
      data: screens,
    });
  } catch (err) {
    console.error('[permissionController.getScreens Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve screens.',
      error: err.message,
    });
  }
}

/**
 * GET /api/permissions/group/:userGroupId
 * Get full screen permission matrix for a UserGroup
 */
async function getGroupPermissions(req, res) {
  try {
    const { userGroupId } = req.params;
    if (!userGroupId) {
      return res.status(400).json({ success: false, message: 'userGroupId is required.' });
    }

    const pool = await getPool();
    const result = await pool.request()
      .input('userGroupId', sql.UniqueIdentifier, userGroupId)
      .query(`
        SELECT
          s.ScreenId,
          s.ScreenCode,
          s.ScreenName,
          s.ModuleName,
          s.ParentScreenId,
          s.RoutePath,
          s.DisplayOrder,
          ISNULL(p.CanView, 0)    AS CanView,
          ISNULL(p.CanAdd, 0)     AS CanAdd,
          ISNULL(p.CanEdit, 0)    AS CanEdit,
          ISNULL(p.CanDelete, 0)  AS CanDelete,
          ISNULL(p.CanPrint, 0)   AS CanPrint,
          ISNULL(p.CanApprove, 0) AS CanApprove
        FROM dbo.ScreenMaster s
        LEFT JOIN dbo.UserGroupScreenPermission p
          ON s.ScreenId = p.ScreenId AND p.UserGroupId = @userGroupId
        WHERE s.IsActive = 1
        ORDER BY s.DisplayOrder ASC, s.ScreenName ASC;
      `);

    const data = result.recordset.map((row) => ({
      screenId: row.ScreenId,
      screenCode: row.ScreenCode,
      screenName: row.ScreenName,
      moduleName: row.ModuleName,
      parentScreenId: row.ParentScreenId,
      routePath: row.RoutePath,
      displayOrder: row.DisplayOrder,
      canView: Boolean(row.CanView),
      canAdd: Boolean(row.CanAdd),
      canEdit: Boolean(row.CanEdit),
      canDelete: Boolean(row.CanDelete),
      canPrint: Boolean(row.CanPrint),
      canApprove: Boolean(row.CanApprove),
    }));

    return res.status(200).json({
      success: true,
      userGroupId,
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[permissionController.getGroupPermissions Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve group permissions.',
      error: err.message,
    });
  }
}

/**
 * PUT /api/permissions/group/:userGroupId
 * Bulk upsert permissions for a UserGroup
 * Body: { permissions: [{ screenId, canView, canAdd, canEdit, canDelete, canPrint, canApprove }] }
 */
async function updateGroupPermissions(req, res) {
  try {
    const { userGroupId } = req.params;
    const { permissions } = req.body || {};

    if (!userGroupId || !Array.isArray(permissions)) {
      return res.status(400).json({
        success: false,
        message: 'userGroupId and permissions array are required.',
      });
    }

    const pool = await getPool();
    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const updatedBy = req.user && req.user.userId ? req.user.userId : null;

      for (const perm of permissions) {
        if (!perm.screenId) continue;

        const canView = Boolean(perm.canView);
        // If CanView is false, force all action flags to false
        const canAdd = canView && Boolean(perm.canAdd);
        const canEdit = canView && Boolean(perm.canEdit);
        const canDelete = canView && Boolean(perm.canDelete);
        const canPrint = canView && Boolean(perm.canPrint);
        const canApprove = canView && Boolean(perm.canApprove);

        const request = new sql.Request(transaction);
        request.input('userGroupId', sql.UniqueIdentifier, userGroupId);
        request.input('screenId', sql.UniqueIdentifier, perm.screenId);
        request.input('canView', sql.Bit, canView ? 1 : 0);
        request.input('canAdd', sql.Bit, canAdd ? 1 : 0);
        request.input('canEdit', sql.Bit, canEdit ? 1 : 0);
        request.input('canDelete', sql.Bit, canDelete ? 1 : 0);
        request.input('canPrint', sql.Bit, canPrint ? 1 : 0);
        request.input('canApprove', sql.Bit, canApprove ? 1 : 0);
        request.input('updatedBy', sql.UniqueIdentifier, updatedBy);

        await request.query(`
          MERGE dbo.UserGroupScreenPermission AS target
          USING (SELECT @userGroupId AS UserGroupId, @screenId AS ScreenId) AS source
          ON target.UserGroupId = source.UserGroupId AND target.ScreenId = source.ScreenId
          WHEN MATCHED THEN
            UPDATE SET
              CanView = @canView,
              CanAdd = @canAdd,
              CanEdit = @canEdit,
              CanDelete = @canDelete,
              CanPrint = @canPrint,
              CanApprove = @canApprove,
              UpdatedBy = @updatedBy,
              UpdatedOn = SYSUTCDATETIME()
          WHEN NOT MATCHED THEN
            INSERT (UserGroupId, ScreenId, CanView, CanAdd, CanEdit, CanDelete, CanPrint, CanApprove, UpdatedBy)
            VALUES (@userGroupId, @screenId, @canView, @canAdd, @canEdit, @canDelete, @canPrint, @canApprove, @updatedBy);
        `);
      }

      await transaction.commit();
      invalidateGroupPermissionCache(userGroupId);
      broadcastEvent('PERMISSIONS_UPDATED', { userGroupId });

      return res.status(200).json({
        success: true,
        message: 'Permissions updated successfully.',
      });
    } catch (txErr) {
      await transaction.rollback();
      throw txErr;
    }
  } catch (err) {
    console.error('[permissionController.updateGroupPermissions Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update group permissions.',
      error: err.message,
    });
  }
}

/**
 * GET /api/permissions/my
 * Get current authenticated user's effective permissions map
 */
async function getMyPermissions(req, res) {
  try {
    const userGroupId = req.user && req.user.userGroupId;
    if (!userGroupId) {
      return res.status(200).json({ success: true, data: {} });
    }

    const permissions = await getPermissionsForGroup(userGroupId);
    return res.status(200).json({
      success: true,
      data: permissions,
    });
  } catch (err) {
    console.error('[permissionController.getMyPermissions Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve user permissions.',
      error: err.message,
    });
  }
}

module.exports = {
  getScreens,
  getGroupPermissions,
  updateGroupPermissions,
  getMyPermissions,
};
