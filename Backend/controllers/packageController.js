const { sql, getPool } = require('../config/db');

// In-memory cache for ultra-fast kiosk response
let packageCache = {
  store: {}, // key -> { timestamp, data }
};

function invalidatePackageCache() {
  packageCache.store = {};
}

/**
 * 1. GET /api/service-packages or /api/packages
 * Query params: ?categoryId=1, ?all=true, ?search=...
 * Retrieve packages with category names and features from SQL Server
 */
async function getPackages(req, res) {
  try {
    const categoryParam = req.query.categoryId || req.params.categoryId;
    const categoryId = categoryParam ? parseInt(categoryParam, 10) : null;
    const { all, search } = req.query || {};
    const includeAll = all === 'true' || all === '1';

    const cacheKey = `${includeAll ? 'all' : 'active'}_cat_${categoryId || 'all'}_s_${search || ''}`;

    if (packageCache.store[cacheKey] && (Date.now() - packageCache.store[cacheKey].timestamp < 120000)) {
      return res.status(200).json(packageCache.store[cacheKey].data);
    }

    const pool = await getPool();
    const request = pool.request();

    if (categoryId !== null && !isNaN(categoryId)) {
      request.input('categoryId', sql.Int, categoryId);
    } else {
      request.input('categoryId', sql.Int, null);
    }

    let query = `
      SELECT 
        p.PackageId,
        p.ServiceCategoryId,
        c.CategoryName AS ServiceCategoryName,
        c.ServiceCategoryCode,
        p.PackageCode,
        p.PackageName,
        p.Description,
        p.Price,
        p.DealerPrice,
        p.CurrencyCode,
        p.GSTPercent,
        p.IsTaxInclusive,
        p.DurationMinutes,
        p.DisplayOrder,
        p.IsActive,
        p.IsPopular,
        p.CreatedDate
      FROM dbo.ServicePackageMaster p
      LEFT JOIN dbo.ServiceCategoryMaster c ON p.ServiceCategoryId = c.ServiceCategoryId
      WHERE (@categoryId IS NULL OR p.ServiceCategoryId = @categoryId)
    `;

    if (!includeAll) {
      query += ` AND p.IsActive = 1`;
    }

    if (search && search.trim()) {
      request.input('search', sql.NVarChar(100), `%${search.trim()}%`);
      query += ` AND (p.PackageCode LIKE @search OR p.PackageName LIKE @search OR p.Description LIKE @search)`;
    }

    query += ` ORDER BY p.DisplayOrder ASC, p.PackageId ASC;`;

    const pkgResult = await request.query(query);

    // Fetch active features for these packages
    const featResult = await pool.request().query(`
      SELECT 
        FeatureId,
        PackageId,
        FeatureName,
        DisplayOrder,
        IsActive
      FROM dbo.ServicePackageFeature
      WHERE IsActive = 1
      ORDER BY DisplayOrder ASC, FeatureId ASC;
    `);

    // Group features by packageId
    const featuresByPkg = {};
    for (const f of featResult.recordset) {
      if (!featuresByPkg[f.PackageId]) {
        featuresByPkg[f.PackageId] = [];
      }
      featuresByPkg[f.PackageId].push({
        featureId: f.FeatureId,
        featureName: f.FeatureName,
        displayOrder: f.DisplayOrder,
      });
    }

    const packages = pkgResult.recordset.map((row) => {
      let features = (featuresByPkg[row.PackageId] || []).map((f) => f.featureName);
      const desc = row.Description ? row.Description.trim() : '';

      // If Description is set in ServicePackageMaster, parse bullet points into features
      if (desc) {
        if (desc.includes('•')) {
          const parts = desc.split('•').map((s) => s.trim()).filter(Boolean);
          if (parts.length > 0) features = parts;
        } else if (desc.includes('\n')) {
          const parts = desc.split('\n').map((s) => s.replace(/^[•\-\*]\s*/, '').trim()).filter(Boolean);
          if (parts.length > 0) features = parts;
        } else if (features.length === 0) {
          features = [desc];
        }
      }

      return {
        packageId: row.PackageId,
        serviceCategoryId: row.ServiceCategoryId,
        serviceCategoryName: (row.ServiceCategoryName || '').trim(),
        serviceCategoryCode: (row.ServiceCategoryCode || '').trim(),
        packageCode: (row.PackageCode || '').trim(),
        packageName: (row.PackageName || '').trim(),
        description: desc,
        price: Number(row.Price),
        dealerPrice: row.DealerPrice != null ? Number(row.DealerPrice) : Number(row.Price),
        currencyCode: (row.CurrencyCode || 'SGD').trim(),
        gstPercent: Number(row.GSTPercent || 0),
        isTaxInclusive: false,
        durationMinutes: row.DurationMinutes,
        displayOrder: row.DisplayOrder ?? 0,
        isActive: Boolean(row.IsActive),
        isPopular: Boolean(row.IsPopular),
        createdDate: row.CreatedDate,
        features: features,
        featureList: featuresByPkg[row.PackageId] || [],
      };
    });

    const responsePayload = {
      success: true,
      count: packages.length,
      data: packages,
    };

    packageCache.store[cacheKey] = {
      timestamp: Date.now(),
      data: responsePayload,
    };

    return res.status(200).json(responsePayload);
  } catch (err) {
    console.error('[getPackages Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve service packages.',
      error: err.message,
    });
  }
}

