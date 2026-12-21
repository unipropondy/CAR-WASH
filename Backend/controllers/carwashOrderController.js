const { getPool, sql } = require('../config/db');
const socketService = require('../utils/socketService');
const {
  round2,
  normalizeCode,
  evaluatePromoCode,
  fetchPromoByCode,
  incrementPromoUsageOnce,
  revalidateOrderPromo,
} = require('../services/promoCodeService');

// Status code constants
const STATUS_CODES = {
  DETAILS_SAVED: 10,
  PAYMENT_PENDING: 20,
  PAID: 30,
  BAY_ASSIGNED: 40,
  IN_SERVICE: 50,
  COMPLETED: 60,
  CLOSED: 70,
  CANCELLED: 80,
};

const STATUS_NAMES = {
  10: 'DETAILS_SAVED',
  20: 'PAYMENT_PENDING',
  30: 'PAID',
  40: 'BAY_ASSIGNED',
  50: 'IN_SERVICE',
  60: 'COMPLETED',
  70: 'CLOSED',
  80: 'CANCELLED',
};

// Allowed status transitions mapping
const ALLOWED_TRANSITIONS = {
  10: [20, 30, 80],       // DETAILS_SAVED -> PAYMENT_PENDING, PAID, or CANCELLED
  20: [30, 80],           // PAYMENT_PENDING -> PAID, or CANCELLED
  30: [40, 50, 60, 80],   // PAID -> BAY_ASSIGNED, IN_SERVICE, COMPLETED, or CANCELLED
  40: [50, 60, 80],       // BAY_ASSIGNED -> IN_SERVICE, COMPLETED, or CANCELLED
  50: [60],               // IN_SERVICE -> COMPLETED
  60: [40, 50, 70],       // COMPLETED -> BAY_ASSIGNED, IN_SERVICE (re-queued for add-ons), or CLOSED
  70: [],                 // CLOSED is final
  80: [],                 // CANCELLED is final
};

// In-memory cache for Paymodes (5 minutes TTL)
let paymodeCache = {
  raw: null,
  timestamp: 0,
};

/**
 * 1. GET /api/carwash/paymodes
 * Fetch active payment modes directly from dbo.Paymode.
 * If userType is 'DEALER' (or isDealer=true / query from dealer route), includes CREDIT.
 * Otherwise, excludes CREDIT so standard customers never see or select Credit.
 */
async function getPaymodes(req, res) {
  try {
    const { userType, isDealer, accountType } = req.query || {};
    const isDealerUser = (
      isDealer === 'true' || 
      isDealer === '1' || 
      String(userType || '').toUpperCase() === 'DEALER' || 
      String(accountType || '').toUpperCase() === 'DEALER' ||
      Boolean(req.baseUrl && req.baseUrl.includes('/dealers'))
    );

    let rawPaymodes = [];
    if (paymodeCache.raw && (Date.now() - paymodeCache.timestamp < 300000)) {
      rawPaymodes = paymodeCache.raw;
    } else {
      const pool = await getPool();
      const result = await pool.request().query(`
        SELECT 
          Position, 
          RTRIM(PayMode) AS PayMode, 
          Description, 
          Active,
          ExtraCharges,
          Commission,
          ISNULL(YeahPayEnabled, 0) AS YeahPayEnabled,
          DeviceSN,
          DeviceSalt,
          PaymodeImage
        FROM dbo.Paymode
        WHERE Active = 1
        ORDER BY Position ASC;
      `);

      rawPaymodes = result.recordset.map((row) => ({
        position: Number(row.Position),
        payMode: (row.PayMode || '').trim(),
        description: row.Description || '',
        active: Boolean(row.Active),
        extraCharges: row.ExtraCharges ? Number(row.ExtraCharges) : 0,
        commission: row.Commission ? Number(row.Commission) : 0,
        yeahPayEnabled: Boolean(row.YeahPayEnabled),
        deviceSN: (row.DeviceSN || '').trim(),
        deviceSalt: (row.DeviceSalt || '').trim(),
        paymodeImage: row.PaymodeImage || null,
      }));

      paymodeCache = { raw: rawPaymodes, timestamp: Date.now() };
    }

    // Filter paymodes based on whether the requester is a Dealer or standard Customer
    const filteredPaymodes = isDealerUser
      ? rawPaymodes
      : rawPaymodes.filter((pm) => pm.payMode.toUpperCase() !== 'CREDIT');

    return res.status(200).json({
      success: true,
      count: filteredPaymodes.length,
      data: filteredPaymodes,
    });
  } catch (err) {
    console.error('[CarWash getPaymodes Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch payment modes from database',
      error: err.message,
    });
  }
}

/**
 * 2. POST /api/carwash/orders
 * Kiosk saves customer booking when completing the vehicle & contact details screen.
 * Fetches actual package price, GST and currency from ServicePackageMaster.
 * Never trusts price values sent by the frontend.
 * Inserts into dbo.CarWashOrder and dbo.CarWashOrderStatusHistory within a transaction.
 */
