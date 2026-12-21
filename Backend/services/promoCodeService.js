const { sql } = require('../config/db');

function round2(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function normalizeCode(code) {
  return String(code || '').trim().toUpperCase();
}

/**
 * Evaluate a promo code DB row against an eligible order amount.
 * Single source of truth for validation & discount calculation across
 * Kiosk, POS, Order Creation, and Payment Terminal initiation.
 */
function evaluatePromoCode(promoRow, rawOrderAmount, options = {}) {
  const { now = new Date(), skipUsageLimit = false } = options;
  const orderAmount = Math.max(0, round2(rawOrderAmount));

  if (!promoRow) {
    return {
      valid: false,
      code: 'NOT_FOUND',
      message: 'Invalid promo code. Please check the code and try again.',
    };
  }

  const code = normalizeCode(promoRow.PromoCode);
  const discountType = String(promoRow.DiscountType || '').trim().toUpperCase();
  const discountValue = round2(promoRow.DiscountValue);
  const isActive = Boolean(promoRow.IsActive);
  const enableMin = Boolean(promoRow.EnableMinimumOrderAmount);
  const minAmount = promoRow.MinimumOrderAmount != null ? round2(promoRow.MinimumOrderAmount) : 0;
  const maxDiscount = promoRow.MaximumDiscountAmount != null ? round2(promoRow.MaximumDiscountAmount) : null;
  const usageLimit = promoRow.UsageLimit != null ? parseInt(promoRow.UsageLimit, 10) : null;
  const usedCount = parseInt(promoRow.UsedCount || 0, 10);

  if (!isActive) {
    return {
      valid: false,
      code: 'INACTIVE',
      message: `Promo code ${code} is currently inactive.`,
    };
  }

  if (promoRow.StartDate) {
    const start = new Date(promoRow.StartDate);
    if (!isNaN(start.getTime()) && now < start) {
      return {
        valid: false,
        code: 'NOT_STARTED',
        message: `Promo code ${code} is not valid yet.`,
      };
    }
  }

  if (promoRow.ExpiryDate) {
    const expiry = new Date(promoRow.ExpiryDate);
    // If stored as date-only midnight, allow through end of day
    if (!isNaN(expiry.getTime()) && now > expiry) {
      return {
        valid: false,
        code: 'EXPIRED',
        message: `Promo code ${code} has expired.`,
      };
    }
  }

  if (!skipUsageLimit && usageLimit != null && usageLimit > 0 && usedCount >= usageLimit) {
    return {
      valid: false,
      code: 'USAGE_LIMIT_REACHED',
      message: `Promo code ${code} has reached its maximum usage limit.`,
    };
  }

  if (discountType !== 'PERCENTAGE' && discountType !== 'FIXED_AMOUNT') {
    return {
      valid: false,
      code: 'INVALID_TYPE',
      message: `Promo code ${code} has an invalid discount configuration.`,
    };
  }

  if (discountValue <= 0) {
    return {
      valid: false,
      code: 'INVALID_VALUE',
      message: `Promo code ${code} has an invalid discount value.`,
    };
  }

  if (discountType === 'PERCENTAGE' && discountValue > 100) {
    return {
      valid: false,
      code: 'INVALID_PERCENTAGE',
      message: `Promo code ${code} exceeds maximum percentage discount (100%).`,
    };
  }

  // Minimum Order Amount Eligibility Check
  if (enableMin && minAmount > 0 && orderAmount < minAmount - 0.0001) {
    const shortfall = round2(minAmount - orderAmount);
    return {
      valid: false,
      code: 'MIN_ORDER_AMOUNT',
      minimumOrderAmount: minAmount,
      shortfallAmount: shortfall,
      orderAmount,
      message: `This promo code requires a minimum order amount of $${minAmount.toFixed(2)}. Add $${shortfall.toFixed(2)} more to your order to use this promo code.`,
    };
  }

  // Calculate discount amount
  let rawDiscount = 0;
  if (discountType === 'PERCENTAGE') {
    rawDiscount = round2(orderAmount * (discountValue / 100));
  } else {
    rawDiscount = round2(discountValue);
  }

  if (maxDiscount != null && maxDiscount > 0 && rawDiscount > maxDiscount) {
    rawDiscount = maxDiscount;
  }

  // Discount cannot exceed order amount; final payable cannot be negative
  const discountAmount = Math.min(Math.max(0, round2(rawDiscount)), orderAmount);
  const finalAmount = Math.max(0, round2(orderAmount - discountAmount));

  return {
    valid: true,
    promoCodeId: promoRow.PromoCodeId,
    promoCode: code,
    description: promoRow.Description || '',
    discountType,
    discountValue,
    enableMinimumOrderAmount: enableMin,
    minimumOrderAmount: enableMin ? minAmount : null,
    maximumDiscountAmount: maxDiscount,
    originalAmount: orderAmount,
    discountAmount,
    netAmount: finalAmount,
    finalAmount,
    usageLimit,
    usedCount,
    message:
      discountType === 'PERCENTAGE'
        ? `Promo code ${code} applied! (${discountValue}% off, -$${discountAmount.toFixed(2)})`
        : `Promo code ${code} applied! (-$${discountAmount.toFixed(2)})`,
  };
}

function makeRequest(poolOrTx) {
  if (poolOrTx instanceof sql.Transaction) {
    return new sql.Request(poolOrTx);
  }
  return poolOrTx.request();
}

async function fetchPromoByCode(poolOrTx, code, withLock = false) {
  const normalized = normalizeCode(code);
  if (!normalized) return null;
  const req = makeRequest(poolOrTx);
  req.input('promoCode', sql.NVarChar(50), normalized);
  const hint = withLock ? 'WITH (UPDLOCK, ROWLOCK)' : 'WITH (NOLOCK)';
  const res = await req.query(`
    SELECT TOP 1
      PromoCodeId, PromoCode, Description, DiscountType, DiscountValue,
      EnableMinimumOrderAmount, MinimumOrderAmount, MaximumDiscountAmount,
      StartDate, ExpiryDate, UsageLimit, UsedCount, IsActive,
      CreatedBy, UpdatedBy, CreatedAt, UpdatedAt
    FROM dbo.PromoCodes ${hint}
    WHERE UPPER(LTRIM(RTRIM(PromoCode))) = @promoCode;
  `);
  return res.recordset[0] || null;
}

async function fetchPromoById(poolOrTx, promoCodeId, withLock = false) {
  const id = parseInt(promoCodeId, 10);
  if (!id || isNaN(id)) return null;
  const req = makeRequest(poolOrTx);
  req.input('promoCodeId', sql.Int, id);
  const hint = withLock ? 'WITH (UPDLOCK, ROWLOCK)' : 'WITH (NOLOCK)';
  const res = await req.query(`
    SELECT TOP 1
      PromoCodeId, PromoCode, Description, DiscountType, DiscountValue,
      EnableMinimumOrderAmount, MinimumOrderAmount, MaximumDiscountAmount,
      StartDate, ExpiryDate, UsageLimit, UsedCount, IsActive,
      CreatedBy, UpdatedBy, CreatedAt, UpdatedAt
    FROM dbo.PromoCodes ${hint}
    WHERE PromoCodeId = @promoCodeId;
  `);
  return res.recordset[0] || null;
}

/**
 * Concurrency-safe, idempotent usage increment.
 * Marks dbo.CarWashOrder.PromoUsageCounted = 1 and increments UsedCount ONLY ONCE.
 * Returns { incremented: boolean, reason?: string }
 */
async function incrementPromoUsageOnce(poolOrTx, orderId, promoCodeId) {
  const numOrderId = parseInt(orderId, 10);
  const numPromoId = parseInt(promoCodeId, 10);
  if (!numOrderId || !numPromoId) {
    return { incremented: false, reason: 'NO_PROMO' };
  }

  // Atomically flip PromoUsageCounted from 0 -> 1 only if not already counted
  const flipReq = makeRequest(poolOrTx);
  flipReq.input('orderId', sql.Int, numOrderId);
  const flipRes = await flipReq.query(`
    UPDATE dbo.CarWashOrder
    SET PromoUsageCounted = 1
    WHERE OrderId = @orderId
      AND ISNULL(PromoUsageCounted, 0) = 0
      AND PromoCodeId IS NOT NULL;
  `);

  const affected = flipRes.rowsAffected && flipRes.rowsAffected[0] ? flipRes.rowsAffected[0] : 0;
  if (affected === 0) {
    return { incremented: false, reason: 'ALREADY_COUNTED' };
  }

  // Increment UsedCount respecting UsageLimit atomically
  const incReq = makeRequest(poolOrTx);
  incReq.input('promoCodeId', sql.Int, numPromoId);
  const incRes = await incReq.query(`
    UPDATE dbo.PromoCodes
    SET UsedCount = UsedCount + 1,
        UpdatedAt = SYSDATETIME()
    WHERE PromoCodeId = @promoCodeId
      AND (UsageLimit IS NULL OR UsageLimit <= 0 OR UsedCount < UsageLimit);
  `);

  const incAffected = incRes.rowsAffected && incRes.rowsAffected[0] ? incRes.rowsAffected[0] : 0;
  if (incAffected === 0) {
    // Roll back the flag if limit was hit concurrently
    const revertReq = makeRequest(poolOrTx);
    revertReq.input('orderId', sql.Int, numOrderId);
    await revertReq.query(`
      UPDATE dbo.CarWashOrder SET PromoUsageCounted = 0 WHERE OrderId = @orderId;
    `);
    return { incremented: false, reason: 'USAGE_LIMIT_REACHED' };
  }

  return { incremented: true };
}

/**
 * Revalidate an order's currently applied promo code against its current OriginalAmount
 * right before initiating payment (including payment terminal dispatch).
 */
async function revalidateOrderPromo(poolOrTx, order) {
  if (!order) return { valid: true, hasPromo: false, payableAmount: 0, discountAmount: 0, originalAmount: 0 };

  const originalAmount = round2(order.OriginalAmount != null ? order.OriginalAmount : order.TotalAmount);
  const hasPromo = Boolean(order.PromoCodeId || (order.AppliedPromoCode && String(order.AppliedPromoCode).trim()));

  if (!hasPromo) {
    return {
      valid: true,
      hasPromo: false,
      originalAmount,
      discountAmount: 0,
      payableAmount: originalAmount,
    };
  }

  let promoRow = null;
  if (order.PromoCodeId) {
    promoRow = await fetchPromoById(poolOrTx, order.PromoCodeId);
  }
  if (!promoRow && order.AppliedPromoCode) {
    promoRow = await fetchPromoByCode(poolOrTx, order.AppliedPromoCode);
  }

  const evalRes = evaluatePromoCode(promoRow, originalAmount, {
    skipUsageLimit: Boolean(order.PromoUsageCounted),
  });

  if (!evalRes.valid) {
    return {
      valid: false,
      hasPromo: true,
      code: evalRes.code,
      message: evalRes.message,
      minimumOrderAmount: evalRes.minimumOrderAmount,
      shortfallAmount: evalRes.shortfallAmount,
      originalAmount,
      discountAmount: 0,
      payableAmount: originalAmount,
    };
  }

  return {
    valid: true,
    hasPromo: true,
    ...evalRes,
    payableAmount: evalRes.finalAmount,
  };
}

module.exports = {
  round2,
  normalizeCode,
  evaluatePromoCode,
  fetchPromoByCode,
  fetchPromoById,
  incrementPromoUsageOnce,
  revalidateOrderPromo,
};
