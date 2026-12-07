const { getPool, sql } = require('../config/db');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

let kioskThemeEnsured = false;
let companySettingsCache = { data: null, timestamp: 0 };

function invalidateCompanySettingsCache() {
  companySettingsCache.data = null;
  companySettingsCache.timestamp = 0;
}

async function ensureKioskThemeColumn(pool) {
  if (kioskThemeEnsured) return;
  try {
    await pool.request().query(`
      IF COL_LENGTH('dbo.CompanySettings', 'KioskTheme') IS NULL
      BEGIN
        ALTER TABLE dbo.CompanySettings ADD KioskTheme NVARCHAR(50) NULL;
      END
    `);
    kioskThemeEnsured = true;
  } catch (e) {}
}

/**
 * GET /api/settings/company or /api/company-settings
 * Retrieve company settings from dbo.CompanySettings
 */
async function getCompanySettings(req, res) {
  try {
    if (companySettingsCache.data && Date.now() - companySettingsCache.timestamp < 60000) {
      return res.json({ success: true, settings: companySettingsCache.data });
    }

    const pool = await getPool();
    await ensureKioskThemeColumn(pool);
    const result = await pool.request().query(`
      SELECT TOP 1
        Id,
        CompanyName,
        Address,
        GSTNo,
        ISNULL(GSTPercentage, 0) AS GSTPercentage,
        Phone,
        Email,
        ReportEmail,
        CashierName,
        ISNULL(Currency, 'SGD') AS Currency,
        ISNULL(CurrencySymbol, '$') AS CurrencySymbol,
        CompanyLogoUrl,
        HalalLogoUrl,
        ShowCompanyLogo,
        ShowHalalLogo,
        PrinterIP,
        TaxMode,
        KioskHeaderImage,
        ISNULL(KioskTheme, 'REDBAY_RED') AS KioskTheme,
        UpdatedOn
      FROM dbo.CompanySettings WITH (NOLOCK)
    `);

    if (result.recordset.length === 0) {
      // If table is completely empty, insert a baseline row
      await pool.request().query(`
        INSERT INTO dbo.CompanySettings (
          Id, CompanyName, Address, GSTNo, GSTPercentage, Currency, CurrencySymbol, UpdatedOn
        ) VALUES (
          '1', 'RED BAY CAR WASH', '48 Toh Guan Rd East, Singapore 608586', 'M90382711', 9.00, 'SGD', '$', GETDATE()
        );
      `);
      const newRow = await pool.request().query(`SELECT TOP 1 * FROM dbo.CompanySettings WITH (NOLOCK)`);
      companySettingsCache = { data: newRow.recordset[0], timestamp: Date.now() };
      return res.json({ success: true, settings: newRow.recordset[0] });
    }

    companySettingsCache = { data: result.recordset[0], timestamp: Date.now() };
    res.json({
      success: true,
      settings: result.recordset[0],
    });
  } catch (err) {
    console.error('[CompanySettings] getCompanySettings error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * PUT /api/settings/company or POST /api/settings/company
 * Update company settings in dbo.CompanySettings
 */
async function updateCompanySettings(req, res) {
  try {
    const {
      companyName,
      address,
      gstNo,
      gstPercentage,
      phone,
      email,
      reportEmail,
      ReportEmail,
      currency,
      currencySymbol,
      taxMode,
      kioskHeaderImage,
      KioskHeaderImage,
      kioskTheme,
      KioskTheme,
    } = req.body;

    const finalReportEmail = reportEmail !== undefined ? reportEmail : ReportEmail;
    const finalKioskHeaderImage = kioskHeaderImage !== undefined ? kioskHeaderImage : KioskHeaderImage;
    const finalKioskTheme = kioskTheme !== undefined ? kioskTheme : KioskTheme;

    const pool = await getPool();
    await ensureKioskThemeColumn(pool);

    // Check if a row exists
    const check = await pool.request().query(`SELECT TOP 1 Id FROM dbo.CompanySettings`);
    
    if (check.recordset.length === 0) {
      await pool.request()
        .input('companyName', sql.NVarChar(255), companyName || 'RED BAY CAR WASH')
        .input('address', sql.NVarChar(sql.MAX), address || '')
        .input('gstNo', sql.NVarChar(50), gstNo || '')
        .input('gstPercentage', sql.Decimal(10, 2), parseFloat(gstPercentage || 0))
        .input('phone', sql.NVarChar(50), phone || '')
        .input('email', sql.NVarChar(255), email || '')
        .input('reportEmail', sql.NVarChar(255), finalReportEmail || '')
        .input('currency', sql.NVarChar(10), currency || 'SGD')
        .input('currencySymbol', sql.NVarChar(10), currencySymbol || '$')
        .input('taxMode', sql.NVarChar(20), taxMode || 'exclusive')
        .query(`
          INSERT INTO dbo.CompanySettings (
            Id, CompanyName, Address, GSTNo, GSTPercentage, Phone, Email, ReportEmail, Currency, CurrencySymbol, TaxMode, UpdatedOn
          ) VALUES (
            '1', @companyName, @address, @gstNo, @gstPercentage, @phone, @email, @reportEmail, @currency, @currencySymbol, @taxMode, GETDATE()
          );
        `);
    } else {
      const existingId = check.recordset[0].Id;
      await pool.request()
        .input('id', sql.NVarChar(128), existingId)
        .input('companyName', sql.NVarChar(255), companyName !== undefined ? companyName : null)
        .input('address', sql.NVarChar(sql.MAX), address !== undefined ? address : null)
        .input('gstNo', sql.NVarChar(50), gstNo !== undefined ? gstNo : null)
        .input('gstPercentage', sql.Decimal(10, 2), gstPercentage !== undefined ? parseFloat(gstPercentage || 0) : null)
        .input('phone', sql.NVarChar(50), phone !== undefined ? phone : null)
        .input('email', sql.NVarChar(255), email !== undefined ? email : null)
        .input('reportEmail', sql.NVarChar(255), finalReportEmail !== undefined ? finalReportEmail : null)
        .input('currency', sql.NVarChar(10), currency !== undefined ? currency : null)
        .input('currencySymbol', sql.NVarChar(10), currencySymbol !== undefined ? currencySymbol : null)
        .input('taxMode', sql.NVarChar(20), taxMode !== undefined ? taxMode : null)
        .input('kioskHeaderImage', sql.NVarChar(sql.MAX), finalKioskHeaderImage !== undefined ? finalKioskHeaderImage : null)
        .input('kioskTheme', sql.NVarChar(50), finalKioskTheme !== undefined ? finalKioskTheme : null)
        .input('companyLogoUrl', sql.NVarChar(sql.MAX), (req.body.CompanyLogoUrl ?? req.body.companyLogoUrl) !== undefined ? (req.body.CompanyLogoUrl ?? req.body.companyLogoUrl) : null)
        .query(`
          UPDATE dbo.CompanySettings
          SET
            CompanyName = COALESCE(@companyName, CompanyName),
            Address = COALESCE(@address, Address),
            GSTNo = COALESCE(@gstNo, GSTNo),
            GSTPercentage = COALESCE(@gstPercentage, GSTPercentage),
            Phone = COALESCE(@phone, Phone),
            Email = COALESCE(@email, Email),
            ReportEmail = COALESCE(@reportEmail, ReportEmail),
            Currency = COALESCE(@currency, Currency),
            CurrencySymbol = COALESCE(@currencySymbol, CurrencySymbol),
            TaxMode = COALESCE(@taxMode, TaxMode),
            KioskHeaderImage = CASE WHEN @kioskHeaderImage IS NOT NULL THEN @kioskHeaderImage ELSE KioskHeaderImage END,
            KioskTheme = COALESCE(@kioskTheme, KioskTheme),
            CompanyLogoUrl = CASE WHEN @companyLogoUrl IS NOT NULL THEN @companyLogoUrl ELSE CompanyLogoUrl END,
            UpdatedOn = GETDATE()
          WHERE Id = @id;
        `);
    }

    invalidateCompanySettingsCache();
    const updated = await pool.request().query(`
      SELECT TOP 1
        Id,
        CompanyName,
        Address,
        GSTNo,
        ISNULL(GSTPercentage, 0) AS GSTPercentage,
        Phone,
        Email,
        ReportEmail,
        CashierName,
        ISNULL(Currency, 'SGD') AS Currency,
        ISNULL(CurrencySymbol, '$') AS CurrencySymbol,
        CompanyLogoUrl,
        HalalLogoUrl,
        PrinterIP,
        TaxMode,
        KioskHeaderImage,
        ISNULL(KioskTheme, 'REDBAY_RED') AS KioskTheme,
        UpdatedOn
      FROM dbo.CompanySettings
    `);

    res.json({
      success: true,
      message: 'Company settings updated successfully',
      settings: updated.recordset[0],
    });
  } catch (err) {
    console.error('[CompanySettings] updateCompanySettings error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
}

const LOGO_UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'logos');
if (!fs.existsSync(LOGO_UPLOADS_DIR)) {
  fs.mkdirSync(LOGO_UPLOADS_DIR, { recursive: true });
}

const logoStorage = multer.memoryStorage();
const logoUpload = multer({
  storage: logoStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Invalid image format. Allowed: JPG, JPEG, PNG, WEBP.'), false);
  },
});

/**
 * GET /api/company-settings/logo
 * Stream the company logo from SQL Server LogoData
 */
async function getCompanyLogo(req, res) {
  try {
    const pool = await getPool();
    const result = await pool.request().query(
      `SELECT TOP 1 LogoData, LogoMimeType FROM dbo.CompanySettings WHERE LogoData IS NOT NULL`
    );
    const row = result.recordset && result.recordset[0];
    if (!row || !row.LogoData) {
      // Serve built-in fallback logo from disk
      const fallbackPath = path.join(__dirname, '..', '..', 'Frontend', 'assets', 'images', 'red_bay_logo.png');
      if (fs.existsSync(fallbackPath)) {
        res.set('Content-Type', 'image/png');
        res.set('Cache-Control', 'public, max-age=3600');
        return res.send(fs.readFileSync(fallbackPath));
      }
      return res.status(404).json({ success: false, message: 'No company logo found.' });
    }
    res.set('Content-Type', row.LogoMimeType || 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    return res.send(row.LogoData);
  } catch (err) {
    console.error('[getCompanyLogo Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to serve company logo.' });
  }
}

/**
 * GET /api/company-settings/banner
 * Stream the company banner from SQL Server BannerData
 */
async function getCompanyBanner(req, res) {
  try {
    const pool = await getPool();
    const result = await pool.request().query(
      `SELECT TOP 1 BannerData, BannerMimeType FROM dbo.CompanySettings WHERE BannerData IS NOT NULL`
    );
    const row = result.recordset && result.recordset[0];
    if (!row || !row.BannerData) {
      const fallbackPath = path.join(__dirname, '..', '..', 'Frontend', 'assets', 'images', 'red_bay_banner.jpg');
      if (fs.existsSync(fallbackPath)) {
        res.set('Content-Type', 'image/jpeg');
        res.set('Cache-Control', 'public, max-age=3600');
        return res.send(fs.readFileSync(fallbackPath));
      }
      return res.status(404).json({ success: false, message: 'No company banner found.' });
    }
    res.set('Content-Type', row.BannerMimeType || 'image/jpeg');
    res.set('Cache-Control', 'public, max-age=86400');
    return res.send(row.BannerData);
  } catch (err) {
    console.error('[getCompanyBanner Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to serve company banner.' });
  }
}

/**
 * POST /api/company-settings/logo
 * Upload a new company logo (multipart or base64)
 */
async function uploadCompanyLogo(req, res) {
  const multerMiddleware = logoUpload.single('logo');
  multerMiddleware(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    try {
      let imageBuffer = null;
      let mimeType = 'image/png';
      if (req.file) {
        imageBuffer = req.file.buffer;
        mimeType = req.file.mimetype || 'image/png';
      } else if (req.body && req.body.image) {
        const img = req.body.image;
        if (img.startsWith('data:')) {
          const match = img.match(/^data:([^;]+);base64,(.+)$/);
          if (match) { mimeType = match[1]; imageBuffer = Buffer.from(match[2], 'base64'); }
        } else {
          imageBuffer = Buffer.from(img, 'base64');
        }
      }
      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).json({ success: false, message: 'No image data provided.' });
      }
      const pool = await getPool();
      await pool.request()
        .input('logoData', sql.VarBinary(sql.MAX), imageBuffer)
        .input('logoMime', sql.NVarChar(100), mimeType)
        .query(`UPDATE dbo.CompanySettings SET LogoData = @logoData, LogoMimeType = @logoMime, UpdatedOn = GETDATE() WHERE Id = '1'`);
      return res.json({ success: true, message: 'Company logo updated successfully.' });
    } catch (e) {
      console.error('[uploadCompanyLogo Error]', e);
      return res.status(500).json({ success: false, message: e.message });
    }
  });
}

