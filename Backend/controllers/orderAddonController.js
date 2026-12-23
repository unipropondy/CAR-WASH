const { sql, getPool } = require('../config/db');
const YeahPayService = require('../services/yeahpay.service');
const FIXED_APP_ID = process.env.APP_ID || process.env.YEAPAY_APP_ID || 'bin38m42efz4ta6f';
const yeahpayService = new YeahPayService();
const socketService = require('../utils/socketService');
const { fetchPromoByCode, evaluatePromoCode, round2 } = require('../services/promoCodeService');

let addonTablesEnsured = false;

async function ensureAddonTables(pool) {
  if (addonTablesEnsured) return;
  try {
    await pool.request().query(`
      IF OBJECT_ID('dbo.OrderAddonPayment', 'U') IS NULL
      BEGIN
        CREATE TABLE dbo.OrderAddonPayment (
          AddonPaymentId BIGINT IDENTITY(1,1) PRIMARY KEY,
          PaymentNo NVARCHAR(50) NOT NULL UNIQUE,
          OrderId INT NOT NULL,
          DayId INT NULL,
          IdempotencyKey NVARCHAR(120) NOT NULL UNIQUE,
          PayMode NVARCHAR(30) NOT NULL,
          SubtotalAmount DECIMAL(18,2) NOT NULL,
          GSTPercent DECIMAL(5,2) NOT NULL DEFAULT 0,
          GSTAmount DECIMAL(18,2) NOT NULL DEFAULT 0,
          TotalAddonAmount DECIMAL(18,2) NOT NULL,
          CurrencyCode NVARCHAR(10) NOT NULL DEFAULT 'SGD',
          PaymentStatus VARCHAR(20) NOT NULL DEFAULT 'PENDING',
          PaymentReference NVARCHAR(150) NULL,
          GatewayResponse NVARCHAR(MAX) NULL,
          ProcessedBy NVARCHAR(100) NOT NULL,
          CreatedDate DATETIME2 NOT NULL DEFAULT GETDATE(),
          PaidDate DATETIME2 NULL,
          CONSTRAINT FK_OrderAddonPayment_Order FOREIGN KEY (OrderId) REFERENCES dbo.CarWashOrder(OrderId)
        );
        CREATE INDEX IX_OrderAddonPayment_OrderId ON dbo.OrderAddonPayment(OrderId);
        CREATE INDEX IX_OrderAddonPayment_CreatedDate ON dbo.OrderAddonPayment(CreatedDate);
      END

      IF OBJECT_ID('dbo.OrderAddonDetail', 'U') IS NULL
      BEGIN
        CREATE TABLE dbo.OrderAddonDetail (
          OrderAddonId BIGINT IDENTITY(1,1) PRIMARY KEY,
          OrderId INT NOT NULL,
          AddonPaymentId BIGINT NOT NULL,
          AddonId INT NOT NULL,
          AddonCode NVARCHAR(50) NOT NULL,
          AddonName NVARCHAR(150) NOT NULL,
          Quantity INT NOT NULL DEFAULT 1,
          UnitPrice DECIMAL(18,2) NOT NULL,
          LineTotal DECIMAL(18,2) NOT NULL,
          Status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
          AddedBy NVARCHAR(100) NOT NULL,
          CreatedDate DATETIME2 NOT NULL DEFAULT GETDATE(),
          CONSTRAINT FK_OrderAddonDetail_Order FOREIGN KEY (OrderId) REFERENCES dbo.CarWashOrder(OrderId),
          CONSTRAINT FK_OrderAddonDetail_Payment FOREIGN KEY (AddonPaymentId) REFERENCES dbo.OrderAddonPayment(AddonPaymentId)
        );
        CREATE INDEX IX_OrderAddonDetail_OrderId ON dbo.OrderAddonDetail(OrderId);
        CREATE INDEX IX_OrderAddonDetail_AddonPaymentId ON dbo.OrderAddonDetail(AddonPaymentId);
      END

      IF OBJECT_ID('dbo.OrderAddonAudit', 'U') IS NULL
      BEGIN
        CREATE TABLE dbo.OrderAddonAudit (
          AuditId BIGINT IDENTITY(1,1) PRIMARY KEY,
          OrderId INT NOT NULL,
          AddonPaymentId BIGINT NULL,
          Action VARCHAR(40) NOT NULL,
          Details NVARCHAR(MAX) NULL,
          PerformedBy NVARCHAR(100) NOT NULL,
          CreatedDate DATETIME2 NOT NULL DEFAULT GETDATE(),
          CONSTRAINT FK_OrderAddonAudit_Order FOREIGN KEY (OrderId) REFERENCES dbo.CarWashOrder(OrderId)
        );
        CREATE INDEX IX_OrderAddonAudit_OrderId ON dbo.OrderAddonAudit(OrderId);
      END

      -- Ensure promo code discount snapshot columns exist on OrderAddonPayment
      IF COL_LENGTH('dbo.OrderAddonPayment', 'PromoCodeId') IS NULL
        ALTER TABLE dbo.OrderAddonPayment ADD PromoCodeId INT NULL;
      IF COL_LENGTH('dbo.OrderAddonPayment', 'AppliedPromoCode') IS NULL
        ALTER TABLE dbo.OrderAddonPayment ADD AppliedPromoCode NVARCHAR(50) NULL;
      IF COL_LENGTH('dbo.OrderAddonPayment', 'DiscountType') IS NULL
        ALTER TABLE dbo.OrderAddonPayment ADD DiscountType NVARCHAR(20) NULL;
      IF COL_LENGTH('dbo.OrderAddonPayment', 'DiscountValue') IS NULL
        ALTER TABLE dbo.OrderAddonPayment ADD DiscountValue DECIMAL(18,2) NULL;
      IF COL_LENGTH('dbo.OrderAddonPayment', 'OriginalAddonAmount') IS NULL
        ALTER TABLE dbo.OrderAddonPayment ADD OriginalAddonAmount DECIMAL(18,2) NULL;
      IF COL_LENGTH('dbo.OrderAddonPayment', 'DiscountAmount') IS NULL
        ALTER TABLE dbo.OrderAddonPayment ADD DiscountAmount DECIMAL(18,2) NOT NULL DEFAULT 0;
    `);
    addonTablesEnsured = true;
  } catch (err) {
    console.error('[OrderAddonController] ensureAddonTables error:', err.message);
    throw err;
  }
}