async function createOrder(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);

  try {
    const {
      customerName,
      vehicleNumber,
      mobileNumber,
      vehicleTypeId,
      serviceCategoryId,
      packageId,
      dealerId,
      payMode,
      additionalServices,
      additionalAmount,
      promoCode,
    } = req.body || {};

    // Validate required service fields (customer details are optional)
    const safeCustomerName = (customerName && customerName.trim() && customerName.trim() !== 'Walk-in Customer') ? customerName.trim() : 'Walk-in';
    const safeVehicleNumber = (vehicleNumber && vehicleNumber.trim()) ? vehicleNumber.trim().toUpperCase() : 'WALK-IN';
    const safeMobileNumber = (mobileNumber && mobileNumber.trim()) ? mobileNumber.trim() : '-';

    if (!vehicleTypeId) {
      return res.status(400).json({ success: false, message: 'Vehicle type ID is required' });
    }
    if (!serviceCategoryId) {
      return res.status(400).json({ success: false, message: 'Service category ID is required' });
    }
    if (!packageId) {
      return res.status(400).json({ success: false, message: 'Package ID is required' });
    }

    // Begin SQL Transaction
    await transaction.begin();

    // 0. Day Management: Check if the business day is currently OPEN
    const dayCheckReq = new sql.Request(transaction);
    const dayCheckRes = await dayCheckReq.query(`
      SELECT TOP 1 DayId, BusinessDate, DayStatus 
      FROM dbo.CarWashDayMaster WITH (UPDLOCK, ROWLOCK)
      WHERE DayStatus = 'OPEN';
    `);

    if (!dayCheckRes.recordset.length) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        dayClosed: true,
        message: 'Business day is currently CLOSED. Please start a business day in Day Management before placing wash orders.',
      });
    }

    const activeDayRecord = dayCheckRes.recordset[0];
    const activeDayId = activeDayRecord.DayId;
    const activeBusinessDate = activeDayRecord.BusinessDate;

    // 1. Fetch official package details from ServicePackageMaster (DO NOT trust client prices)
    const pkgReq = new sql.Request(transaction);
    pkgReq.input('packageId', sql.Int, parseInt(packageId, 10));
    pkgReq.input('serviceCategoryId', sql.Int, parseInt(serviceCategoryId, 10));

    const pkgResult = await pkgReq.query(`
      SELECT 
        PackageId, 
        ServiceCategoryId, 
        PackageName, 
        Price, 
        DealerPrice,
        CurrencyCode, 
        GSTPercent, 
        IsTaxInclusive,
        IsActive
      FROM dbo.ServicePackageMaster
      WHERE PackageId = @packageId AND ServiceCategoryId = @serviceCategoryId;
    `);

    if (!pkgResult.recordset.length) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'The selected package does not exist or does not match the category.',
      });
    }

    const officialPkg = pkgResult.recordset[0];
    if (!officialPkg.IsActive) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'The selected package is no longer active.',
      });
    }

    // 1b. Fetch active GST percentage from Settings (dbo.CompanySettings)
    const settingsReq = new sql.Request(transaction);
    const settingsResult = await settingsReq.query(`
      SELECT TOP 1 ISNULL(GSTPercentage, 0) AS GSTPercentage FROM dbo.CompanySettings;
    `);
    const gstPercent = settingsResult.recordset.length
      ? Number(settingsResult.recordset[0].GSTPercentage || 0)
      : 0;

    // Check if this is a Dealer Order and whether Credit payment mode was specified
    const isDealer = Boolean(dealerId) ||
      (safeVehicleNumber && (safeVehicleNumber.includes('DLR-') || safeVehicleNumber.includes('FLEET'))) ||
      (safeCustomerName && (safeCustomerName.toUpperCase() === 'UNIPRO' || safeCustomerName.toUpperCase().includes('DEALER')));
    const isCreditOrder = Boolean(isDealer && payMode && String(payMode).trim().toUpperCase() === 'CREDIT');

    // Official pricing calculations - All prices are treated as GST Exclusive by default
    let standardPrice = Number(officialPkg.Price);
    let officialDealerPrice = officialPkg.DealerPrice != null ? Number(officialPkg.DealerPrice) : standardPrice;

    // Check if vehicle-type specific pricing exists in ServicePackageVehicleTypePrice
    if (vehicleTypeId) {
      const vtPriceReq = new sql.Request(transaction);
      vtPriceReq.input('pkgId', sql.Int, parseInt(packageId, 10));
      vtPriceReq.input('vtId', sql.Int, parseInt(vehicleTypeId, 10));
      const vtPriceResult = await vtPriceReq.query(`
        SELECT CustomerPrice, DealerPrice 
        FROM dbo.ServicePackageVehicleTypePrice 
        WHERE PackageId = @pkgId AND VehicleTypeId = @vtId AND IsActive = 1;
      `);
      if (vtPriceResult.recordset.length > 0) {
        const vtRow = vtPriceResult.recordset[0];
        standardPrice = Number(vtRow.CustomerPrice);
        officialDealerPrice = vtRow.DealerPrice != null ? Number(vtRow.DealerPrice) : standardPrice;
      }
    }

    const currencyCode = (officialPkg.CurrencyCode || 'SGD').trim();

    // Use dealer price if this is a dealer order, otherwise standard customer price
    const packagePrice = isDealer ? Number(officialDealerPrice.toFixed(2)) : Number(standardPrice.toFixed(2));
    const orderDealerPrice = Number(officialDealerPrice.toFixed(2));
    const extraAmount = Number(additionalAmount) || 0;
    const baseAmount = Number((packagePrice + extraAmount).toFixed(2));
    const gstAmount = Number(((baseAmount * (gstPercent / 100))).toFixed(2));
    const originalTotalAmount = Number((baseAmount + gstAmount).toFixed(2));

    // 1c. Server-side Promo Code validation & discount calculation (NEVER trust client amounts)
    let promoEval = null;
    let appliedPromoCodeId = null;
    let appliedPromoCodeStr = null;
    let appliedDiscountType = null;
    let appliedDiscountValue = null;
    let discountAmount = 0;
    let finalTotalAmount = originalTotalAmount;

    if (promoCode && String(promoCode).trim()) {
      const promoRow = await fetchPromoByCode(transaction, promoCode, true);
      promoEval = evaluatePromoCode(promoRow, originalTotalAmount);
      if (!promoEval.valid) {
        await transaction.rollback();
        return res.status(400).json({
          success: false,
          valid: false,
          code: promoEval.code,
          message: promoEval.message,
          minimumOrderAmount: promoEval.minimumOrderAmount,
          shortfallAmount: promoEval.shortfallAmount,
          orderAmount: originalTotalAmount,
        });
      }
      appliedPromoCodeId = promoEval.promoCodeId;
      appliedPromoCodeStr = promoEval.promoCode;
      appliedDiscountType = promoEval.discountType;
      appliedDiscountValue = promoEval.discountValue;
      discountAmount = promoEval.discountAmount;
      finalTotalAmount = promoEval.finalAmount;
    }

    // 2. Generate Unique OrderNo (guaranteed collision-proof across day resets & multiple orders)
    // Uses the active Business Date rather than calendar system date
    const dateObj = activeBusinessDate ? new Date(activeBusinessDate) : new Date();
    const yyyy = dateObj.getFullYear();
    const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
    const dd = String(dateObj.getDate()).padStart(2, '0');
    const datePrefix = `${yyyy}${mm}${dd}`;

    const maxReq = new sql.Request(transaction);
    maxReq.input('prefix', sql.NVarChar(30), `RB${datePrefix}-%`);
    const maxResult = await maxReq.query(`
      SELECT TOP 1 OrderNo 
      FROM dbo.CarWashOrder WITH (UPDLOCK, HOLDLOCK)
      WHERE OrderNo LIKE @prefix
      ORDER BY OrderNo DESC;
    `);

    let nextSeq = 1;
    if (maxResult.recordset.length && maxResult.recordset[0]?.OrderNo) {
      const existingNo = String(maxResult.recordset[0].OrderNo);
      const dashIdx = existingNo.lastIndexOf('-');
      if (dashIdx !== -1) {
        const parsedSeq = parseInt(existingNo.substring(dashIdx + 1), 10);
        if (!isNaN(parsedSeq) && parsedSeq >= 1) {
          nextSeq = parsedSeq + 1;
        }
      }
    }

    let orderNo = `RB${datePrefix}-${String(nextSeq).padStart(4, '0')}`;
    // Defensive check: if orderNo already exists in dbo.CarWashOrder, increment until free
    let isUnique = false;
    while (!isUnique) {
      const checkReq = new sql.Request(transaction);
      checkReq.input('checkNo', sql.NVarChar(30), orderNo);
      const checkRes = await checkReq.query(`
        SELECT TOP 1 OrderId 
        FROM dbo.CarWashOrder WITH (UPDLOCK, HOLDLOCK)
        WHERE OrderNo = @checkNo;
      `);
      if (checkRes.recordset.length > 0) {
        nextSeq++;
        orderNo = `RB${datePrefix}-${String(nextSeq).padStart(4, '0')}`;
      } else {
        isUnique = true;
      }
    }

    const finalDealerId = dealerId ? parseInt(dealerId, 10) : (isDealer ? 1 : null);
    const finalPaidAmount = 0;
    const finalOutstandingAmount = isCreditOrder ? finalTotalAmount : null;
    const finalCreditStatus = isCreditOrder ? 'PENDING' : null;
    const finalPayMode = isCreditOrder ? 'CREDIT' : (payMode ? String(payMode).trim().toUpperCase() : null);
    const finalPaymentStatus = 'PENDING';
    const finalStatusCode = isCreditOrder ? STATUS_CODES.PAID : STATUS_CODES.DETAILS_SAVED;

    // 3. Insert into dbo.CarWashOrder
    const orderInsertReq = new sql.Request(transaction);
    orderInsertReq.input('dayId', sql.Int, activeDayId);
    orderInsertReq.input('businessDate', sql.Date, activeBusinessDate);
    orderInsertReq.input('orderNo', sql.NVarChar(30), orderNo);
    orderInsertReq.input('customerName', sql.NVarChar(150), safeCustomerName);
    orderInsertReq.input('vehicleNumber', sql.NVarChar(30), safeVehicleNumber);
    orderInsertReq.input('mobileNumber', sql.NVarChar(20), safeMobileNumber);
    orderInsertReq.input('vehicleTypeId', sql.Int, parseInt(vehicleTypeId, 10));
    orderInsertReq.input('serviceCategoryId', sql.Int, parseInt(serviceCategoryId, 10));
    orderInsertReq.input('packageId', sql.Int, parseInt(packageId, 10));
    orderInsertReq.input('packagePrice', sql.Decimal(18, 2), packagePrice);
    orderInsertReq.input('dealerPrice', sql.Decimal(18, 2), orderDealerPrice);
    orderInsertReq.input('gstPercent', sql.Decimal(5, 2), gstPercent);
    orderInsertReq.input('gstAmount', sql.Decimal(18, 2), gstAmount);
    orderInsertReq.input('totalAmount', sql.Decimal(18, 2), finalTotalAmount);
    orderInsertReq.input('originalAmount', sql.Decimal(18, 2), originalTotalAmount);
    orderInsertReq.input('discountAmount', sql.Decimal(18, 2), discountAmount);
    orderInsertReq.input('netAmount', sql.Decimal(18, 2), finalTotalAmount);
    orderInsertReq.input('promoCodeId', sql.Int, appliedPromoCodeId);
    orderInsertReq.input('appliedPromoCode', sql.NVarChar(50), appliedPromoCodeStr);
    orderInsertReq.input('discountType', sql.NVarChar(20), appliedDiscountType);
    orderInsertReq.input('discountValue', sql.Decimal(18, 2), appliedDiscountValue);
    orderInsertReq.input('currencyCode', sql.NVarChar(10), currencyCode);
    orderInsertReq.input('payMode', sql.NVarChar(30), finalPayMode);
    orderInsertReq.input('paymentStatus', sql.VarChar(20), finalPaymentStatus);
    orderInsertReq.input('statusCode', sql.Int, finalStatusCode);
    orderInsertReq.input('dealerId', sql.Int, finalDealerId);
    orderInsertReq.input('additionalServices', sql.NVarChar(500), additionalServices ? String(additionalServices) : null);
    orderInsertReq.input('paidAmount', sql.Decimal(18, 2), finalPaidAmount);
    orderInsertReq.input('outstandingAmount', sql.Decimal(18, 2), finalOutstandingAmount);
    orderInsertReq.input('creditStatus', sql.NVarChar(30), finalCreditStatus);

    const insertResult = await orderInsertReq.query(`
      INSERT INTO dbo.CarWashOrder (
        DayId, BusinessDate, OrderNo, CustomerName, VehicleNumber, MobileNumber,
        VehicleTypeId, ServiceCategoryId, PackageId,
        PackagePrice, DealerPrice, GSTPercent, GSTAmount, TotalAmount,
        OriginalAmount, DiscountAmount, NetAmount, PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue,
        CurrencyCode,
        PayMode, PaymentStatus, StatusCode,
        DealerId, AdditionalServices, PaidAmount, OutstandingAmount, CreditStatus,
        CreatedDate
      )
      OUTPUT 
        INSERTED.OrderId, 
        INSERTED.OrderNo, 
        INSERTED.DayId,
        INSERTED.BusinessDate,
        INSERTED.CreatedDate
      VALUES (
        @dayId, @businessDate, @orderNo, @customerName, @vehicleNumber, @mobileNumber,
        @vehicleTypeId, @serviceCategoryId, @packageId,
        @packagePrice, @dealerPrice, @gstPercent, @gstAmount, @totalAmount,
        @originalAmount, @discountAmount, @netAmount, @promoCodeId, @appliedPromoCode, @discountType, @discountValue,
        @currencyCode,
        @payMode, @paymentStatus, @statusCode,
        @dealerId, @additionalServices, @paidAmount, @outstandingAmount, @creditStatus,
        GETDATE()
      );
    `);

    const createdOrder = insertResult.recordset[0];
    const orderId = createdOrder.OrderId;

    // 4. Insert initial status history record into dbo.CarWashOrderStatusHistory
    const histReq = new sql.Request(transaction);
    histReq.input('orderId', sql.Int, orderId);
    histReq.input('oldStatusCode', sql.Int, null);
    histReq.input('newStatusCode', sql.Int, finalStatusCode);
    histReq.input('remarks', sql.NVarChar(500), isCreditOrder ? `Dealer credit order authorized for ${safeCustomerName}. Bill: ${orderNo}, Total Credit: $${finalTotalAmount.toFixed(2)}` : 'Kiosk customer details saved - awaiting payment');
    histReq.input('changedBy', sql.NVarChar(100), isCreditOrder ? `DEALER:${dealerId || safeCustomerName}` : 'KIOSK');

    await histReq.query(`
      INSERT INTO dbo.CarWashOrderStatusHistory (
        OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate
      )
      VALUES (
        @orderId, @oldStatusCode, @newStatusCode, @remarks, @changedBy, GETDATE()
      );
    `);

    // 5. If Dealer Credit Order, also record transaction in dbo.CarWashPaymentTransaction
    if (isCreditOrder) {
      try {
        const txnReq = new sql.Request(transaction);
        txnReq.input('txnNo', sql.NVarChar(40), `TXN-${orderNo}`);
        txnReq.input('orderId', sql.Int, orderId);
        txnReq.input('orderNo', sql.NVarChar(30), orderNo);
        txnReq.input('payMode', sql.NVarChar(30), 'CREDIT');
        txnReq.input('txnType', sql.VarChar(20), 'CREDIT');
        txnReq.input('amount', sql.Decimal(18, 2), finalTotalAmount);
        txnReq.input('gstAmount', sql.Decimal(18, 2), gstAmount);
        txnReq.input('netAmount', sql.Decimal(18, 2), finalTotalAmount);
        txnReq.input('originalAmount', sql.Decimal(18, 2), originalTotalAmount);
        txnReq.input('discountAmount', sql.Decimal(18, 2), discountAmount);
        txnReq.input('paidAmount', sql.Decimal(18, 2), 0);
        txnReq.input('promoCodeId', sql.Int, appliedPromoCodeId);
        txnReq.input('appliedPromoCode', sql.NVarChar(50), appliedPromoCodeStr);
        txnReq.input('discountType', sql.NVarChar(20), appliedDiscountType);
        txnReq.input('discountValue', sql.Decimal(18, 2), appliedDiscountValue);
        txnReq.input('currencyCode', sql.NVarChar(10), currencyCode);
        txnReq.input('paymentStatus', sql.VarChar(20), 'CREDIT');
        txnReq.input('processedBy', sql.NVarChar(100), safeCustomerName);
        txnReq.input('dayId', sql.Int, activeDayId);
        await txnReq.query(`
          IF NOT EXISTS (SELECT 1 FROM dbo.CarWashPaymentTransaction WHERE OrderId = @orderId AND PayMode = 'CREDIT')
          BEGIN
            INSERT INTO dbo.CarWashPaymentTransaction (
              TransactionNo, OrderId, OrderNo, PayMode, TransactionType,
              Amount, GSTAmount, NetAmount, OriginalAmount, DiscountAmount, PaidAmount,
              PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue,
              CurrencyCode, PaymentStatus,
              ProcessedBy, CreatedDate, DayId
            ) VALUES (
              @txnNo, @orderId, @orderNo, @payMode, @txnType,
              @amount, @gstAmount, @netAmount, @originalAmount, @discountAmount, @paidAmount,
              @promoCodeId, @appliedPromoCode, @discountType, @discountValue,
              @currencyCode, @paymentStatus,
              @processedBy, SYSDATETIME(), @dayId
            );
          END
        `);
        if (appliedPromoCodeId) {
          await incrementPromoUsageOnce(transaction, orderId, appliedPromoCodeId);
        }
      } catch (txnErr) {
        console.warn('[createOrder] Transaction record notice:', txnErr.message);
      }
    }

    // Commit Transaction
    await transaction.commit();

    // Broadcast real-time order alert to all connected POS screens immediately
    try {
      socketService.broadcastEvent('NEW_KIOSK_ORDER', {
        orderId,
        orderNo: createdOrder.OrderNo,
        customerName: safeCustomerName,
        vehiclePlate: safeVehicleNumber,
        vehicleType: officialPkg.VehicleTypeName || null,
        packageName: officialPkg.PackageName,
        amount: finalTotalAmount,
        payMode: finalPayMode || 'CASH',
        payStatus: finalPaymentStatus || 'PENDING',
        isDealer: Boolean(dealerId),
        dealerName: isCreditOrder ? safeCustomerName : null,
        timestamp: createdOrder.CreatedDate ? new Date(createdOrder.CreatedDate).toISOString() : new Date().toISOString(),
      });
    } catch (bcErr) {
      console.warn('[carwashOrderController] broadcastEvent error:', bcErr.message);
    }

    return res.status(201).json({
      success: true,
      message: isCreditOrder ? 'Dealer credit order created successfully' : 'Customer booking saved successfully',
      data: {
        orderId,
        orderNo: createdOrder.OrderNo,
        dayId: createdOrder.DayId || activeDayId,
        customerName: safeCustomerName,
        vehicleNumber: safeVehicleNumber,
        mobileNumber: safeMobileNumber,
        vehicleTypeId: parseInt(vehicleTypeId, 10),
        serviceCategoryId: parseInt(serviceCategoryId, 10),
        packageId: parseInt(packageId, 10),
        packageName: officialPkg.PackageName,
        packagePrice,
        gstPercent,
        gstAmount,
        originalAmount: originalTotalAmount,
        discountAmount,
        netAmount: finalTotalAmount,
        totalAmount: finalTotalAmount,
        promoCodeId: appliedPromoCodeId,
        appliedPromoCode: appliedPromoCodeStr,
        discountType: appliedDiscountType,
        discountValue: appliedDiscountValue,
        currencyCode,
        payMode: finalPayMode,
        paymentStatus: finalPaymentStatus,
        statusCode: finalStatusCode,
        statusName: STATUS_NAMES[finalStatusCode] || 'PAID',
        dealerId: dealerId ? parseInt(dealerId, 10) : null,
        additionalServices: additionalServices || null,
        paidAmount: finalPaidAmount,
        outstandingAmount: finalOutstandingAmount,
        creditStatus: finalCreditStatus,
        createdDate: createdOrder.CreatedDate,
      },
    });
  } catch (err) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rbErr) {
        // Rollback error
      }
    }
    console.error('[CarWash createOrder Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to save customer booking',
      error: err.message,
    });
  }
}

