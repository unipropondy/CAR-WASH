const { getPool, sql } = require('../config/db');
const {
  round2,
  normalizeCode,
  evaluatePromoCode,
  fetchPromoByCode,
  fetchPromoById,
} = require('../services/promoCodeService');

function mapPromoRow(row) {
  return {
    promoCodeId: row.PromoCodeId,
    promoCode: String(row.PromoCode || '').trim(),
    description: row.Description || '',
    discountType: String(row.DiscountType || '').trim(),
    discountValue: Number(row.DiscountValue || 0),
    enableMinimumOrderAmount: Boolean(row.EnableMinimumOrderAmount),
    minimumOrderAmount: row.MinimumOrderAmount != null ? Number(row.MinimumOrderAmount) : null,
    maximumDiscountAmount: row.MaximumDiscountAmount != null ? Number(row.MaximumDiscountAmount) : null,
    startDate: row.StartDate || null,
    expiryDate: row.ExpiryDate || null,
    usageLimit: row.UsageLimit != null ? Number(row.UsageLimit) : null,
    usedCount: Number(row.UsedCount || 0),
    isActive: Boolean(row.IsActive),
    createdBy: row.CreatedBy || null,
    updatedBy: row.UpdatedBy || null,
    createdAt: row.CreatedAt || null,
    updatedAt: row.UpdatedAt || null,
  };
}

function validatePromoPayload(body) {
  const promoCode = normalizeCode(body.promoCode);
  const description = String(body.description || '').trim();
  const discountType = String(body.discountType || '').trim().toUpperCase();
  const discountValue = round2(body.discountValue);
  const enableMinimumOrderAmount = Boolean(body.enableMinimumOrderAmount);
  const rawMin = body.minimumOrderAmount;
  const minimumOrderAmount =
    enableMinimumOrderAmount && rawMin !== '' && rawMin != null ? round2(rawMin) : null;
  const rawMax = body.maximumDiscountAmount;
  const maximumDiscountAmount =
    rawMax !== '' && rawMax != null && Number(rawMax) > 0 ? round2(rawMax) : null;
  const startDate = body.startDate ? new Date(body.startDate) : null;
  const expiryDate = body.expiryDate ? new Date(body.expiryDate) : null;
  // If expiryDate string is YYYY-MM-DD (no time component), set to end of day 23:59:59
  if (expiryDate && typeof body.expiryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expiryDate.trim())) {
    expiryDate.setHours(23, 59, 59, 999);
  }
  const rawLimit = body.usageLimit;
  const usageLimit =
    rawLimit !== '' && rawLimit != null && Number(rawLimit) > 0 ? parseInt(rawLimit, 10) : null;
  const isActive = body.isActive !== undefined ? Boolean(body.isActive) : true;

  if (!promoCode || promoCode.length < 2) {
    return { error: 'Promo code is required and must be at least 2 characters.' };
  }
  if (promoCode.length > 50) {
    return { error: 'Promo code cannot exceed 50 characters.' };
  }
  if (discountType !== 'PERCENTAGE' && discountType !== 'FIXED_AMOUNT') {
    return { error: 'Discount type must be PERCENTAGE or FIXED_AMOUNT.' };
  }
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    return { error: 'Discount value must be greater than 0.' };
  }
  if (discountType === 'PERCENTAGE' && discountValue > 100) {
    return { error: 'Percentage discount cannot exceed 100%.' };
  }
  if (enableMinimumOrderAmount && (minimumOrderAmount == null || minimumOrderAmount <= 0)) {
    return { error: 'Minimum order amount must be greater than 0 when enabled.' };
  }
  if (startDate && expiryDate && expiryDate < startDate) {
    return { error: 'Expiry date must be on or after the start date.' };
  }

  return {
    data: {
      promoCode,
      description,
      discountType,
      discountValue,
      enableMinimumOrderAmount,
      minimumOrderAmount,
      maximumDiscountAmount,
      startDate: startDate && !isNaN(startDate.getTime()) ? startDate : null,
      expiryDate: expiryDate && !isNaN(expiryDate.getTime()) ? expiryDate : null,
      usageLimit,
      isActive,
    },
  };
}

/**
 * GET /api/promo-codes
 */
