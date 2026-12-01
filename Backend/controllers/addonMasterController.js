const { getPool, sql } = require('../config/db');

const VALID_MAPPING_STATUSES = new Set([
  'RECOMMENDED',
  'OPTIONAL',
  'EXTERIOR',
  'INTERIOR',
  'ALREADY_INCLUDED',
  'NOT_AVAILABLE',
]);

let statusConstraintChecked = false;
async function ensureStatusConstraint(pool) {
  if (statusConstraintChecked) return;
  try {
    await pool.request().query(`
      IF EXISTS (
        SELECT 1 FROM sys.check_constraints
        WHERE name = 'CK_ServicePackageAddonMapping_Status'
          AND parent_object_id = OBJECT_ID('dbo.ServicePackageAddonMapping')
          AND definition NOT LIKE '%EXTERIOR%'
      )
      BEGIN
        ALTER TABLE dbo.ServicePackageAddonMapping DROP CONSTRAINT CK_ServicePackageAddonMapping_Status;
        ALTER TABLE dbo.ServicePackageAddonMapping
        ADD CONSTRAINT CK_ServicePackageAddonMapping_Status
          CHECK (Status IN ('RECOMMENDED', 'OPTIONAL', 'EXTERIOR', 'INTERIOR', 'ALREADY_INCLUDED', 'NOT_AVAILABLE'));
      END
    `);
    statusConstraintChecked = true;
  } catch (err) {
    console.warn('[AddonController] Could not update status check constraint:', err.message);
  }
}

/**
 * Normalize package-addon mapping status string to one of the 4 canonical values,
 * or return null when empty/unconfigured/invalid (never force a default status).
 */
function normalizeMappingStatus(rawStatus) {
  if (!rawStatus) return null;
  const normalized = String(rawStatus)
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  if (VALID_MAPPING_STATUSES.has(normalized)) return normalized;
  return null;
}

/**
 * Upsert a single package-addon mapping row.
 */
async function upsertPackageMapping(pool, addonId, packageId, status, isActive, displayOrder) {
  await pool
    .request()
    .input('addonId', sql.Int, addonId)
    .input('pkgId', sql.Int, packageId)
    .input('status', sql.NVarChar(30), status)
    .input('isActive', sql.Bit, isActive ? 1 : 0)
    .input('displayOrder', sql.Int, displayOrder)
    .query(`
      IF EXISTS (SELECT 1 FROM dbo.ServicePackageAddonMapping WHERE AddonId = @addonId AND PackageId = @pkgId)
      BEGIN
        UPDATE dbo.ServicePackageAddonMapping
        SET Status = @status,
            IsActive = @isActive,
            DisplayOrder = @displayOrder,
            UpdatedAt = GETDATE()
        WHERE AddonId = @addonId AND PackageId = @pkgId;
      END
      ELSE
      BEGIN
        INSERT INTO dbo.ServicePackageAddonMapping (AddonId, PackageId, Status, IsActive, DisplayOrder, CreatedAt, UpdatedAt)
        VALUES (@addonId, @pkgId, @status, @isActive, @displayOrder, GETDATE(), GETDATE());
      END
    `);
}

/**
 * Sync package mappings for an add-on from either structured `packageMappings` or legacy `packageIds`.
 */