/**
 * 2. GET /api/service-packages/:packageId/features
 */
async function getPackageFeatures(req, res) {
  try {
    const packageId = parseInt(req.params.packageId, 10);
    if (isNaN(packageId)) {
      return res.status(400).json({ success: false, message: 'Invalid Package ID' });
    }

    const pool = await getPool();
    const request = pool.request();
    request.input('packageId', sql.Int, packageId);

    const result = await request.query(`
      SELECT 
        FeatureId,
        PackageId,
        FeatureName,
        DisplayOrder,
        IsActive
      FROM dbo.ServicePackageFeature
      WHERE PackageId = @packageId AND IsActive = 1
      ORDER BY DisplayOrder ASC, FeatureId ASC;
    `);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset,
    });
  } catch (err) {
    console.error('[getPackageFeatures Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve package features.',
      error: err.message,
    });
  }
}

/**
 * 3. POST /api/service-packages
 * Insert a new package and optional features
 */
async function createPackage(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);

  try {
    const {
      serviceCategoryId,
      packageCode,
      packageName,
      description,
      price,
      dealerPrice,
      currencyCode = 'SGD',
      gstPercent = 9.0,
      isTaxInclusive = false,
      durationMinutes,
      displayOrder = 1,
      isActive = true,
      isPopular = false,
      features = [],
    } = req.body || {};

    if (!serviceCategoryId) {
      return res.status(400).json({ success: false, message: 'Service Category ID is required.' });
    }
    if (!packageCode || !packageCode.trim()) {
      return res.status(400).json({ success: false, message: 'Package Code is required.' });
    }
    if (!packageName || !packageName.trim()) {
      return res.status(400).json({ success: false, message: 'Package Name is required.' });
    }
    if (price === undefined || isNaN(parseFloat(price))) {
      return res.status(400).json({ success: false, message: 'Valid package price is required.' });
    }

    // Duplicate check
    const dupCheck = pool.request();
    dupCheck.input('code', sql.NVarChar(50), packageCode.trim().toUpperCase());
    const dupRes = await dupCheck.query(`
      SELECT PackageId FROM dbo.ServicePackageMaster WHERE UPPER(PackageCode) = @code;
    `);
    if (dupRes.recordset.length > 0) {
      return res.status(409).json({
        success: false,
        message: `Package Code "${packageCode}" already exists.`,
      });
    }

    await transaction.begin();

    const insertReq = new sql.Request(transaction);
    insertReq.input('catId', sql.Int, parseInt(serviceCategoryId, 10));
    insertReq.input('code', sql.NVarChar(50), packageCode.trim().toUpperCase());
    insertReq.input('name', sql.NVarChar(150), packageName.trim());
    insertReq.input('desc', sql.NVarChar(500), description ? description.trim() : null);
    const dPrice = dealerPrice !== undefined && dealerPrice !== null && dealerPrice !== ''
      ? parseFloat(dealerPrice)
      : parseFloat(price);
    insertReq.input('price', sql.Decimal(10, 2), parseFloat(price));
    insertReq.input('dealerPrice', sql.Decimal(10, 2), dPrice);
    insertReq.input('currency', sql.NVarChar(10), (currencyCode || 'SGD').trim());
    insertReq.input('gst', sql.Decimal(5, 2), parseFloat(gstPercent || 9));
    insertReq.input('taxInc', sql.Bit, isTaxInclusive ? 1 : 0);
    insertReq.input('duration', sql.Int, durationMinutes ? parseInt(durationMinutes, 10) : null);
    insertReq.input('order', sql.Int, parseInt(displayOrder || '1', 10));
    insertReq.input('active', sql.Bit, isActive ? 1 : 0);
    insertReq.input('popular', sql.Bit, (isPopular === true || isPopular === 1 || isPopular === '1') ? 1 : 0);

    const result = await insertReq.query(`
      INSERT INTO dbo.ServicePackageMaster (
        ServiceCategoryId,
        PackageCode,
        PackageName,
        Description,
        Price,
        DealerPrice,
        CurrencyCode,
        GSTPercent,
        IsTaxInclusive,
        DurationMinutes,
        DisplayOrder,
        IsActive,
        IsPopular,
        CreatedDate
      )
      OUTPUT INSERTED.PackageId, INSERTED.ServiceCategoryId, INSERTED.PackageCode, INSERTED.PackageName, INSERTED.Price, INSERTED.DealerPrice, INSERTED.GSTPercent, INSERTED.IsActive, INSERTED.IsPopular, INSERTED.CreatedDate
      VALUES (
        @catId,
        @code,
        @name,
        @desc,
        @price,
        @dealerPrice,
        @currency,
        @gst,
        @taxInc,
        @duration,
        @order,
        @active,
        @popular,
        GETDATE()
      );
    `);

    const newPkg = result.recordset[0];
    const newPkgId = newPkg.PackageId;

    // Insert features if provided
    if (Array.isArray(features) && features.length > 0) {
      for (let i = 0; i < features.length; i++) {
        const feat = features[i];
        const featName = typeof feat === 'string' ? feat.trim() : feat.featureName?.trim();
        if (featName) {
          const featReq = new sql.Request(transaction);
          featReq.input('pkgId', sql.Int, newPkgId);
          featReq.input('fName', sql.NVarChar(250), featName);
          featReq.input('order', sql.Int, i + 1);

          await featReq.query(`
            INSERT INTO dbo.ServicePackageFeature (PackageId, FeatureName, DisplayOrder, IsActive, CreatedDate)
            VALUES (@pkgId, @fName, @order, 1, GETDATE());
          `);
        }
      }
    }

    await transaction.commit();

    invalidatePackageCache();
    return res.status(201).json({
      success: true,
      message: `Package "${packageName}" created successfully.`,
      data: newPkg,
    });
  } catch (err) {
    try {
      await transaction.rollback();
    } catch {}
    console.error('[createPackage Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to create package.',
      error: err.message,
    });
  }
}

