const sql = require('mssql');
const { getPool } = require('../config/db');
const YeahPayService = require('../services/yeahpay.service');
const {
  round2,
  revalidateOrderPromo,
  incrementPromoUsageOnce,
} = require('../services/promoCodeService');

const FIXED_APP_ID = process.env.APP_ID || process.env.YEAPAY_APP_ID || 'bin38m42efz4ta6f';

// Single shared YeahPayService instance using embedded public and private keys
const yeahpayService = new YeahPayService();

/**
 * POST /api/carwash/payments/yeahpay
 * Initiates payment on the YeahPay Smart POS Terminal for a car wash order
 */
async function processOrderPayment(req, res) {
  try {
    const { orderId, payMode = 'YEAHPAY_QR', cashierName = 'CASHIER' } = req.body || {};
    const numericOrderId = parseInt(orderId, 10);

    if (!numericOrderId || isNaN(numericOrderId)) {
      return res.status(400).json({ success: false, message: 'Valid Order ID is required' });
    }

    const pool = await getPool();

    // 1. Fetch Order details from dbo.CarWashOrder
    const orderRes = await pool.request()
      .input('orderId', sql.Int, numericOrderId)
      .query(`
        SELECT TOP 1 
          OrderId, 
          OrderNo, 
          CustomerName, 
          VehicleNumber, 
          TotalAmount,
          GSTAmount,
          CurrencyCode,
          OriginalAmount,
          DiscountAmount,
          NetAmount,
          PromoCodeId,
          AppliedPromoCode,
          DiscountType,
          DiscountValue,
          PromoUsageCounted,
          PaymentStatus, 
          StatusCode,
          DayId
        FROM dbo.CarWashOrder WITH (NOLOCK)
        WHERE OrderId = @orderId;
      `);

    if (!orderRes.recordset.length) {
      return res.status(404).json({ success: false, message: 'Car wash order not found' });
    }

    const order = orderRes.recordset[0];

    if (order.PaymentStatus === 'PAID') {
      return res.status(400).json({ success: false, message: 'This order has already been paid' });
    }

    if (order.StatusCode === 80 || order.PaymentStatus === 'CANCELLED') {
      return res.status(400).json({ success: false, message: 'Cannot process payment for a cancelled order' });
    }

    // 1b. Revalidate applied promo code BEFORE dispatching to payment terminal
    const promoCheck = await revalidateOrderPromo(pool, order);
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

    const payableAmount = round2(promoCheck.payableAmount);
    const originalAmount = round2(promoCheck.originalAmount);
    const discountAmount = round2(promoCheck.discountAmount);

    // Handle zero-payable orders safely without sending $0.00 to the physical terminal
    if (payableAmount <= 0) {
      return res.status(400).json({
        success: false,
        zeroPayable: true,
        payableAmount: 0,
        message: 'Order payable amount is $0.00 after discount. Complete this order directly without sending a terminal request.',
      });
    }

    // 2. Fetch Terminal DeviceSN and DeviceSalt from dbo.Paymode
    const paymodeRes = await pool.request()
      .input('payMode', sql.VarChar(50), payMode)
      .query(`
        SELECT TOP 1 DeviceSN, DeviceSalt, YeahPayEnabled 
        FROM dbo.Paymode WITH (NOLOCK)
        WHERE RTRIM(UPPER(PayMode)) = UPPER(@payMode) 
           OR YeahPayEnabled = 1
        ORDER BY CASE WHEN RTRIM(UPPER(PayMode)) = UPPER(@payMode) THEN 0 ELSE 1 END;
      `);

    const pmRow = paymodeRes.recordset[0] || {};
    const deviceSn = (pmRow.DeviceSN || '').trim();
    const salt = (pmRow.DeviceSalt || '').trim();

    if (!deviceSn) {
      return res.status(400).json({
        success: false,
        message: 'No active YeahPay terminal DeviceSN configured in dbo.Paymode'
      });
    }

    // 3. Determine YeahPay method
    const upperMode = String(payMode).toUpperCase();
    const isCard = upperMode.includes('CARD');
    const isWeChat = upperMode.includes('WECHAT');
    const isAlipay = upperMode.includes('ALIPAY');
    const amount = payableAmount.toFixed(2);
    const bizOrderId = `CW_${order.OrderNo || order.OrderId}_${Date.now().toString().slice(-5)}`;

    console.log(`[YeahPay] Dispatching ${upperMode} to Terminal ${deviceSn} for Order #${order.OrderId} (Original: $${originalAmount.toFixed(2)}, Discount: $${discountAmount.toFixed(2)}, Payable: $${amount})`);

    // 4. Send request via YeahPayService instance
    let result;
    if (isCard) {
      result = await yeahpayService.processCardPayment({
        amount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId
      });
    } else if (isWeChat) {
      result = await yeahpayService.processWeChatPayment({
        amount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId
      });
    } else if (isAlipay) {
      result = await yeahpayService.processAlipayPayment({
        amount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId
      });
    } else {
      result = await yeahpayService.processPayNowPayment({
        amount,
        deviceSn,
        salt,
        appId: FIXED_APP_ID,
        bizOrderId
      });
    }

    if (result.success || result.code === 0) {
      // Verify paid amount if returned by gateway
      const returnedAmtRaw =
        result.data?.paymentResponse?.amount ??
        result.data?.tradeScanPaymentResponse?.amount ??
        result.data?.amount;
      if (returnedAmtRaw != null && returnedAmtRaw !== '') {
        const returnedAmt = round2(returnedAmtRaw);
        if (Math.abs(returnedAmt - payableAmount) > 0.01) {
          console.error(`[YeahPay Amount Mismatch] Order #${order.OrderId}: expected $${payableAmount.toFixed(2)}, got $${returnedAmt.toFixed(2)}`);
          return res.status(409).json({
            success: false,
            code: 'AMOUNT_MISMATCH',
            message: `Paid amount ($${returnedAmt.toFixed(2)}) does not match expected payable amount ($${payableAmount.toFixed(2)}). Order left pending for reconciliation.`,
            expectedAmount: payableAmount,
            paidAmount: returnedAmt,
            bizOrderId: result.bizOrderId || bizOrderId,
          });
        }
      }

      // 5. Update dbo.CarWashOrder, record transaction, and increment promo usage atomically
      const targetStatusCode = order.StatusCode < 30 ? 30 : order.StatusCode;
      const safePayMode = String(payMode || '').trim().toUpperCase().slice(0, 10);
      const tx = new sql.Transaction(pool);
      await tx.begin();
      try {
        await new sql.Request(tx)
          .input('orderId', sql.Int, numericOrderId)
          .input('payMode', sql.NVarChar(10), safePayMode)
          .input('paymentRef', sql.NVarChar(150), result.bizOrderId || bizOrderId)
          .input('statusCode', sql.Int, targetStatusCode)
          .input('totalAmount', sql.Decimal(18, 2), payableAmount)
          .input('originalAmount', sql.Decimal(18, 2), originalAmount)
          .input('discountAmount', sql.Decimal(18, 2), discountAmount)
          .input('netAmount', sql.Decimal(18, 2), payableAmount)
          .input('paidAmount', sql.Decimal(18, 2), payableAmount)
          .query(`
            UPDATE dbo.CarWashOrder
            SET 
              PaymentStatus = 'PAID',
              StatusCode = @statusCode,
              PayMode = @payMode,
              PaymentReference = @paymentRef,
              TotalAmount = @totalAmount,
              OriginalAmount = @originalAmount,
              DiscountAmount = @discountAmount,
              NetAmount = @netAmount,
              PaidAmount = @paidAmount,
              OutstandingAmount = 0,
              PaidDate = ISNULL(PaidDate, GETDATE())
            WHERE OrderId = @orderId;
          `);

        const txNo = `TX-${order.OrderNo || numericOrderId}-${Date.now().toString().slice(-4)}`;
        await new sql.Request(tx)
          .input('txNo', sql.NVarChar(40), txNo)
          .input('orderId', sql.Int, numericOrderId)
          .input('orderNo', sql.NVarChar(30), order.OrderNo || String(numericOrderId))
          .input('dayId', sql.Int, order.DayId || null)
          .input('payMode', sql.NVarChar(10), safePayMode)
          .input('amount', sql.Decimal(18, 2), payableAmount)
          .input('gstAmount', sql.Decimal(18, 2), order.GSTAmount || 0)
          .input('netAmount', sql.Decimal(18, 2), payableAmount)
          .input('originalAmount', sql.Decimal(18, 2), originalAmount)
          .input('discountAmount', sql.Decimal(18, 2), discountAmount)
          .input('paidAmount', sql.Decimal(18, 2), payableAmount)
          .input('promoCodeId', sql.Int, order.PromoCodeId || null)
          .input('appliedPromoCode', sql.NVarChar(50), order.AppliedPromoCode || null)
          .input('discountType', sql.NVarChar(20), order.DiscountType || null)
          .input('discountValue', sql.Decimal(18, 2), order.DiscountValue != null ? order.DiscountValue : null)
          .input('currCode', sql.NVarChar(10), order.CurrencyCode || 'SGD')
          .input('payRef', sql.NVarChar(150), result.bizOrderId || bizOrderId)
          .input('gwResp', sql.NVarChar(sql.MAX), JSON.stringify(result.data || {}))
          .input('processedBy', sql.NVarChar(100), cashierName)
          .query(`
            IF NOT EXISTS (SELECT 1 FROM dbo.CarWashPaymentTransaction WHERE OrderId = @orderId AND TransactionType = 'PAYMENT' AND PaymentStatus = 'PAID')
            BEGIN
              INSERT INTO dbo.CarWashPaymentTransaction (
                TransactionNo, OrderId, OrderNo, DayId, PayMode, TransactionType,
                Amount, GSTAmount, NetAmount, OriginalAmount, DiscountAmount, PaidAmount,
                PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue,
                CurrencyCode, PaymentStatus, PaymentReference, GatewayResponse, ProcessedBy, CreatedDate
              ) VALUES (
                @txNo, @orderId, @orderNo, @dayId, @payMode, 'PAYMENT',
                @amount, @gstAmount, @netAmount, @originalAmount, @discountAmount, @paidAmount,
                @promoCodeId, @appliedPromoCode, @discountType, @discountValue,
                @currCode, 'PAID', @payRef, @gwResp, @processedBy, SYSDATETIME()
              );
            END
          `);

        if (order.PromoCodeId) {
          await incrementPromoUsageOnce(tx, numericOrderId, order.PromoCodeId);
        }

        await new sql.Request(tx)
          .input('orderId', sql.Int, numericOrderId)
          .input('oldStatusCode', sql.Int, order.StatusCode)
          .input('newStatusCode', sql.Int, targetStatusCode)
          .input('remarks', sql.NVarChar(500), `YeahPay payment confirmed: $${payableAmount.toFixed(2)} via ${safePayMode} (Ref: ${result.bizOrderId || bizOrderId})${discountAmount > 0 ? `, Discount: -$${discountAmount.toFixed(2)} (${order.AppliedPromoCode})` : ''}`)
          .input('changedBy', sql.NVarChar(100), cashierName)
          .query(`
            INSERT INTO dbo.CarWashOrderStatusHistory (OrderId, OldStatusCode, NewStatusCode, Remarks, ChangedBy, ChangedDate)
            VALUES (@orderId, @oldStatusCode, @newStatusCode, @remarks, @changedBy, GETDATE());
          `);

        await tx.commit();
      } catch (txErr) {
        try { await tx.rollback(); } catch (_) {}
        throw txErr;
      }

      return res.json({
        success: true,
        code: 0,
        message: 'Payment confirmed successfully via YeahPay Terminal',
        bizOrderId: result.bizOrderId || bizOrderId,
        orderId: numericOrderId,
        statusCode: targetStatusCode,
        originalAmount,
        discountAmount,
        paidAmount: payableAmount,
        data: result.data
      });
    } else {
      let friendlyMsg = result.msg || 'Payment failed';
      if (result.code === -1027) friendlyMsg = 'Transaction cancelled on the terminal.';
      if (result.code === -1028 || result.code === -1008) friendlyMsg = 'Transaction timed out on the terminal.';

      return res.status(400).json({
        success: false,
        code: result.code,
        message: friendlyMsg,
        data: result.data
      });
    }
  } catch (err) {
    console.error('[YeahPay Controller Error]:', err.message);
    return res.status(500).json({
      success: false,
      message: err.message || 'Error communicating with YeahPay gateway'
    });
  }
}

module.exports = { processOrderPayment, yeahpayService };