/**
 * POST /api/company-settings/banner
 * Upload a new company banner
 */
async function uploadCompanyBanner(req, res) {
  const multerMiddleware = logoUpload.single('banner');
  multerMiddleware(req, res, async (err) => {
    if (err) return res.status(400).json({ success: false, message: err.message });
    try {
      let imageBuffer = null;
      let mimeType = 'image/jpeg';
      if (req.file) {
        imageBuffer = req.file.buffer;
        mimeType = req.file.mimetype || 'image/jpeg';
      } else if (req.body && req.body.image) {
        const img = req.body.image;
        if (img.startsWith('data:')) {
          const match = img.match(/^data:([^;]+);base64,(.+)$/);
          if (match) { mimeType = match[1]; imageBuffer = Buffer.from(match[2], 'base64'); }
        } else {
          imageBuffer = Buffer.from(img, 'base64');
        }
      }
      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).json({ success: false, message: 'No image data provided.' });
      }
      const pool = await getPool();
      await pool.request()
        .input('bannerData', sql.VarBinary(sql.MAX), imageBuffer)
        .input('bannerMime', sql.NVarChar(100), mimeType)
        .query(`UPDATE dbo.CompanySettings SET BannerData = @bannerData, BannerMimeType = @bannerMime, UpdatedOn = GETDATE() WHERE Id = '1'`);
      return res.json({ success: true, message: 'Company banner updated successfully.' });
    } catch (e) {
      console.error('[uploadCompanyBanner Error]', e);
      return res.status(500).json({ success: false, message: e.message });
    }
  });
}