async function resolveAuthoritativeItems(pool, rawItems, isDealerOrder) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error('At least one add-on service must be selected.');
  }

  const addonIds = [...new Set(rawItems.map((i) => parseInt(i.addonId, 10)).filter((id) => !isNaN(id) && id > 0))];
  if (addonIds.length === 0) {
    throw new Error('Valid add-on service IDs are required.');
  }

  const addonReq = pool.request();
  const idPlaceholders = addonIds.map((id, idx) => {
    addonReq.input(`aid${idx}`, sql.Int, id);
    return `@aid${idx}`;
  });

  const addonRes = await addonReq.query(`
    SELECT AddonId, AddonCode, AddonName, CustomerPrice, DealerPrice, IsActive
    FROM dbo.ServiceAddonMaster WITH (NOLOCK)
    WHERE AddonId IN (${idPlaceholders.join(', ')});
  `);

  const addonMap = new Map();
  for (const row of addonRes.recordset) {
    addonMap.set(Number(row.AddonId), row);
  }

  const resolved = [];
  let subtotal = 0;

  for (const item of rawItems) {
    const aid = parseInt(item.addonId, 10);
    const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
    const master = addonMap.get(aid);
    if (!master) {
      throw new Error(`Add-on service ID ${aid} not found.`);
    }
    const unitPrice = Number(
      isDealerOrder && master.DealerPrice != null ? master.DealerPrice : master.CustomerPrice
    );
    const lineTotal = Number((unitPrice * qty).toFixed(2));
    subtotal = Number((subtotal + lineTotal).toFixed(2));

    resolved.push({
      addonId: Number(master.AddonId),
      addonCode: master.AddonCode || `ADD-${master.AddonId}`,
      addonName: master.AddonName,
      quantity: qty,
      unitPrice,
      lineTotal,
    });
  }

  let gstPercent = 0;
  try {
    const companyRes = await pool.request().query(`
      SELECT TOP 1 ISNULL(GSTPercentage, 0) AS GSTPercentage
      FROM dbo.CompanySettings WITH (NOLOCK);
    `);
    gstPercent = companyRes.recordset.length > 0 ? Number(companyRes.recordset[0].GSTPercentage || 0) : 0;
  } catch (e) {
    gstPercent = 0;
  }

  const gstAmount = gstPercent > 0 ? Number(((subtotal * gstPercent) / 100).toFixed(2)) : 0;
  const totalAddonAmount = Number((subtotal + gstAmount).toFixed(2));

  return {
    items: resolved,
    subtotalAmount: subtotal,
    gstPercent,
    gstAmount,
    totalAddonAmount,
  };
}

function formatAddonsSummaryString(items) {
  return items
    .map((i) =>
      i.quantity > 1
        ? `${i.addonName} x${i.quantity} ($${Number(i.lineTotal).toFixed(2)})`
        : `${i.addonName} ($${Number(i.lineTotal).toFixed(2)})`
    )
    .join(', ');
}

async function fetchOrderForAddon(pool, orderId) {
  const res = await pool.request()
    .input('orderId', sql.Int, orderId)
    .query(`
      SELECT TOP 1
        o.OrderId, o.OrderNo, o.CustomerName, o.VehicleNumber, o.MobileNumber,
        o.PackageId, o.PackagePrice, o.GSTPercent, o.GSTAmount, o.TotalAmount,
        o.PaidAmount, o.CurrencyCode, o.PayMode, o.PaymentStatus, o.StatusCode,
        o.BayId, o.DayId, o.DealerId, o.AdditionalServices, o.CreatedDate, o.PaidDate,
        pm.PackageName
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      LEFT JOIN dbo.ServicePackageMaster pm WITH (NOLOCK) ON o.PackageId = pm.PackageId
      WHERE o.OrderId = @orderId;
    `);
  if (res.recordset.length === 0) {
    return null;
  }
  return res.recordset[0];
}

async function getActiveDayId(pool, fallbackDayId) {
  const dayRes = await pool.request().query(`
    SELECT TOP 1 DayId FROM dbo.CarWashDayMaster WITH (NOLOCK)
    WHERE DayStatus = 'OPEN' ORDER BY DayId DESC;
  `);
  if (dayRes.recordset.length > 0) return dayRes.recordset[0].DayId;
  return fallbackDayId || null;
}

