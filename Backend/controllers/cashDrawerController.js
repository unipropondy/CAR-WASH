const { getPool, sql } = require('../config/db');
const { triggerPhysicalDrawerOpen } = require('../services/cashDrawerService');
const { verifyPassword } = require('../services/authService');

async function getDrawerSettingsRow(pool) {
  const res = await pool.request().query(`
    SELECT TOP 1
      SettingId, IsEnabled, OutletName, UpdatedBy, UpdatedByUserId, UpdatedAt
    FROM dbo.CashDrawerSettings WITH (NOLOCK)
    ORDER BY SettingId ASC;
  `);
  return res.recordset[0] || {
    SettingId: null,
    IsEnabled: false,
    OutletName: 'REDBAY CAR WASH',
    UpdatedBy: 'SYSTEM',
    UpdatedByUserId: 'SYSTEM',
    UpdatedAt: null,
  };
}

async function writeActivityLog(pool, entry) {
  await pool.request()
    .input('userId', sql.NVarChar(100), String(entry.userId || 'UNKNOWN'))
    .input('username', sql.NVarChar(100), String(entry.username || 'UNKNOWN'))
    .input('actionType', sql.NVarChar(60), String(entry.actionType || 'Manual Drawer Opening'))
    .input('actionReason', sql.NVarChar(100), String(entry.actionReason || 'Other'))
    .input('amount', sql.Decimal(18, 2), entry.amount != null && entry.amount !== '' && Number.isFinite(Number(entry.amount)) ? Number(entry.amount) : null)
    .input('remarks', sql.NVarChar(500), entry.remarks ? String(entry.remarks).trim() : null)
    .input('source', sql.NVarChar(40), String(entry.source || 'POS'))
    .input('terminal', sql.NVarChar(100), entry.terminal ? String(entry.terminal).trim() : 'REDBAY CAR WASH')
    .input('status', sql.NVarChar(20), String(entry.status || 'SUCCESS'))
    .input('errorMessage', sql.NVarChar(500), entry.errorMessage ? String(entry.errorMessage).trim() : null)
    .query(`
      INSERT INTO dbo.CashDrawerActivityLog (
        UserId, Username, ActionType, ActionReason, Amount, Remarks,
        Source, Terminal, Status, ErrorMessage, CreatedAt
      )
      VALUES (
        @userId, @username, @actionType, @actionReason, @amount, @remarks,
        @source, @terminal, @status, @errorMessage, SYSDATETIME()
      );
    `);
}

/**
 * GET /api/cash-drawer/config
 */
async function getConfig(req, res) {
  try {
    const pool = await getPool();
    const row = await getDrawerSettingsRow(pool);
    return res.status(200).json({
      success: true,
      data: {
        settingId: row.SettingId,
        isEnabled: Boolean(row.IsEnabled),
        outletName: row.OutletName || 'REDBAY CAR WASH',
        updatedBy: row.UpdatedBy || 'SYSTEM',
        updatedByUserId: row.UpdatedByUserId || 'SYSTEM',
        updatedAt: row.UpdatedAt || null,
      },
    });
  } catch (err) {
    console.error('[CashDrawer getConfig Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to load Cash Drawer configuration',
      error: err.message,
    });
  }
}

/**
 * PUT /api/cash-drawer/config
 */