/**
 * 4. PUT /api/service-packages/:id
 * Update package and optional features
 */
async function updatePackage(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);

  try {
    const packageId = parseInt(req.params.id, 10);
    if (isNaN(packageId)) {
      return res.status(400).json({ success: false, message: 'Invalid Package ID' });
    }

    const {
      serviceCategoryId,
      packageCode,
      packageName,
      description,
      price,
      dealerPrice,
      currencyCode,
      gstPercent,
      isTaxInclusive,
      durationMinutes,
      displayOrder,
      isActive,
      isPopular,
      features,
    } = req.body || {};

    await transaction.begin();

    const reqDb = new sql.Request(transaction);
    reqDb.input('id', sql.Int, packageId);

    const updates = [];
    if (serviceCategoryId !== undefined) {
      reqDb.input('catId', sql.Int, parseInt(serviceCategoryId, 10));
      updates.push(`ServiceCategoryId = @catId`);
    }
    if (packageCode !== undefined && packageCode.trim()) {
      reqDb.input('code', sql.NVarChar(50), packageCode.trim().toUpperCase());
      updates.push(`PackageCode = @code`);
    }
    if (packageName !== undefined && packageName.trim()) {
      reqDb.input('name', sql.NVarChar(150), packageName.trim());
      updates.push(`PackageName = @name`);
    }
    if (description !== undefined) {
      reqDb.input('desc', sql.NVarChar(500), description ? description.trim() : null);
      updates.push(`Description = @desc`);
    }
    if (price !== undefined) {
      reqDb.input('price', sql.Decimal(10, 2), parseFloat(price));
      updates.push(`Price = @price`);
    }
    if (dealerPrice !== undefined) {
      const dPrice = dealerPrice !== null && dealerPrice !== '' ? parseFloat(dealerPrice) : null;
      reqDb.input('dPrice', sql.Decimal(10, 2), dPrice);
      updates.push(`DealerPrice = @dPrice`);
    }
    if (currencyCode !== undefined) {
      reqDb.input('curr', sql.NVarChar(10), currencyCode.trim());
      updates.push(`CurrencyCode = @curr`);
    }
    if (gstPercent !== undefined) {
      reqDb.input('gst', sql.Decimal(5, 2), parseFloat(gstPercent));
      updates.push(`GSTPercent = @gst`);
    }
    if (isTaxInclusive !== undefined) {
      reqDb.input('taxInc', sql.Bit, isTaxInclusive ? 1 : 0);
      updates.push(`IsTaxInclusive = @taxInc`);
    }
    if (durationMinutes !== undefined) {
      reqDb.input('dur', sql.Int, durationMinutes ? parseInt(durationMinutes, 10) : null);
      updates.push(`DurationMinutes = @dur`);
    }
    if (displayOrder !== undefined) {
      reqDb.input('ord', sql.Int, parseInt(displayOrder, 10));
      updates.push(`DisplayOrder = @ord`);
    }
    if (isActive !== undefined) {
      reqDb.input('act', sql.Bit, isActive ? 1 : 0);
      updates.push(`IsActive = @act`);
    }
    if (isPopular !== undefined) {
      reqDb.input('pop', sql.Bit, (isPopular === true || isPopular === 1 || isPopular === '1') ? 1 : 0);
      updates.push(`IsPopular = @pop`);
    }

    if (updates.length > 0) {
      await reqDb.query(`
        UPDATE dbo.ServicePackageMaster
        SET ${updates.join(', ')}
        WHERE PackageId = @id;
      `);
    }

    // If features array is explicitly passed, refresh features
    if (Array.isArray(features)) {
      const delFeatReq = new sql.Request(transaction);
      delFeatReq.input('pkgId', sql.Int, packageId);
      await delFeatReq.query(`DELETE FROM dbo.ServicePackageFeature WHERE PackageId = @pkgId;`);

      for (let i = 0; i < features.length; i++) {
        const feat = features[i];
        const featName = typeof feat === 'string' ? feat.trim() : feat.featureName?.trim();
        if (featName) {
          const insFeatReq = new sql.Request(transaction);
          insFeatReq.input('pkgId', sql.Int, packageId);
          insFeatReq.input('fName', sql.NVarChar(250), featName);
          insFeatReq.input('order', sql.Int, i + 1);

          await insFeatReq.query(`
            INSERT INTO dbo.ServicePackageFeature (PackageId, FeatureName, DisplayOrder, IsActive, CreatedDate)
            VALUES (@pkgId, @fName, @order, 1, GETDATE());
          `);
        }
      }
    }

    await transaction.commit();

    const updatedRes = await pool.request()
      .input('id', sql.Int, packageId)
      .query(`SELECT * FROM dbo.ServicePackageMaster WHERE PackageId = @id`);

    const updatedRow = updatedRes.recordset[0];
    const formattedData = updatedRow ? {
      packageId: updatedRow.PackageId,
      serviceCategoryId: updatedRow.ServiceCategoryId,
      packageCode: (updatedRow.PackageCode || '').trim(),
      packageName: (updatedRow.PackageName || '').trim(),
      description: (updatedRow.Description || '').trim(),
      price: Number(updatedRow.Price),
      dealerPrice: updatedRow.DealerPrice != null ? Number(updatedRow.DealerPrice) : Number(updatedRow.Price),
      currencyCode: (updatedRow.CurrencyCode || 'SGD').trim(),
      gstPercent: Number(updatedRow.GSTPercent || 0),
      isTaxInclusive: Boolean(updatedRow.IsTaxInclusive),
      durationMinutes: updatedRow.DurationMinutes,
      displayOrder: updatedRow.DisplayOrder ?? 0,
      isActive: Boolean(updatedRow.IsActive),
      createdDate: updatedRow.CreatedDate,
    } : null;

    invalidatePackageCache();
    return res.status(200).json({
      success: true,
      message: 'Package updated successfully.',
      data: formattedData,
    });
  } catch (err) {
    try {
      await transaction.rollback();
    } catch {}
    console.error('[updatePackage Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update package.',
      error: err.message,
    });
  }
}