/**
 * 3. PUT /api/carwash/orders/:id/payment
 * Customer selects payment mode at Kiosk or Cashier records payment.
 * Rules:
 * - CASH: PaymentStatus remains PENDING until cashier confirms collection. StatusCode = 20 (PAYMENT_PENDING).
 * - Confirmed payment (e.g. Cashier Confirm, Authorized Member, Authorized Credit):
 *   PaymentStatus becomes PAID, StatusCode = 30, PaidDate = GETDATE().
 * - Never marks payment as PAID without confirmation.
 */
async function updatePayment(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);

  try {
    const { id } = req.params;
    const orderId = parseInt(id, 10);
    const {
      payMode,
      paymentReference,
      confirmPaid = false,
      changedBy = 'KIOSK',
      remarks,
    } = req.body || {};

    if (!orderId || isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required' });
    }
    if (!payMode || !payMode.trim()) {
      return res.status(400).json({ success: false, message: 'Payment mode is required' });
    }

    const trimmedPayMode = payMode.trim().toUpperCase();
    const isCash = trimmedPayMode === 'CASH';
    const isCredit = trimmedPayMode === 'CREDIT';

    // 1. Fetch current order with NOLOCK before opening transaction
    const checkReq = pool.request();
    checkReq.input('orderId', sql.Int, orderId);
    const checkResult = await checkReq.query(`
      SELECT 
        OrderId, OrderNo, CustomerName, VehicleNumber, TotalAmount, GSTAmount, CurrencyCode,
        OriginalAmount, DiscountAmount, NetAmount, PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue, PromoUsageCounted,
        PayMode, PaymentStatus, StatusCode, DayId, DealerId
      FROM dbo.CarWashOrder WITH (NOLOCK)
      WHERE OrderId = @orderId;
    `);

    if (!checkResult.recordset.length) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const currentOrder = checkResult.recordset[0];
    const oldStatusCode = currentOrder.StatusCode;

    // Credit payment is exclusively permitted for registered Dealer orders
    if (isCredit && !currentOrder.DealerId) {
      return res.status(400).json({
        success: false,
        message: 'Credit payment mode is exclusively available for registered Dealer accounts.',
      });
    }

    // Check active business day
    const activeDayReq = pool.request();
    const activeDayRes = await activeDayReq.query(`
      SELECT TOP 1 DayId, BusinessDate, DayStatus 
      FROM dbo.CarWashDayMaster WITH (NOLOCK)
      WHERE DayStatus = 'OPEN';
    `);
    const activeDay = activeDayRes.recordset[0] || null;

    // Resolve target DayId: preserve order's existing DayId or link to active day
    const targetDayId = currentOrder.DayId || (activeDay ? activeDay.DayId : null);

    // If day is closed and this is a new payment confirmation not linked to an open day
    if (!targetDayId && (confirmPaid || (!isCash && !isCredit))) {
      return res.status(403).json({
        success: false,
        dayClosed: true,
        message: 'Business day is currently CLOSED. Cannot confirm payment without an active business day.',
      });
    }

    // Revalidate applied promo code BEFORE finalizing payment (including min order amount)
    const promoCheck = await revalidateOrderPromo(pool, currentOrder);
    if (!promoCheck.valid) {
      return res.status(400).json({
        success: false,
        promoInvalidated: true,
        code: promoCheck.code,
        message: promoCheck.message,
        minimumOrderAmount: promoCheck.minimumOrderAmount,
        shortfallAmount: promoCheck.shortfallAmount,
      });
    }
    const effectiveOriginalAmount = promoCheck.originalAmount;
    const effectiveDiscountAmount = promoCheck.discountAmount;
    const effectivePayableAmount = promoCheck.payableAmount;

    // Prevent duplicate payment confirmation if already fully paid
    if (confirmPaid && currentOrder.PaymentStatus === 'PAID') {
      return res.status(400).json({
        success: false,
        message: 'This order has already been paid.',
      });
    }

    // Determine new payment status, status code, and credit fields
    let newPaymentStatus = currentOrder.PaymentStatus || 'PENDING';
    let newStatusCode = oldStatusCode;
    let updatePaidDate = false;
    let newCreditStatus = null;
    let newPaidAmount = 0;
    let newOutstandingAmount = null;

    if (isCredit) {
      // Dealer Credit Flow: Do NOT treat transaction as fully paid
      newPaymentStatus = 'PENDING';
      newStatusCode = STATUS_CODES.PAID; // Authorized to enter car wash queue / bays
      updatePaidDate = false;
      newCreditStatus = 'PENDING';
      newPaidAmount = 0;
      newOutstandingAmount = effectivePayableAmount;
    } else if (confirmPaid || !isCash) {
      // Immediate Card / PayNow / Confirmed Payment (including zero-payable 100% discounted orders)
      newPaymentStatus = 'PAID';
      newStatusCode = oldStatusCode < STATUS_CODES.PAID ? STATUS_CODES.PAID : oldStatusCode;
      updatePaidDate = true;
      newCreditStatus = null;
      newPaidAmount = effectivePayableAmount;
      newOutstandingAmount = 0;
    } else {
      // Cash Flow: Payment pending cashier collection at counter
      newPaymentStatus = 'PENDING';
      newStatusCode = oldStatusCode <= STATUS_CODES.PAYMENT_PENDING ? STATUS_CODES.PAYMENT_PENDING : oldStatusCode;
      newCreditStatus = null;
      newPaidAmount = 0;
      newOutstandingAmount = 0;
    }

    // Validate status transition
    if (oldStatusCode !== newStatusCode) {
      const allowed = ALLOWED_TRANSITIONS[oldStatusCode] || [];
      if (!allowed.includes(newStatusCode)) {
        return res.status(400).json({
          success: false,
          message: `Invalid status transition from ${STATUS_NAMES[oldStatusCode] || oldStatusCode} to ${STATUS_NAMES[newStatusCode] || newStatusCode}`,
        });
      }
    }

    // Begin short write transaction for atomic update
    await transaction.begin();

    // Update dbo.CarWashOrder
    const updReq = new sql.Request(transaction);
    updReq.input('orderId', sql.Int, orderId);
    updReq.input('dayId', sql.Int, targetDayId);
    updReq.input('payMode', sql.NVarChar(30), trimmedPayMode);
    updReq.input('paymentStatus', sql.VarChar(20), newPaymentStatus);
    updReq.input('paymentReference', sql.NVarChar(150), paymentReference || null);
    updReq.input('statusCode', sql.Int, newStatusCode);
    updReq.input('paidAmount', sql.Decimal(18, 2), newPaidAmount);
    updReq.input('outstandingAmount', sql.Decimal(18, 2), newOutstandingAmount);
    updReq.input('creditStatus', sql.NVarChar(30), newCreditStatus);
    updReq.input('totalAmount', sql.Decimal(18, 2), effectivePayableAmount);
    updReq.input('netAmount', sql.Decimal(18, 2), effectivePayableAmount);
    updReq.input('originalAmount', sql.Decimal(18, 2), effectiveOriginalAmount);
    updReq.input('discountAmount', sql.Decimal(18, 2), effectiveDiscountAmount);

    let sqlQuery = `
      UPDATE dbo.CarWashOrder
      SET 
        DayId = ISNULL(DayId, @dayId),
        PayMode = @payMode,
        PaymentStatus = @paymentStatus,
        PaymentReference = ISNULL(@paymentReference, PaymentReference),
        StatusCode = @statusCode,
        TotalAmount = @totalAmount,
        NetAmount = @netAmount,
        OriginalAmount = @originalAmount,
        DiscountAmount = @discountAmount,
        PaidAmount = @paidAmount,
        OutstandingAmount = @outstandingAmount,
        CreditStatus = @creditStatus
    `;

    if (updatePaidDate) {
      sqlQuery += `, PaidDate = GETDATE() `;
    }

    sqlQuery += ` WHERE OrderId = @orderId;`;

    await updReq.query(sqlQuery);

    // Record Payment Transaction into dbo.CarWashPaymentTransaction
    if (isCredit) {
      // Record Credit Transaction against dealer account, preventing duplicates
      const txReq = new sql.Request(transaction);
      const txNo = `TX-CR-${currentOrder.OrderNo}-${Date.now().toString().slice(-4)}`;
      txReq.input('txNo', sql.NVarChar(40), txNo);
      txReq.input('orderId', sql.Int, orderId);
      txReq.input('orderNo', sql.NVarChar(30), currentOrder.OrderNo);
      txReq.input('dayId', sql.Int, targetDayId);
      txReq.input('payMode', sql.NVarChar(30), 'CREDIT');
      txReq.input('txType', sql.VarChar(20), 'CREDIT');
      const netAmountVal = effectivePayableAmount;
      txReq.input('amount', sql.Decimal(18, 2), effectivePayableAmount);
      txReq.input('gstAmount', sql.Decimal(18, 2), currentOrder.GSTAmount != null ? currentOrder.GSTAmount : 0);
      txReq.input('netAmount', sql.Decimal(18, 2), netAmountVal);
      txReq.input('originalAmount', sql.Decimal(18, 2), effectiveOriginalAmount);
      txReq.input('discountAmount', sql.Decimal(18, 2), effectiveDiscountAmount);
      txReq.input('paidAmount', sql.Decimal(18, 2), 0);
      txReq.input('promoCodeId', sql.Int, currentOrder.PromoCodeId || null);
      txReq.input('appliedPromoCode', sql.NVarChar(50), currentOrder.AppliedPromoCode || null);
      txReq.input('discountType', sql.NVarChar(20), currentOrder.DiscountType || null);
      txReq.input('discountValue', sql.Decimal(18, 2), currentOrder.DiscountValue != null ? currentOrder.DiscountValue : null);
      txReq.input('currCode', sql.NVarChar(10), currentOrder.CurrencyCode || 'SGD');
      txReq.input('paymentStatus', sql.VarChar(20), 'CREDIT');
      txReq.input('payRef', sql.NVarChar(150), paymentReference || null);
      txReq.input('processedBy', sql.NVarChar(100), changedBy);

      await txReq.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.CarWashPaymentTransaction WHERE OrderId = @orderId AND PayMode = 'CREDIT')
        BEGIN
          INSERT INTO dbo.CarWashPaymentTransaction (
            TransactionNo, OrderId, OrderNo, DayId, PayMode, TransactionType,
            Amount, GSTAmount, NetAmount, OriginalAmount, DiscountAmount, PaidAmount,
            PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue,
            CurrencyCode, PaymentStatus,
            PaymentReference, ProcessedBy, CreatedDate
          )
          VALUES (
            @txNo, @orderId, @orderNo, @dayId, @payMode, @txType,
            @amount, @gstAmount, @netAmount, @originalAmount, @discountAmount, @paidAmount,
            @promoCodeId, @appliedPromoCode, @discountType, @discountValue,
            @currCode, @paymentStatus,
            @payRef, @processedBy, GETDATE()
          );
        END
      `);
      if (currentOrder.PromoCodeId) {
        await incrementPromoUsageOnce(transaction, orderId, currentOrder.PromoCodeId);
      }
    } else if (confirmPaid || !isCash) {
      const txReq = new sql.Request(transaction);
      const txNo = `TX-${currentOrder.OrderNo}-${Date.now().toString().slice(-4)}`;
      txReq.input('txNo', sql.NVarChar(40), txNo);
      txReq.input('orderId', sql.Int, orderId);
      txReq.input('orderNo', sql.NVarChar(30), currentOrder.OrderNo);
      txReq.input('dayId', sql.Int, targetDayId);
      txReq.input('payMode', sql.NVarChar(30), trimmedPayMode);
      txReq.input('txType', sql.VarChar(20), 'PAYMENT');
      const netAmountVal = effectivePayableAmount;
      txReq.input('amount', sql.Decimal(18, 2), effectivePayableAmount);
      txReq.input('gstAmount', sql.Decimal(18, 2), currentOrder.GSTAmount != null ? currentOrder.GSTAmount : 0);
      txReq.input('netAmount', sql.Decimal(18, 2), netAmountVal);
      txReq.input('originalAmount', sql.Decimal(18, 2), effectiveOriginalAmount);
      txReq.input('discountAmount', sql.Decimal(18, 2), effectiveDiscountAmount);
      txReq.input('paidAmount', sql.Decimal(18, 2), effectivePayableAmount);
      txReq.input('promoCodeId', sql.Int, currentOrder.PromoCodeId || null);
      txReq.input('appliedPromoCode', sql.NVarChar(50), currentOrder.AppliedPromoCode || null);
      txReq.input('discountType', sql.NVarChar(20), currentOrder.DiscountType || null);
      txReq.input('discountValue', sql.Decimal(18, 2), currentOrder.DiscountValue != null ? currentOrder.DiscountValue : null);
      txReq.input('currCode', sql.NVarChar(10), currentOrder.CurrencyCode || 'SGD');
      txReq.input('paymentStatus', sql.VarChar(20), 'PAID');
      txReq.input('payRef', sql.NVarChar(150), paymentReference || null);
      txReq.input('processedBy', sql.NVarChar(100), changedBy);

      await txReq.query(`
        IF NOT EXISTS (SELECT 1 FROM dbo.CarWashPaymentTransaction WHERE OrderId = @orderId AND PayMode = @payMode AND TransactionType = 'PAYMENT')
        BEGIN
          INSERT INTO dbo.CarWashPaymentTransaction (
            TransactionNo, OrderId, OrderNo, DayId, PayMode, TransactionType,
            Amount, GSTAmount, NetAmount, OriginalAmount, DiscountAmount, PaidAmount,
            PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue,
            CurrencyCode, PaymentStatus,
            PaymentReference, ProcessedBy, CreatedDate
          )
          VALUES (
            @txNo, @orderId, @orderNo, @dayId, @payMode, @txType,
            @amount, @gstAmount, @netAmount, @originalAmount, @discountAmount, @paidAmount,
            @promoCodeId, @appliedPromoCode, @discountType, @discountValue,
            @currCode, @paymentStatus,
            @payRef, @processedBy, GETDATE()
          );
        END
      `);
      if (currentOrder.PromoCodeId) {
        await incrementPromoUsageOnce(transaction, orderId, currentOrder.PromoCodeId);
      }
    }

    // Insert history record if status changed or remarks provided
    const histRemarks =
      remarks ||
      (isCredit
        ? `Dealer credit authorized - S$ ${currentOrder.TotalAmount.toFixed(2)} (Payment Pending Settlement)`
        : confirmPaid
          ? `Payment confirmed (${trimmedPayMode}) - S$ ${currentOrder.TotalAmount.toFixed(2)} received`
          : `Payment mode selected at Kiosk: ${trimmedPayMode}`);

    const histReq = new sql.Request(transaction);
    histReq.input('orderId', sql.Int, orderId);
    histReq.input('oldStatusCode', sql.Int, oldStatusCode);
    histReq.input('newStatusCode', sql.Int, newStatusCode);
    histReq.input('remarks', sql.NVarChar(500), histRemarks);
    histReq.input('changedBy', sql.NVarChar(100), changedBy);

    await histReq.query(`
      INSERT INTO dbo.CarWashOrderStatusHistory (
        OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate
      )
      VALUES (
        @orderId, @oldStatusCode, @newStatusCode, @remarks, @changedBy, GETDATE()
      );
    `);

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: confirmPaid ? 'Payment confirmed successfully' : 'Payment mode updated',
      data: {
        orderId,
        orderNo: currentOrder.OrderNo,
        payMode: trimmedPayMode,
        paymentStatus: newPaymentStatus,
        paymentReference,
        statusCode: newStatusCode,
        statusName: STATUS_NAMES[newStatusCode],
        outstandingAmount: newOutstandingAmount,
        paidAmount: newPaidAmount,
        creditStatus: newCreditStatus,
      },
    });
  } catch (err) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rbErr) {
        // Rollback error
      }
    }
    console.error('[CarWash updatePayment Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update payment',
      error: err.message,
    });
  }
}

/**
 * 4. PUT /api/carwash/orders/:id/status
 * Cashier actions:
 * - 30: PAID (Confirm Cash Collection)
 * - 40: BAY_ASSIGNED (Assign Bay)
 * - 50: IN_SERVICE (Start Wash Service)
 * - 60: COMPLETED (Mark as Completed)
 * - 70: CLOSED (Order Closed)
 * - 80: CANCELLED (Cancel Order)
 */
async function updateStatus(req, res) {
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);

  try {
    const { id } = req.params;
    const orderId = parseInt(id, 10);
    const {
      statusCode,
      bayId,
      remarks,
      changedBy = req.user?.userName || 'Staff POS',
    } = req.body || {};

    const targetStatusCode = parseInt(statusCode, 10);

    if (!orderId || isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required' });
    }
    if (!targetStatusCode || isNaN(targetStatusCode)) {
      return res.status(400).json({ success: false, message: 'Valid status code is required' });
    }
    if (!STATUS_NAMES[targetStatusCode]) {
      return res.status(400).json({
        success: false,
        message: `Unknown status code: ${targetStatusCode}. Allowed codes: 10, 20, 30, 40, 50, 60, 70, 80`,
      });
    }

    // 1. Fetch current order with NOLOCK before acquiring transaction lock
    const checkReq = pool.request();
    checkReq.input('orderId', sql.Int, orderId);
    const checkResult = await checkReq.query(`
      SELECT 
        OrderId, OrderNo, CustomerName, VehicleNumber, TotalAmount,
        PayMode, PaymentStatus, StatusCode, BayId,
        PaidDate, StartedDate, CompletedDate, ClosedDate
      FROM dbo.CarWashOrder WITH (NOLOCK)
      WHERE OrderId = @orderId;
    `);

    if (!checkResult.recordset.length) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const currentOrder = checkResult.recordset[0];
    const oldStatusCode = currentOrder.StatusCode;

    // Validate transition
    if (oldStatusCode === targetStatusCode) {
      return res.status(400).json({
        success: false,
        message: `Order is already in status ${STATUS_NAMES[targetStatusCode]} (${targetStatusCode}).`,
      });
    }

    const allowedNext = ALLOWED_TRANSITIONS[oldStatusCode] || [];
    if (!allowedNext.includes(targetStatusCode)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status transition: cannot change from ${STATUS_NAMES[oldStatusCode] || oldStatusCode} to ${STATUS_NAMES[targetStatusCode]} (${targetStatusCode}).`,
      });
    }

    // Additional validation for bay assignment and starting service
    const targetBayNum = bayId ? parseInt(bayId, 10) : (currentOrder.BayId ? parseInt(currentOrder.BayId, 10) : null);

    if (targetStatusCode === STATUS_CODES.BAY_ASSIGNED && !targetBayNum) {
      return res.status(400).json({
        success: false,
        message: 'Bay ID is required when assigning a wash bay.',
      });
    }

    if (targetStatusCode === STATUS_CODES.IN_SERVICE && !targetBayNum) {
      return res.status(400).json({
        success: false,
        message: 'A wash bay must be selected before starting service.',
      });
    }

    // Verify bay availability from database and prevent two active orders in the same bay
    if ((targetStatusCode === STATUS_CODES.BAY_ASSIGNED || targetStatusCode === STATUS_CODES.IN_SERVICE) && targetBayNum) {
      // 1. Check BayMaster table status
      const bayCheckReq = pool.request();
      bayCheckReq.input('checkBayNum', sql.Int, targetBayNum);
      const bayMasterCheck = await bayCheckReq.query(`
        SELECT BayNumber, BayName, BayStatus 
        FROM dbo.BayMaster WITH (NOLOCK)
        WHERE BayNumber = @checkBayNum;
      `);

      if (bayMasterCheck.recordset.length > 0) {
        const bStatus = (bayMasterCheck.recordset[0].BayStatus || '').toUpperCase();
        if (bStatus === 'MAINTENANCE' || bStatus === 'CLEANING') {
          return res.status(400).json({
            success: false,
            message: `Bay ${targetBayNum} is currently under ${bStatus} and cannot be assigned.`,
          });
        }
      }

      // 2. Prevent two active orders from being assigned to the same bay in dbo.CarWashOrder
      const conflictReq = pool.request();
      conflictReq.input('conflictBayNum', sql.Int, targetBayNum);
      conflictReq.input('currOrderId', sql.Int, orderId);
      const conflictCheck = await conflictReq.query(`
        SELECT TOP 1 o.OrderId, o.OrderNo, o.VehicleNumber 
        FROM dbo.CarWashOrder o WITH (NOLOCK)
        INNER JOIN dbo.BayMaster bm WITH (NOLOCK) ON bm.BayNumber = @conflictBayNum
        WHERE o.BayId = @conflictBayNum 
          AND o.StatusCode IN (40, 50) 
          AND o.OrderId != @currOrderId
          AND (
            bm.CurrentOrderId = o.OrderNo
            OR (
              bm.BayStatus IN ('IN_SERVICE', 'OCCUPIED')
              AND CAST(o.CreatedDate AS DATE) = CAST(GETDATE() AS DATE)
            )
          );
      `);

      if (conflictCheck.recordset.length > 0) {
        const busy = conflictCheck.recordset[0];
        return res.status(409).json({
          success: false,
          message: `Bay ${targetBayNum} is currently occupied by active order ${busy.OrderNo} (${busy.VehicleNumber}). Please select an available bay.`,
        });
      }
    }

    // Begin short write transaction only for atomic update
    await transaction.begin();

    // Construct update query
    const updReq = new sql.Request(transaction);
    updReq.input('orderId', sql.Int, orderId);
    updReq.input('statusCode', sql.Int, targetStatusCode);

    let updateFields = [`StatusCode = @statusCode`];

    if (targetStatusCode === STATUS_CODES.PAID) {
      updateFields.push(`PaymentStatus = 'PAID'`);
      updateFields.push(`PaidDate = ISNULL(PaidDate, GETDATE())`);
    } else if (targetStatusCode === STATUS_CODES.BAY_ASSIGNED) {
      updReq.input('bayId', sql.Int, targetBayNum);
      updateFields.push(`BayId = @bayId`);

      // Update dbo.BayMaster with customer and vehicle details
      const bayReq = new sql.Request(transaction);
      bayReq.input('bayNum', sql.Int, targetBayNum);
      bayReq.input('custName', sql.NVarChar(150), currentOrder.CustomerName || null);
      bayReq.input('custMob', sql.NVarChar(20), currentOrder.MobileNumber || null);
      bayReq.input('vehNum', sql.NVarChar(50), currentOrder.VehicleNumber || null);
      bayReq.input('ordNo', sql.NVarChar(50), currentOrder.OrderNo || null);
      bayReq.input('totAmt', sql.Decimal(10, 2), currentOrder.TotalAmount != null ? Number(currentOrder.TotalAmount) : 0);
      await bayReq.query(`
        UPDATE dbo.BayMaster
        SET 
          BayStatus = 'IN_SERVICE',
          CustomerName = @custName,
          CustomerMobile = @custMob,
          VehicleNumber = @vehNum,
          CurrentOrderId = @ordNo,
          TotalAmount = @totAmt,
          ModifiedOn = GETDATE()
        WHERE BayNumber = @bayNum;
      `);
    } else if (targetStatusCode === STATUS_CODES.IN_SERVICE) {
      updateFields.push(`StartedDate = ISNULL(StartedDate, GETDATE())`);
      updateFields.push(`CompletedDate = NULL`);
      if (targetBayNum) {
        updReq.input('bayId', sql.Int, targetBayNum);
        updateFields.push(`BayId = @bayId`);

        const bayReq = new sql.Request(transaction);
        bayReq.input('bayNum', sql.Int, targetBayNum);
        bayReq.input('custName', sql.NVarChar(150), currentOrder.CustomerName || null);
        bayReq.input('custMob', sql.NVarChar(20), currentOrder.MobileNumber || null);
        bayReq.input('vehNum', sql.NVarChar(50), currentOrder.VehicleNumber || null);
        bayReq.input('ordNo', sql.NVarChar(50), currentOrder.OrderNo || null);
        bayReq.input('totAmt', sql.Decimal(10, 2), currentOrder.TotalAmount != null ? Number(currentOrder.TotalAmount) : 0);
        await bayReq.query(`
          UPDATE dbo.BayMaster
          SET 
            BayStatus = 'IN_SERVICE',
            CustomerName = @custName,
            CustomerMobile = @custMob,
            VehicleNumber = @vehNum,
            CurrentOrderId = @ordNo,
            TotalAmount = @totAmt,
            ModifiedOn = GETDATE()
          WHERE BayNumber = @bayNum;
        `);
      }
    } else if (targetStatusCode === STATUS_CODES.COMPLETED) {
      updateFields.push(`CompletedDate = ISNULL(CompletedDate, GETDATE())`);
      // If completed, release the bay in dbo.BayMaster
      const releaseReq = new sql.Request(transaction);
      releaseReq.input('relBayNum', sql.Int, currentOrder.BayId ? parseInt(currentOrder.BayId, 10) : null);
      releaseReq.input('ordNo', sql.NVarChar(50), currentOrder.OrderNo || null);
      await releaseReq.query(`
        UPDATE dbo.BayMaster
        SET 
          BayStatus = 'AVAILABLE',
          CustomerName = NULL,
          CustomerMobile = NULL,
          VehicleNumber = NULL,
          CurrentOrderId = NULL,
          TotalAmount = 0,
          ModifiedOn = GETDATE()
        WHERE (BayNumber = @relBayNum OR CurrentOrderId = @ordNo);
      `);
    } else if (targetStatusCode === STATUS_CODES.CLOSED) {
      updateFields.push(`ClosedDate = ISNULL(ClosedDate, GETDATE())`);
      // If closed, ensure bay is released in dbo.BayMaster
      const releaseReq = new sql.Request(transaction);
      releaseReq.input('relBayNum', sql.Int, currentOrder.BayId ? parseInt(currentOrder.BayId, 10) : null);
      releaseReq.input('ordNo', sql.NVarChar(50), currentOrder.OrderNo || null);
      await releaseReq.query(`
        UPDATE dbo.BayMaster
        SET 
          BayStatus = 'AVAILABLE',
          CustomerName = NULL,
          CustomerMobile = NULL,
          VehicleNumber = NULL,
          CurrentOrderId = NULL,
          TotalAmount = 0,
          ModifiedOn = GETDATE()
        WHERE (BayNumber = @relBayNum OR CurrentOrderId = @ordNo);
      `);
    } else if (targetStatusCode === STATUS_CODES.CANCELLED) {
      updateFields.push(`PaymentStatus = 'CANCELLED'`);
      const releaseReq = new sql.Request(transaction);
      releaseReq.input('relBayNum', sql.Int, currentOrder.BayId ? parseInt(currentOrder.BayId, 10) : null);
      releaseReq.input('ordNo', sql.NVarChar(50), currentOrder.OrderNo || null);
      await releaseReq.query(`
        UPDATE dbo.BayMaster
        SET 
          BayStatus = 'AVAILABLE',
          CustomerName = NULL,
          CustomerMobile = NULL,
          VehicleNumber = NULL,
          CurrentOrderId = NULL,
          TotalAmount = 0,
          ModifiedOn = GETDATE()
        WHERE (BayNumber = @relBayNum OR CurrentOrderId = @ordNo);
      `);
    }

    const updateSql = `
      UPDATE dbo.CarWashOrder
      SET ${updateFields.join(', ')}
      WHERE OrderId = @orderId;
    `;
    await updReq.query(updateSql);

    // Insert history record
    const defaultRemark = `Status changed to ${STATUS_NAMES[targetStatusCode]}${bayId ? ` (Bay ${bayId})` : ''}`;
    const histReq = new sql.Request(transaction);
    histReq.input('orderId', sql.Int, orderId);
    histReq.input('oldStatusCode', sql.Int, oldStatusCode);
    histReq.input('newStatusCode', sql.Int, targetStatusCode);
    histReq.input('remarks', sql.NVarChar(500), remarks || defaultRemark);
    histReq.input('changedBy', sql.NVarChar(100), changedBy);

    await histReq.query(`
      INSERT INTO dbo.CarWashOrderStatusHistory (
        OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate
      )
      VALUES (
        @orderId, @oldStatusCode, @newStatusCode, @remarks, @changedBy, GETDATE()
      );
    `);

    await transaction.commit();

    return res.status(200).json({
      success: true,
      message: `Order status successfully updated to ${STATUS_NAMES[targetStatusCode]}`,
      data: {
        orderId,
        orderNo: currentOrder.OrderNo,
        oldStatusCode,
        oldStatusName: STATUS_NAMES[oldStatusCode],
        newStatusCode: targetStatusCode,
        newStatusName: STATUS_NAMES[targetStatusCode],
        bayId: bayId || currentOrder.BayId,
        changedBy,
      },
    });
  } catch (err) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rbErr) {
        // Rollback error
      }
    }
    console.error('[CarWash updateStatus Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to update order status',
      error: err.message,
    });
  }
}