async function commitPaidAddonsTransaction(pool, {
  order,
  payMode,
  paymentReference,
  gatewayResponse,
  processedBy,
  idempotencyKey,
  items,
  pendingPaymentIds,
  promoCode = null,
}) {
  const targetDayId = await getActiveDayId(pool, order.DayId);
  const transaction = new sql.Transaction(pool);
  await transaction.begin();

  try {
    // 1. Idempotency check
    const existingRes = await new sql.Request(transaction)
      .input('idemp', sql.NVarChar(120), idempotencyKey)
      .query(`SELECT TOP 1 * FROM dbo.OrderAddonPayment WHERE IdempotencyKey = @idemp;`);

    if (existingRes.recordset.length > 0 && existingRes.recordset[0].PaymentStatus === 'PAID') {
      await transaction.rollback();
      return { alreadyProcessed: true, payment: existingRes.recordset[0] };
    }

    let addonPaymentId;
    let paymentNo;
    let totalAddonAmount = 0;
    let gstAmount = 0;
    let subtotalAmount = 0;
    let gstPercent = 0;
    let confirmedItems = [];

    if (Array.isArray(pendingPaymentIds) && pendingPaymentIds.length > 0) {
      // Settling existing PENDING add-on batches at Close Bill
      const pReq = new sql.Request(transaction).input('orderId', sql.Int, order.OrderId);
      const idCols = pendingPaymentIds.map((pid, idx) => {
        pReq.input(`pid${idx}`, sql.BigInt, pid);
        return `@pid${idx}`;
      });

      const pendingRes = await pReq.query(`
        SELECT * FROM dbo.OrderAddonPayment
        WHERE OrderId = @orderId AND PaymentStatus = 'PENDING' AND AddonPaymentId IN (${idCols.join(', ')});
      `);

      if (pendingRes.recordset.length === 0) {
        throw new Error('No pending add-on balances found to settle.');
      }

      for (const row of pendingRes.recordset) {
        totalAddonAmount = Number((totalAddonAmount + Number(row.TotalAddonAmount || 0)).toFixed(2));
        gstAmount = Number((gstAmount + Number(row.GSTAmount || 0)).toFixed(2));
        subtotalAmount = Number((subtotalAmount + Number(row.SubtotalAmount || 0)).toFixed(2));
        gstPercent = Number(row.GSTPercent || 0);
      }

      const itemsRes = await new sql.Request(transaction)
        .input('orderId', sql.Int, order.OrderId)
        .query(`
          SELECT * FROM dbo.OrderAddonDetail
          WHERE OrderId = @orderId AND AddonPaymentId IN (${pendingRes.recordset.map((r) => r.AddonPaymentId).join(', ')});
        `);

      confirmedItems = itemsRes.recordset.map((r) => ({
        addonId: Number(r.AddonId),
        addonCode: r.AddonCode,
        addonName: r.AddonName,
        quantity: Number(r.Quantity),
        unitPrice: Number(r.UnitPrice),
        lineTotal: Number(r.LineTotal),
      }));

      // Update each pending payment to PAID (and assign unified payment reference / mode)
      for (const row of pendingRes.recordset) {
        await new sql.Request(transaction)
          .input('pid', sql.BigInt, row.AddonPaymentId)
          .input('payMode', sql.NVarChar(30), payMode)
          .input('payRef', sql.NVarChar(150), paymentReference || null)
          .input('gwResp', sql.NVarChar(sql.MAX), gatewayResponse ? JSON.stringify(gatewayResponse) : null)
          .input('processedBy', sql.NVarChar(100), processedBy)
          .query(`
            UPDATE dbo.OrderAddonPayment
            SET PayMode = @payMode,
                PaymentStatus = 'PAID',
                PaymentReference = @payRef,
                GatewayResponse = @gwResp,
                ProcessedBy = @processedBy,
                PaidDate = GETDATE()
            WHERE AddonPaymentId = @pid;
          `);
      }

      await new sql.Request(transaction)
        .input('orderId', sql.Int, order.OrderId)
        .query(`
          UPDATE dbo.OrderAddonDetail
          SET Status = 'CONFIRMED'
          WHERE OrderId = @orderId AND AddonPaymentId IN (${pendingRes.recordset.map((r) => r.AddonPaymentId).join(', ')});
        `);

      addonPaymentId = Number(pendingRes.recordset[0].AddonPaymentId);
      paymentNo = pendingRes.recordset.map((r) => r.PaymentNo).join(', ');
    } else {
      // Immediate Pay Now for newly selected items
      const isDealerOrder = Boolean(order.DealerId);
      const calc = await resolveAuthoritativeItems(pool, items, isDealerOrder);
      confirmedItems = calc.items;
      subtotalAmount = calc.subtotalAmount;
      gstPercent = calc.gstPercent;
      gstAmount = calc.gstAmount;
      const originalAddonAmount = calc.totalAddonAmount;
      totalAddonAmount = originalAddonAmount;

      // Server-side promo code validation & discount calculation on additional amount ONLY
      let appliedPromoRow = null;
      let addonDiscountAmount = 0;
      const requestedPromoCode = String(promoCode || '').trim();
      if (requestedPromoCode) {
        const promoRow = await fetchPromoByCode(transaction, requestedPromoCode, true);
        const evalRes = evaluatePromoCode(promoRow, originalAddonAmount);
        if (!evalRes.valid) {
          throw new Error(evalRes.message || 'Invalid promo code for additional services.');
        }
        appliedPromoRow = promoRow;
        addonDiscountAmount = round2(evalRes.discountAmount || 0);
        totalAddonAmount = Math.max(0, round2(originalAddonAmount - addonDiscountAmount));
      }

      paymentNo = `ADD-${order.OrderNo}-${Date.now().toString().slice(-5)}`;
      const insertPayRes = await new sql.Request(transaction)
        .input('paymentNo', sql.NVarChar(50), paymentNo)
        .input('orderId', sql.Int, order.OrderId)
        .input('dayId', sql.Int, targetDayId)
        .input('idemp', sql.NVarChar(120), idempotencyKey)
        .input('payMode', sql.NVarChar(30), payMode)
        .input('sub', sql.Decimal(18, 2), subtotalAmount)
        .input('gstP', sql.Decimal(5, 2), gstPercent)
        .input('gstA', sql.Decimal(18, 2), gstAmount)
        .input('origTot', sql.Decimal(18, 2), originalAddonAmount)
        .input('discAmt', sql.Decimal(18, 2), addonDiscountAmount)
        .input('tot', sql.Decimal(18, 2), totalAddonAmount)
        .input('promoId', sql.Int, appliedPromoRow ? appliedPromoRow.PromoCodeId : null)
        .input('promoCode', sql.NVarChar(50), appliedPromoRow ? appliedPromoRow.PromoCode : null)
        .input('discType', sql.NVarChar(20), appliedPromoRow ? appliedPromoRow.DiscountType : null)
        .input('discVal', sql.Decimal(18, 2), appliedPromoRow ? appliedPromoRow.DiscountValue : null)
        .input('curr', sql.NVarChar(10), order.CurrencyCode || 'SGD')
        .input('payRef', sql.NVarChar(150), paymentReference || null)
        .input('gwResp', sql.NVarChar(sql.MAX), gatewayResponse ? JSON.stringify(gatewayResponse) : null)
        .input('processedBy', sql.NVarChar(100), processedBy)
        .query(`
          INSERT INTO dbo.OrderAddonPayment (
            PaymentNo, OrderId, DayId, IdempotencyKey, PayMode,
            SubtotalAmount, GSTPercent, GSTAmount, OriginalAddonAmount, DiscountAmount, TotalAddonAmount,
            PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue,
            CurrencyCode, PaymentStatus, PaymentReference, GatewayResponse,
            ProcessedBy, CreatedDate, PaidDate
          )
          OUTPUT INSERTED.AddonPaymentId
          VALUES (
            @paymentNo, @orderId, @dayId, @idemp, @payMode,
            @sub, @gstP, @gstA, @origTot, @discAmt, @tot,
            @promoId, @promoCode, @discType, @discVal,
            @curr, 'PAID', @payRef, @gwResp,
            @processedBy, GETDATE(), GETDATE()
          );
        `);

      // Increment promo code UsedCount once atomically inside the same transaction
      if (appliedPromoRow) {
        await new sql.Request(transaction)
          .input('pid', sql.Int, appliedPromoRow.PromoCodeId)
          .query(`
            UPDATE dbo.PromoCodes
            SET UsedCount = ISNULL(UsedCount, 0) + 1,
                UpdatedAt = GETDATE()
            WHERE PromoCodeId = @pid;
          `);
      }

      addonPaymentId = Number(insertPayRes.recordset[0].AddonPaymentId);

      for (const item of confirmedItems) {
        await new sql.Request(transaction)
          .input('orderId', sql.Int, order.OrderId)
          .input('pid', sql.BigInt, addonPaymentId)
          .input('aid', sql.Int, item.addonId)
          .input('code', sql.NVarChar(50), item.addonCode)
          .input('name', sql.NVarChar(150), item.addonName)
          .input('qty', sql.Int, item.quantity)
          .input('unit', sql.Decimal(18, 2), item.unitPrice)
          .input('line', sql.Decimal(18, 2), item.lineTotal)
          .input('addedBy', sql.NVarChar(100), processedBy)
          .query(`
            INSERT INTO dbo.OrderAddonDetail (
              OrderId, AddonPaymentId, AddonId, AddonCode, AddonName,
              Quantity, UnitPrice, LineTotal, Status, AddedBy, CreatedDate
            )
            VALUES (
              @orderId, @pid, @aid, @code, @name,
              @qty, @unit, @line, 'CONFIRMED', @addedBy, GETDATE()
            );
          `);
      }
    }

    // 2. Record separate ADDON_PAYMENT transaction in CarWashPaymentTransaction (never touching original PAYMENT row)
    const txNo = `TXADD-${order.OrderNo}-${Date.now().toString().slice(-5)}`;
    const netAmt = Number((totalAddonAmount - gstAmount).toFixed(2));
    await new sql.Request(transaction)
      .input('txNo', sql.NVarChar(40), txNo)
      .input('orderId', sql.Int, order.OrderId)
      .input('orderNo', sql.NVarChar(30), order.OrderNo)
      .input('dayId', sql.Int, targetDayId)
      .input('payMode', sql.NVarChar(30), payMode)
      .input('amount', sql.Decimal(18, 2), totalAddonAmount)
      .input('gst', sql.Decimal(18, 2), gstAmount)
      .input('net', sql.Decimal(18, 2), netAmt)
      .input('curr', sql.NVarChar(10), order.CurrencyCode || 'SGD')
      .input('payRef', sql.NVarChar(150), paymentReference || null)
      .input('processedBy', sql.NVarChar(100), processedBy)
      .query(`
        INSERT INTO dbo.CarWashPaymentTransaction (
          TransactionNo, OrderId, OrderNo, DayId, PayMode, TransactionType,
          Amount, GSTAmount, NetAmount, CurrencyCode, PaymentStatus,
          PaymentReference, ProcessedBy, CreatedDate
        )
        VALUES (
          @txNo, @orderId, @orderNo, @dayId, @payMode, 'ADDON_PAYMENT',
          @amount, @gst, @net, @curr, 'PAID',
          @payRef, @processedBy, GETDATE()
        );
      `);

    // 3. Update CarWashOrder TotalAmount, PaidAmount & AdditionalServices summary (original PayMode & PaidDate untouched!)
    const addedSummary = formatAddonsSummaryString(confirmedItems);
    const existingAddons = (order.AdditionalServices || '').trim();
    const mergedAddons = existingAddons ? `${existingAddons}, ${addedSummary}` : addedSummary;
    const newTotal = Number((Number(order.TotalAmount || 0) + totalAddonAmount).toFixed(2));
    const newPaid = Number((Number(order.PaidAmount != null ? order.PaidAmount : order.TotalAmount || 0) + totalAddonAmount).toFixed(2));

    await new sql.Request(transaction)
      .input('orderId', sql.Int, order.OrderId)
      .input('newTotal', sql.Decimal(18, 2), newTotal)
      .input('newPaid', sql.Decimal(18, 2), newPaid)
      .input('addonsStr', sql.NVarChar(sql.MAX), mergedAddons)
      .query(`
        UPDATE dbo.CarWashOrder
        SET TotalAmount = @newTotal,
            PaidAmount = @newPaid,
            AdditionalServices = @addonsStr
        WHERE OrderId = @orderId;
      `);

    // 4. Audit & Status History
    await new sql.Request(transaction)
      .input('orderId', sql.Int, order.OrderId)
      .input('pid', sql.BigInt, addonPaymentId)
      .input('details', sql.NVarChar(sql.MAX), JSON.stringify({ payMode, totalAddonAmount, items: confirmedItems, paymentReference }))
      .input('by', sql.NVarChar(100), processedBy)
      .query(`
        INSERT INTO dbo.OrderAddonAudit (OrderId, AddonPaymentId, Action, Details, PerformedBy, CreatedDate)
        VALUES (@orderId, @pid, 'PAYMENT_SUCCESS', @details, @by, GETDATE());
      `);

    await new sql.Request(transaction)
      .input('orderId', sql.Int, order.OrderId)
      .input('statusCode', sql.Int, order.StatusCode || 30)
      .input('remarks', sql.NVarChar(500), `Additional services paid (${payMode}) - $${totalAddonAmount.toFixed(2)}: ${addedSummary}`.slice(0, 500))
      .input('by', sql.NVarChar(100), processedBy)
      .query(`
        INSERT INTO dbo.CarWashOrderStatusHistory (OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate)
        VALUES (@orderId, @statusCode, @statusCode, @remarks, @by, GETDATE());
      `);

    await transaction.commit();

    try {
      socketService.broadcastEvent('ORDER_ADDONS_UPDATED', {
        orderId: order.OrderId,
        orderNo: order.OrderNo,
        totalAddonAmount,
        updatedOrderTotal: newTotal,
      });
    } catch (e) {}

    return {
      alreadyProcessed: false,
      addonPaymentId,
      paymentNo,
      payMode,
      subtotalAmount,
      gstAmount,
      totalAddonAmount,
      updatedOrderTotal: newTotal,
      items: confirmedItems,
    };
  } catch (err) {
    try {
      await transaction.rollback();
    } catch (e) {}
    throw err;
  }
}