/**
 * 5. DELETE /api/service-packages/:id
 * Permanently delete package and clean up associations
 */
async function deletePackage(req, res) {
  try {
    const packageId = parseInt(req.params.id, 10);
    if (isNaN(packageId)) {
      return res.status(400).json({ success: false, message: 'Invalid Package ID' });
    }

    const pool = await getPool();

    // 1. Clean up dependent child tables first
    try {
      await pool.request().input('id', sql.Int, packageId).query(`
        DELETE FROM dbo.ServicePackageVehicleTypePrice WHERE PackageId = @id;
      `);
    } catch (e) {
      console.warn('[deletePackage] clean vehicle prices warning:', e.message);
    }

    try {
      await pool.request().input('id', sql.Int, packageId).query(`
        DELETE FROM dbo.ServicePackageAddonMapping WHERE PackageId = @id;
      `);
    } catch (e) {
      console.warn('[deletePackage] clean addon mappings warning:', e.message);
    }

    try {
      await pool.request().input('id', sql.Int, packageId).query(`
        DELETE FROM dbo.ServicePackageFeature WHERE PackageId = @id;
      `);
    } catch (e) {
      console.warn('[deletePackage] clean features warning:', e.message);
    }

    // 2. Permanently hard delete from ServicePackageMaster
    await pool.request().input('id', sql.Int, packageId).query(`
      DELETE FROM dbo.ServicePackageMaster WHERE PackageId = @id;
    `);

    invalidatePackageCache();
    return res.status(200).json({
      success: true,
      message: 'Package deleted successfully.',
    });
  } catch (err) {
    console.error('[deletePackage Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete package.',
      error: err.message,
    });
  }
}