/**
 * 5. GET /api/carwash/orders
 * Fetch kiosk orders for Staff POS Order Queue with rich joined details & filters.
 * Filters supported:
 * - filter: 'ALL' | 'PENDING_PAYMENT' | 'PAID_WAITING' | 'IN_SERVICE' | 'COMPLETED' | 'CLOSED' | 'CANCELLED'
 * - search: search by customerName, vehicleNumber, orderNo
 * - date: 'today' | 'all' | 'YYYY-MM-DD'
 */
// Short 8s cache for active open business day to avoid repeated remote DB roundtrips in getOrders polling
let activeDayCache = { data: undefined, timestamp: 0 };

async function getOrders(req, res) {
  try {
    const pool = await getPool();
    try {
      const { ensureAddonTables } = require('./orderAddonController');
      await ensureAddonTables(pool);
    } catch (e) {}
    const { filter = 'ALL', search = '', date = 'today', dayId } = req.query;

    const request = pool.request();
    let whereConditions = [];

    // Check for an active open business day from CarWashDayMaster (no stale cache so Day End clears immediately)
    let activeDay = null;
    if (!dayId && date !== 'all') {
      try {
        const activeDayRes = await pool.request().query(`
          SELECT TOP 1 DayId, BusinessDate, StartedDate, DayStatus 
          FROM dbo.CarWashDayMaster WITH (NOLOCK)
          WHERE DayStatus = 'OPEN' 
          ORDER BY DayId DESC;
        `);
        activeDay = activeDayRes.recordset.length > 0 ? activeDayRes.recordset[0] : null;
      } catch (dayErr) {
        console.warn('[getOrders] Day check error:', dayErr.message);
      }
    }

    // Filter by specific dayId, or active business day, or date
    if (dayId) {
      request.input('dayId', sql.Int, parseInt(dayId, 10));
      whereConditions.push(`o.DayId = @dayId`);
    } else if (date === 'all') {
      // Return ALL historical records across all days and dates (Customer History & Reports)
    } else if (activeDay) {
      // Business Day spans across midnight until Day End is clicked:
      // Always prioritize active Business Day orders regardless of calendar date
      request.input('activeDayId', sql.Int, activeDay.DayId);
      request.input('activeStartedDate', sql.DateTime, activeDay.StartedDate || activeDay.BusinessDate);
      whereConditions.push(`(o.DayId = @activeDayId OR (o.DayId IS NULL AND o.CreatedDate >= @activeStartedDate))`);
    } else if (date === 'today') {
      // No open business day: exclude orders belonging to already-closed days
      whereConditions.push(`o.DayId IS NULL AND COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) = CAST(GETDATE() AS DATE)`);
    } else if (date && date !== 'all') {
      request.input('filterDate', sql.Date, date);
      whereConditions.push(`COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) = @filterDate`);
    }

    // Filter by Status
    const normalizedFilter = filter.toUpperCase();
    if (normalizedFilter === 'PENDING_PAYMENT' || normalizedFilter === 'PENDING') {
      // Only actual unpaid orders: CASH with PENDING status or status 10/20 where paymentStatus is not PAID, excluding commercial dealer credit
      whereConditions.push(`(o.PaymentStatus = 'PENDING' AND (RTRIM(ISNULL(o.PayMode, '')) = 'CASH' OR o.StatusCode IN (10, 20)) AND RTRIM(ISNULL(o.PayMode, '')) != 'CREDIT')`);
    } else if (normalizedFilter === 'PAID_WAITING' || normalizedFilter === 'WAITING') {
      // Paid and waiting for bay assignment, including dealer credit accounts awaiting bay
      whereConditions.push(`(((o.StatusCode IN (30, 40) OR (o.PaymentStatus = 'PAID' AND o.StatusCode < 50) OR (RTRIM(ISNULL(o.PayMode, '')) = 'CREDIT' AND o.StatusCode < 50))) AND o.StatusCode NOT IN (50, 60, 70, 80) AND NOT (RTRIM(ISNULL(o.PayMode, '')) = 'CASH' AND o.PaymentStatus = 'PENDING'))`);
    } else if (normalizedFilter === 'IN_SERVICE') {
      whereConditions.push(`o.StatusCode = 50`);
    } else if (normalizedFilter === 'COMPLETED') {
      whereConditions.push(`o.StatusCode = 60`);
    } else if (normalizedFilter === 'CLOSED') {
      whereConditions.push(`o.StatusCode = 70`);
    } else if (normalizedFilter === 'CANCELLED') {
      whereConditions.push(`o.StatusCode = 80`);
    }

    // Keyword Search
    if (search && search.trim()) {
      request.input('searchKw', sql.NVarChar(100), `%${search.trim()}%`);
      whereConditions.push(`(
        o.OrderNo LIKE @searchKw OR
        o.CustomerName LIKE @searchKw OR
        o.VehicleNumber LIKE @searchKw OR
        o.MobileNumber LIKE @searchKw
      )`);
    }

    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';

    const query = `
      SELECT 
        o.OrderId,
        o.OrderNo,
        o.DayId,
        o.CustomerName,
        o.VehicleNumber,
        o.MobileNumber,
        o.VehicleTypeId,
        vt.VehicleTypeName,
        vt.VehicleTypeCode,
        o.ServiceCategoryId,
        sc.CategoryName AS ServiceCategoryName,
        sc.ServiceCategoryCode,
        o.PackageId,
        sp.PackageName,
        sp.PackageCode,
        sp.DurationMinutes,
        o.PackagePrice,
        o.DealerPrice,
        o.GSTPercent,
        o.GSTAmount,
        o.TotalAmount,
        COALESCE(o.OriginalAmount, o.TotalAmount) AS OriginalAmount,
        ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
        COALESCE(o.NetAmount, o.TotalAmount) AS NetAmount,
        o.PromoCodeId,
        o.AppliedPromoCode,
        o.DiscountType,
        o.DiscountValue,
        o.CurrencyCode,
        RTRIM(o.PayMode) AS PayMode,
        o.PaymentStatus,
        o.PaymentReference,
        o.StatusCode,
        o.BayId,
        o.DealerId,
        dm.DealerName,
        o.AdditionalServices,
        o.PaidAmount,
        o.OutstandingAmount,
        o.CreditStatus,
        o.CreatedDate,
        o.PaidDate,
        o.StartedDate,
        o.CompletedDate,
        o.ClosedDate,
        CASE 
          WHEN o.StatusCode = 60 THEN
            DATEDIFF(MINUTE, o.CreatedDate, ISNULL(o.CompletedDate, GETDATE()))
          WHEN o.StatusCode = 70 THEN
            DATEDIFF(MINUTE, o.CreatedDate, ISNULL(o.ClosedDate, ISNULL(o.CompletedDate, GETDATE())))
          WHEN o.StatusCode = 80 THEN 0
          ELSE 
            DATEDIFF(MINUTE, o.CreatedDate, GETDATE())
        END AS WaitMinutes,
        ISNULL(ap.PendingAddonAmount, 0) AS PendingAddonAmount,
        ISNULL(ap.PaidAddonAmount, 0) AS PaidAddonAmount
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      LEFT JOIN dbo.VehicleTypeMaster vt WITH (NOLOCK) ON o.VehicleTypeId = vt.VehicleTypeId
      LEFT JOIN dbo.ServiceCategoryMaster sc WITH (NOLOCK) ON o.ServiceCategoryId = sc.ServiceCategoryId
      LEFT JOIN dbo.ServicePackageMaster sp WITH (NOLOCK) ON o.PackageId = sp.PackageId
      LEFT JOIN dbo.DealerMaster dm WITH (NOLOCK) ON o.DealerId = dm.DealerId
      OUTER APPLY (
        SELECT
          SUM(CASE WHEN PaymentStatus = 'PENDING' THEN TotalAddonAmount ELSE 0 END) AS PendingAddonAmount,
          SUM(CASE WHEN PaymentStatus = 'PAID' THEN TotalAddonAmount ELSE 0 END) AS PaidAddonAmount
        FROM dbo.OrderAddonPayment WITH (NOLOCK)
        WHERE OrderId = o.OrderId
      ) ap
      ${whereClause}
      ORDER BY 
        CASE 
          WHEN o.StatusCode IN (10, 20, 30, 40, 50) THEN 0 
          ELSE 1 
        END ASC,
        o.CreatedDate DESC;
    `;

    const result = await request.query(query);

    const orders = result.recordset.map((row) => {
      const waitMin = row.WaitMinutes != null && row.WaitMinutes >= 0 ? row.WaitMinutes : 0;
      let waitTimeStr = `${waitMin} min`;
      if (waitMin >= 60) {
        const hrs = Math.floor(waitMin / 60);
        const remMin = waitMin % 60;
        waitTimeStr = `${hrs}h ${remMin}m`;
      }

      // Map to POS status and Bay name
      let bayStatus = 'Unassigned';
      if (row.BayId) {
        bayStatus = `Bay ${row.BayId}`;
      }

      return {
        orderId: row.OrderId,
        orderNo: row.OrderNo,
        dayId: row.DayId,
        customerName: row.CustomerName,
        vehicleNumber: row.VehicleNumber,
        mobileNumber: row.MobileNumber,
        vehicleTypeId: row.VehicleTypeId,
        vehicleTypeName: row.VehicleTypeName || 'Sedan',
        vehicleTypeCode: row.VehicleTypeCode || 'SEDAN',
        serviceCategoryId: row.ServiceCategoryId,
        serviceCategoryName: row.ServiceCategoryName || 'Car Wash',
        serviceCategoryCode: row.ServiceCategoryCode || 'CAR_WASH',
        packageId: row.PackageId,
        packageName: row.PackageName || 'Wash Package',
        packageCode: row.PackageCode || '',
        durationMinutes: row.DurationMinutes,
        packagePrice: Number(row.PackagePrice),
        dealerPrice: row.DealerPrice != null ? Number(row.DealerPrice) : null,
        gstPercent: row.GSTPercent != null ? Number(row.GSTPercent) : 0,
        gstAmount: row.GSTAmount ? Number(row.GSTAmount) : 0,
        originalAmount: row.OriginalAmount != null ? Number(row.OriginalAmount) : Number(row.TotalAmount),
        discountAmount: row.DiscountAmount != null ? Number(row.DiscountAmount) : 0,
        netAmount: row.NetAmount != null ? Number(row.NetAmount) : Number(row.TotalAmount),
        totalAmount: Number(row.TotalAmount),
        promoCodeId: row.PromoCodeId || null,
        appliedPromoCode: row.AppliedPromoCode || null,
        discountType: row.DiscountType || null,
        discountValue: row.DiscountValue != null ? Number(row.DiscountValue) : null,
        currencyCode: row.CurrencyCode || 'SGD',
        payMode: (row.PayMode || '').trim(),
        paymentStatus: row.PaymentStatus || 'PENDING',
        paymentReference: row.PaymentReference,
        statusCode: row.StatusCode,
        statusName: STATUS_NAMES[row.StatusCode] || 'DETAILS_SAVED',
        bayId: row.BayId,
        bayStatus,
        dealerId: row.DealerId,
        dealerName: row.DealerName || (row.DealerId ? `Dealer #${row.DealerId}` : null),
        additionalServices: row.AdditionalServices,
        pendingAddonAmount: Number(row.PendingAddonAmount || 0),
        paidAddonAmount: Number(row.PaidAddonAmount || 0),
        paidAmount: row.PaidAmount != null ? Number(row.PaidAmount) : 0,
        outstandingAmount: row.OutstandingAmount != null ? Number(row.OutstandingAmount) : (row.CreditStatus === 'PENDING' ? Number(row.TotalAmount) : 0),
        creditStatus: row.CreditStatus,
        waitTime: waitTimeStr,
        waitMinutes: waitMin,
        createdDate: row.CreatedDate,
        paidDate: row.PaidDate,
        startedDate: row.StartedDate,
        completedDate: row.CompletedDate,
        closedDate: row.ClosedDate,
      };
    });

    return res.status(200).json({
      success: true,
      count: orders.length,
      data: orders,
    });
  } catch (err) {
    console.error('[CarWash getOrders Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch orders',
      error: err.message,
    });
  }
}