async function syncPackageMappings(pool, addonId, packageMappings, packageIds, defaultDisplayOrder = 1) {
  await ensureStatusConstraint(pool);
  if (Array.isArray(packageMappings)) {
    const deduped = new Map();
    for (const item of packageMappings) {
      const pId = parseInt(item?.packageId, 10);
      const status = normalizeMappingStatus(item?.status);
      if (isNaN(pId) || !status) continue;
      deduped.set(pId, {
        packageId: pId,
        status,
        isActive: item.isActive !== undefined ? Boolean(item.isActive) : true,
        displayOrder: isNaN(parseInt(item.displayOrder, 10))
          ? defaultDisplayOrder
          : parseInt(item.displayOrder, 10),
      });
    }

    for (const mapping of deduped.values()) {
      await upsertPackageMapping(
        pool,
        addonId,
        mapping.packageId,
        mapping.status,
        mapping.isActive,
        mapping.displayOrder
      );
    }

    // Remove mappings for packages no longer present in the submitted configuration
    const existingRes = await pool
      .request()
      .input('addonId', sql.Int, addonId)
      .query(`SELECT PackageId FROM dbo.ServicePackageAddonMapping WHERE AddonId = @addonId;`);

    for (const row of existingRes.recordset) {
      if (!deduped.has(row.PackageId)) {
        await pool
          .request()
          .input('addonId', sql.Int, addonId)
          .input('pkgId', sql.Int, row.PackageId)
          .query(`DELETE FROM dbo.ServicePackageAddonMapping WHERE AddonId = @addonId AND PackageId = @pkgId;`);
      }
    }
    return;
  }

  // Backward-compatible legacy `packageIds` array handling
  if (Array.isArray(packageIds)) {
    const validIds = new Set(
      packageIds.map((id) => parseInt(id, 10)).filter((id) => !isNaN(id))
    );

    const existingRes = await pool
      .request()
      .input('addonId', sql.Int, addonId)
      .query(`SELECT PackageId, Status, IsActive, DisplayOrder FROM dbo.ServicePackageAddonMapping WHERE AddonId = @addonId;`);

    const existingMap = new Map();
    for (const row of existingRes.recordset) {
      existingMap.set(row.PackageId, row);
    }

    for (const pId of validIds) {
      const prev = existingMap.get(pId);
      const status = prev && prev.Status !== 'NOT_AVAILABLE' ? prev.Status : 'OPTIONAL';
      await upsertPackageMapping(
        pool,
        addonId,
        pId,
        status,
        true,
        prev ? prev.DisplayOrder : defaultDisplayOrder
      );
    }

    for (const prevPkgId of existingMap.keys()) {
      if (!validIds.has(prevPkgId)) {
        await pool
          .request()
          .input('addonId', sql.Int, addonId)
          .input('pkgId', sql.Int, prevPkgId)
          .query(`DELETE FROM dbo.ServicePackageAddonMapping WHERE AddonId = @addonId AND PackageId = @pkgId;`);
      }
    }
  }
}

/**
 * GET /api/carwash/addons or /api/service-addons
 * Query: ?activeOnly=true&packageId=1&includeNotAvailable=false
 */