/**
 * 6. GET /api/service-packages/:packageId/vehicle-prices
 * Returns all vehicle-type pricing rows for a given package.
 * Auto-seeds rows from VehicleTypeMaster if none exist yet.
 */
async function getPackageVehicleTypePrices(req, res) {
  try {
    const packageId = parseInt(req.params.packageId, 10);
    if (isNaN(packageId)) {
      return res.status(400).json({ success: false, message: 'Invalid Package ID' });
    }

    const pool = await getPool();

    // Fetch existing vehicle type prices for this package
    const existing = await pool.request()
      .input('pkgId', sql.Int, packageId)
      .query(`
        SELECT
          vp.PriceId,
          vp.PackageId,
          vp.VehicleTypeId,
          vt.VehicleTypeCode,
          vt.VehicleTypeName,
          vt.DisplayOrder AS VehicleDisplayOrder,
          vp.CustomerPrice,
          vp.DealerPrice,
          vp.IsActive
        FROM dbo.ServicePackageVehicleTypePrice vp
        INNER JOIN dbo.VehicleTypeMaster vt ON vp.VehicleTypeId = vt.VehicleTypeId
        WHERE vp.PackageId = @pkgId
        ORDER BY vt.DisplayOrder ASC, vt.VehicleTypeId ASC;
      `);

    // If no rows exist yet, auto-seed from VehicleTypeMaster using package's base price
    if (existing.recordset.length === 0) {
      const pkgResult = await pool.request()
        .input('pkgId', sql.Int, packageId)
        .query(`SELECT Price, DealerPrice FROM dbo.ServicePackageMaster WHERE PackageId = @pkgId`);

      const vtResult = await pool.request()
        .query(`SELECT VehicleTypeId, VehicleTypeCode, VehicleTypeName, DisplayOrder FROM dbo.VehicleTypeMaster WHERE IsActive = 1 ORDER BY DisplayOrder ASC`);

      if (pkgResult.recordset.length > 0 && vtResult.recordset.length > 0) {
        const basePkg = pkgResult.recordset[0];
        const baseCustomer = Number(basePkg.Price);
        const baseDealer = basePkg.DealerPrice != null ? Number(basePkg.DealerPrice) : baseCustomer;

        // Insert seed rows in a transaction
        const seedTx = new sql.Transaction(pool);
        await seedTx.begin();
        try {
          for (const vt of vtResult.recordset) {
            const r = new sql.Request(seedTx);
            r.input('pkgId', sql.Int, packageId);
            r.input('vtId', sql.Int, vt.VehicleTypeId);
            r.input('custPrice', sql.Decimal(10, 2), baseCustomer);
            r.input('dlrPrice', sql.Decimal(10, 2), baseDealer);
            await r.query(`
              IF NOT EXISTS (SELECT 1 FROM dbo.ServicePackageVehicleTypePrice WHERE PackageId = @pkgId AND VehicleTypeId = @vtId)
              INSERT INTO dbo.ServicePackageVehicleTypePrice (PackageId, VehicleTypeId, CustomerPrice, DealerPrice, IsActive, CreatedDate)
              VALUES (@pkgId, @vtId, @custPrice, @dlrPrice, 1, GETDATE());
            `);
          }
          await seedTx.commit();
        } catch (seedErr) {
          try { await seedTx.rollback(); } catch {}
          console.warn('[getPackageVehicleTypePrices] Seed failed (non-fatal):', seedErr.message);
        }

        // Re-fetch after seeding
        const refetch = await pool.request()
          .input('pkgId', sql.Int, packageId)
          .query(`
            SELECT
              vp.PriceId,
              vp.PackageId,
              vp.VehicleTypeId,
              vt.VehicleTypeCode,
              vt.VehicleTypeName,
              vt.DisplayOrder AS VehicleDisplayOrder,
              vp.CustomerPrice,
              vp.DealerPrice,
              vp.IsActive
            FROM dbo.ServicePackageVehicleTypePrice vp
            INNER JOIN dbo.VehicleTypeMaster vt ON vp.VehicleTypeId = vt.VehicleTypeId
            WHERE vp.PackageId = @pkgId
            ORDER BY vt.DisplayOrder ASC, vt.VehicleTypeId ASC;
          `);

        return res.status(200).json({
          success: true,
          seeded: true,
          count: refetch.recordset.length,
          data: refetch.recordset.map(mapVehicleTypePrice),
        });
      }
    }

    return res.status(200).json({
      success: true,
      count: existing.recordset.length,
      data: existing.recordset.map(mapVehicleTypePrice),
    });
  } catch (err) {
    console.error('[getPackageVehicleTypePrices Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to get vehicle type prices.', error: err.message });
  }
}

