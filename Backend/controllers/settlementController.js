const { sql, getPool } = require('../config/db');
const net = require('net');

async function ensureSettlementTables(pool) {
  await pool.request().query(`
    IF OBJECT_ID('dbo.CarWashCashMovement', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.CarWashCashMovement (
        MovementId INT IDENTITY(1,1) PRIMARY KEY,
        DayId INT NULL,
        BusinessDate DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE),
        MovementType VARCHAR(20) NOT NULL,
        Amount DECIMAL(12,2) NOT NULL,
        Category NVARCHAR(100) NULL,
        Reason NVARCHAR(500) NULL,
        ReferenceNo NVARCHAR(100) NULL,
        EnteredBy NVARCHAR(100) NULL,
        CreatedDate DATETIME NOT NULL DEFAULT GETDATE()
      );
    END

    IF OBJECT_ID('dbo.CarWashCashDenomination', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.CarWashCashDenomination (
        DenominationId INT IDENTITY(1,1) PRIMARY KEY,
        DayId INT NULL,
        BusinessDate DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE),
        DenomType VARCHAR(10) NOT NULL, -- 'OPEN' or 'CLOSE'
        CurrencyValue DECIMAL(10,2) NOT NULL,
        NoteCount INT NOT NULL DEFAULT 0,
        TotalAmount DECIMAL(12,2) NOT NULL DEFAULT 0,
        CreatedDate DATETIME NOT NULL DEFAULT GETDATE()
      );
    END

    IF COL_LENGTH('dbo.CarWashCashMovement', 'ReceiptImage') IS NULL
      ALTER TABLE dbo.CarWashCashMovement ADD ReceiptImage NVARCHAR(MAX) NULL;

    IF COL_LENGTH('dbo.CarWashDayMaster', 'OpeningFloat') IS NULL
      ALTER TABLE dbo.CarWashDayMaster ADD OpeningFloat DECIMAL(12,2) NULL;
    IF COL_LENGTH('dbo.CarWashDayMaster', 'ActualCashCount') IS NULL
      ALTER TABLE dbo.CarWashDayMaster ADD ActualCashCount DECIMAL(12,2) NULL;
    IF COL_LENGTH('dbo.CarWashDayMaster', 'CashShortageExcess') IS NULL
      ALTER TABLE dbo.CarWashDayMaster ADD CashShortageExcess DECIMAL(12,2) NULL;
    IF COL_LENGTH('dbo.CarWashDayMaster', 'ClosingRemarks') IS NULL
      ALTER TABLE dbo.CarWashDayMaster ADD ClosingRemarks NVARCHAR(500) NULL;
  `);
}