async function updateConfig(req, res) {
  try {
    const pool = await getPool();
    const { isEnabled, outletName } = req.body || {};
    if (typeof isEnabled !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'isEnabled boolean field is required.',
      });
    }

    const username = req.user?.userName || req.user?.fullName || 'ADMIN';
    const userId = String(req.user?.userId || req.user?.userName || 'ADMIN');
    const safeOutlet = outletName ? String(outletName).trim() : 'REDBAY CAR WASH';

    const existing = await getDrawerSettingsRow(pool);
    let updatedRow;
    if (existing.SettingId) {
      const upd = await pool.request()
        .input('id', sql.Int, existing.SettingId)
        .input('isEnabled', sql.Bit, isEnabled ? 1 : 0)
        .input('outletName', sql.NVarChar(100), safeOutlet)
        .input('updatedBy', sql.NVarChar(100), username)
        .input('updatedByUserId', sql.NVarChar(100), userId)
        .query(`
          UPDATE dbo.CashDrawerSettings
          SET
            IsEnabled = @isEnabled,
            OutletName = @outletName,
            UpdatedBy = @updatedBy,
            UpdatedByUserId = @updatedByUserId,
            UpdatedAt = SYSDATETIME()
          OUTPUT INSERTED.*
          WHERE SettingId = @id;
        `);
      updatedRow = upd.recordset[0];
    } else {
      const ins = await pool.request()
        .input('isEnabled', sql.Bit, isEnabled ? 1 : 0)
        .input('outletName', sql.NVarChar(100), safeOutlet)
        .input('updatedBy', sql.NVarChar(100), username)
        .input('updatedByUserId', sql.NVarChar(100), userId)
        .query(`
          INSERT INTO dbo.CashDrawerSettings (IsEnabled, OutletName, UpdatedBy, UpdatedByUserId, UpdatedAt)
          OUTPUT INSERTED.*
          VALUES (@isEnabled, @outletName, @updatedBy, @updatedByUserId, SYSDATETIME());
        `);
      updatedRow = ins.recordset[0];
    }

    await writeActivityLog(pool, {
      userId,
      username,
      actionType: isEnabled ? 'Cash Drawer Enabled' : 'Cash Drawer Disabled',
      actionReason: isEnabled ? 'Enabled in Backoffice' : 'Disabled in Backoffice',
      amount: null,
      remarks: `Cash Drawer turned ${isEnabled ? 'ON' : 'OFF'} via Backoffice configuration.`,
      source: 'Backoffice',
      terminal: safeOutlet,
      status: 'Success',
    });

    return res.status(200).json({
      success: true,
      message: `Cash Drawer ${isEnabled ? 'enabled' : 'disabled'} successfully.`,
      data: {
        settingId: updatedRow.SettingId,
        isEnabled: Boolean(updatedRow.IsEnabled),
        outletName: updatedRow.OutletName || safeOutlet,
        updatedBy: updatedRow.UpdatedBy,
        updatedByUserId: updatedRow.UpdatedByUserId,
        updatedAt: updatedRow.UpdatedAt,
      },
    });
  } catch (err) {
    console.error('[CashDrawer updateConfig Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update Cash Drawer configuration',
      error: err.message,
    });
  }
}

/**
 * POST /api/cash-drawer/open
 * Validates Cash Drawer enabled status, required remarks for "Other",
 * dispatches physical ESC/POS pulse, and records audit log (Success or Failed).
 */