async function listPromoCodes(req, res) {
  try {
    const pool = await getPool();
    const { search = '', status = 'ALL', discountType = 'ALL' } = req.query || {};

    const request = pool.request();
    const where = [];

    if (search && String(search).trim()) {
      request.input('search', sql.NVarChar(100), `%${String(search).trim()}%`);
      where.push('(PromoCode LIKE @search OR Description LIKE @search)');
    }
    if (status === 'ACTIVE') {
      where.push('IsActive = 1');
    } else if (status === 'INACTIVE') {
      where.push('IsActive = 0');
    }
    if (discountType === 'PERCENTAGE' || discountType === 'FIXED_AMOUNT') {
      request.input('discountType', sql.NVarChar(20), discountType);
      where.push('DiscountType = @discountType');
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const result = await request.query(`
      SELECT
        PromoCodeId, PromoCode, Description, DiscountType, DiscountValue,
        EnableMinimumOrderAmount, MinimumOrderAmount, MaximumDiscountAmount,
        StartDate, ExpiryDate, UsageLimit, UsedCount, IsActive,
        CreatedBy, UpdatedBy, CreatedAt, UpdatedAt
      FROM dbo.PromoCodes WITH (NOLOCK)
      ${whereClause}
      ORDER BY CreatedAt DESC, PromoCodeId DESC;
    `);

    const items = result.recordset.map(mapPromoRow);
    return res.status(200).json({
      success: true,
      count: items.length,
      data: items,
    });
  } catch (err) {
    console.error('[listPromoCodes Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to load promo codes', error: err.message });
  }
}

/**
 * GET /api/promo-codes/:id
 */
async function getPromoCodeById(req, res) {
  try {
    const pool = await getPool();
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Valid PromoCodeId is required.' });
    }
    const row = await fetchPromoById(pool, id);
    if (!row) {
      return res.status(404).json({ success: false, message: 'Promo code not found.' });
    }
    return res.status(200).json({ success: true, data: mapPromoRow(row) });
  } catch (err) {
    console.error('[getPromoCodeById Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to load promo code', error: err.message });
  }
}

/**
 * POST /api/promo-codes
 */
async function createPromoCode(req, res) {
  try {
    const validated = validatePromoPayload(req.body || {});
    if (validated.error) {
      return res.status(400).json({ success: false, message: validated.error });
    }
    const d = validated.data;
    const actor = req.user?.userName || req.user?.fullName || 'ADMIN';
    const pool = await getPool();

    // Check duplicate code
    const existing = await fetchPromoByCode(pool, d.promoCode);
    if (existing) {
      return res.status(409).json({
        success: false,
        message: `Promo code "${d.promoCode}" already exists.`,
      });
    }

    const result = await pool.request()
      .input('promoCode', sql.NVarChar(50), d.promoCode)
      .input('description', sql.NVarChar(255), d.description)
      .input('discountType', sql.NVarChar(20), d.discountType)
      .input('discountValue', sql.Decimal(18, 2), d.discountValue)
      .input('enableMin', sql.Bit, d.enableMinimumOrderAmount ? 1 : 0)
      .input('minAmount', sql.Decimal(18, 2), d.minimumOrderAmount)
      .input('maxDiscount', sql.Decimal(18, 2), d.maximumDiscountAmount)
      .input('startDate', sql.DateTime2, d.startDate)
      .input('expiryDate', sql.DateTime2, d.expiryDate)
      .input('usageLimit', sql.Int, d.usageLimit)
      .input('isActive', sql.Bit, d.isActive ? 1 : 0)
      .input('createdBy', sql.NVarChar(100), actor)
      .query(`
        INSERT INTO dbo.PromoCodes (
          PromoCode, Description, DiscountType, DiscountValue,
          EnableMinimumOrderAmount, MinimumOrderAmount, MaximumDiscountAmount,
          StartDate, ExpiryDate, UsageLimit, UsedCount, IsActive,
          CreatedBy, UpdatedBy, CreatedAt, UpdatedAt
        )
        OUTPUT INSERTED.*
        VALUES (
          @promoCode, @description, @discountType, @discountValue,
          @enableMin, @minAmount, @maxDiscount,
          @startDate, @expiryDate, @usageLimit, 0, @isActive,
          @createdBy, @createdBy, SYSDATETIME(), SYSDATETIME()
        );
      `);

    return res.status(201).json({
      success: true,
      message: `Promo code ${d.promoCode} created successfully.`,
      data: mapPromoRow(result.recordset[0]),
    });
  } catch (err) {
    console.error('[createPromoCode Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to create promo code', error: err.message });
  }
}

/**
 * PUT /api/promo-codes/:id
 */