/**
 * 6. GET /api/carwash/orders/:id
 * Fetch single order with details
 */
async function getOrderById(req, res) {
  try {
    const pool = await getPool();
    const { id } = req.params;
    const orderId = parseInt(id, 10);

    if (!orderId || isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required' });
    }

    const request = pool.request();
    request.input('orderId', sql.Int, orderId);

    const query = `
      SELECT 
        o.OrderId,
        o.OrderNo,
        o.DayId,
        o.CustomerName,
        o.VehicleNumber,
        o.MobileNumber,
        o.VehicleTypeId,
        vt.VehicleTypeName,
        vt.VehicleTypeCode,
        o.ServiceCategoryId,
        sc.CategoryName AS ServiceCategoryName,
        sc.ServiceCategoryCode,
        o.PackageId,
        sp.PackageName,
        sp.PackageCode,
        sp.DurationMinutes,
        o.PackagePrice,
        o.DealerPrice,
        o.GSTPercent,
        o.GSTAmount,
        o.TotalAmount,
        COALESCE(o.OriginalAmount, o.TotalAmount) AS OriginalAmount,
        ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
        COALESCE(o.NetAmount, o.TotalAmount) AS NetAmount,
        o.PromoCodeId,
        o.AppliedPromoCode,
        o.DiscountType,
        o.DiscountValue,
        o.CurrencyCode,
        RTRIM(o.PayMode) AS PayMode,
        o.PaymentStatus,
        o.PaymentReference,
        o.StatusCode,
        o.BayId,
        o.DealerId,
        dm.DealerName,
        o.AdditionalServices,
        o.PaidAmount,
        o.OutstandingAmount,
        o.CreditStatus,
        o.CreatedDate,
        o.PaidDate,
        o.StartedDate,
        o.CompletedDate,
        o.ClosedDate,
        CASE 
          WHEN o.StatusCode = 60 THEN
            DATEDIFF(MINUTE, o.CreatedDate, ISNULL(o.CompletedDate, GETDATE()))
          WHEN o.StatusCode = 70 THEN
            DATEDIFF(MINUTE, o.CreatedDate, ISNULL(o.ClosedDate, ISNULL(o.CompletedDate, GETDATE())))
          WHEN o.StatusCode = 80 THEN 0
          ELSE 
            DATEDIFF(MINUTE, o.CreatedDate, GETDATE())
        END AS WaitMinutes,
        ISNULL(ap.PendingAddonAmount, 0) AS PendingAddonAmount,
        ISNULL(ap.PaidAddonAmount, 0) AS PaidAddonAmount
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      LEFT JOIN dbo.VehicleTypeMaster vt WITH (NOLOCK) ON o.VehicleTypeId = vt.VehicleTypeId
      LEFT JOIN dbo.ServiceCategoryMaster sc WITH (NOLOCK) ON o.ServiceCategoryId = sc.ServiceCategoryId
      LEFT JOIN dbo.ServicePackageMaster sp WITH (NOLOCK) ON o.PackageId = sp.PackageId
      LEFT JOIN dbo.DealerMaster dm WITH (NOLOCK) ON o.DealerId = dm.DealerId
      OUTER APPLY (
        SELECT
          SUM(CASE WHEN PaymentStatus = 'PENDING' THEN TotalAddonAmount ELSE 0 END) AS PendingAddonAmount,
          SUM(CASE WHEN PaymentStatus = 'PAID' THEN TotalAddonAmount ELSE 0 END) AS PaidAddonAmount
        FROM dbo.OrderAddonPayment WITH (NOLOCK)
        WHERE OrderId = o.OrderId
      ) ap
      WHERE o.OrderId = @orderId;
    `;

    const result = await request.query(query);

    if (!result.recordset.length) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    const row = result.recordset[0];
    const waitMin = row.WaitMinutes != null && row.WaitMinutes >= 0 ? row.WaitMinutes : 0;

    return res.status(200).json({
      success: true,
      data: {
        orderId: row.OrderId,
        orderNo: row.OrderNo,
        customerName: row.CustomerName,
        vehicleNumber: row.VehicleNumber,
        mobileNumber: row.MobileNumber,
        vehicleTypeId: row.VehicleTypeId,
        vehicleTypeName: row.VehicleTypeName,
        vehicleTypeCode: row.VehicleTypeCode,
        serviceCategoryId: row.ServiceCategoryId,
        serviceCategoryName: row.ServiceCategoryName,
        serviceCategoryCode: row.ServiceCategoryCode,
        packageId: row.PackageId,
        packageName: row.PackageName,
        packageCode: row.PackageCode,
        durationMinutes: row.DurationMinutes,
        packagePrice: Number(row.PackagePrice),
        dealerPrice: row.DealerPrice != null ? Number(row.DealerPrice) : null,
        gstPercent: row.GSTPercent != null ? Number(row.GSTPercent) : 0,
        gstAmount: row.GSTAmount ? Number(row.GSTAmount) : 0,
        originalAmount: row.OriginalAmount != null ? Number(row.OriginalAmount) : Number(row.TotalAmount),
        discountAmount: row.DiscountAmount != null ? Number(row.DiscountAmount) : 0,
        netAmount: row.NetAmount != null ? Number(row.NetAmount) : Number(row.TotalAmount),
        totalAmount: Number(row.TotalAmount),
        promoCodeId: row.PromoCodeId || null,
        appliedPromoCode: row.AppliedPromoCode || null,
        discountType: row.DiscountType || null,
        discountValue: row.DiscountValue != null ? Number(row.DiscountValue) : null,
        currencyCode: row.CurrencyCode || 'SGD',
        payMode: (row.PayMode || '').trim(),
        paymentStatus: row.PaymentStatus || 'PENDING',
        paymentReference: row.PaymentReference,
        statusCode: row.StatusCode,
        statusName: STATUS_NAMES[row.StatusCode] || 'DETAILS_SAVED',
        bayId: row.BayId,
        bayStatus: row.BayId ? `Bay ${row.BayId}` : 'Unassigned',
        dealerId: row.DealerId,
        dealerName: row.DealerName || (row.DealerId ? `Dealer #${row.DealerId}` : null),
        additionalServices: row.AdditionalServices,
        pendingAddonAmount: Number(row.PendingAddonAmount || 0),
        paidAddonAmount: Number(row.PaidAddonAmount || 0),
        paidAmount: row.PaidAmount != null ? Number(row.PaidAmount) : 0,
        outstandingAmount: row.OutstandingAmount != null ? Number(row.OutstandingAmount) : (row.CreditStatus === 'PENDING' ? Number(row.TotalAmount) : 0),
        creditStatus: row.CreditStatus,
        waitTime: `${waitMin} min`,
        waitMinutes: waitMin,
        createdDate: row.CreatedDate,
        paidDate: row.PaidDate,
        startedDate: row.StartedDate,
        completedDate: row.CompletedDate,
        closedDate: row.ClosedDate,
      },
    });
  } catch (err) {
    console.error('[CarWash getOrderById Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch order details',
      error: err.message,
    });
  }
}