async function openDrawer(req, res) {
  try {
    const pool = await getPool();
    const {
      actionType = 'Manual Drawer Opening',
      actionReason = 'Drawer Check',
      amount = null,
      remarks = '',
      source = 'POS',
    } = req.body || {};

    const username = req.user?.userName || req.user?.fullName || req.body?.username || 'CASHIER';
    const userId = String(req.user?.userId || req.user?.userName || req.body?.userId || username);
    const trimmedReason = String(actionReason || '').trim();
    const trimmedRemarks = String(remarks || '').trim();

    // Server-side validation: Remarks mandatory for "Other"
    if (trimmedReason.toLowerCase() === 'other' && !trimmedRemarks) {
      return res.status(400).json({
        success: false,
        message: 'Remarks are mandatory when opening the drawer for "Other".',
      });
    }

    // Validate Cash Drawer is enabled in DB
    const settings = await getDrawerSettingsRow(pool);
    if (!settings.IsEnabled) {
      return res.status(403).json({
        success: false,
        disabled: true,
        message: 'Cash Drawer is currently disabled in Backoffice configuration.',
      });
    }

    // If Android APK already dispatched the physical ESC/POS pulse directly via local printer (LAN/SUNMI/USB),
    // record the real hardware result without sending a duplicate backend TCP pulse.
    if (req.body?.clientHardwareHandled === true && req.body?.clientHardwareSuccess === true) {
      const clientTerminal = String(req.body?.clientTerminal || settings.OutletName || 'Android APK Printer').trim();
      await writeActivityLog(pool, {
        userId,
        username,
        actionType,
        actionReason: trimmedReason || actionType,
        amount,
        remarks: trimmedRemarks || null,
        source,
        terminal: clientTerminal,
        status: 'Success',
      });

      return res.status(200).json({
        success: true,
        opened: true,
        terminal: clientTerminal,
        message: `Cash drawer opened successfully via ${clientTerminal}.`,
      });
    }

    // Send physical hardware ESC/POS pulse from backend
    const hwRes = await triggerPhysicalDrawerOpen(pool);

    if (!hwRes.success) {
      await writeActivityLog(pool, {
        userId,
        username,
        actionType: 'Drawer Opening Failed',
        actionReason: trimmedReason || actionType,
        amount,
        remarks: trimmedRemarks || null,
        source,
        terminal: hwRes.terminal || settings.OutletName || 'REDBAY CAR WASH',
        status: 'Failed',
        errorMessage: hwRes.error,
      });

      return res.status(502).json({
        success: false,
        opened: false,
        terminal: hwRes.terminal,
        message: hwRes.error || 'Failed to open physical cash drawer.',
      });
    }

    await writeActivityLog(pool, {
      userId,
      username,
      actionType,
      actionReason: trimmedReason || actionType,
      amount,
      remarks: trimmedRemarks || null,
      source,
      terminal: hwRes.terminal || settings.OutletName || 'REDBAY CAR WASH',
      status: 'Success',
    });

    return res.status(200).json({
      success: true,
      opened: true,
      terminal: hwRes.terminal,
      message: `Cash drawer opened successfully via ${hwRes.terminal}.`,
    });
  } catch (err) {
    console.error('[CashDrawer openDrawer Error]', err);
    return res.status(500).json({
      success: false,
      opened: false,
      message: err.message || 'Error while triggering cash drawer.',
    });
  }
}

/**
 * GET /api/cash-drawer/logs
 * Supports fromDate, toDate, user, actionType, page, limit filters.
 */