const KIOSK_UPLOADS_DIR = path.join(__dirname, '..', 'uploads', 'kiosk');
if (!fs.existsSync(KIOSK_UPLOADS_DIR)) {
  fs.mkdirSync(KIOSK_UPLOADS_DIR, { recursive: true });
}

const kioskHeaderUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB limit
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid image format. Allowed formats: PNG, JPG, JPEG.'), false);
    }
  },
});

/**
 * GET /api/company-settings/kiosk-header
 * Stream the kiosk header image from disk or SQL Server
 */
async function getKioskHeaderImage(req, res) {
  try {
    const pool = await getPool();
    const result = await pool.request().query(
      `SELECT TOP 1 KioskHeaderImage, KioskHeaderImageData, KioskHeaderImageMimeType FROM dbo.CompanySettings`
    );
    const row = result.recordset && result.recordset[0];
    if (!row || (!row.KioskHeaderImage && !row.KioskHeaderImageData)) {
      return res.status(404).json({ success: false, message: 'No kiosk header image configured.' });
    }

    // 1. Check if file exists on disk
    if (row.KioskHeaderImage) {
      const sanitizedRel = String(row.KioskHeaderImage).replace(/^\/+/, '');
      const localPath = path.join(__dirname, '..', sanitizedRel);
      if (fs.existsSync(localPath)) {
        const ext = path.extname(localPath).toLowerCase();
        const mime = row.KioskHeaderImageMimeType || (ext === '.png' ? 'image/png' : 'image/jpeg');
        res.set('Content-Type', mime);
        res.set('Cache-Control', 'public, max-age=86400');
        return res.send(fs.readFileSync(localPath));
      }
    }

    // 2. Fallback to SQL Server binary storage
    if (row.KioskHeaderImageData) {
      res.set('Content-Type', row.KioskHeaderImageMimeType || 'image/png');
      res.set('Cache-Control', 'public, max-age=86400');
      return res.send(row.KioskHeaderImageData);
    }

    return res.status(404).json({ success: false, message: 'Kiosk header image file not found.' });
  } catch (err) {
    console.error('[getKioskHeaderImage Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to retrieve kiosk header image.' });
  }
}