async function updatePromoCode(req, res) {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Valid PromoCodeId is required.' });
    }
    const validated = validatePromoPayload(req.body || {});
    if (validated.error) {
      return res.status(400).json({ success: false, message: validated.error });
    }
    const d = validated.data;
    const actor = req.user?.userName || req.user?.fullName || 'ADMIN';
    const pool = await getPool();

    const current = await fetchPromoById(pool, id);
    if (!current) {
      return res.status(404).json({ success: false, message: 'Promo code not found.' });
    }

    // Check duplicate code on another record
    const dupRes = await pool.request()
      .input('promoCode', sql.NVarChar(50), d.promoCode)
      .input('id', sql.Int, id)
      .query(`
        SELECT TOP 1 PromoCodeId FROM dbo.PromoCodes WITH (NOLOCK)
        WHERE UPPER(LTRIM(RTRIM(PromoCode))) = @promoCode AND PromoCodeId <> @id;
      `);
    if (dupRes.recordset.length > 0) {
      return res.status(409).json({
        success: false,
        message: `Another promo code already uses "${d.promoCode}".`,
      });
    }

    const result = await pool.request()
      .input('id', sql.Int, id)
      .input('promoCode', sql.NVarChar(50), d.promoCode)
      .input('description', sql.NVarChar(255), d.description)
      .input('discountType', sql.NVarChar(20), d.discountType)
      .input('discountValue', sql.Decimal(18, 2), d.discountValue)
      .input('enableMin', sql.Bit, d.enableMinimumOrderAmount ? 1 : 0)
      .input('minAmount', sql.Decimal(18, 2), d.minimumOrderAmount)
      .input('maxDiscount', sql.Decimal(18, 2), d.maximumDiscountAmount)
      .input('startDate', sql.DateTime2, d.startDate)
      .input('expiryDate', sql.DateTime2, d.expiryDate)
      .input('usageLimit', sql.Int, d.usageLimit)
      .input('isActive', sql.Bit, d.isActive ? 1 : 0)
      .input('updatedBy', sql.NVarChar(100), actor)
      .query(`
        UPDATE dbo.PromoCodes
        SET
          PromoCode = @promoCode,
          Description = @description,
          DiscountType = @discountType,
          DiscountValue = @discountValue,
          EnableMinimumOrderAmount = @enableMin,
          MinimumOrderAmount = @minAmount,
          MaximumDiscountAmount = @maxDiscount,
          StartDate = @startDate,
          ExpiryDate = @expiryDate,
          UsageLimit = @usageLimit,
          IsActive = @isActive,
          UpdatedBy = @updatedBy,
          UpdatedAt = SYSDATETIME()
        OUTPUT INSERTED.*
        WHERE PromoCodeId = @id;
      `);

    return res.status(200).json({
      success: true,
      message: `Promo code ${d.promoCode} updated successfully.`,
      data: mapPromoRow(result.recordset[0]),
    });
  } catch (err) {
    console.error('[updatePromoCode Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to update promo code', error: err.message });
  }
}

/**
 * PATCH /api/promo-codes/:id/toggle
 */
async function togglePromoCode(req, res) {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id || isNaN(id)) {
      return res.status(400).json({ success: false, message: 'Valid PromoCodeId is required.' });
    }
    const actor = req.user?.userName || req.user?.fullName || 'ADMIN';
    const pool = await getPool();
    const current = await fetchPromoById(pool, id);
    if (!current) {
      return res.status(404).json({ success: false, message: 'Promo code not found.' });
    }
    const nextActive = req.body?.isActive !== undefined ? Boolean(req.body.isActive) : !Boolean(current.IsActive);

    const result = await pool.request()
      .input('id', sql.Int, id)
      .input('isActive', sql.Bit, nextActive ? 1 : 0)
      .input('updatedBy', sql.NVarChar(100), actor)
      .query(`
        UPDATE dbo.PromoCodes
        SET IsActive = @isActive, UpdatedBy = @updatedBy, UpdatedAt = SYSDATETIME()
        OUTPUT INSERTED.*
        WHERE PromoCodeId = @id;
      `);

    return res.status(200).json({
      success: true,
      message: `Promo code ${current.PromoCode} ${nextActive ? 'activated' : 'deactivated'}.`,
      data: mapPromoRow(result.recordset[0]),
    });
  } catch (err) {
    console.error('[togglePromoCode Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to toggle promo code status', error: err.message });
  }
}

/**
 * POST /api/promo-codes/validate
 * Public endpoint for Kiosk and POS to validate a promo code and compute exact discount.
 * If orderId is provided, uses authoritative OriginalAmount from DB instead of client amount.
 */