async function getLogs(req, res) {
  try {
    const pool = await getPool();
    const {
      fromDate = '',
      toDate = '',
      user = '',
      actionType = '',
      page = 1,
      limit = 20,
    } = req.query || {};

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const offset = (safePage - 1) * safeLimit;

    const where = [];
    const reqBase = pool.request();
    const reqCount = pool.request();

    if (fromDate && String(fromDate).trim()) {
      reqBase.input('fromDate', sql.Date, String(fromDate).trim());
      reqCount.input('fromDate', sql.Date, String(fromDate).trim());
      where.push('CAST(CreatedAt AS DATE) >= @fromDate');
    }
    if (toDate && String(toDate).trim()) {
      reqBase.input('toDate', sql.Date, String(toDate).trim());
      reqCount.input('toDate', sql.Date, String(toDate).trim());
      where.push('CAST(CreatedAt AS DATE) <= @toDate');
    }
    if (user && String(user).trim()) {
      const kw = `%${String(user).trim()}%`;
      reqBase.input('userKw', sql.NVarChar(100), kw);
      reqCount.input('userKw', sql.NVarChar(100), kw);
      where.push('(Username LIKE @userKw OR UserId LIKE @userKw)');
    }
    if (actionType && String(actionType).trim() && String(actionType).trim() !== 'ALL') {
      reqBase.input('actionType', sql.NVarChar(60), String(actionType).trim());
      reqCount.input('actionType', sql.NVarChar(60), String(actionType).trim());
      where.push('(ActionType = @actionType OR ActionReason = @actionType)');
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countRes = await reqCount.query(`
      SELECT COUNT(*) AS Total FROM dbo.CashDrawerActivityLog WITH (NOLOCK) ${whereClause};
    `);
    const total = Number(countRes.recordset[0]?.Total || 0);

    const listRes = await reqBase.query(`
      SELECT
        LogId, UserId, Username, ActionType, ActionReason, Amount, Remarks,
        Source, Terminal, Status, ErrorMessage, CreatedAt
      FROM dbo.CashDrawerActivityLog WITH (NOLOCK)
      ${whereClause}
      ORDER BY CreatedAt DESC, LogId DESC
      OFFSET ${offset} ROWS FETCH NEXT ${safeLimit} ROWS ONLY;
    `);

    const items = listRes.recordset.map((r) => ({
      logId: r.LogId,
      userId: r.UserId,
      username: r.Username,
      actionType: r.ActionType,
      actionReason: r.ActionReason,
      amount: r.Amount != null ? Number(r.Amount) : null,
      remarks: r.Remarks || '',
      source: r.Source || 'POS',
      terminal: r.Terminal || 'REDBAY CAR WASH',
      status: r.Status || 'Success',
      errorMessage: r.ErrorMessage || null,
      createdAt: r.CreatedAt,
    }));

    return res.status(200).json({
      success: true,
      data: items,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
      },
    });
  } catch (err) {
    console.error('[CashDrawer getLogs Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to load Cash Drawer activity logs',
      error: err.message,
    });
  }
}

/**
 * POST /api/cash-drawer/verify-admin
 * Verifies an admin / owner / manager / backoffice password against dbo.UserMaster
 * before allowing access to the full Cash Drawer Activity Audit log.
 */
async function verifyAdminPassword(req, res) {
  try {
    const password = String(req.body?.password || '').trim();
    if (!password) {
      return res.status(400).json({ success: false, message: 'Admin password is required.' });
    }

    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        u.UserId,
        u.UserName,
        u.UserPassword,
        g.UserGroupCode,
        g.UserGroupName
      FROM dbo.UserMaster u WITH (NOLOCK)
      LEFT JOIN dbo.UserGroupMaster g WITH (NOLOCK) ON u.UserGroupid = g.UserGroupId
      WHERE ISNULL(u.IsDisabled, 0) = 0
        AND ISNULL(g.isActive, 1) = 1
        AND (
          UPPER(ISNULL(g.UserGroupCode, '')) IN ('ADMIN', 'OWNER', 'MANAGER', 'SUPER', 'BACKOFFICE', 'GRP_003')
          OR UPPER(ISNULL(g.UserGroupName, '')) LIKE '%ADMIN%'
          OR UPPER(ISNULL(g.UserGroupName, '')) LIKE '%OWNER%'
          OR UPPER(ISNULL(g.UserGroupName, '')) LIKE '%MANAGER%'
          OR UPPER(ISNULL(g.UserGroupName, '')) LIKE '%BACK OFFICE%'
        );
    `);

    const matched = (result.recordset || []).find((row) =>
      verifyPassword(password, row.UserPassword)
    );

    if (!matched) {
      return res.status(401).json({
        success: false,
        message: 'Invalid admin password. Please try again.',
      });
    }

    return res.status(200).json({
      success: true,
      verifiedBy: matched.UserName ? String(matched.UserName).trim() : 'ADMIN',
      message: 'Admin verified.',
    });
  } catch (err) {
    console.error('[CashDrawer verifyAdminPassword Error]', err);
    return res.status(500).json({
      success: false,
      message: err.message || 'Failed to verify admin password.',
    });
  }
}

module.exports = {
  getConfig,
  updateConfig,
  openDrawer,
  getLogs,
  verifyAdminPassword,
};