/**
 * Express static fallback for /uploads/kiosk/:filename
 */
async function serveKioskHeaderImageByFilename(req, res) {
  try {
    const { filename } = req.params;
    const safeName = path.basename(filename);
    const filePath = path.join(KIOSK_UPLOADS_DIR, safeName);

    if (fs.existsSync(filePath)) {
      const ext = path.extname(safeName).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
      res.set('Content-Type', mime);
      res.set('Cache-Control', 'public, max-age=86400');
      return res.sendFile(filePath);
    }

    const pool = await getPool();
    const result = await pool.request().query(
      `SELECT TOP 1 KioskHeaderImageData, KioskHeaderImageMimeType FROM dbo.CompanySettings WHERE KioskHeaderImage LIKE '%${safeName}%' OR KioskHeaderImageData IS NOT NULL`
    );
    const row = result.recordset && result.recordset[0];
    if (row && row.KioskHeaderImageData) {
      try {
        if (!fs.existsSync(KIOSK_UPLOADS_DIR)) fs.mkdirSync(KIOSK_UPLOADS_DIR, { recursive: true });
        fs.writeFileSync(filePath, row.KioskHeaderImageData);
      } catch (writeErr) {}
      res.set('Content-Type', row.KioskHeaderImageMimeType || 'image/png');
      res.set('Cache-Control', 'public, max-age=86400');
      return res.send(row.KioskHeaderImageData);
    }

    return res.status(404).json({ success: false, message: 'Image not found' });
  } catch (err) {
    console.error('[serveKioskHeaderImageByFilename Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to serve kiosk image' });
  }
}