async function getSettlementSummary(req, res) {
  try {
    const pool = await getPool();
    await ensureSettlementTables(pool);

    const { date, fromDate, toDate, userId } = req.query;
    const isRange = Boolean(fromDate && toDate);
    const targetDate = date || new Date().toISOString().slice(0, 10);

    // 1. Find DayMaster record for targetDate (or active OPEN day if no date specified)
    let dayRes;
    if (date) {
      dayRes = await pool.request()
        .input('bDate', sql.Date, targetDate)
        .query(`
          SELECT TOP 1 *,
            CONVERT(varchar(10), BusinessDate, 120) AS BusinessDateStr,
            FORMAT(StartedDate, 'dd/MM/yyyy, hh:mm tt') AS StartedDateStr,
            FORMAT(EndedDate, 'dd/MM/yyyy, hh:mm tt') AS ClosedDateStr
          FROM dbo.CarWashDayMaster WITH (NOLOCK)
          WHERE CAST(BusinessDate AS DATE) = @bDate
          ORDER BY DayId DESC;
        `);
    } else {
      dayRes = await pool.request().query(`
        SELECT TOP 1 *,
          CONVERT(varchar(10), BusinessDate, 120) AS BusinessDateStr,
          FORMAT(StartedDate, 'dd/MM/yyyy, hh:mm tt') AS StartedDateStr,
          FORMAT(EndedDate, 'dd/MM/yyyy, hh:mm tt') AS ClosedDateStr
        FROM dbo.CarWashDayMaster WITH (NOLOCK)
        WHERE DayStatus = 'OPEN'
        ORDER BY DayId DESC;
      `);
      if (dayRes.recordset.length === 0) {
        dayRes = await pool.request()
          .input('bDate', sql.Date, targetDate)
          .query(`
            SELECT TOP 1 *
            FROM dbo.CarWashDayMaster WITH (NOLOCK)
            WHERE CAST(BusinessDate AS DATE) = @bDate
            ORDER BY DayId DESC;
          `);
      }
    }

    const dayRow = dayRes.recordset[0] || null;
    const activeDayId = dayRow ? dayRow.DayId : null;
    const effectiveDate = dayRow?.BusinessDateStr || targetDate;

    // 2. Fetch orders for this DayId, date range, or BusinessDate
    const orderReq = pool.request();
    const baseOrderReq = pool.request();
    let baseOrderWhere = '';
    if (isRange) {
      orderReq.input('fromDate', sql.Date, fromDate);
      orderReq.input('toDate', sql.Date, toDate);
      baseOrderReq.input('fromDate', sql.Date, fromDate);
      baseOrderReq.input('toDate', sql.Date, toDate);
      baseOrderWhere = 'COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) BETWEEN @fromDate AND @toDate';
    } else if (activeDayId) {
      orderReq.input('dayId', sql.Int, activeDayId);
      baseOrderReq.input('dayId', sql.Int, activeDayId);
      baseOrderWhere = 'o.DayId = @dayId';
    } else {
      orderReq.input('bDate', sql.Date, effectiveDate);
      baseOrderReq.input('bDate', sql.Date, effectiveDate);
      baseOrderWhere = 'COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) = @bDate';
    }

    let orderWhere = baseOrderWhere;
    const userApplySql = `
      OUTER APPLY (
        SELECT TOP 1 LTRIM(RTRIM(h.ChangedBy)) AS ChangedBy
        FROM dbo.CarWashOrderStatusHistory h WITH (NOLOCK)
        WHERE h.OrderId = o.OrderId
          AND NULLIF(LTRIM(RTRIM(h.ChangedBy)), '') IS NOT NULL
        ORDER BY
          CASE
            WHEN UPPER(LTRIM(RTRIM(h.ChangedBy))) IN ('KIOSK', 'SYSTEM', 'AUTO') THEN 2
            WHEN UPPER(LTRIM(RTRIM(h.ChangedBy))) LIKE 'DEALER:%' THEN 1
            ELSE 0
          END ASC,
          h.HistoryId DESC
      ) hUser
    `;
    const orderUserExpr = `COALESCE(NULLIF(hUser.ChangedBy, ''), NULLIF(LTRIM(RTRIM(o.OrderSource)), ''), 'POS')`;

    if (userId && userId !== 'ALL') {
      orderReq.input('userId', sql.NVarChar(100), String(userId).trim());
      orderWhere += ` AND UPPER(LTRIM(RTRIM(${orderUserExpr}))) = UPPER(LTRIM(RTRIM(@userId)))`;
    }

    const ordersRes = await orderReq.query(`
      SELECT o.*,
        ${orderUserExpr} AS OrderUser,
        sp.PackageName AS JoinedPackageName,
        vt.VehicleTypeName AS JoinedVehicleTypeName,
        sc.CategoryName AS JoinedCategoryName
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      ${userApplySql}
      LEFT JOIN dbo.VehicleTypeMaster vt WITH (NOLOCK) ON o.VehicleTypeId = vt.VehicleTypeId
      LEFT JOIN dbo.ServiceCategoryMaster sc WITH (NOLOCK) ON o.ServiceCategoryId = sc.ServiceCategoryId
      LEFT JOIN dbo.ServicePackageMaster sp WITH (NOLOCK) ON o.PackageId = sp.PackageId
      WHERE ${orderWhere};
    `);
    const orders = ordersRes.recordset || [];

    // 3. Fetch cash movements for this DayId, date range, or BusinessDate
    const movReq = pool.request();
    let movWhere = '';
    if (isRange) {
      movReq.input('fromDate', sql.Date, fromDate);
      movReq.input('toDate', sql.Date, toDate);
      movWhere = 'BusinessDate BETWEEN @fromDate AND @toDate';
    } else if (activeDayId) {
      movReq.input('dayId', sql.Int, activeDayId);
      movWhere = '(DayId = @dayId OR (DayId IS NULL AND BusinessDate = @bDate))';
      movReq.input('bDate', sql.Date, effectiveDate);
    } else {
      movReq.input('bDate', sql.Date, effectiveDate);
      movWhere = 'BusinessDate = @bDate';
    }
    if (userId && userId !== 'ALL') {
      movReq.input('userId', sql.NVarChar(100), String(userId).trim());
      movWhere += ' AND UPPER(LTRIM(RTRIM(ISNULL(EnteredBy, \'\')))) = UPPER(LTRIM(RTRIM(@userId)))';
    }

    const movRes = await movReq.query(`
      SELECT *
      FROM dbo.CarWashCashMovement WITH (NOLOCK)
      WHERE ${movWhere}
      ORDER BY CreatedDate DESC, MovementId DESC;
    `);
    const cashMovements = movRes.recordset || [];

    // 3b. Fetch Dealer Credit Payments (old bills paid during this day/range based on StartedDate)
    let dealerPayments = [];
    if (isRange || (dayRow && dayRow.StartedDate)) {
      const dcpReq = pool.request();
      let dcpWhere = '';
      if (isRange) {
        dcpReq.input('fromDate', sql.Date, fromDate);
        dcpReq.input('toDate', sql.Date, toDate);
        dcpWhere = 'CAST(PaymentDate AS DATE) BETWEEN @fromDate AND @toDate';
      } else {
        dcpReq.input('startedDate', sql.DateTime, dayRow.StartedDate);
        dcpWhere = 'PaymentDate >= @startedDate';
        if (dayRow.EndedDate) {
          dcpReq.input('endedDate', sql.DateTime, dayRow.EndedDate);
          dcpWhere += ' AND PaymentDate <= @endedDate';
        }
      }
      if (userId && userId !== 'ALL') {
        dcpReq.input('userId', sql.NVarChar(100), String(userId).trim());
        dcpWhere += ' AND UPPER(LTRIM(RTRIM(ISNULL(ProcessedBy, \'\')))) = UPPER(LTRIM(RTRIM(@userId)))';
      }

      const dcpRes = await dcpReq.query(`
        SELECT PaymentId, PaymentAmount, PaymentMode, PaymentDate, ProcessedBy
        FROM dbo.DealerCreditPayment WITH (NOLOCK)
        WHERE ${dcpWhere};
      `).catch(() => ({ recordset: [] }));
      dealerPayments = dcpRes.recordset || [];
    }

    // 4. Compute Summaries
    let totalBills = orders.length;
    let completedServices = 0;
    let pendingServices = 0;
    let cancelledBills = 0;
    let carWashServiceSales = 0;
    let additionalServiceSales = 0;
    let totalGrossSales = 0;
    let totalDiscount = 0;
    let totalGst = 0;
    let refundAmount = 0;
    let cashRefunds = 0;
    let netSales = 0;
    let outstandingCredit = 0;

    const paymentMap = {
      CASH: { label: 'Cash', cashIn: 0, cashOut: 0 },
      CARD: { label: 'Card', cashIn: 0, cashOut: 0 },
      UPI_QR: { label: 'PayNow', cashIn: 0, cashOut: 0 },
      BANK_TRANSFER: { label: 'Bank Transfer', cashIn: 0, cashOut: 0 },
      CREDIT_SETTLEMENT: { label: 'Credit Settlement - CASH', cashIn: 0, cashOut: 0 },
      CREDIT: { label: 'Credit', cashIn: 0, cashOut: 0 },
      FOC: { label: 'FOC', cashIn: 0, cashOut: 0 },
      SPLIT: { label: 'Split Payment', cashIn: 0, cashOut: 0 },
    };

    const serviceMap = new Map();
    const vehicleMap = new Map();
    const cashierMap = new Map();

    for (const o of orders) {
      const status = Number(o.StatusCode || 0);
      const totalAmt = Number(o.TotalAmount || 0);
      const pkgAmt = Number(o.PackagePrice || 0);
      const gstAmt = Number(o.GSTAmount ?? o.GstAmount ?? 0);
      let addAmt = Number(o.AdditionalAmount || o.AddOnAmount || 0);
      if (addAmt === 0 && o.AdditionalServices) {
        const matches = String(o.AdditionalServices).match(/\(\$([0-9.]+)\)/g);
        if (matches) {
          addAmt = matches.reduce((s, m) => s + Number(m.replace(/[^0-9.]/g, '')), 0);
        }
      }
      if (addAmt === 0 && totalAmt > pkgAmt + gstAmt) {
        addAmt = Number((totalAmt - pkgAmt - gstAmt).toFixed(2));
      }
      const discAmt = Number(o.DiscountAmount || 0);
      const origAmt = Number(o.OriginalAmount != null ? o.OriginalAmount : (totalAmt + discAmt));
      const payMode = String(o.PayMode || '').trim().toUpperCase();
      const payStatus = String(o.PaymentStatus || '').trim().toUpperCase();

      if (status === 90 || payStatus === 'CANCELLED') {
        cancelledBills++;
        continue;
      }
      if (payStatus === 'REFUNDED') {
        refundAmount += totalAmt;
        if (payMode.includes('CASH')) cashRefunds += totalAmt;
        continue;
      }

      if (status >= 50) completedServices++;
      else pendingServices++;

      carWashServiceSales += pkgAmt;
      additionalServiceSales += addAmt;
      totalGrossSales += origAmt;
      totalDiscount += discAmt;
      totalGst += gstAmt;
      netSales += totalAmt;

      const isPaid = payStatus === 'PAID' || payStatus === 'SETTLED' || (Number(o.PaidAmount || 0) >= totalAmt && totalAmt > 0);
      if (payMode.includes('CREDIT')) {
        paymentMap.CREDIT.cashIn += totalAmt;
        const unpaidAmt = o.OutstandingAmount != null
          ? Number(o.OutstandingAmount)
          : (isPaid ? 0 : Math.max(0, totalAmt - Number(o.PaidAmount || 0)));
        if (unpaidAmt > 0) {
          outstandingCredit += unpaidAmt;
        }
      } else if (!isPaid && (payStatus === 'UNPAID' || payStatus === 'PENDING')) {
        outstandingCredit += totalAmt;
      } else if (payMode.includes('FOC') || payMode.includes('COMPLIMENTARY')) {
        paymentMap.FOC.cashIn += totalAmt;
      } else if (payMode.includes('SPLIT')) {
        paymentMap.SPLIT.cashIn += totalAmt;
      } else if (payMode.includes('CARD')) {
        paymentMap.CARD.cashIn += totalAmt;
      } else if (payMode.includes('PAYNOW') || payMode.includes('WECHAT') || payMode.includes('ALIPAY') || payMode.includes('QR') || payMode.includes('UPI')) {
        paymentMap.UPI_QR.cashIn += totalAmt;
      } else if (payMode.includes('BANK') || payMode.includes('TRANSFER')) {
        paymentMap.BANK_TRANSFER.cashIn += totalAmt;
      } else if (!payMode || payMode === 'CASH' || payMode.includes('CASH')) {
        paymentMap.CASH.cashIn += totalAmt;
      } else {
        if (!paymentMap[payMode]) {
          paymentMap[payMode] = { label: payMode, cashIn: 0, cashOut: 0 };
        }
        paymentMap[payMode].cashIn += totalAmt;
      }

      const svcName =
        o.JoinedPackageName ||
        o.JoinedCategoryName ||
        o.PackageName ||
        (o.AdditionalServices ? 'A La Carte Services' : 'Car Wash Service');
      const svcEntry = serviceMap.get(svcName) || { name: svcName, qty: 0, amount: 0 };
      svcEntry.qty += 1;
      svcEntry.amount += totalAmt;
      serviceMap.set(svcName, svcEntry);

      const vehName =
        o.JoinedVehicleTypeName ||
        o.VehicleName ||
        o.VehicleTypeName ||
        'Standard Vehicle';
      const vehEntry = vehicleMap.get(vehName) || { name: vehName, qty: 0, amount: 0 };
      vehEntry.qty += 1;
      vehEntry.amount += totalAmt;
      vehicleMap.set(vehName, vehEntry);

      const cName = o.OrderUser || o.OrderSource || 'POS';
      const cEntry = cashierMap.get(cName) || { name: cName, amount: 0 };
      cEntry.amount += totalAmt;
      cashierMap.set(cName, cEntry);
    }

    // Load paid OrderAddonPayment rows once for active orders so we accurately:
    // 1. Include add-on promo discounts in totalDiscount / totalGrossSales
    // 2. Split immediately-paid add-ons on CREDIT orders into their ACTUAL payment mode (e.g. CASH)
    //    instead of overstating Credit Issued!
    const activeOrderIds = orders
      .filter((o) => {
        const status = Number(o.StatusCode || 0);
        const payStatus = String(o.PaymentStatus || '').trim().toUpperCase();
        return status !== 90 && payStatus !== 'CANCELLED' && payStatus !== 'REFUNDED';
      })
      .map((o) => Number(o.OrderId))
      .filter((id) => Number.isFinite(id) && id > 0);

    if (activeOrderIds.length > 0) {
      try {
        const addonPayRes = await pool.request().query(`
          IF OBJECT_ID('dbo.OrderAddonPayment', 'U') IS NOT NULL
            SELECT
              OrderId,
              PayMode,
              ISNULL(TotalAddonAmount, 0) AS TotalAddonAmount,
              CASE WHEN COL_LENGTH('dbo.OrderAddonPayment', 'DiscountAmount') IS NOT NULL
                   THEN ISNULL(DiscountAmount, 0) ELSE 0 END AS DiscountAmount
            FROM dbo.OrderAddonPayment WITH (NOLOCK)
            WHERE PaymentStatus = 'PAID'
              AND OrderId IN (${activeOrderIds.join(',')});
          ELSE
            SELECT 0 AS OrderId, '' AS PayMode, 0 AS TotalAddonAmount, 0 AS DiscountAmount WHERE 1 = 0;
        `);

        const orderById = new Map(orders.map((o) => [Number(o.OrderId), o]));
        let addonDiscTotal = 0;

        for (const ap of (addonPayRes.recordset || [])) {
          addonDiscTotal += Number(ap.DiscountAmount || 0);
          const parentOrder = orderById.get(Number(ap.OrderId));
          if (!parentOrder) continue;
          const parentPayMode = String(parentOrder.PayMode || '').trim().toUpperCase();
          const addonMode = String(ap.PayMode || '').trim().toUpperCase();
          const addonAmt = Number(ap.TotalAddonAmount || 0);

          // If parent order is CREDIT, the loop above put the entire updated TotalAmount into paymentMap.CREDIT.
          // Move any immediately-paid non-credit add-on amount out of CREDIT and into its actual payment mode!
          if (parentPayMode.includes('CREDIT') && addonAmt > 0 && !addonMode.includes('CREDIT')) {
            paymentMap.CREDIT.cashIn = Math.max(0, Number((paymentMap.CREDIT.cashIn - addonAmt).toFixed(2)));
            if (addonMode.includes('CARD')) {
              paymentMap.CARD.cashIn += addonAmt;
            } else if (addonMode.includes('PAYNOW') || addonMode.includes('WECHAT') || addonMode.includes('ALIPAY') || addonMode.includes('QR') || addonMode.includes('UPI')) {
              paymentMap.UPI_QR.cashIn += addonAmt;
            } else if (addonMode.includes('BANK') || addonMode.includes('TRANSFER')) {
              paymentMap.BANK_TRANSFER.cashIn += addonAmt;
            } else if (!addonMode || addonMode === 'CASH' || addonMode.includes('CASH')) {
              paymentMap.CASH.cashIn += addonAmt;
            } else {
              if (!paymentMap[addonMode]) {
                paymentMap[addonMode] = { label: addonMode, cashIn: 0, cashOut: 0 };
              }
              paymentMap[addonMode].cashIn += addonAmt;
            }
          }
        }

        if (addonDiscTotal > 0) {
          totalDiscount += addonDiscTotal;
          totalGrossSales += addonDiscTotal;
        }
      } catch (addonDiscErr) {
        console.warn('[Settlement addon payment/discount query notice]', addonDiscErr.message);
      }
    }

    let otherCashIn = 0;
    let totalCashOut = 0;
    for (const m of cashMovements) {
      const amt = Number(m.Amount || 0);
      if (m.MovementType === 'CASH_IN') otherCashIn += amt;
      else if (m.MovementType === 'CASH_OUT') totalCashOut += amt;
    }

    const openingAmount = (!userId || userId === 'ALL')
      ? Number(dayRow?.OpeningFloat ?? dayRow?.OpeningAmount ?? 0)
      : 0;
    for (const dcp of dealerPayments) {
      const amt = Number(dcp.PaymentAmount || 0);
      if (amt <= 0) continue;
      const modeRaw = String(dcp.PaymentMode || 'CASH').toUpperCase();
      const settledMode = modeRaw.includes('CARD')
        ? 'CARD'
        : modeRaw.includes('PAYNOW') || modeRaw.includes('QR') || modeRaw.includes('NETS')
          ? 'PAYNOW'
          : modeRaw.includes('ONLINE') || modeRaw.includes('BANK') || modeRaw.includes('TRANSFER')
            ? 'ONLINE'
            : 'CASH';
      const key = `CREDIT_SETTLEMENT_${settledMode}`;
      if (!paymentMap[key]) {
        paymentMap[key] = { label: `Credit Settlement - ${settledMode}`, cashIn: 0, cashOut: 0 };
      }
      paymentMap[key].cashIn += amt;
    }

    const cashPaymentsReceived = paymentMap.CASH.cashIn + (paymentMap.CREDIT_SETTLEMENT_CASH?.cashIn || 0) + paymentMap.CREDIT_SETTLEMENT.cashIn;
    const totalCashIn = cashPaymentsReceived + otherCashIn;
    const expectedClosingCash = Number(
      (openingAmount + cashPaymentsReceived + otherCashIn - totalCashOut - cashRefunds).toFixed(2)
    );

    // 5. Fetch active users with roles & per-user sales for the settlement view selector
    const salesByUserRes = await baseOrderReq.query(`
      SELECT
        ${orderUserExpr} AS UserKey,
        SUM(CASE
          WHEN ISNULL(o.StatusCode, 0) <> 90
           AND UPPER(ISNULL(o.PaymentStatus, '')) NOT IN ('CANCELLED', 'REFUNDED')
          THEN ISNULL(o.TotalAmount, 0)
          ELSE 0
        END) AS TotalSales,
        COUNT(CASE
          WHEN ISNULL(o.StatusCode, 0) <> 90
           AND UPPER(ISNULL(o.PaymentStatus, '')) NOT IN ('CANCELLED', 'REFUNDED')
          THEN 1
        END) AS BillCount
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      ${userApplySql}
      WHERE ${baseOrderWhere}
      GROUP BY ${orderUserExpr};
    `).catch((err) => {
      console.error('[salesByUserRes Error]', err.message);
      return { recordset: [] };
    });

    const userSalesMap = new Map();
    for (const row of salesByUserRes.recordset || []) {
      const key = String(row.UserKey || '').trim().toUpperCase();
      if (!key) continue;
      userSalesMap.set(key, {
        rawKey: String(row.UserKey || '').trim(),
        sales: Number(row.TotalSales || 0),
        bills: Number(row.BillCount || 0),
      });
    }

    const usersRes = await pool.request().query(`
      SELECT
        u.UserId,
        u.UserCode,
        u.UserName,
        u.FullName,
        g.UserGroupCode,
        g.UserGroupName
      FROM dbo.UserMaster u WITH (NOLOCK)
      LEFT JOIN dbo.UserGroupMaster g WITH (NOLOCK) ON u.UserGroupid = g.UserGroupId
      WHERE ISNULL(u.IsDisabled, 0) = 0
      ORDER BY u.UserName ASC;
    `).catch(() => ({ recordset: [] }));

    const matchedSalesKeys = new Set();
    const cashiers = (usersRes.recordset || []).map((u) => {
      const userName = String(u.UserName || '').trim();
      const fullName = String(u.FullName || userName).trim();
      const userCode = String(u.UserCode || '').trim();
      const role = String(u.UserGroupName || u.UserGroupCode || 'USER').trim();
      const roleCode = String(u.UserGroupCode || '').trim();

      const uKey = userName.toUpperCase();
      const cKey = userCode.toUpperCase();
      const fKey = fullName.toUpperCase();

      const match =
        (uKey && userSalesMap.get(uKey)) ||
        (cKey && userSalesMap.get(cKey)) ||
        (fKey && userSalesMap.get(fKey)) ||
        null;

      if (match) {
        matchedSalesKeys.add(match.rawKey.toUpperCase());
      }

      return {
        userId: u.UserId,
        userName,
        fullName,
        userCode,
        role,
        roleCode,
        sales: Number((match?.sales || 0).toFixed(2)),
        bills: match?.bills || 0,
      };
    });

    for (const [upperKey, entry] of userSalesMap.entries()) {
      if (!matchedSalesKeys.has(upperKey) && entry.sales > 0) {
        cashiers.push({
          userId: entry.rawKey,
          userName: entry.rawKey,
          fullName: entry.rawKey,
          userCode: '',
          role: 'STAFF',
          roleCode: 'STAFF',
          sales: Number(entry.sales.toFixed(2)),
          bills: entry.bills,
        });
      }
    }

    // Sort users with sales > 0 first, then alphabetically by fullName
    cashiers.sort((a, b) => {
      if (b.sales !== a.sales) return b.sales - a.sales;
      return a.fullName.localeCompare(b.fullName);
    });

    return res.json({
      success: true,
      data: {
        dayId: activeDayId,
        businessDate: effectiveDate,
        dayStatus: dayRow?.DayStatus || 'NOT_STARTED',
        startedDate: dayRow?.StartedDateStr || dayRow?.StartedDate || null,
        startedBy: dayRow?.StartedBy || null,
        closedDate: dayRow?.ClosedDateStr || dayRow?.ClosedDate || dayRow?.EndedDate || null,
        closedBy: dayRow?.ClosedBy || dayRow?.EndedBy || null,
        actualCashCount: dayRow?.ActualCashCount ?? null,
        cashShortageExcess: dayRow?.CashShortageExcess ?? null,
        closingRemarks: dayRow?.ClosingRemarks || null,
        cards: {
          openingAmount,
          cashIn: Number(totalCashIn.toFixed(2)),
          cashOut: Number(totalCashOut.toFixed(2)),
          netSales: Number(netSales.toFixed(2)),
          closingAmount: expectedClosingCash,
        },
        salesSummary: {
          totalVehiclesServiced: completedServices + pendingServices,
          totalCarWashBills: completedServices + pendingServices,
          completedServices,
          pendingServices,
          carWashServiceSales: Number(carWashServiceSales.toFixed(2)),
          additionalServiceSales: Number(additionalServiceSales.toFixed(2)),
          grossSales: Number(totalGrossSales.toFixed(2)),
          totalDiscount: Number(totalDiscount.toFixed(2)),
          gst: Number(totalGst.toFixed(2)),
          cancelledBills,
          refundAmount: Number(refundAmount.toFixed(2)),
          netSales: Number(netSales.toFixed(2)),
          outstandingCredit: Number(outstandingCredit.toFixed(2)),
        },
        paymentSummary: Object.entries(paymentMap)
          .filter(([, val]) => val.cashIn > 0 || val.cashOut > 0)
          .map(([key, val]) => ({
            key,
            label: val.label,
            cashIn: Number(val.cashIn.toFixed(2)),
            cashOut: Number(val.cashOut.toFixed(2)),
          })),
        cashMovements: cashMovements.map((m) => ({
          movementId: m.MovementId,
          movementType: m.MovementType,
          amount: Number(m.Amount),
          category: m.Category,
          reason: m.Reason,
          referenceNo: m.ReferenceNo,
          enteredBy: m.EnteredBy,
          createdDate: m.CreatedDate,
          receiptImage: m.ReceiptImage || null,
        })),
        serviceSummary: Array.from(serviceMap.values()),
        vehicleSummary: Array.from(vehicleMap.values()),
        cashierBreakdown: Array.from(cashierMap.values()).map((c) => ({ name: c.name, amount: Number(c.amount.toFixed(2)) })),
        cashiers,
      },
    });
  } catch (err) {
    console.error('[getSettlementSummary Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to load settlement summary.', error: err.message });
  }
}