exports.getAddons = async (req, res) => {
  try {
    const { activeOnly, packageId, includeNotAvailable } = req.query;
    const pool = await getPool();

    const request = pool.request();
    const whereClauses = [];

    if (activeOnly === 'true' || activeOnly === true) {
      whereClauses.push('a.IsActive = 1');
    }

    const parsedPkgId = packageId ? parseInt(packageId, 10) : NaN;
    const hasPackageFilter = !isNaN(parsedPkgId);

    let query;
    if (hasPackageFilter) {
      request.input('packageId', sql.Int, parsedPkgId);
      whereClauses.push('m.IsActive = 1');
      if (includeNotAvailable !== 'true') {
        whereClauses.push("m.Status IN ('RECOMMENDED', 'OPTIONAL', 'EXTERIOR', 'INTERIOR', 'ALREADY_INCLUDED')");
      }

      query = `
        SELECT
          a.AddonId AS addonId,
          a.AddonCode AS addonCode,
          a.AddonName AS addonName,
          a.Category AS category,
          a.CustomerPrice AS customerPrice,
          a.DealerPrice AS dealerPrice,
          a.Icon AS icon,
          a.Description AS description,
          a.DisplayOrder AS displayOrder,
          a.IsActive AS isActive,
          a.CreatedDate AS createdDate,
          a.ModifiedDate AS modifiedDate,
          m.MappingId AS mappingId,
          m.Status AS packageStatus,
          m.DisplayOrder AS mappingDisplayOrder
        FROM dbo.ServiceAddonMaster a WITH (NOLOCK)
        INNER JOIN dbo.ServicePackageAddonMapping m WITH (NOLOCK)
          ON m.AddonId = a.AddonId AND m.PackageId = @packageId
      `;

      if (whereClauses.length > 0) {
        query += ` WHERE ` + whereClauses.join(' AND ');
      }

      query += `
        ORDER BY
          CASE m.Status
            WHEN 'RECOMMENDED' THEN 0
            WHEN 'INTERIOR' THEN 1
            WHEN 'EXTERIOR' THEN 2
            WHEN 'OPTIONAL' THEN 3
            WHEN 'ALREADY_INCLUDED' THEN 4
            ELSE 5
          END ASC,
          ISNULL(m.DisplayOrder, a.DisplayOrder) ASC,
          a.DisplayOrder ASC,
          a.AddonName ASC;
      `;
    } else {
      query = `
        SELECT
          a.AddonId AS addonId,
          a.AddonCode AS addonCode,
          a.AddonName AS addonName,
          a.Category AS category,
          a.CustomerPrice AS customerPrice,
          a.DealerPrice AS dealerPrice,
          a.Icon AS icon,
          a.Description AS description,
          a.DisplayOrder AS displayOrder,
          a.IsActive AS isActive,
          a.CreatedDate AS createdDate,
          a.ModifiedDate AS modifiedDate
        FROM dbo.ServiceAddonMaster a WITH (NOLOCK)
      `;

      if (whereClauses.length > 0) {
        query += ` WHERE ` + whereClauses.join(' AND ');
      }

      query += ` ORDER BY a.Category ASC, a.DisplayOrder ASC, a.AddonName ASC;`;
    }

    const result = await request.query(query);

    // Fetch all package mappings for backoffice & metadata enrichment
    const mappingResult = await pool.request().query(`
      SELECT
        m.MappingId,
        m.AddonId,
        m.PackageId,
        m.Status,
        m.IsActive,
        m.DisplayOrder,
        p.PackageName,
        p.PackageCode
      FROM dbo.ServicePackageAddonMapping m WITH (NOLOCK)
      JOIN dbo.ServicePackageMaster p WITH (NOLOCK) ON p.PackageId = m.PackageId
      ORDER BY p.DisplayOrder ASC, p.PackageName ASC;
    `);

    const packageMap = {};
    for (const row of mappingResult.recordset) {
      if (!packageMap[row.AddonId]) {
        packageMap[row.AddonId] = { ids: [], names: [], codes: [], mappings: [] };
      }
      const status = normalizeMappingStatus(row.Status);
      if (!status) continue;
      const isMappingActive = Boolean(row.IsActive);

      packageMap[row.AddonId].mappings.push({
        mappingId: row.MappingId,
        packageId: row.PackageId,
        packageName: row.PackageName,
        packageCode: row.PackageCode,
        status,
        isActive: isMappingActive,
        displayOrder: row.DisplayOrder ?? 1,
      });

      if (isMappingActive && status !== 'NOT_AVAILABLE') {
        packageMap[row.AddonId].ids.push(row.PackageId);
        packageMap[row.AddonId].names.push(row.PackageName);
        if (row.PackageCode) packageMap[row.AddonId].codes.push(row.PackageCode);
      }
    }

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset.map((row) => ({
        ...row,
        customerPrice: Number(row.customerPrice),
        dealerPrice: Number(row.dealerPrice),
        isActive: Boolean(row.isActive),
        packageStatus: row.packageStatus ? (normalizeMappingStatus(row.packageStatus) || undefined) : undefined,
        packageIds: packageMap[row.addonId]?.ids || [],
        packageNames: packageMap[row.addonId]?.names || [],
        packageCodes: packageMap[row.addonId]?.codes || [],
        packageMappings: packageMap[row.addonId]?.mappings || [],
      })),
    });
  } catch (error) {
    console.error('[AddonController] getAddons error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve add-on services.',
      error: error.message,
    });
  }
};

/**
 * POST /api/carwash/addons
 */