async function validatePromoCodeEndpoint(req, res) {
  try {
    const { promoCode, orderAmount, orderId } = req.body || {};
    const code = normalizeCode(promoCode);
    if (!code) {
      return res.status(400).json({
        success: false,
        valid: false,
        message: 'Please enter a promo code.',
      });
    }

    const pool = await getPool();
    let eligibleAmount = round2(orderAmount || 0);

    if (orderId) {
      const ordRes = await pool.request()
        .input('orderId', sql.Int, parseInt(orderId, 10))
        .query(`
          SELECT TOP 1 OrderId, TotalAmount, OriginalAmount, PaymentStatus, StatusCode
          FROM dbo.CarWashOrder WITH (NOLOCK)
          WHERE OrderId = @orderId;
        `);
      if (!ordRes.recordset.length) {
        return res.status(404).json({ success: false, valid: false, message: 'Order not found.' });
      }
      const ord = ordRes.recordset[0];
      if (ord.PaymentStatus === 'PAID') {
        return res.status(400).json({
          success: false,
          valid: false,
          message: 'Cannot apply promo code to an already paid order.',
        });
      }
      eligibleAmount = round2(ord.OriginalAmount != null ? ord.OriginalAmount : ord.TotalAmount);
    }

    const promoRow = await fetchPromoByCode(pool, code);
    const evalRes = evaluatePromoCode(promoRow, eligibleAmount);

    if (!evalRes.valid) {
      return res.status(400).json({
        success: false,
        valid: false,
        code: evalRes.code,
        message: evalRes.message,
        minimumOrderAmount: evalRes.minimumOrderAmount,
        shortfallAmount: evalRes.shortfallAmount,
        orderAmount: evalRes.orderAmount,
      });
    }

    return res.status(200).json({
      success: true,
      valid: true,
      data: evalRes,
      message: evalRes.message,
    });
  } catch (err) {
    console.error('[validatePromoCodeEndpoint Error]', err);
    return res.status(500).json({
      success: false,
      valid: false,
      message: 'Failed to validate promo code.',
      error: err.message,
    });
  }
}

/**
 * POST /api/carwash/orders/:id/apply-promo
 * Apply a promo code to an unpaid order in DB (server-side validation & calculation).
 */
async function applyPromoToOrder(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const orderId = parseInt(req.params.id, 10);
    const { promoCode } = req.body || {};
    const changedBy = req.user?.userName || req.body?.changedBy || 'POS';

    if (!orderId || isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required.' });
    }
    const code = normalizeCode(promoCode);
    if (!code) {
      return res.status(400).json({ success: false, message: 'Promo code is required.' });
    }

    await transaction.begin();

    const ordRes = await new sql.Request(transaction)
      .input('orderId', sql.Int, orderId)
      .query(`
        SELECT TOP 1
          OrderId, OrderNo, TotalAmount, OriginalAmount, DiscountAmount,
          PaymentStatus, StatusCode, PayMode, CreditStatus
        FROM dbo.CarWashOrder WITH (UPDLOCK, ROWLOCK)
        WHERE OrderId = @orderId;
      `);

    if (!ordRes.recordset.length) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const order = ordRes.recordset[0];
    if (order.PaymentStatus === 'PAID') {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Cannot modify promo code on a paid order.' });
    }
    if (order.StatusCode === 80 || order.PaymentStatus === 'CANCELLED') {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Cannot apply promo code to a cancelled order.' });
    }

    const originalAmount = round2(order.OriginalAmount != null ? order.OriginalAmount : order.TotalAmount);
    const promoRow = await fetchPromoByCode(transaction, code, true);
    const evalRes = evaluatePromoCode(promoRow, originalAmount);

    if (!evalRes.valid) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        valid: false,
        code: evalRes.code,
        message: evalRes.message,
        minimumOrderAmount: evalRes.minimumOrderAmount,
        shortfallAmount: evalRes.shortfallAmount,
        orderAmount: evalRes.orderAmount,
      });
    }

    const updReq = new sql.Request(transaction);
    updReq.input('orderId', sql.Int, orderId);
    updReq.input('promoCodeId', sql.Int, evalRes.promoCodeId);
    updReq.input('appliedPromoCode', sql.NVarChar(50), evalRes.promoCode);
    updReq.input('discountType', sql.NVarChar(20), evalRes.discountType);
    updReq.input('discountValue', sql.Decimal(18, 2), evalRes.discountValue);
    updReq.input('originalAmount', sql.Decimal(18, 2), originalAmount);
    updReq.input('discountAmount', sql.Decimal(18, 2), evalRes.discountAmount);
    updReq.input('netAmount', sql.Decimal(18, 2), evalRes.finalAmount);
    updReq.input('totalAmount', sql.Decimal(18, 2), evalRes.finalAmount);

    await updReq.query(`
      UPDATE dbo.CarWashOrder
      SET
        PromoCodeId = @promoCodeId,
        AppliedPromoCode = @appliedPromoCode,
        DiscountType = @discountType,
        DiscountValue = @discountValue,
        OriginalAmount = @originalAmount,
        DiscountAmount = @discountAmount,
        NetAmount = @netAmount,
        TotalAmount = @totalAmount
      WHERE OrderId = @orderId;
    `);

    await new sql.Request(transaction)
      .input('orderId', sql.Int, orderId)
      .input('oldStatusCode', sql.Int, order.StatusCode)
      .input('newStatusCode', sql.Int, order.StatusCode)
      .input('remarks', sql.NVarChar(500), `Promo code ${evalRes.promoCode} applied: -$${evalRes.discountAmount.toFixed(2)} (Original: $${originalAmount.toFixed(2)} -> Payable: $${evalRes.finalAmount.toFixed(2)})`)
      .input('changedBy', sql.NVarChar(100), changedBy)
      .query(`
        INSERT INTO dbo.CarWashOrderStatusHistory (OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate)
        VALUES (@orderId, @oldStatusCode, @newStatusCode, @remarks, @changedBy, GETDATE());
      `);

    await transaction.commit();

    return res.status(200).json({
      success: true,
      valid: true,
      message: evalRes.message,
      data: {
        orderId,
        orderNo: order.OrderNo,
        ...evalRes,
        totalAmount: evalRes.finalAmount,
      },
    });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    console.error('[applyPromoToOrder Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to apply promo code.', error: err.message });
  }
}