async function addCashMovement(req, res) {
  try {
    const pool = await getPool();
    await ensureSettlementTables(pool);

    const { dayId, businessDate, movementType, amount, category, reason, referenceNo, enteredBy, receiptImage } = req.body || {};
    if (!['CASH_IN', 'CASH_OUT'].includes(movementType)) {
      return res.status(400).json({ success: false, message: 'movementType must be CASH_IN or CASH_OUT' });
    }
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) {
      return res.status(400).json({ success: false, message: 'Amount must be greater than 0' });
    }

    if (dayId) {
      const dayCheck = await pool.request()
        .input('dayId', sql.Int, Number(dayId))
        .query(`SELECT DayStatus FROM dbo.CarWashDayMaster WITH (NOLOCK) WHERE DayId = @dayId;`);
      if (dayCheck.recordset[0]?.DayStatus === 'CLOSED') {
        return res.status(400).json({ success: false, message: 'Cannot add cash movement to a closed business day.' });
      }
    }

    const insertRes = await pool.request()
      .input('dayId', sql.Int, dayId ? Number(dayId) : null)
      .input('bDate', sql.Date, businessDate || new Date().toISOString().slice(0, 10))
      .input('mType', sql.VarChar(20), movementType)
      .input('amount', sql.Decimal(12, 2), numAmount)
      .input('category', sql.NVarChar(100), category || 'General')
      .input('reason', sql.NVarChar(500), reason || '')
      .input('refNo', sql.NVarChar(100), referenceNo || `CM-${Date.now().toString().slice(-6)}`)
      .input('enteredBy', sql.NVarChar(100), enteredBy || 'CASHIER')
      .input('receiptImg', sql.NVarChar(sql.MAX), receiptImage || null)
      .query(`
        INSERT INTO dbo.CarWashCashMovement (DayId, BusinessDate, MovementType, Amount, Category, Reason, ReferenceNo, EnteredBy, ReceiptImage)
        OUTPUT INSERTED.*
        VALUES (@dayId, @bDate, @mType, @amount, @category, @reason, @refNo, @enteredBy, @receiptImg);
      `);

    return res.status(201).json({ success: true, data: insertRes.recordset[0] });
  } catch (err) {
    console.error('[addCashMovement Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to record cash movement.', error: err.message });
  }
}