exports.createAddon = async (req, res) => {
  try {
    const {
      addonCode,
      addonName,
      category,
      customerPrice,
      dealerPrice,
      icon,
      description,
      displayOrder,
      isActive,
      packageIds,
      packageMappings,
    } = req.body;

    if (!addonCode || !addonName) {
      return res.status(400).json({
        success: false,
        message: 'addonCode and addonName are required.',
      });
    }

    const pool = await getPool();

    const normalizedCode = addonCode.trim().toUpperCase().replace(/\s+/g, '_');
    const cat = (category || 'EXTERIOR').trim().toUpperCase();
    const cPrice = isNaN(parseFloat(customerPrice)) ? 0.0 : parseFloat(customerPrice);
    const dPrice = isNaN(parseFloat(dealerPrice)) ? cPrice * 0.75 : parseFloat(dealerPrice);
    const order = isNaN(parseInt(displayOrder, 10)) ? 1 : parseInt(displayOrder, 10);
    const active = isActive !== undefined ? (isActive ? 1 : 0) : 1;
    const defaultIcon = cat === 'RECOMMENDED' ? 'star-outline' : cat === 'INTERIOR' ? 'sparkles-outline' : 'water-outline';

    // Check duplicate code
    const dupCheck = await pool
      .request()
      .input('code', sql.NVarChar(50), normalizedCode)
      .query(`SELECT TOP 1 AddonId FROM dbo.ServiceAddonMaster WITH (NOLOCK) WHERE AddonCode = @code;`);

    if (dupCheck.recordset.length > 0) {
      return res.status(409).json({
        success: false,
        message: `Addon code "${normalizedCode}" already exists.`,
      });
    }

    const insertResult = await pool
      .request()
      .input('code', sql.NVarChar(50), normalizedCode)
      .input('name', sql.NVarChar(150), addonName.trim())
      .input('cat', sql.NVarChar(30), cat)
      .input('cPrice', sql.Decimal(10, 2), cPrice)
      .input('dPrice', sql.Decimal(10, 2), dPrice)
      .input('icon', sql.NVarChar(50), icon || defaultIcon)
      .input('desc', sql.NVarChar(500), description ? description.trim() : null)
      .input('order', sql.Int, order)
      .input('isActive', sql.Bit, active)
      .query(`
        INSERT INTO dbo.ServiceAddonMaster (
          AddonCode, AddonName, Category, CustomerPrice, DealerPrice, Icon, Description, DisplayOrder, IsActive, CreatedDate
        )
        OUTPUT INSERTED.AddonId
        VALUES (
          @code, @name, @cat, @cPrice, @dPrice, @icon, @desc, @order, @isActive, GETDATE()
        );
      `);

    const newAddonId = insertResult.recordset[0].AddonId;

    await syncPackageMappings(pool, newAddonId, packageMappings, packageIds, order);

    return res.status(201).json({
      success: true,
      message: 'Add-on service created successfully.',
      addonId: newAddonId,
    });
  } catch (error) {
    console.error('[AddonController] createAddon error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create add-on service.',
      error: error.message,
    });
  }
};

/**
 * PUT /api/carwash/addons/:id
 */
exports.updateAddon = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      addonCode,
      addonName,
      category,
      customerPrice,
      dealerPrice,
      icon,
      description,
      displayOrder,
      isActive,
      packageIds,
      packageMappings,
    } = req.body;

    const pool = await getPool();
    const addonId = parseInt(id, 10);
    if (isNaN(addonId)) {
      return res.status(400).json({ success: false, message: 'Invalid addon ID.' });
    }

    const cat = (category || 'EXTERIOR').trim().toUpperCase();
    const cPrice = isNaN(parseFloat(customerPrice)) ? 0.0 : parseFloat(customerPrice);
    const dPrice = isNaN(parseFloat(dealerPrice)) ? cPrice * 0.75 : parseFloat(dealerPrice);
    const order = isNaN(parseInt(displayOrder, 10)) ? 1 : parseInt(displayOrder, 10);
    const active = isActive !== undefined ? (isActive ? 1 : 0) : 1;
    const defaultIcon = cat === 'RECOMMENDED' ? 'star-outline' : cat === 'INTERIOR' ? 'sparkles-outline' : 'water-outline';

    const updateReq = pool.request();
    updateReq.input('id', sql.Int, addonId);
    updateReq.input('name', sql.NVarChar(150), addonName ? addonName.trim() : '');
    updateReq.input('cat', sql.NVarChar(30), cat);
    updateReq.input('cPrice', sql.Decimal(10, 2), cPrice);
    updateReq.input('dPrice', sql.Decimal(10, 2), dPrice);
    updateReq.input('icon', sql.NVarChar(50), icon || defaultIcon);
    updateReq.input('desc', sql.NVarChar(500), description !== undefined ? (description ? description.trim() : null) : null);
    updateReq.input('order', sql.Int, order);
    updateReq.input('isActive', sql.Bit, active);

    let query = `
      UPDATE dbo.ServiceAddonMaster
      SET AddonName = @name,
          Category = @cat,
          CustomerPrice = @cPrice,
          DealerPrice = @dPrice,
          Icon = @icon,
          Description = @desc,
          DisplayOrder = @order,
          IsActive = @isActive,
          ModifiedDate = GETDATE()
    `;

    if (addonCode) {
      updateReq.input('code', sql.NVarChar(50), addonCode.trim().toUpperCase().replace(/\s+/g, '_'));
      query += `, AddonCode = @code `;
    }

    query += ` WHERE AddonId = @id;`;

    const result = await updateReq.query(query);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ success: false, message: 'Add-on service not found.' });
    }

    if (packageMappings !== undefined || packageIds !== undefined) {
      await syncPackageMappings(pool, addonId, packageMappings, packageIds, order);
    }

    return res.status(200).json({
      success: true,
      message: 'Add-on service updated successfully.',
    });
  } catch (error) {
    console.error('[AddonController] updateAddon error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update add-on service.',
      error: error.message,
    });
  }
};