/**
 * 7. GET /api/carwash/orders/:id/history
 * Fetch complete audit status history from dbo.CarWashOrderStatusHistory
 */
async function getOrderHistory(req, res) {
  try {
    const pool = await getPool();
    const { id } = req.params;
    const orderId = parseInt(id, 10);

    if (!orderId || isNaN(orderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required' });
    }

    const request = pool.request();
    request.input('orderId', sql.Int, orderId);

    const query = `
      SELECT 
        HistoryId,
        OrderId,
        OldStatusCode,
        NewStatusCode,
        Remarks,
        ChangedBy,
        ChangedDate
      FROM dbo.CarWashOrderStatusHistory WITH (NOLOCK)
      WHERE OrderId = @orderId
      ORDER BY ChangedDate ASC, HistoryId ASC;
    `;

    const result = await request.query(query);

    const history = result.recordset.map((row) => {
      const isCreditNew = row.NewStatusCode === 30 && (
        (row.Remarks && row.Remarks.toLowerCase().includes('credit')) ||
        (row.ChangedBy && row.ChangedBy.toUpperCase().includes('DEALER'))
      );
      const isCreditOld = row.OldStatusCode === 30 && (
        (row.Remarks && row.Remarks.toLowerCase().includes('credit')) ||
        (row.ChangedBy && row.ChangedBy.toUpperCase().includes('DEALER'))
      );
      return {
        historyId: row.HistoryId,
        orderId: row.OrderId,
        oldStatusCode: row.OldStatusCode,
        oldStatusName: row.OldStatusCode ? (isCreditOld ? 'CREDIT' : STATUS_NAMES[row.OldStatusCode]) : null,
        newStatusCode: row.NewStatusCode,
        newStatusName: isCreditNew ? 'CREDIT' : STATUS_NAMES[row.NewStatusCode],
        remarks: row.Remarks,
        changedBy: row.ChangedBy,
        changedDate: row.ChangedDate,
      };
    });

    return res.status(200).json({
      success: true,
      count: history.length,
      data: history,
    });
  } catch (err) {
    console.error('[CarWash getOrderHistory Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch order status history',
      error: err.message,
    });
  }
}