/**
 * POST /api/company-settings/kiosk-header
 * Upload or replace Kiosk Header Image (multipart or base64)
 */
async function uploadKioskHeaderImage(req, res) {
  const processUpload = async () => {
    try {
      let imageBuffer = null;
      let mimeType = 'image/png';
      let originalExt = '.png';

      if (req.file) {
        imageBuffer = req.file.buffer;
        mimeType = req.file.mimetype || 'image/png';
        const ext = path.extname(req.file.originalname).toLowerCase();
        if (ext) originalExt = ext;
        if (!['.png', '.jpg', '.jpeg'].includes(originalExt)) {
          return res.status(400).json({
            success: false,
            message: 'Invalid image format. Allowed formats: PNG, JPG, JPEG.',
          });
        }
      } else if (req.body && (req.body.image || req.body.kioskHeaderImage)) {
        const raw = req.body.image || req.body.kioskHeaderImage;
        if (typeof raw === 'string') {
          if (raw.startsWith('data:')) {
            const match = raw.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              mimeType = match[1].toLowerCase();
              imageBuffer = Buffer.from(match[2], 'base64');
              if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
                originalExt = '.jpg';
              } else if (mimeType === 'image/png') {
                originalExt = '.png';
              } else {
                return res.status(400).json({
                  success: false,
                  message: `Invalid image format: ${mimeType}. Allowed formats: PNG, JPG, JPEG.`,
                });
              }
            }
          } else {
            imageBuffer = Buffer.from(raw, 'base64');
            if (req.body.fileName) {
              const fExt = path.extname(req.body.fileName).toLowerCase();
              if (['.png', '.jpg', '.jpeg'].includes(fExt)) originalExt = fExt;
            }
          }
        }
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'No image data provided. Please select a PNG, JPG, or JPEG file.',
        });
      }

      // Allowed formats: PNG, JPG, JPEG
      const allowedExts = ['.png', '.jpg', '.jpeg'];
      if (!allowedExts.includes(originalExt)) {
        return res.status(400).json({
          success: false,
          message: 'Invalid image format. Supported formats: PNG, JPG, JPEG.',
        });
      }

      if (!fs.existsSync(KIOSK_UPLOADS_DIR)) {
        fs.mkdirSync(KIOSK_UPLOADS_DIR, { recursive: true });
      }

      const filename = `kiosk_header_${Date.now()}${originalExt}`;
      const fullPath = path.join(KIOSK_UPLOADS_DIR, filename);
      fs.writeFileSync(fullPath, imageBuffer);

      const relativePath = `/uploads/kiosk/${filename}`;

      const pool = await getPool();

      // Check and delete previous local file if existing
      const prevRes = await pool.request().query(`SELECT TOP 1 KioskHeaderImage FROM dbo.CompanySettings`);
      const oldPath = prevRes.recordset && prevRes.recordset[0] && prevRes.recordset[0].KioskHeaderImage;
      if (oldPath && typeof oldPath === 'string' && oldPath.startsWith('/uploads/kiosk/')) {
        const oldFile = path.join(__dirname, '..', oldPath.replace(/^\/+/, ''));
        if (fs.existsSync(oldFile) && oldFile !== fullPath) {
          try { fs.unlinkSync(oldFile); } catch (e) {}
        }
      }

      await pool.request()
        .input('kioskHeaderImage', sql.NVarChar(sql.MAX), relativePath)
        .input('kioskHeaderImageData', sql.VarBinary(sql.MAX), imageBuffer)
        .input('kioskHeaderImageMimeType', sql.NVarChar(100), mimeType)
        .query(`
          UPDATE dbo.CompanySettings 
          SET 
            KioskHeaderImage = @kioskHeaderImage,
            KioskHeaderImageData = @kioskHeaderImageData,
            KioskHeaderImageMimeType = @kioskHeaderImageMimeType,
            UpdatedOn = GETDATE()
          WHERE Id = '1'
        `);

      invalidateCompanySettingsCache();
      return res.json({
        success: true,
        message: 'Kiosk header image uploaded successfully.',
        kioskHeaderImage: relativePath,
        imageUrl: relativePath,
      });
    } catch (e) {
      console.error('[uploadKioskHeaderImage Error]', e);
      return res.status(500).json({ success: false, message: e.message });
    }
  };

  const isMultipart = Boolean(
    req.headers &&
    typeof req.headers['content-type'] === 'string' &&
    req.headers['content-type'].includes('multipart/form-data')
  );

  if (isMultipart) {
    const uploadMiddleware = kioskHeaderUpload.single('image');
    uploadMiddleware(req, res, async (err) => {
      if (err) {
        return res.status(400).json({ success: false, message: err.message });
      }
      await processUpload();
    });
  } else {
    await processUpload();
  }
}