/**
 * 1. GET /api/carwash/orders/:id/addons
 */
async function getOrderAddons(req, res) {
  try {
    const orderId = parseInt(req.params.id, 10);
    if (isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid OrderId.' });
    }

    const pool = await getPool();
    await ensureAddonTables(pool);

    const order = await fetchOrderForAddon(pool, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const paymentsRes = await pool.request()
      .input('orderId', sql.Int, orderId)
      .query(`
        SELECT * FROM dbo.OrderAddonPayment WITH (NOLOCK)
        WHERE OrderId = @orderId
        ORDER BY CreatedDate DESC;
      `);

    const detailsRes = await pool.request()
      .input('orderId', sql.Int, orderId)
      .query(`
        SELECT d.*, p.PaymentStatus, p.PayMode, p.PaymentNo, p.PaidDate
        FROM dbo.OrderAddonDetail d WITH (NOLOCK)
        INNER JOIN dbo.OrderAddonPayment p WITH (NOLOCK) ON d.AddonPaymentId = p.AddonPaymentId
        WHERE d.OrderId = @orderId
        ORDER BY d.CreatedDate ASC;
      `);

    const payments = paymentsRes.recordset.map((p) => ({
      addonPaymentId: Number(p.AddonPaymentId),
      paymentNo: p.PaymentNo,
      orderId: Number(p.OrderId),
      payMode: p.PayMode,
      subtotalAmount: Number(p.SubtotalAmount || 0),
      gstPercent: Number(p.GSTPercent || 0),
      gstAmount: Number(p.GSTAmount || 0),
      totalAddonAmount: Number(p.TotalAddonAmount || 0),
      currencyCode: p.CurrencyCode || 'SGD',
      paymentStatus: p.PaymentStatus,
      paymentReference: p.PaymentReference || null,
      processedBy: p.ProcessedBy,
      createdDate: p.CreatedDate,
      paidDate: p.PaidDate || null,
    }));

    const details = detailsRes.recordset.map((d) => ({
      orderAddonId: Number(d.OrderAddonId),
      orderId: Number(d.OrderId),
      addonPaymentId: Number(d.AddonPaymentId),
      addonId: Number(d.AddonId),
      addonCode: d.AddonCode,
      addonName: d.AddonName,
      quantity: Number(d.Quantity),
      unitPrice: Number(d.UnitPrice),
      lineTotal: Number(d.LineTotal),
      status: d.Status,
      paymentStatus: d.PaymentStatus,
      payMode: d.PayMode,
      paymentNo: d.PaymentNo,
      addedBy: d.AddedBy,
      createdDate: d.CreatedDate,
      paidDate: d.PaidDate || null,
    }));

    const paidAddonTotal = payments
      .filter((p) => p.paymentStatus === 'PAID')
      .reduce((sum, p) => sum + p.totalAddonAmount, 0);
    const pendingAddonTotal = payments
      .filter((p) => p.paymentStatus === 'PENDING')
      .reduce((sum, p) => sum + p.totalAddonAmount, 0);

    const currentOrderTotal = Number(order.TotalAmount || 0);
    const originalOrderTotal = Math.max(0, Number((currentOrderTotal - paidAddonTotal).toFixed(2)));
    const updatedOrderTotal = Number((originalOrderTotal + paidAddonTotal + pendingAddonTotal).toFixed(2));

    return res.json({
      success: true,
      data: {
        orderId: Number(order.OrderId),
        orderNo: order.OrderNo,
        customerName: order.CustomerName,
        vehicleNumber: order.VehicleNumber,
        packageName: order.PackageName,
        originalOrderTotal,
        paidAddonTotal: Number(paidAddonTotal.toFixed(2)),
        pendingAddonTotal: Number(pendingAddonTotal.toFixed(2)),
        updatedOrderTotal,
        payments,
        details,
      },
    });
  } catch (err) {
    console.error('[OrderAddonController.getOrderAddons Error]', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

/**
 * 2. POST /api/carwash/orders/:id/addons/pending
 * Add services now to be collected at Close Bill (Cashier or Bay Member)
 */
async function addPendingOrderAddons(req, res) {
  try {
    const orderId = parseInt(req.params.id, 10);
    const { items, idempotencyKey, addedBy } = req.body || {};
    if (isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid OrderId.' });
    }

    const pool = await getPool();
    await ensureAddonTables(pool);

    const order = await fetchOrderForAddon(pool, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    if ([70, 80].includes(Number(order.StatusCode))) {
      return res.status(400).json({ success: false, message: 'Cannot add services to a Closed or Cancelled order.' });
    }

    const actor = (addedBy || req.user?.userName || 'Staff').trim();
    const key = idempotencyKey || `PEND-${orderId}-${Date.now()}`;
    const isDealerOrder = Boolean(order.DealerId);
    const calc = await resolveAuthoritativeItems(pool, items, isDealerOrder);
    const targetDayId = await getActiveDayId(pool, order.DayId);

    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const existing = await new sql.Request(transaction)
        .input('idemp', sql.NVarChar(120), key)
        .query(`SELECT TOP 1 * FROM dbo.OrderAddonPayment WHERE IdempotencyKey = @idemp;`);
      if (existing.recordset.length > 0) {
        await transaction.rollback();
        return res.json({ success: true, message: 'Add-ons already queued.', data: existing.recordset[0] });
      }

      const paymentNo = `ADDP-${order.OrderNo}-${Date.now().toString().slice(-5)}`;
      const payRes = await new sql.Request(transaction)
        .input('paymentNo', sql.NVarChar(50), paymentNo)
        .input('orderId', sql.Int, orderId)
        .input('dayId', sql.Int, targetDayId)
        .input('idemp', sql.NVarChar(120), key)
        .input('sub', sql.Decimal(18, 2), calc.subtotalAmount)
        .input('gstP', sql.Decimal(5, 2), calc.gstPercent)
        .input('gstA', sql.Decimal(18, 2), calc.gstAmount)
        .input('tot', sql.Decimal(18, 2), calc.totalAddonAmount)
        .input('curr', sql.NVarChar(10), order.CurrencyCode || 'SGD')
        .input('by', sql.NVarChar(100), actor)
        .query(`
          INSERT INTO dbo.OrderAddonPayment (
            PaymentNo, OrderId, DayId, IdempotencyKey, PayMode,
            SubtotalAmount, GSTPercent, GSTAmount, TotalAddonAmount,
            CurrencyCode, PaymentStatus, ProcessedBy, CreatedDate
          )
          OUTPUT INSERTED.AddonPaymentId
          VALUES (
            @paymentNo, @orderId, @dayId, @idemp, 'PENDING_CLOSE',
            @sub, @gstP, @gstA, @tot,
            @curr, 'PENDING', @by, GETDATE()
          );
        `);

      const addonPaymentId = Number(payRes.recordset[0].AddonPaymentId);

      for (const item of calc.items) {
        await new sql.Request(transaction)
          .input('orderId', sql.Int, orderId)
          .input('pid', sql.BigInt, addonPaymentId)
          .input('aid', sql.Int, item.addonId)
          .input('code', sql.NVarChar(50), item.addonCode)
          .input('name', sql.NVarChar(150), item.addonName)
          .input('qty', sql.Int, item.quantity)
          .input('unit', sql.Decimal(18, 2), item.unitPrice)
          .input('line', sql.Decimal(18, 2), item.lineTotal)
          .input('by', sql.NVarChar(100), actor)
          .query(`
            INSERT INTO dbo.OrderAddonDetail (
              OrderId, AddonPaymentId, AddonId, AddonCode, AddonName,
              Quantity, UnitPrice, LineTotal, Status, AddedBy, CreatedDate
            )
            VALUES (
              @orderId, @pid, @aid, @code, @name,
              @qty, @unit, @line, 'PENDING', @by, GETDATE()
            );
          `);
      }

      const summaryStr = formatAddonsSummaryString(calc.items);
      await new sql.Request(transaction)
        .input('orderId', sql.Int, orderId)
        .input('pid', sql.BigInt, addonPaymentId)
        .input('details', sql.NVarChar(sql.MAX), JSON.stringify({ totalAddonAmount: calc.totalAddonAmount, items: calc.items }))
        .input('by', sql.NVarChar(100), actor)
        .query(`
          INSERT INTO dbo.OrderAddonAudit (OrderId, AddonPaymentId, Action, Details, PerformedBy, CreatedDate)
          VALUES (@orderId, @pid, 'ADDED_PENDING', @details, @by, GETDATE());
        `);

      await new sql.Request(transaction)
        .input('orderId', sql.Int, orderId)
        .input('statusCode', sql.Int, order.StatusCode || 30)
        .input('remarks', sql.NVarChar(500), `Additional services added (Pay at Close Bill) - $${calc.totalAddonAmount.toFixed(2)}: ${summaryStr}`.slice(0, 500))
        .input('by', sql.NVarChar(100), actor)
        .query(`
          INSERT INTO dbo.CarWashOrderStatusHistory (OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate)
          VALUES (@orderId, @statusCode, @statusCode, @remarks, @by, GETDATE());
        `);

      await transaction.commit();

      try {
        socketService.broadcastEvent('ORDER_ADDONS_UPDATED', { orderId, orderNo: order.OrderNo });
      } catch (e) {}

      return res.status(201).json({
        success: true,
        message: `Added $${calc.totalAddonAmount.toFixed(2)} in additional services (to be collected at Close Bill).`,
        data: {
          addonPaymentId,
          paymentNo,
          totalAddonAmount: calc.totalAddonAmount,
          items: calc.items,
        },
      });
    } catch (txErr) {
      try { await transaction.rollback(); } catch (e) {}
      throw txErr;
    }
  } catch (err) {
    console.error('[OrderAddonController.addPendingOrderAddons Error]', err);
    return res.status(400).json({ success: false, message: err.message });
  }
}

/**
 * 3. POST /api/carwash/orders/:id/addons/payment
 * Combined payment (Cash or direct offline mode) for new add-ons OR pending add-ons at Close Bill
 */
async function payOrderAddonsDirect(req, res) {
  try {
    const orderId = parseInt(req.params.id, 10);
    const { payMode = 'CASH', items, pendingPaymentIds, idempotencyKey, processedBy, paymentReference, promoCode } = req.body || {};
    if (isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid OrderId.' });
    }

    const pool = await getPool();
    await ensureAddonTables(pool);

    const order = await fetchOrderForAddon(pool, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    if ([70, 80].includes(Number(order.StatusCode))) {
      return res.status(400).json({ success: false, message: 'Cannot process add-on payment for Closed or Cancelled order.' });
    }

    const actor = (processedBy || req.user?.userName || 'Cashier').trim();
    const key = idempotencyKey || `CASH-${orderId}-${Date.now()}`;

    const result = await commitPaidAddonsTransaction(pool, {
      order,
      payMode: String(payMode).trim().toUpperCase(),
      paymentReference,
      gatewayResponse: null,
      processedBy: actor,
      idempotencyKey: key,
      items,
      pendingPaymentIds,
      promoCode: promoCode ? String(promoCode).trim() : null,
    });

    return res.json({
      success: true,
      message: `Additional services payment ($${Number(result.totalAddonAmount).toFixed(2)}) completed.`,
      data: result,
    });
  } catch (err) {
    console.error('[OrderAddonController.payOrderAddonsDirect Error]', err);
    return res.status(400).json({ success: false, message: err.message });
  }
}

/**
 * 4. POST /api/carwash/orders/:id/addons/yeahpay
 * Combined YeahPay Card / PayNow payment for ONLY the additional amount
 */
async function payOrderAddonsYeahPay(req, res) {
  const orderId = parseInt(req.params.id, 10);
  const { payMode = 'YEAHPAY_CARD', items, pendingPaymentIds, idempotencyKey, processedBy } = req.body || {};
  const actor = (processedBy || req.user?.userName || 'Cashier').trim();

  try {
    if (isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid OrderId.' });
    }

    const pool = await getPool();
    await ensureAddonTables(pool);

    const order = await fetchOrderForAddon(pool, orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    if ([70, 80].includes(Number(order.StatusCode))) {
      return res.status(400).json({ success: false, message: 'Cannot process add-on payment for Closed or Cancelled order.' });
    }

    const key = idempotencyKey || `YP-${orderId}-${Date.now()}`;
    const existingRes = await pool.request()
      .input('idemp', sql.NVarChar(120), key)
      .query(`SELECT TOP 1 * FROM dbo.OrderAddonPayment WHERE IdempotencyKey = @idemp;`);
    if (existingRes.recordset.length > 0 && existingRes.recordset[0].PaymentStatus === 'PAID') {
      return res.json({ success: true, message: 'Payment already confirmed.', data: existingRes.recordset[0] });
    }

    // Calculate ONLY the additional amount
    let chargeAmount = 0;
    if (Array.isArray(pendingPaymentIds) && pendingPaymentIds.length > 0) {
      const pReq = pool.request().input('orderId', sql.Int, orderId);
      const idCols = pendingPaymentIds.map((pid, idx) => {
        pReq.input(`pid${idx}`, sql.BigInt, pid);
        return `@pid${idx}`;
      });
      const pRes = await pReq.query(`
        SELECT ISNULL(SUM(TotalAddonAmount), 0) AS TotalPending
        FROM dbo.OrderAddonPayment WITH (NOLOCK)
        WHERE OrderId = @orderId AND PaymentStatus = 'PENDING' AND AddonPaymentId IN (${idCols.join(', ')});
      `);
      chargeAmount = Number(pRes.recordset[0]?.TotalPending || 0);
    } else {
      const calc = await resolveAuthoritativeItems(pool, items, Boolean(order.DealerId));
      chargeAmount = calc.totalAddonAmount;
    }

    if (chargeAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Additional payable amount must be greater than zero.' });
    }

    const normalizedMode = String(payMode).trim().toUpperCase();
    const isCard = normalizedMode.includes('CARD');

    // Look up terminal credentials from dbo.Paymode
    const pmRes = await pool.request()
      .input('pm', sql.NVarChar(50), normalizedMode)
      .query(`
        SELECT TOP 1 DeviceSN, DeviceSalt
        FROM dbo.Paymode WITH (NOLOCK)
        WHERE PayMode = @pm OR (YeahPayEnabled = 1 AND (@pm LIKE '%CARD%' AND Description LIKE '%Card%' OR @pm NOT LIKE '%CARD%' AND Description LIKE '%PayNow%'));
      `);

    const deviceSn = pmRes.recordset[0]?.DeviceSN || process.env.YEAHPAY_DEVICE_SN || '1234567890';
    const salt = pmRes.recordset[0]?.DeviceSalt || process.env.YEAHPAY_DEVICE_SALT || '';
    const safeOrderNo = String(order.OrderNo || order.OrderId).replace(/[^a-zA-Z0-9]/g, '');
    const outTradeNo = `CW${safeOrderNo}ADD${Date.now().toString().slice(-6)}`;

    const isWeChat = normalizedMode.includes('WECHAT');
    const isAlipay = normalizedMode.includes('ALIPAY');

    let gatewayRes;
    if (isCard) {
      gatewayRes = await yeahpayService.processCardPayment({
        amount: chargeAmount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId: outTradeNo,
      });
    } else if (isWeChat) {
      gatewayRes = await yeahpayService.processWeChatPayment({
        amount: chargeAmount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId: outTradeNo,
      });
    } else if (isAlipay) {
      gatewayRes = await yeahpayService.processAlipayPayment({
        amount: chargeAmount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId: outTradeNo,
      });
    } else {
      gatewayRes = await yeahpayService.processPayNowPayment({
        amount: chargeAmount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId: outTradeNo,
      });
    }

    const isApproved =
      gatewayRes &&
      (gatewayRes.success === true ||
        gatewayRes.tradeState === 'SUCCESS' ||
        gatewayRes.returnCode === 'SUCCESS' ||
        gatewayRes.resultCode === 'SUCCESS');

    if (!isApproved) {
      await pool.request()
        .input('orderId', sql.Int, orderId)
        .input('details', sql.NVarChar(sql.MAX), JSON.stringify({ payMode: normalizedMode, chargeAmount, outTradeNo, gatewayRes }))
        .input('by', sql.NVarChar(100), actor)
        .query(`
          INSERT INTO dbo.OrderAddonAudit (OrderId, Action, Details, PerformedBy, CreatedDate)
          VALUES (@orderId, 'PAYMENT_FAILED', @details, @by, GETDATE());
        `);
      return res.status(402).json({
        success: false,
        message: gatewayRes?.msg || gatewayRes?.message || gatewayRes?.returnMsg || 'Terminal payment was declined or cancelled.',
        gateway: gatewayRes,
      });
    }

    const txRef = gatewayRes.transactionId || gatewayRes.outTradeNo || outTradeNo;
    const result = await commitPaidAddonsTransaction(pool, {
      order,
      payMode: normalizedMode,
      paymentReference: txRef,
      gatewayResponse: gatewayRes,
      processedBy: actor,
      idempotencyKey: key,
      items,
      pendingPaymentIds,
    });

    return res.json({
      success: true,
      message: `Additional services payment ($${Number(result.totalAddonAmount).toFixed(2)}) approved.`,
      data: result,
    });
  } catch (err) {
    console.error('[OrderAddonController.payOrderAddonsYeahPay Error]', err);
    return res.status(400).json({ success: false, message: err.message || 'YeahPay terminal payment failed.' });
  }
}

/**
 * 5. GET /api/carwash/reports/addon-collections
 * Sales & Operational report for Additional Services (Add-on packages, time, staff, status)
 */
async function getAddonCollectionsReport(req, res) {
  try {
    const pool = await getPool();
    await ensureAddonTables(pool);

    const { startDate, endDate } = req.query || {};
    let start = startDate;
    let end = endDate;

    if (!start || !end) {
      const todayRes = await pool.request().query(`
        SELECT TOP 1 CONVERT(VARCHAR(10), BusinessDate, 23) AS BizDate
        FROM dbo.CarWashDayMaster WITH (NOLOCK)
        ORDER BY CASE WHEN DayStatus = 'OPEN' THEN 0 ELSE 1 END ASC, DayId DESC;
      `);
      const fallbackDate = todayRes.recordset[0]?.BizDate || new Date().toISOString().slice(0, 10);
      start = start || fallbackDate;
      end = end || fallbackDate;
    }

    const paymentsRes = await pool.request()
      .input('startDate', sql.Date, start)
      .input('endDate', sql.Date, end)
      .query(`
        SELECT
          p.AddonPaymentId, p.PaymentNo, p.OrderId, o.OrderNo, o.VehicleNumber, o.CustomerName,
          pm.PackageName, p.PayMode, p.SubtotalAmount, p.GSTAmount, p.TotalAddonAmount,
          p.PaymentStatus, p.PaymentReference, p.ProcessedBy, p.CreatedDate, p.PaidDate,
          dm.BusinessDate
        FROM dbo.OrderAddonPayment p WITH (NOLOCK)
        INNER JOIN dbo.CarWashOrder o WITH (NOLOCK) ON p.OrderId = o.OrderId
        LEFT JOIN dbo.ServicePackageMaster pm WITH (NOLOCK) ON o.PackageId = pm.PackageId
        LEFT JOIN dbo.CarWashDayMaster dm WITH (NOLOCK) ON ISNULL(p.DayId, o.DayId) = dm.DayId
        WHERE CAST(COALESCE(dm.BusinessDate, p.CreatedDate) AS DATE) BETWEEN @startDate AND @endDate
        ORDER BY p.CreatedDate DESC;
      `);

    const detailsRes = await pool.request()
      .input('startDate', sql.Date, start)
      .input('endDate', sql.Date, end)
      .query(`
        SELECT
          d.OrderAddonId, d.OrderId, d.AddonPaymentId, d.AddonId, d.AddonCode, d.AddonName,
          d.Quantity, d.UnitPrice, d.LineTotal, d.Status, d.AddedBy, d.CreatedDate,
          p.PaymentStatus, p.PayMode, p.PaymentNo, p.PaidDate,
          o.OrderNo, o.VehicleNumber, o.CustomerName, pm.PackageName
        FROM dbo.OrderAddonDetail d WITH (NOLOCK)
        INNER JOIN dbo.OrderAddonPayment p WITH (NOLOCK) ON d.AddonPaymentId = p.AddonPaymentId
        INNER JOIN dbo.CarWashOrder o WITH (NOLOCK) ON d.OrderId = o.OrderId
        LEFT JOIN dbo.ServicePackageMaster pm WITH (NOLOCK) ON o.PackageId = pm.PackageId
        LEFT JOIN dbo.CarWashDayMaster dm WITH (NOLOCK) ON ISNULL(p.DayId, o.DayId) = dm.DayId
        WHERE CAST(COALESCE(dm.BusinessDate, p.CreatedDate) AS DATE) BETWEEN @startDate AND @endDate
        ORDER BY d.CreatedDate DESC;
      `);

    const byAddonMap = new Map();
    const byPayModeMap = new Map();
    let paidRevenue = 0;
    let pendingRevenue = 0;
    let totalItemsQty = 0;

    for (const p of paymentsRes.recordset) {
      const amt = Number(p.TotalAddonAmount || 0);
      if (p.PaymentStatus === 'PAID') {
        paidRevenue += amt;
        const mode = (p.PayMode || 'CASH').trim();
        const cur = byPayModeMap.get(mode) || { payMode: mode, txCount: 0, totalAmount: 0 };
        cur.txCount += 1;
        cur.totalAmount = Number((cur.totalAmount + amt).toFixed(2));
        byPayModeMap.set(mode, cur);
      } else if (p.PaymentStatus === 'PENDING') {
        pendingRevenue += amt;
      }
    }

    const itemsByPayment = new Map();
    for (const d of detailsRes.recordset) {
      const qty = Number(d.Quantity || 1);
      const line = Number(d.LineTotal || 0);
      totalItemsQty += qty;

      const key = d.AddonName || `Addon #${d.AddonId}`;
      const agg = byAddonMap.get(key) || {
        addonName: key,
        addonCode: d.AddonCode,
        totalQty: 0,
        paidAmount: 0,
        pendingAmount: 0,
        totalAmount: 0,
      };
      agg.totalQty += qty;
      agg.totalAmount = Number((agg.totalAmount + line).toFixed(2));
      if (d.PaymentStatus === 'PAID') {
        agg.paidAmount = Number((agg.paidAmount + line).toFixed(2));
      } else if (d.PaymentStatus === 'PENDING') {
        agg.pendingAmount = Number((agg.pendingAmount + line).toFixed(2));
      }
      byAddonMap.set(key, agg);

      const pid = Number(d.AddonPaymentId);
      const arr = itemsByPayment.get(pid) || [];
      arr.push({
        orderAddonId: Number(d.OrderAddonId),
        addonName: d.AddonName,
        addonCode: d.AddonCode,
        quantity: qty,
        unitPrice: Number(d.UnitPrice || 0),
        lineTotal: line,
        addedBy: d.AddedBy,
        createdDate: d.CreatedDate,
      });
      itemsByPayment.set(pid, arr);
    }

    const transactions = paymentsRes.recordset.map((p) => ({
      addonPaymentId: Number(p.AddonPaymentId),
      paymentNo: p.PaymentNo,
      orderId: Number(p.OrderId),
      orderNo: p.OrderNo,
      vehicleNumber: p.VehicleNumber || '-',
      customerName: p.CustomerName || 'Walk-in',
      packageName: p.PackageName || '-',
      payMode: p.PayMode,
      paymentStatus: p.PaymentStatus,
      totalAddonAmount: Number(p.TotalAddonAmount || 0),
      processedBy: p.ProcessedBy,
      createdDate: p.CreatedDate,
      paidDate: p.PaidDate || null,
      items: itemsByPayment.get(Number(p.AddonPaymentId)) || [],
    }));

    return res.json({
      success: true,
      period: { startDate: start, endDate: end },
      data: {
        summary: {
          paidAddonRevenue: Number(paidRevenue.toFixed(2)),
          pendingAddonRevenue: Number(pendingRevenue.toFixed(2)),
          totalAddonRevenue: Number((paidRevenue + pendingRevenue).toFixed(2)),
          totalTransactions: transactions.length,
          totalItemsQty,
        },
        byAddon: Array.from(byAddonMap.values()).sort((a, b) => b.totalAmount - a.totalAmount),
        byPayMode: Array.from(byPayModeMap.values()),
        transactions,
      },
    });
  } catch (err) {
    console.error('[OrderAddonController.getAddonCollectionsReport Error]', err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

module.exports = {
  ensureAddonTables,
  getOrderAddons,
  addPendingOrderAddons,
  payOrderAddonsDirect,
  payOrderAddonsYeahPay,
  getAddonCollectionsReport,
};