/**
 * POST /api/carwash/orders/:id/remove-promo
 * Remove promo code from an unpaid order and restore OriginalAmount.
 */
async function removePromoFromOrder(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  try {
    const orderId = parseInt(req.params.id, 10);
    const changedBy = req.user?.userName || req.body?.changedBy || 'POS';

    if (!orderId || isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required.' });
    }

    await transaction.begin();

    const ordRes = await new sql.Request(transaction)
      .input('orderId', sql.Int, orderId)
      .query(`
        SELECT TOP 1
          OrderId, OrderNo, TotalAmount, OriginalAmount, AppliedPromoCode,
          PaymentStatus, StatusCode
        FROM dbo.CarWashOrder WITH (UPDLOCK, ROWLOCK)
        WHERE OrderId = @orderId;
      `);

    if (!ordRes.recordset.length) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const order = ordRes.recordset[0];
    if (order.PaymentStatus === 'PAID') {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: 'Cannot remove promo code from a paid order.' });
    }

    const restoredAmount = round2(order.OriginalAmount != null ? order.OriginalAmount : order.TotalAmount);
    const oldCode = order.AppliedPromoCode || 'N/A';

    await new sql.Request(transaction)
      .input('orderId', sql.Int, orderId)
      .input('restoredAmount', sql.Decimal(18, 2), restoredAmount)
      .query(`
        UPDATE dbo.CarWashOrder
        SET
          PromoCodeId = NULL,
          AppliedPromoCode = NULL,
          DiscountType = NULL,
          DiscountValue = NULL,
          DiscountAmount = 0,
          OriginalAmount = @restoredAmount,
          NetAmount = @restoredAmount,
          TotalAmount = @restoredAmount
        WHERE OrderId = @orderId;
      `);

    await new sql.Request(transaction)
      .input('orderId', sql.Int, orderId)
      .input('oldStatusCode', sql.Int, order.StatusCode)
      .input('newStatusCode', sql.Int, order.StatusCode)
      .input('remarks', sql.NVarChar(500), `Promo code ${oldCode} removed. Restored payable amount to $${restoredAmount.toFixed(2)}.`)
      .input('changedBy', sql.NVarChar(100), changedBy)
      .query(`
        INSERT INTO dbo.CarWashOrderStatusHistory (OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate)
        VALUES (@orderId, @oldStatusCode, @newStatusCode, @remarks, @changedBy, GETDATE());
      `);

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: 'Promo code removed. Original order amount restored.',
      data: {
        orderId,
        orderNo: order.OrderNo,
        promoCodeId: null,
        appliedPromoCode: null,
        discountType: null,
        discountValue: null,
        originalAmount: restoredAmount,
        discountAmount: 0,
        netAmount: restoredAmount,
        totalAmount: restoredAmount,
      },
    });
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    console.error('[removePromoFromOrder Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to remove promo code.', error: err.message });
  }
}

module.exports = {
  listPromoCodes,
  getPromoCodeById,
  createPromoCode,
  updatePromoCode,
  togglePromoCode,
  validatePromoCodeEndpoint,
  applyPromoToOrder,
  removePromoFromOrder,
};