/**
 * DELETE /api/carwash/addons/:id
 */
exports.deleteAddon = async (req, res) => {
  try {
    const { id } = req.params;
    const pool = await getPool();
    const addonId = parseInt(id, 10);
    if (isNaN(addonId)) {
      return res.status(400).json({ success: false, message: 'Invalid addon ID.' });
    }

    await pool
      .request()
      .input('id', sql.Int, addonId)
      .query(`DELETE FROM dbo.ServicePackageAddonMapping WHERE AddonId = @id;`);

    const result = await pool
      .request()
      .input('id', sql.Int, addonId)
      .query(`DELETE FROM dbo.ServiceAddonMaster WHERE AddonId = @id;`);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({ success: false, message: 'Add-on service not found.' });
    }

    return res.status(200).json({
      success: true,
      message: 'Add-on service deleted successfully.',
    });
  } catch (error) {
    console.error('[AddonController] deleteAddon error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete add-on service.',
      error: error.message,
    });
  }
};

/**
 * PUT /api/carwash/addons/package/:packageId
 * Sync all add-on mappings for a single package without affecting other packages.
 */
exports.syncPackageAddons = async (req, res) => {
  try {
    const packageId = parseInt(req.params.packageId, 10);
    if (isNaN(packageId)) {
      return res.status(400).json({ success: false, message: 'Invalid package ID.' });
    }

    const { addonMappings } = req.body || {};
    if (!Array.isArray(addonMappings)) {
      return res.status(400).json({ success: false, message: 'addonMappings array is required.' });
    }

    const pool = await getPool();
    await ensureStatusConstraint(pool);
    const deduped = new Map();
    for (const item of addonMappings) {
      const aId = parseInt(item?.addonId, 10);
      const status = normalizeMappingStatus(item?.status);
      if (isNaN(aId) || !status) continue;
      deduped.set(aId, {
        addonId: aId,
        status,
        isActive: item.isActive !== undefined ? Boolean(item.isActive) : true,
        displayOrder: isNaN(parseInt(item.displayOrder, 10))
          ? 1
          : parseInt(item.displayOrder, 10),
      });
    }

    for (const mapping of deduped.values()) {
      await upsertPackageMapping(
        pool,
        mapping.addonId,
        packageId,
        mapping.status,
        mapping.isActive,
        mapping.displayOrder
      );
    }

    // Remove mappings for add-ons cleared for this package only
    const existingRes = await pool
      .request()
      .input('pkgId', sql.Int, packageId)
      .query(`SELECT AddonId FROM dbo.ServicePackageAddonMapping WHERE PackageId = @pkgId;`);

    for (const row of existingRes.recordset) {
      if (!deduped.has(row.AddonId)) {
        await pool
          .request()
          .input('addonId', sql.Int, row.AddonId)
          .input('pkgId', sql.Int, packageId)
          .query(`DELETE FROM dbo.ServicePackageAddonMapping WHERE AddonId = @addonId AND PackageId = @pkgId;`);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Package add-on configuration updated successfully.',
    });
  } catch (error) {
    console.error('[AddonController] syncPackageAddons error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update package add-on configuration.',
      error: error.message,
    });
  }
};