/**
 * 8. GET /api/carwash/audit
 * Retrieve complete audit logs across all orders with order & customer details
 * Query params: ?search=...&startDate=...&endDate=...&status=...
 */
async function getAllOrderAuditLogs(req, res) {
  try {
    const { search, startDate, endDate, status, limit = 100 } = req.query || {};
    const pool = await getPool();
    const request = pool.request();

    let query = `
      SELECT TOP (@limit)
        h.HistoryId,
        h.OrderId,
        o.OrderNo,
        o.CustomerName,
        o.VehicleNumber,
        o.TotalAmount,
        o.BayId,
        p.PackageName,
        h.OldStatusCode,
        h.NewStatusCode,
        h.Remarks,
        h.ChangedBy,
        h.ChangedDate
      FROM dbo.CarWashOrderStatusHistory h WITH (NOLOCK)
      LEFT JOIN dbo.CarWashOrder o WITH (NOLOCK) ON h.OrderId = o.OrderId
      LEFT JOIN dbo.ServicePackageMaster p WITH (NOLOCK) ON o.PackageId = p.PackageId
      WHERE 1=1
    `;

    request.input('limit', sql.Int, parseInt(limit, 10));

    if (search && search.trim()) {
      request.input('search', sql.NVarChar(100), `%${search.trim()}%`);
      query += ` AND (o.OrderNo LIKE @search OR o.CustomerName LIKE @search OR o.VehicleNumber LIKE @search OR h.ChangedBy LIKE @search OR h.Remarks LIKE @search)`;
    }

    if (startDate) {
      request.input('startDate', sql.Date, startDate);
      query += ` AND CAST(h.ChangedDate AS DATE) >= @startDate`;
    }

    if (endDate) {
      request.input('endDate', sql.Date, endDate);
      query += ` AND CAST(h.ChangedDate AS DATE) <= @endDate`;
    }

    if (status && !isNaN(parseInt(status, 10))) {
      request.input('statusCode', sql.Int, parseInt(status, 10));
      query += ` AND h.NewStatusCode = @statusCode`;
    }

    query += ` ORDER BY h.ChangedDate DESC, h.HistoryId DESC;`;

    const result = await request.query(query);

    const logs = result.recordset.map((row) => ({
      historyId: row.HistoryId,
      orderId: row.OrderId,
      orderNo: row.OrderNo || `CW-${row.OrderId}`,
      customerName: row.CustomerName || 'Walk-in',
      vehicleNumber: row.VehicleNumber || '-',
      totalAmount: row.TotalAmount != null ? Number(row.TotalAmount) : 0,
      bayId: row.BayId,
      packageName: row.PackageName || 'Car Wash',
      oldStatusCode: row.OldStatusCode,
      oldStatusName: row.OldStatusCode ? (STATUS_NAMES[row.OldStatusCode] || `STATUS_${row.OldStatusCode}`) : 'INITIAL',
      newStatusCode: row.NewStatusCode,
      newStatusName: STATUS_NAMES[row.NewStatusCode] || `STATUS_${row.NewStatusCode}`,
      remarks: row.Remarks || '',
      changedBy: row.ChangedBy || 'SYSTEM',
      changedDate: row.ChangedDate,
    }));

    return res.status(200).json({
      success: true,
      count: logs.length,
      data: logs,
    });
  } catch (err) {
    console.error('[getAllOrderAuditLogs Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve audit logs from database',
      error: err.message,
    });
  }
}