async function getSettlementHistory(req, res) {
  try {
    const pool = await getPool();
    const result = await pool.request().query(`
      SELECT TOP 60 *,
        CONVERT(varchar(10), BusinessDate, 120) AS BusinessDateStr,
        FORMAT(StartedDate, 'dd/MM/yyyy, hh:mm tt') AS StartedDateStr,
        FORMAT(EndedDate, 'dd/MM/yyyy, hh:mm tt') AS ClosedDateStr
      FROM dbo.CarWashDayMaster WITH (NOLOCK)
      ORDER BY DayId DESC;
    `);
    const rows = (result.recordset || []).map((r) => ({
      DayId: r.DayId,
      BusinessDate: r.BusinessDateStr,
      DayStatus: r.DayStatus,
      OpeningFloat: r.OpeningFloat ?? 0,
      StartedDate: r.StartedDateStr || r.StartedDate || null,
      StartedBy: r.StartedBy || null,
      ClosedDate: r.ClosedDateStr || r.ClosedDate || r.EndedDate || null,
      ClosedBy: r.ClosedBy || r.EndedBy || null,
    }));
    return res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[getSettlementHistory Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to load settlement history.', error: err.message });
  }
}

async function confirmDayEnd(req, res) {
  try {
    const pool = await getPool();
    const { dayId, actualCashCount, closingRemarks, closedBy } = req.body || {};

    let targetDayId = dayId ? Number(dayId) : null;
    if (!targetDayId) {
      const openRes = await pool.request().query(`
        SELECT TOP 1 DayId FROM dbo.CarWashDayMaster WITH (NOLOCK) WHERE DayStatus = 'OPEN' ORDER BY DayId DESC;
      `);
      targetDayId = openRes.recordset[0]?.DayId || null;
    }

    if (!targetDayId) {
      return res.status(400).json({ success: false, message: 'No open business day found to close.' });
    }

    const checkRes = await pool.request()
      .input('dayId', sql.Int, targetDayId)
      .query(`SELECT DayStatus FROM dbo.CarWashDayMaster WITH (NOLOCK) WHERE DayId = @dayId;`);
    if (checkRes.recordset[0]?.DayStatus === 'CLOSED') {
      return res.status(400).json({ success: false, message: 'This business day is already closed.' });
    }

    await pool.request()
      .input('dayId', sql.Int, targetDayId)
      .input('closedBy', sql.NVarChar(100), closedBy || 'CASHIER')
      .input('remarks', sql.NVarChar(500), closingRemarks || '')
      .query(`
        UPDATE dbo.CarWashDayMaster
        SET DayStatus = 'CLOSED',
            EndedDate = GETDATE(),
            EndedBy = @closedBy
        WHERE DayId = @dayId;
      `);

    return res.json({
      success: true,
      message: 'Day End completed successfully.',
      data: { dayId: targetDayId, actualCashCount: Number(actualCashCount || 0), closingRemarks: closingRemarks || '' },
    });
  } catch (err) {
    console.error('[confirmDayEnd Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to complete Day End.', error: err.message });
  }
}

