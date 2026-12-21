// Backend/routes/yeahpay.js

const express = require('express');
const router = express.Router();
const YeahPayService = require('../services/yeahpay.service');  // ✅ Class
const sql = require('mssql');
const { getPool } = require('../config/db');
const {
    round2,
    revalidateOrderPromo,
    incrementPromoUsageOnce,
} = require('../services/promoCodeService');

const FIXED_APP_ID = process.env.APP_ID || process.env.YEAPAY_APP_ID || 'bin38m42efz4ta6f';

// ✅ CREATE INSTANCE with config
const yeahpayService = new YeahPayService();

function broadcastTerminalStatus(io, tableId, amount, isCard, result, isSplit, splitRowId) {
    if (!io) return;
    const targetTableId = tableId || "COUNTER";
    
    let status = "failed";
    let message = "";
    const responseCode = result.code;
    
    if (result.success || responseCode === 0) {
        status = "success";
        message = `✅ $${parseFloat(amount).toFixed(2)} paid successfully`;
    } else if (responseCode === -1027) {
        status = "cancelled";
        message = `❌ Transaction cancelled on terminal`;
    } else if (responseCode === -1028 || responseCode === -1008) {
        status = "failed";
        message = `⏰ Transaction timeout`;
    } else {
        status = "failed";
        message = `❌ ${result.msg || result.error || 'Payment declined'}`;
    }

    const methodLabel = typeof isCard === 'string'
        ? isCard
        : (isCard ? 'YEAHPAY CARD' : 'YEAHPAY PAYNOW');

    console.log(`🔌 [Server] Broadcasting terminal sync for Table ${targetTableId} → Status: ${status}`);
    io.emit("terminal_payment_sync", {
        tableId: targetTableId,
        session: {
            tableId: targetTableId,
            status,
            message,
            method: methodLabel,
            total: parseFloat(amount) || 0,
            isSplit: !!isSplit,
            splitRowId
        }
    });
}

async function resolveOrderPayableAmount(orderId, fallbackAmount) {
    if (!orderId) return { ok: true, amount: fallbackAmount };
    const numericOrderId = parseInt(orderId, 10);
    if (!numericOrderId || isNaN(numericOrderId)) return { ok: true, amount: fallbackAmount };
    const pool = await getPool();
    const ord = await pool.request()
        .input('orderId', sql.Int, numericOrderId)
        .query(`
            SELECT TOP 1 OrderId, TotalAmount, OriginalAmount, DiscountAmount, NetAmount,
                   PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue, PromoUsageCounted,
                   PaymentStatus, StatusCode
            FROM dbo.CarWashOrder WITH (NOLOCK)
            WHERE OrderId = @orderId;
        `);
    if (!ord.recordset.length) return { ok: false, msg: 'Car wash order not found' };
    const order = ord.recordset[0];
    if (order.PaymentStatus === 'PAID') return { ok: false, msg: 'This order has already been paid' };
    if (order.StatusCode === 80 || order.PaymentStatus === 'CANCELLED') return { ok: false, msg: 'Cannot pay cancelled order' };
    const check = await revalidateOrderPromo(pool, order);
    if (!check.valid) return { ok: false, promoInvalidated: true, msg: check.message };
    if (check.payableAmount <= 0) return { ok: false, zeroPayable: true, msg: 'Order payable amount is $0.00 after discount. Complete directly without terminal.' };
    return { ok: true, amount: round2(check.payableAmount), order, promoCheck: check };
}

/**
 * Helper to update Car Wash Order in dbo.CarWashOrder upon successful payment
 */