function mapVehicleTypePrice(row) {
  return {
    priceId: row.PriceId,
    packageId: row.PackageId,
    vehicleTypeId: row.VehicleTypeId,
    vehicleTypeCode: (row.VehicleTypeCode || '').trim(),
    vehicleTypeName: (row.VehicleTypeName || '').trim(),
    vehicleDisplayOrder: row.VehicleDisplayOrder,
    customerPrice: Number(row.CustomerPrice),
    dealerPrice: Number(row.DealerPrice),
    isActive: Boolean(row.IsActive),
  };
}

/**
 * 7. PUT /api/service-packages/:packageId/vehicle-prices/:vehicleTypeId
 * Upsert a vehicle type price row for a package.
 */
async function upsertPackageVehicleTypePrice(req, res) {
  try {
    const packageId = parseInt(req.params.packageId, 10);
    const vehicleTypeId = parseInt(req.params.vehicleTypeId, 10);
    if (isNaN(packageId) || isNaN(vehicleTypeId)) {
      return res.status(400).json({ success: false, message: 'Invalid Package ID or Vehicle Type ID' });
    }

    const { customerPrice, dealerPrice } = req.body || {};
    const custPrice = parseFloat(customerPrice);
    const dlrPrice = dealerPrice != null && !isNaN(parseFloat(dealerPrice)) ? parseFloat(dealerPrice) : custPrice;

    if (isNaN(custPrice)) {
      return res.status(400).json({ success: false, message: 'Valid customerPrice is required.' });
    }

    const pool = await getPool();
    await pool.request()
      .input('pkgId', sql.Int, packageId)
      .input('vtId', sql.Int, vehicleTypeId)
      .input('custPrice', sql.Decimal(10, 2), custPrice)
      .input('dlrPrice', sql.Decimal(10, 2), dlrPrice)
      .query(`
        MERGE dbo.ServicePackageVehicleTypePrice AS target
        USING (SELECT @pkgId AS PackageId, @vtId AS VehicleTypeId) AS source
          ON target.PackageId = source.PackageId AND target.VehicleTypeId = source.VehicleTypeId
        WHEN MATCHED THEN
          UPDATE SET CustomerPrice = @custPrice, DealerPrice = @dlrPrice, IsActive = 1
        WHEN NOT MATCHED THEN
          INSERT (PackageId, VehicleTypeId, CustomerPrice, DealerPrice, IsActive, CreatedDate)
          VALUES (@pkgId, @vtId, @custPrice, @dlrPrice, 1, GETDATE());
      `);

    invalidatePackageCache();
    return res.status(200).json({
      success: true,
      message: 'Vehicle type price updated successfully.',
      data: { packageId, vehicleTypeId, customerPrice: custPrice, dealerPrice: dlrPrice },
    });
  } catch (err) {
    console.error('[upsertPackageVehicleTypePrice Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to update vehicle type price.', error: err.message });
  }
}