async function updateAmounts(req, res) {
  try {
    const pool = await getPool();
    const { dayId, openingAmount, closingAmount } = req.body || {};
    if (!dayId) {
      return res.status(400).json({ success: false, message: 'No active business day found.' });
    }
    if (openingAmount !== undefined && openingAmount !== null) {
      await pool.request()
        .input('dayId', sql.Int, Number(dayId))
        .input('openingFloat', sql.Decimal(12, 2), Number(openingAmount) || 0)
        .query(`UPDATE dbo.CarWashDayMaster SET OpeningFloat = @openingFloat WHERE DayId = @dayId;`);
    }
    return res.json({ success: true, data: { dayId, openingAmount, closingAmount } });
  } catch (err) {
    console.error('[updateAmounts Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to update amounts.', error: err.message });
  }
}

async function printSettlementReport(req, res) {
  try {
    const pool = await getPool();
    const { summary } = req.body || {};
    if (!summary) {
      return res.status(400).json({ success: false, message: 'Settlement summary data is required' });
    }

    const printerRes = await pool.request().query(`
      SELECT TOP 1 PrinterName, PrinterIP, PrinterPort
      FROM dbo.PrinterMaster WITH (NOLOCK)
      WHERE IsActive = 1 AND PrinterIP IS NOT NULL AND LTRIM(RTRIM(PrinterIP)) <> ''
      ORDER BY IsDefault DESC, PrinterId ASC;
    `).catch(() => ({ recordset: [] }));

    const printer = printerRes.recordset[0] || {
      PrinterName: 'Thermal Receipt Printer',
      PrinterIP: '192.168.0.199',
      PrinterPort: 9100,
    };
    const ip = String(printer.PrinterIP || '192.168.0.199').trim();
    const port = Number(printer.PrinterPort || 9100);

    const companyRes = await pool.request().query(`
      SELECT TOP 1 * FROM dbo.CompanySettings WITH (NOLOCK);
    `).catch(async () => {
      return await pool.request().query(`SELECT TOP 1 * FROM dbo.CompanyMaster WITH (NOLOCK);`).catch(() => ({ recordset: [] }));
    });
    const comp = companyRes.recordset[0] || {};
    const companyName = String(comp.CompanyName || 'REDBAY CAR WASH').trim();
    const companyAddr = String(comp.Address || comp.CompanyAddress || '').trim();
    const companyGst = String(comp.GSTNo || comp.GSTRegNo || '').trim();
    const companyPhone = String(comp.Phone || comp.Tel || comp.ContactNo || '').trim();

    const ESC = '\x1B';
    const GS = '\x1D';
    const LF = '\n';
    const W = 48;
    const pad = (l, r) => {
      const right = String(r || '');
      const maxLeft = Math.max(1, W - right.length - 1);
      const left = String(l || '').slice(0, maxLeft);
      const sp = Math.max(1, W - left.length - right.length);
      return left + ' '.repeat(sp) + right;
    };
    const amt = (v) => `$${Number(v || 0).toFixed(2)}`;

    const col4 = (c1, c2, c3, c4) =>
      String(c1).slice(0, 14).padEnd(14) +
      String(c2).slice(0, 11).padStart(11) +
      String(c3).slice(0, 11).padStart(11) +
      String(c4).slice(0, 12).padStart(12);
    const col3 = (c1, c2, c3) =>
      String(c1).slice(0, 16).padEnd(16) +
      String(c2).slice(0, 14).padStart(14) +
      String(c3).slice(0, 18).padStart(18);

    const BIG = GS + '!' + '\x11';
    const NORMAL = GS + '!' + '\x00';
    const CENTER = ESC + 'a' + '\x01';
    const LEFT = ESC + 'a' + '\x00';
    const BOLD_ON = ESC + 'E' + '\x01';
    const BOLD_OFF = ESC + 'E' + '\x00';

    let t = ESC + '@';
    t += CENTER + BIG + companyName + NORMAL + LF;
    if (companyAddr) t += companyAddr + LF;
    if (companyPhone) t += `Tel: ${companyPhone}` + LF;
    t += LEFT + '='.repeat(W) + LF;
    t += CENTER + BIG + 'SETTLEMENT REPORT' + NORMAL + LF;
    t += LEFT + '='.repeat(W) + LF;
    t += `User / Cashier: ${summary.selectedUserLabel || summary.startedBy || 'Whole Settlement (All Users)'}` + LF;
    t += `${summary.dateRangeLabel ? 'Date Range' : 'Business Date'}: ${summary.dateRangeLabel || summary.businessDate || ''}` + LF;
    t += `Generated: ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Singapore', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).replace(/[^\x20-\x7E]/g, ' ').toUpperCase()}` + LF;

    // CASHIER SALES BREAKDOWN
    if ((summary.cashierBreakdown || []).length > 0) {
      t += '='.repeat(W) + LF;
      t += CENTER + BOLD_ON + 'CASHIER SALES BREAKDOWN' + BOLD_OFF + LF + LEFT;
      t += '='.repeat(W) + LF;
      for (const c of summary.cashierBreakdown) {
        t += pad(c.name, Number(c.amount || 0).toFixed(2)) + LF;
      }
    }

    // SALES SUMMARY
    t += '='.repeat(W) + LF;
    t += CENTER + BOLD_ON + 'SALES SUMMARY' + BOLD_OFF + LF + LEFT;
    t += '='.repeat(W) + LF;
    t += pad('Service Sales:', amt(summary.salesSummary?.carWashServiceSales)) + LF;
    t += pad('Add-on Sales:', amt(summary.salesSummary?.additionalServiceSales)) + LF;
    t += pad('Discount:', amt(summary.salesSummary?.totalDiscount)) + LF;
    t += pad('GST Collected:', amt(summary.salesSummary?.gst)) + LF;
    t += '-'.repeat(W) + LF;
    t += BOLD_ON + pad('NET SALES:', amt(summary.cards?.netSales)) + BOLD_OFF + LF;

    // PAYMENT MOVEMENTS & CREDIT ACTIVITY
    t += '='.repeat(W) + LF;
    t += CENTER + BOLD_ON + 'PAYMENT MOVEMENTS' + BOLD_OFF + LF + LEFT;
    t += '='.repeat(W) + LF;
    for (const pm of summary.paymentSummary || []) {
      t += pad(`${pm.label}:`, Number(pm.cashIn || 0).toFixed(2)) + LF;
    }
    const creditIssued = Number((summary.paymentSummary || []).find((p) => p.key === 'CREDIT')?.cashIn || 0);
    const unpaidToday = Number(summary.salesSummary?.outstandingCredit || 0);
    const creditSettlementSum = (summary.paymentSummary || [])
      .filter((p) => String(p.key || '').startsWith('CREDIT_SETTLEMENT'))
      .reduce((s, p) => s + Number(p.cashIn || 0), 0);
    const settledToday = Number(creditSettlementSum.toFixed(2));
    const totalMovements = (summary.paymentSummary || [])
      .filter((p) => p.key !== 'CREDIT')
      .reduce((s, p) => s + Number(p.cashIn || 0), 0);
    t += BOLD_ON + 'CREDIT ACTIVITY' + BOLD_OFF + LF;
    t += pad('  Issued Today:', creditIssued.toFixed(2)) + LF;
    t += pad('  Settled Today:', settledToday.toFixed(2)) + LF;
    t += pad('  Unpaid Today:', unpaidToday.toFixed(2)) + LF;
    t += '-'.repeat(W) + LF;
    t += BOLD_ON + pad('TOTAL MOVEMENTS:', totalMovements.toFixed(2)) + BOLD_OFF + LF;

    // CASH DRAWER SUMMARY
    const expectedCash = Number(summary.cards?.closingAmount || 0);
    const hasManualClosing = summary.manualClosing != null;
    const manualCash = hasManualClosing ? Number(summary.manualClosing) : 0;
    const cashSales = Number((summary.paymentSummary || []).find((p) => p.key === 'CASH')?.cashIn || 0);
    const variance = manualCash - expectedCash;
    t += '='.repeat(W) + LF;
    t += CENTER + BOLD_ON + 'CASH DRAWER SUMMARY' + BOLD_OFF + LF + LEFT;
    t += '='.repeat(W) + LF;
    t += pad('Opening Float:', Number(summary.cards?.openingAmount || 0).toFixed(2)) + LF;
    t += pad('Cash Sales:', cashSales.toFixed(2)) + LF;
    t += pad('Cash In:', Number(summary.cards?.cashIn || 0).toFixed(2)) + LF;
    t += pad('Cash Out:', Number(summary.cards?.cashOut || 0).toFixed(2)) + LF;
    t += '-'.repeat(W) + LF;
    t += CENTER + BIG + `EXPECTED CASH: ${expectedCash.toFixed(2)}` + NORMAL + LEFT + LF;
    t += pad('CLOSING AMOUNT:', manualCash.toFixed(2)) + LF;
    if (hasManualClosing) {
      t += pad(`Variance (${variance >= 0 ? 'Surplus' : 'Shortage'}):`, `${variance >= 0 ? '+' : ''}${variance.toFixed(2)}`) + LF;
    }

    // CLOSING DENOMINATIONS
    const denoms = Array.isArray(summary.denominations) ? summary.denominations.filter((d) => d.qty > 0) : [];
    if (denoms.length > 0) {
      t += '-'.repeat(W) + LF;
      t += BOLD_ON + 'CLOSING DENOMINATIONS' + BOLD_OFF + LF;
      for (const d of denoms) {
        t += pad(`$${Number(d.value).toFixed(2)} x ${d.qty}`, (Number(d.value) * Number(d.qty)).toFixed(2)) + LF;
      }
    }

    // SERVICE & VEHICLE SUMMARY
    if ((summary.serviceSummary || []).length > 0) {
      t += '='.repeat(W) + LF;
      t += CENTER + BOLD_ON + 'SERVICE SUMMARY' + BOLD_OFF + LF + LEFT;
      t += '='.repeat(W) + LF;
      for (const s of summary.serviceSummary) {
        t += pad(`${s.name} (x${s.qty})`.slice(0, 34), amt(s.amount)) + LF;
      }
    }
    if ((summary.vehicleSummary || []).length > 0) {
      t += '='.repeat(W) + LF;
      t += CENTER + BOLD_ON + 'VEHICLE SUMMARY' + BOLD_OFF + LF + LEFT;
      t += '='.repeat(W) + LF;
      for (const v of summary.vehicleSummary) {
        t += pad(`${v.name} (x${v.qty})`.slice(0, 34), amt(v.amount)) + LF;
      }
    }
    t += '='.repeat(W) + LF;
    t += CENTER + 'CAR WASH-POS BY UNIPROSG' + LF + LEFT;
    t += '='.repeat(W) + LF;
    t += LF + LF + LF + GS + 'V' + '\x41' + '\x03';

    await new Promise((resolve, reject) => {
      const client = new net.Socket();
      client.setTimeout(5000);
      client.connect(port, ip, () => {
        client.write(Buffer.from(t, 'utf8'), () => {
          client.end();
          resolve();
        });
      });
      client.on('error', reject);
      client.on('timeout', () => {
        client.destroy();
        reject(new Error(`Printer timeout (${ip}:${port})`));
      });
    });

    return res.json({ success: true, message: `Settlement report printed to ${printer.PrinterName} (${ip}:${port})` });
  } catch (err) {
    console.error('[printSettlementReport Error]', err);
    return res.status(500).json({ success: false, message: err.message || 'Failed to print settlement report' });
  }
}