async function updateCarWashOrderPaid(orderId, payMode, paymentRef, cashierName = 'CASHIER', paidAmount = null) {
    if (!orderId) return null;
    const numericOrderId = parseInt(orderId, 10);
    if (!numericOrderId || isNaN(numericOrderId)) return null;

    try {
        const pool = await getPool();
        const checkRes = await pool.request()
            .input('orderId', sql.Int, numericOrderId)
            .query(`
                SELECT TOP 1 OrderId, OrderNo, StatusCode, TotalAmount, OriginalAmount, DiscountAmount,
                       GSTAmount, CurrencyCode, DayId, PromoCodeId, AppliedPromoCode, DiscountType, DiscountValue
                FROM dbo.CarWashOrder WITH (NOLOCK)
                WHERE OrderId = @orderId;
            `);

        if (!checkRes.recordset.length) return null;
        const ord = checkRes.recordset[0];
        const currentCode = ord.StatusCode;
        const targetCode = currentCode < 30 ? 30 : currentCode;
        const safePayMode = String(payMode || '').trim().toUpperCase().slice(0, 10);
        const finalPaid = paidAmount != null ? round2(paidAmount) : round2(ord.TotalAmount);

        await pool.request()
            .input('orderId', sql.Int, numericOrderId)
            .input('payMode', sql.Char(10), safePayMode)
            .input('paymentRef', sql.NVarChar(150), paymentRef)
            .input('statusCode', sql.Int, targetCode)
            .input('paidAmount', sql.Decimal(18, 2), finalPaid)
            .query(`
                UPDATE dbo.CarWashOrder
                SET 
                    PaymentStatus = 'PAID',
                    StatusCode = @statusCode,
                    PayMode = @payMode,
                    PaymentReference = @paymentRef,
                    PaidAmount = @paidAmount,
                    OutstandingAmount = 0,
                    PaidDate = ISNULL(PaidDate, GETDATE())
                WHERE OrderId = @orderId;
            `);

        if (ord.PromoCodeId) {
            await incrementPromoUsageOnce(pool, numericOrderId, ord.PromoCodeId);
        }

        console.log(`[YeahPay] Successfully updated CarWashOrder #${numericOrderId} to PAID ($${finalPaid.toFixed(2)}, StatusCode: ${targetCode})`);
        return targetCode;
    } catch (dbErr) {
        console.error('[YeahPay Order Update Error]:', dbErr.message);
        return null;
    }
}

/**
 * Helper to resolve deviceSn and salt from dbo.Paymode if missing
 */
async function resolveDeviceDetails(requestedDeviceSn, requestedSalt, payMode) {
    let deviceSn = requestedDeviceSn;
    let salt = requestedSalt;

    if (!deviceSn) {
        try {
            const pool = await getPool();
            const pmRes = await pool.request()
                .input('payMode', sql.VarChar(50), payMode || '')
                .query(`
                    SELECT TOP 1 DeviceSN, DeviceSalt, YeahPayEnabled 
                    FROM dbo.Paymode WITH (NOLOCK)
                    WHERE ISNULL(YeahPayEnabled, 0) = 1
                    ORDER BY CASE 
                        WHEN REPLACE(RTRIM(UPPER(PayMode)), ' ', '_') = REPLACE(UPPER(@payMode), ' ', '_') THEN 0
                        WHEN UPPER(@payMode) LIKE '%CARD%' AND RTRIM(UPPER(PayMode)) LIKE '%CARD%' THEN 1
                        WHEN UPPER(@payMode) LIKE '%WECHAT%' AND RTRIM(UPPER(PayMode)) LIKE '%WECHAT%' THEN 1
                        WHEN UPPER(@payMode) LIKE '%ALIPAY%' AND RTRIM(UPPER(PayMode)) LIKE '%ALIPAY%' THEN 1
                        WHEN (UPPER(@payMode) LIKE '%QR%' OR UPPER(@payMode) LIKE '%PAYNOW%') AND (RTRIM(UPPER(PayMode)) LIKE '%PAYNOW%' OR RTRIM(UPPER(PayMode)) LIKE '%QR%') THEN 1
                        ELSE 2
                    END;
                `);

            if (pmRes.recordset.length > 0) {
                const row = pmRes.recordset[0];
                deviceSn = deviceSn || (row.DeviceSN || '').trim();
                salt = salt || (row.DeviceSalt || '').trim();
            }
        } catch (e) {
            console.warn('[YeahPay Device Resolve Warning]:', e.message);
        }
    }

    // Fallback to configured physical device credentials if missing from DB
    deviceSn = deviceSn || process.env.YEAPAY_DEVICE_SN || process.env.DEVICE_SN || 'P30224BSJ0633';
    salt = salt || process.env.YEAPAY_DEVICE_SALT || process.env.DEVICE_SALT || 'HPIZLZA1SY2NTFHAUQ9HRSRJTWDULPUJ';

    return {
        deviceSn: (deviceSn || '').trim(),
        salt: (salt || '').trim()
    };
}