/**
 * DELETE /api/company-settings/kiosk-header
 * Remove Kiosk Header Image
 */
async function deleteKioskHeaderImage(req, res) {
  try {
    const pool = await getPool();

    // Remove file from disk
    const prevRes = await pool.request().query(`SELECT TOP 1 KioskHeaderImage FROM dbo.CompanySettings`);
    const oldPath = prevRes.recordset && prevRes.recordset[0] && prevRes.recordset[0].KioskHeaderImage;
    if (oldPath && typeof oldPath === 'string' && oldPath.startsWith('/uploads/kiosk/')) {
      const oldFile = path.join(__dirname, '..', oldPath.replace(/^\/+/, ''));
      if (fs.existsSync(oldFile)) {
        try { fs.unlinkSync(oldFile); } catch (e) {}
      }
    }

    await pool.request().query(`
      UPDATE dbo.CompanySettings
      SET 
        KioskHeaderImage = NULL,
        KioskHeaderImageData = NULL,
        KioskHeaderImageMimeType = NULL,
        UpdatedOn = GETDATE()
      WHERE Id = '1'
    `);

    invalidateCompanySettingsCache();
    return res.json({
      success: true,
      message: 'Kiosk header image removed successfully.',
    });
  } catch (err) {
    console.error('[deleteKioskHeaderImage Error]', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

module.exports = {
  getCompanySettings,
  updateCompanySettings,
  getCompanyLogo,
  getCompanyBanner,
  uploadCompanyLogo,
  uploadCompanyBanner,
  getKioskHeaderImage,
  uploadKioskHeaderImage,
  deleteKioskHeaderImage,
  serveKioskHeaderImageByFilename,
};