/**
 * 9. GET /api/carwash/export
 * Export Car Wash orders data as CSV or JSON
 * Query params: ?format=csv|json&startDate=...&endDate=...&status=...
 */
async function exportCarWashData(req, res) {
  try {
    const { format = 'csv', startDate, endDate, status } = req.query || {};
    const pool = await getPool();
    const request = pool.request();

    let query = `
      SELECT 
        o.OrderId,
        o.OrderNo,
        o.DayId,
        o.CustomerName,
        o.VehicleNumber,
        o.MobileNumber,
        vt.VehicleTypeName,
        p.PackageName,
        c.CategoryName AS ServiceCategory,
        o.PackagePrice,
        o.GSTAmount,
        o.TotalAmount,
        o.CurrencyCode,
        RTRIM(o.PayMode) AS PayMode,
        o.PaymentStatus,
        o.PaymentReference,
        o.StatusCode,
        CASE o.StatusCode
          WHEN 10 THEN 'DETAILS_SAVED'
          WHEN 20 THEN 'PAYMENT_PENDING'
          WHEN 30 THEN 'PAID'
          WHEN 40 THEN 'BAY_ASSIGNED'
          WHEN 50 THEN 'IN_SERVICE'
          WHEN 60 THEN 'COMPLETED'
          WHEN 70 THEN 'CLOSED'
          WHEN 80 THEN 'CANCELLED'
          ELSE 'UNKNOWN'
        END AS StatusName,
        o.BayId,
        o.OrderSource,
        o.CreatedDate,
        o.PaidDate,
        o.StartedDate,
        o.CompletedDate,
        o.ClosedDate
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      LEFT JOIN dbo.VehicleTypeMaster vt WITH (NOLOCK) ON o.VehicleTypeId = vt.VehicleTypeId
      LEFT JOIN dbo.ServicePackageMaster p WITH (NOLOCK) ON o.PackageId = p.PackageId
      LEFT JOIN dbo.ServiceCategoryMaster c WITH (NOLOCK) ON o.ServiceCategoryId = c.ServiceCategoryId
      WHERE 1=1
    `;

    if (startDate) {
      request.input('startDate', sql.Date, startDate);
      query += ` AND CAST(o.CreatedDate AS DATE) >= @startDate`;
    }
    if (endDate) {
      request.input('endDate', sql.Date, endDate);
      query += ` AND CAST(o.CreatedDate AS DATE) <= @endDate`;
    }
    if (status) {
      request.input('status', sql.NVarChar(30), status);
      query += ` AND (o.PaymentStatus = @status OR o.StatusCode = TRY_CAST(@status AS INT))`;
    }

    query += ` ORDER BY o.OrderId DESC;`;

    const result = await request.query(query);

    if (format === 'json') {
      return res.status(200).json({
        success: true,
        count: result.recordset.length,
        data: result.recordset,
      });
    }

    // CSV format output
    const headers = [
      'Order ID',
      'Order No',
      'Customer Name',
      'Vehicle Number',
      'Contact',
      'Vehicle Type',
      'Service Package',
      'Category',
      'Net Amount',
      'GST',
      'Total Amount',
      'Currency',
      'Pay Mode',
      'Payment Status',
      'Status',
      'Bay',
      'Source',
      'Created Date',
      'Paid Date',
      'Completed Date'
    ];

    const escapeCsv = (val) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = result.recordset.map((r) => [
      escapeCsv(r.OrderId),
      escapeCsv(r.OrderNo),
      escapeCsv(r.CustomerName),
      escapeCsv(r.VehicleNumber),
      escapeCsv(r.MobileNumber),
      escapeCsv(r.VehicleTypeName),
      escapeCsv(r.PackageName),
      escapeCsv(r.ServiceCategory),
      escapeCsv(r.PackagePrice ? Number(r.PackagePrice).toFixed(2) : '0.00'),
      escapeCsv(r.GSTAmount ? Number(r.GSTAmount).toFixed(2) : '0.00'),
      escapeCsv(r.TotalAmount ? Number(r.TotalAmount).toFixed(2) : '0.00'),
      escapeCsv(r.CurrencyCode || 'SGD'),
      escapeCsv(r.PayMode || '-'),
      escapeCsv(r.PaymentStatus || 'PENDING'),
      escapeCsv(r.StatusName),
      escapeCsv(r.BayId ? `Bay ${r.BayId}` : '-'),
      escapeCsv(r.OrderSource || 'POS'),
      escapeCsv(r.CreatedDate ? new Date(r.CreatedDate).toISOString() : ''),
      escapeCsv(r.PaidDate ? new Date(r.PaidDate).toISOString() : ''),
      escapeCsv(r.CompletedDate ? new Date(r.CompletedDate).toISOString() : '')
    ].join(','));

    const csvContent = [headers.map(escapeCsv).join(','), ...rows].join('\r\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename=carwash_export_${Date.now()}.csv`);
    return res.status(200).send(csvContent);
  } catch (err) {
    console.error('[exportCarWashData Error]', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to export car wash data',
      error: err.message,
    });
  }
}

module.exports = {
  getPaymodes,
  createOrder,
  updatePayment,
  updateStatus,
  getOrders,
  getOrderById,
  getOrderHistory,
  getAllOrderAuditLogs,
  exportCarWashData,
  STATUS_CODES,
  STATUS_NAMES,
};