// 1. YeahPay PayNow Payment
router.post('/paynow-payment', async (req, res) => {
    try {
        let { amount, deviceSn, salt, tableId, orderId, isSplit, splitRowId, cashierName } = req.body;
        
        // Always resolve authoritative discounted payable amount from DB when orderId is provided
        if (orderId) {
            const resolvedAmt = await resolveOrderPayableAmount(orderId, amount);
            if (!resolvedAmt.ok) {
                return res.status(400).json({ success: false, code: -1, msg: resolvedAmt.msg, promoInvalidated: resolvedAmt.promoInvalidated, zeroPayable: resolvedAmt.zeroPayable });
            }
            amount = resolvedAmt.amount;
        }

        const resolved = await resolveDeviceDetails(deviceSn, salt, 'YEAHPAY_QR');
        deviceSn = resolved.deviceSn;
        salt = resolved.salt;

        console.log('📱 YeahPay PayNow:', { amount, deviceSn, salt: salt ? 'Yes' : 'No', tableId, orderId });
        
        if (!deviceSn) {
            return res.status(400).json({ 
                success: false, 
                code: -1, 
                msg: 'DeviceSN is required (configure in dbo.Paymode or pass in request)' 
            });
        }
        
        if (!amount || isNaN(amount)) {
            return res.status(400).json({
                success: false,
                code: -1,
                msg: 'Valid amount is required'
            });
        }

        // ✅ Call method on INSTANCE
        const result = await yeahpayService.processPayNowPayment({
            amount, 
            deviceSn, 
            salt, 
            appId: FIXED_APP_ID
        });
        
        // Extract gateway-provided PayNow SGQR data if present
        const qrCodeData = result.data?.tradeScanPaymentResponse?.qrCode 
            || result.data?.tradeScanPaymentResponse?.codeUrl 
            || result.data?.qrCode 
            || result.data?.codeUrl;
            
        if (qrCodeData) {
            result.qrCode = qrCodeData;
            result.qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=320x320&margin=8&data=${encodeURIComponent(qrCodeData)}`;
        }

        console.log('📤 YeahPay PayNow Result:', result);
        
        // Broadcast status via socket if attached
        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, tableId || orderId, amount, false, result, isSplit, splitRowId);
        
        // Update database if orderId exists
        if ((result.success || result.code === 0) && orderId) {
            await updateCarWashOrderPaid(orderId, 'PAYNOW', result.bizOrderId, cashierName, amount);
        }

        res.json(result);
    } catch (error) {
        console.error('❌ YeahPay PayNow Error:', error);
        
        const failResult = { success: false, code: -1, msg: error.message };
        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, req.body.tableId || req.body.orderId, req.body.amount, false, failResult, req.body.isSplit, req.body.splitRowId);
        
        res.status(500).json(failResult);
    }
});

// 2. YeahPay Card Payment
router.post('/card-payment', async (req, res) => {
    try {
        let { amount, deviceSn, salt, tableId, orderId, isSplit, splitRowId, cashierName } = req.body;
        
        // Always resolve authoritative discounted payable amount from DB when orderId is provided
        if (orderId) {
            const resolvedAmt = await resolveOrderPayableAmount(orderId, amount);
            if (!resolvedAmt.ok) {
                return res.status(400).json({ success: false, code: -1, msg: resolvedAmt.msg, promoInvalidated: resolvedAmt.promoInvalidated, zeroPayable: resolvedAmt.zeroPayable });
            }
            amount = resolvedAmt.amount;
        }

        const resolved = await resolveDeviceDetails(deviceSn, salt, 'YEAHPAY_CARD');
        deviceSn = resolved.deviceSn;
        salt = resolved.salt;

        console.log('💳 YeahPay Card:', { amount, deviceSn, tableId, orderId });
        
        if (!deviceSn) {
            return res.status(400).json({ 
                success: false, 
                code: -1, 
                msg: 'DeviceSN is required (configure in dbo.Paymode or pass in request)' 
            });
        }

        if (!amount || isNaN(amount)) {
            return res.status(400).json({
                success: false,
                code: -1,
                msg: 'Valid amount is required'
            });
        }
        
        // ✅ Call method on INSTANCE
        const result = await yeahpayService.processCardPayment({
            amount, 
            deviceSn, 
            salt, 
            appId: FIXED_APP_ID
        });
        
        console.log('📤 YeahPay Card Result:', result);

        // Broadcast status via socket if attached
        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, tableId || orderId, amount, true, result, isSplit, splitRowId);
        
        // Update database if orderId exists
        if ((result.success || result.code === 0) && orderId) {
            await updateCarWashOrderPaid(orderId, 'CARD', result.bizOrderId, cashierName, amount);
        }

        res.json(result);
    } catch (error) {
        console.error('❌ YeahPay Card Error:', error);

        const failResult = { success: false, code: -1, msg: error.message };
        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, req.body.tableId || req.body.orderId, req.body.amount, true, failResult, req.body.isSplit, req.body.splitRowId);
        
        res.status(500).json(failResult);
    }
});

// 3. WeChat Pay (WXZF)
router.post('/wechat-payment', async (req, res) => {
    try {
        let { amount, deviceSn, salt, tableId, orderId, isSplit, splitRowId, cashierName, bizOrderId } = req.body;

        if (orderId) {
            const resolvedAmt = await resolveOrderPayableAmount(orderId, amount);
            if (!resolvedAmt.ok) {
                return res.status(400).json({ success: false, code: -1, msg: resolvedAmt.msg, promoInvalidated: resolvedAmt.promoInvalidated, zeroPayable: resolvedAmt.zeroPayable });
            }
            amount = resolvedAmt.amount;
        }

        const resolved = await resolveDeviceDetails(deviceSn, salt, 'YEAHPAY_WECHAT');
        deviceSn = resolved.deviceSn;
        salt = resolved.salt;

        if (!deviceSn) {
            return res.status(400).json({
                success: false,
                code: -1,
                msg: 'DeviceSN is required (configure in dbo.Paymode or pass in request)'
            });
        }

        if (!amount || isNaN(amount)) {
            return res.status(400).json({
                success: false,
                code: -1,
                msg: 'Valid amount is required'
            });
        }

        const result = await yeahpayService.processWeChatPayment({
            amount,
            deviceSn,
            salt,
            appId: FIXED_APP_ID,
            bizOrderId
        });

        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, tableId || orderId, amount, 'YEAHPAY WECHAT PAY', result, isSplit, splitRowId);

        if ((result.success || result.code === 0) && orderId) {
            await updateCarWashOrderPaid(orderId, 'WECHAT PAY', result.bizOrderId, cashierName, amount);
        }

        res.json(result);
    } catch (error) {
        console.error('❌ YeahPay WeChat Error:', error);
        const failResult = { success: false, code: -1, msg: error.message };
        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, req.body.tableId || req.body.orderId, req.body.amount, 'YEAHPAY WECHAT PAY', failResult, req.body.isSplit, req.body.splitRowId);
        res.status(500).json(failResult);
    }
});

// 4. Alipay (ZFBZF)
router.post('/alipay-payment', async (req, res) => {
    try {
        let { amount, deviceSn, salt, tableId, orderId, isSplit, splitRowId, cashierName, bizOrderId } = req.body;

        if (orderId) {
            const resolvedAmt = await resolveOrderPayableAmount(orderId, amount);
            if (!resolvedAmt.ok) {
                return res.status(400).json({ success: false, code: -1, msg: resolvedAmt.msg, promoInvalidated: resolvedAmt.promoInvalidated, zeroPayable: resolvedAmt.zeroPayable });
            }
            amount = resolvedAmt.amount;
        }

        const resolved = await resolveDeviceDetails(deviceSn, salt, 'YEAHPAY_ALIPAY');
        deviceSn = resolved.deviceSn;
        salt = resolved.salt;

        if (!deviceSn) {
            return res.status(400).json({
                success: false,
                code: -1,
                msg: 'DeviceSN is required (configure in dbo.Paymode or pass in request)'
            });
        }

        if (!amount || isNaN(amount)) {
            return res.status(400).json({
                success: false,
                code: -1,
                msg: 'Valid amount is required'
            });
        }

        const result = await yeahpayService.processAlipayPayment({
            amount,
            deviceSn,
            salt,
            appId: FIXED_APP_ID,
            bizOrderId
        });

        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, tableId || orderId, amount, 'YEAHPAY ALIPAY', result, isSplit, splitRowId);

        if ((result.success || result.code === 0) && orderId) {
            await updateCarWashOrderPaid(orderId, 'ALIPAY', result.bizOrderId, cashierName, amount);
        }

        res.json(result);
    } catch (error) {
        console.error('❌ YeahPay Alipay Error:', error);
        const failResult = { success: false, code: -1, msg: error.message };
        const io = req.io || req.app?.get('io');
        broadcastTerminalStatus(io, req.body.tableId || req.body.orderId, req.body.amount, 'YEAHPAY ALIPAY', failResult, req.body.isSplit, req.body.splitRowId);
        res.status(500).json(failResult);
    }
});

// 5. Order Inquiry (TRADE.QUERY.ORDER)
router.post('/query', async (req, res) => {
    try {
        let { bizOrderId, bizRefundId, deviceSn, salt } = req.body;
        if (!bizOrderId) {
            return res.status(400).json({ success: false, code: -1, msg: 'bizOrderId is required for order inquiry' });
        }
        const resolved = await resolveDeviceDetails(deviceSn, salt, '');
        deviceSn = resolved.deviceSn;
        salt = resolved.salt;
        if (!deviceSn) {
            return res.status(400).json({ success: false, code: -1, msg: 'DeviceSN is required (configure in dbo.Paymode or pass in request)' });
        }
        const result = await yeahpayService.queryOrder({
            bizOrderId,
            bizRefundId: bizRefundId || '',
            deviceSn,
            salt,
            appId: FIXED_APP_ID
        });
        res.json(result);
    } catch (error) {
        res.status(500).json({ success: false, code: -1, msg: error.message });
    }
});

// 6. Unified POS endpoint (supports YEAHPAY_QR, YEAHPAY_CARD, YEAHPAY_WECHAT, YEAHPAY_ALIPAY)
router.post('/process-payment', async (req, res) => {
    const mode = String((req.body || {}).payMode || '').toUpperCase();
    if (mode.includes('CARD')) {
        return router.handle(Object.assign(req, { url: '/card-payment' }), res);
    } else if (mode.includes('WECHAT')) {
        return router.handle(Object.assign(req, { url: '/wechat-payment' }), res);
    } else if (mode.includes('ALIPAY')) {
        return router.handle(Object.assign(req, { url: '/alipay-payment' }), res);
    } else {
        return router.handle(Object.assign(req, { url: '/paynow-payment' }), res);
    }
});

module.exports = router;