/**
 * 8. GET /api/service-packages/all-vehicle-prices
 * Returns ALL vehicle type prices for ALL packages in one shot (for kiosk startup preload).
 */
async function getAllPackageVehicleTypePrices(req, res) {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT
        vp.PriceId,
        vp.PackageId,
        vp.VehicleTypeId,
        vt.VehicleTypeCode,
        vt.VehicleTypeName,
        vt.DisplayOrder AS VehicleDisplayOrder,
        vp.CustomerPrice,
        vp.DealerPrice,
        vp.IsActive
      FROM dbo.ServicePackageVehicleTypePrice vp
      INNER JOIN dbo.VehicleTypeMaster vt ON vp.VehicleTypeId = vt.VehicleTypeId
      WHERE vp.IsActive = 1
      ORDER BY vp.PackageId ASC, vt.DisplayOrder ASC;
    `);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset.map(mapVehicleTypePrice),
    });
  } catch (err) {
    console.error('[getAllPackageVehicleTypePrices Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to get all vehicle type prices.', error: err.message });
  }
}

/**
 * 9. PUT/PATCH /api/service-packages/:id/popular
 * Quick toggle or set popular status (1 or 0)
 */
async function togglePackagePopular(req, res) {
  try {
    const packageId = parseInt(req.params.id, 10);
    if (isNaN(packageId)) {
      return res.status(400).json({ success: false, message: 'Invalid Package ID' });
    }
    const { isPopular } = req.body || {};
    const pool = await getPool();
    const request = pool.request().input('id', sql.Int, packageId);

    let query;
    if (isPopular !== undefined) {
      const popBit = (isPopular === true || isPopular === 1 || isPopular === '1') ? 1 : 0;
      request.input('pop', sql.Bit, popBit);
      query = `
        UPDATE dbo.ServicePackageMaster
        SET IsPopular = @pop
        OUTPUT inserted.PackageId, inserted.PackageName, inserted.IsPopular
        WHERE PackageId = @id;
      `;
    } else {
      query = `
        UPDATE dbo.ServicePackageMaster
        SET IsPopular = CASE WHEN IsPopular = 1 THEN 0 ELSE 1 END
        OUTPUT inserted.PackageId, inserted.PackageName, inserted.IsPopular
        WHERE PackageId = @id;
      `;
    }

    const result = await request.query(query);
    if (!result.recordset || result.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Package not found' });
    }

    invalidatePackageCache();

    const updatedRow = result.recordset[0];
    return res.status(200).json({
      success: true,
      message: `Package "${updatedRow.PackageName}" ${updatedRow.IsPopular ? 'marked as Most Popular' : 'set to Normal'}.`,
      data: {
        packageId: updatedRow.PackageId,
        packageName: updatedRow.PackageName,
        isPopular: Boolean(updatedRow.IsPopular),
      },
    });
  } catch (err) {
    console.error('[togglePackagePopular Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update popular status',
      error: err.message,
    });
  }
}

module.exports = {
  getPackages,
  getPackageFeatures,
  createPackage,
  updatePackage,
  deletePackage,
  getPackageVehicleTypePrices,
  upsertPackageVehicleTypePrice,
  getAllPackageVehicleTypePrices,
  togglePackagePopular,
};