async function getDenominations(req, res) {
  try {
    const pool = await getPool();
    await ensureSettlementTables(pool);
    const { type = 'OPEN', date, dayId } = req.query;
    const reqDb = pool.request().input('dtype', sql.VarChar(10), String(type).toUpperCase());
    let where = 'DenomType = @dtype';
    if (dayId) {
      reqDb.input('dayId', sql.Int, Number(dayId));
      where += ' AND DayId = @dayId';
    } else if (date) {
      reqDb.input('bDate', sql.Date, date);
      where += ' AND BusinessDate = @bDate';
    }
    const result = await reqDb.query(`
      SELECT CurrencyValue, NoteCount, TotalAmount
      FROM dbo.CarWashCashDenomination WITH (NOLOCK)
      WHERE ${where}
      ORDER BY CurrencyValue DESC;
    `);
    return res.json({ success: true, data: result.recordset || [] });
  } catch (err) {
    console.error('[getDenominations Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to load denominations', error: err.message });
  }
}

async function saveDenominations(req, res) {
  try {
    const pool = await getPool();
    await ensureSettlementTables(pool);
    const { dayId, businessDate, type = 'OPEN', denominations = [] } = req.body || {};
    const dtype = String(type).toUpperCase() === 'CLOSE' ? 'CLOSE' : 'OPEN';
    const bDate = businessDate || new Date().toISOString().slice(0, 10);

    const delReq = pool.request().input('dtype', sql.VarChar(10), dtype).input('bDate', sql.Date, bDate);
    if (dayId) {
      delReq.input('dayId', sql.Int, Number(dayId));
      await delReq.query(`DELETE FROM dbo.CarWashCashDenomination WHERE DenomType = @dtype AND DayId = @dayId;`);
    } else {
      await delReq.query(`DELETE FROM dbo.CarWashCashDenomination WHERE DenomType = @dtype AND BusinessDate = @bDate;`);
    }

    let grandTotal = 0;
    for (const d of denominations) {
      const val = Number(d.value || 0);
      const qty = parseInt(d.qty || 0, 10) || 0;
      const lineTotal = Number((val * qty).toFixed(2));
      grandTotal += lineTotal;
      if (qty > 0) {
        await pool.request()
          .input('dayId', sql.Int, dayId ? Number(dayId) : null)
          .input('bDate', sql.Date, bDate)
          .input('dtype', sql.VarChar(10), dtype)
          .input('val', sql.Decimal(10, 2), val)
          .input('qty', sql.Int, qty)
          .input('tot', sql.Decimal(12, 2), lineTotal)
          .query(`
            INSERT INTO dbo.CarWashCashDenomination (DayId, BusinessDate, DenomType, CurrencyValue, NoteCount, TotalAmount)
            VALUES (@dayId, @bDate, @dtype, @val, @qty, @tot);
          `);
      }
    }

    if (dayId) {
      if (dtype === 'OPEN') {
        await pool.request()
          .input('dayId', sql.Int, Number(dayId))
          .input('amt', sql.Decimal(12, 2), Number(grandTotal.toFixed(2)))
          .query(`UPDATE dbo.CarWashDayMaster SET OpeningFloat = @amt WHERE DayId = @dayId;`);
      } else {
        await pool.request()
          .input('dayId', sql.Int, Number(dayId))
          .input('amt', sql.Decimal(12, 2), Number(grandTotal.toFixed(2)))
          .query(`UPDATE dbo.CarWashDayMaster SET ActualCashCount = @amt WHERE DayId = @dayId;`);
      }
    }

    return res.json({ success: true, totalAmount: Number(grandTotal.toFixed(2)) });
  } catch (err) {
    console.error('[saveDenominations Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to save denominations', error: err.message });
  }
}

async function deleteCashMovement(req, res) {
  try {
    const pool = await getPool();
    const { id } = req.params;
    await pool.request().input('id', sql.Int, Number(id)).query(`DELETE FROM dbo.CarWashCashMovement WHERE MovementId = @id;`);
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

module.exports = {
  getSettlementSummary,
  addCashMovement,
  deleteCashMovement,
  getSettlementHistory,
  confirmDayEnd,
  updateAmounts,
  printSettlementReport,
  getDenominations,
  saveDenominations,
};
