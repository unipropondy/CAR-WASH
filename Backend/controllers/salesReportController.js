const { getPool, sql } = require('../config/db');

/**
 * Normalizes customer name so that 'Walk-in Customer' or empty/whitespace values
 * are consistently returned as 'Walk-in'.
 */
function cleanCustomerName(val) {
  if (!val || typeof val !== 'string') return 'Walk-in';
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  if (
    !trimmed ||
    lower === 'walk-in customer' ||
    lower === 'walk in customer' ||
    lower === 'walk-in' ||
    lower === 'walk in' ||
    lower === 'walkin'
  ) {
    return 'Walk-in';
  }
  return trimmed;
}

/**
 * Helper to get the active or most recent Business Date from dbo.CarWashDayMaster
 */
async function getEffectiveBusinessDate(pool) {
  try {
    const res = await pool.request().query(`
      SELECT TOP 1 BusinessDate, DayStatus
      FROM dbo.CarWashDayMaster
      ORDER BY CASE WHEN DayStatus = 'OPEN' THEN 0 ELSE 1 END, DayId DESC;
    `);
    if (res.recordset.length && res.recordset[0].BusinessDate) {
      const bd = res.recordset[0].BusinessDate;
      if (bd instanceof Date) {
        const y = bd.getFullYear();
        const m = String(bd.getMonth() + 1).padStart(2, '0');
        const d = String(bd.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
      return String(bd).split('T')[0];
    }
  } catch (err) {
    console.warn('[getEffectiveBusinessDate Warning]', err.message);
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Helper to compute date range from presets or explicit dates.
 * Always resolves relative to the active Business Date (from Day Start / Day End)
 * rather than system/calendar date.
 */
async function resolveDateRange(query, pool) {
  const { period, startDate, endDate } = query || {};
  const activeBusinessDate = await getEffectiveBusinessDate(pool);
  
  if (startDate && endDate) {
    return {
      start: startDate,
      end: endDate,
      activeBusinessDate,
    };
  }

  if (startDate && !endDate) {
    return {
      start: startDate,
      end: startDate,
      activeBusinessDate,
    };
  }

  const parts = activeBusinessDate.split('-').map(Number);
  const baseDate = new Date(parts[0], parts[1] - 1, parts[2]);

  const formatDate = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  if (period === 'today') {
    return { start: activeBusinessDate, end: activeBusinessDate, activeBusinessDate };
  }

  if (period === 'yesterday') {
    const yest = new Date(baseDate);
    yest.setDate(yest.getDate() - 1);
    const dt = formatDate(yest);
    return { start: dt, end: dt, activeBusinessDate };
  }

  if (period === 'thisWeek') {
    const past7 = new Date(baseDate);
    past7.setDate(past7.getDate() - 7);
    return { start: formatDate(past7), end: activeBusinessDate, activeBusinessDate };
  }

  if (period === 'thisMonth') {
    const firstDay = new Date(baseDate.getFullYear(), baseDate.getMonth(), 1);
    return { start: formatDate(firstDay), end: activeBusinessDate, activeBusinessDate };
  }

  if (period === 'thisYear') {
    const firstDay = new Date(baseDate.getFullYear(), 0, 1);
    return { start: formatDate(firstDay), end: activeBusinessDate, activeBusinessDate };
  }

  // Default: past 30 days up to activeBusinessDate
  const past30 = new Date(baseDate);
  past30.setDate(past30.getDate() - 30);
  return { start: formatDate(past30), end: activeBusinessDate, activeBusinessDate };
}

/**
 * 1. GET /api/carwash/reports/summary
 * KPI Summary metrics (Washes, Revenue, Customers, Vehicles, AOV, Avg Duration)
 */
async function getSalesSummary(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);
    const bayId = req.query.bayId ? parseInt(req.query.bayId, 10) : null;
    const orderSource = req.query.orderSource || null;

    const request = pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .input('BayId', sql.Int, bayId)
      .input('OrderSource', sql.NVarChar(20), orderSource);

    const result = await request.execute('dbo.sp_CarWash_SalesSummary');
    const row = result.recordset[0] || {};
    const totalWashesVal = Number(row.TotalWashes || (Number(row.TotalCompletedWashes || 0) + Number(row.TotalClosedWashes || 0)) || 0);

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      data: {
        totalWashes: totalWashesVal,
        totalCompletedWashes: totalWashesVal,
        totalClosedWashes: Number(row.TotalClosedWashes || 0),
        totalActiveWashes: Number(row.TotalActiveWashes || 0),
        totalCancelledWashes: Number(row.TotalCancelledWashes || 0),
        totalBookings: Number(row.TotalBookings || 0),
        totalGrossSales: Number(row.TotalGrossSales || row.TotalRevenue || 0),
        totalDiscount: Number(row.TotalDiscount || 0),
        totalRevenue: Number(row.TotalRevenue || 0),
        totalNetRevenue: Number(row.TotalNetRevenue || 0),
        totalCollected: Number(row.TotalCollected || row.TotalRevenue || 0),
        totalGSTAmount: Number(row.TotalGSTAmount || 0),
        totalUniqueCustomers: Number(row.TotalUniqueCustomers || 0),
        totalUniqueVehicles: Number(row.TotalUniqueVehicles || 0),
        averageOrderValue: Number(row.AverageOrderValue || 0),
        avgWashDurationMinutes: Number(row.AvgWashDurationMinutes || 0),
      },
    });
  } catch (err) {
    console.error('[SalesReport getSalesSummary Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch sales summary', error: err.message });
  }
}

/**
 * Helper to fetch service distribution combined with A La Carte & Add-on packages
 */
async function fetchServiceAndAddonDistribution(pool, start, end) {
  let basePackages = [];
  try {
    const result = await pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .execute('dbo.sp_CarWash_ServiceWiseSales');

    basePackages = (result.recordset || []).map((r) => ({
      serviceCategoryId: r.ServiceCategoryId,
      serviceCategoryName: r.ServiceCategoryName || 'Car Wash',
      packageId: r.PackageId,
      packageName: r.PackageName,
      totalWashes: Number(r.TotalWashes || 0),
      netSales: Number(r.NetSales || 0),
      gstSales: Number(r.GSTSales || 0),
      grossRevenue: Number(r.GrossRevenue || 0),
      isAddon: false,
    }));
  } catch (err) {
    console.warn('[ServiceWiseSales SP Warning]', err.message);
  }

  // Query all orders with AdditionalServices in the period
  let addonRows = [];
  try {
    const addonRes = await pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .query(`
        SELECT 
          o.OrderId,
          o.AdditionalServices
        FROM dbo.CarWashOrder o
        LEFT JOIN dbo.CarWashDayMaster dm ON o.DayId = dm.DayId
        WHERE (o.PaymentStatus = 'PAID' OR o.StatusCode IN (30, 40, 50, 60, 70) OR o.TotalAmount > 0)
          AND o.StatusCode != 80
          AND o.AdditionalServices IS NOT NULL 
          AND RTRIM(o.AdditionalServices) != ''
          AND (@StartDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) >= @StartDate)
          AND (@EndDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) <= @EndDate)
      `);
    addonRows = addonRes.recordset || [];
  } catch (err) {
    console.warn('[Addon Aggregation Warning]', err.message);
  }

  const addonMap = {};
  for (const row of addonRows) {
    const raw = String(row.AdditionalServices || '').trim();
    if (!raw) continue;
    const parts = raw.split(/,\s*/).filter(Boolean);
    for (const p of parts) {
      const m = p.match(/^(.*?)\s*\(\$([0-9.]+)\)$/);
      const name = m ? m[1].trim() : p.trim();
      const price = m ? parseFloat(m[2]) : 0;
      if (!addonMap[name]) {
        addonMap[name] = { count: 0, revenue: 0 };
      }
      addonMap[name].count += 1;
      addonMap[name].revenue += price;
    }
  }

  const addonList = Object.entries(addonMap).map(([name, stat], idx) => ({
    serviceCategoryId: 4,
    serviceCategoryName: 'A La Carte / Add-on',
    packageId: 9000 + idx + 1,
    packageName: name,
    totalWashes: stat.count,
    netSales: Number(stat.revenue.toFixed(2)),
    gstSales: 0,
    grossRevenue: Number(stat.revenue.toFixed(2)),
    isAddon: true,
  }));

  addonList.sort((a, b) => b.grossRevenue - a.grossRevenue);

  // If there's an A La Carte Services wrapper package (PackageId 12), remove it because individual items are explicitly listed
  const adjustedBase = basePackages.filter(p => p.packageId !== 12 && p.packageName !== 'A La Carte Services');

  const combined = [...adjustedBase, ...addonList];
  const totalVolume = combined.reduce((sum, item) => sum + (item.totalWashes || 0), 0) || 1;
  const totalRev = combined.reduce((sum, item) => sum + (item.grossRevenue || 0), 0) || 1;

  const serviceDistribution = combined.map(item => ({
    ...item,
    washSharePercentage: Number(((item.totalWashes / totalVolume) * 100).toFixed(2)),
    revenueSharePercentage: Number(((item.grossRevenue / totalRev) * 100).toFixed(2)),
  }));

  serviceDistribution.sort((a, b) => b.grossRevenue - a.grossRevenue);

  const addonDistribution = addonList.map(item => ({
    ...item,
    washSharePercentage: Number(((item.totalWashes / totalVolume) * 100).toFixed(2)),
    revenueSharePercentage: Number(((item.grossRevenue / totalRev) * 100).toFixed(2)),
  }));

  return { serviceDistribution, addonDistribution };
}

/**
 * 2. GET /api/carwash/reports/service-wise
 * Service distribution & package sales share (including A La Carte & Add-on packages)
 */
async function getServiceWiseSales(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);

    const { serviceDistribution, addonDistribution } = await fetchServiceAndAddonDistribution(pool, start, end);

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      count: serviceDistribution.length,
      data: serviceDistribution,
      addonDistribution,
    });
  } catch (err) {
    console.error('[SalesReport getServiceWiseSales Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch service-wise sales', error: err.message });
  }
}

/**
 * 3. GET /api/carwash/reports/bay-utilization
 * Bay utilization %, active minutes, and revenue generated
 */
async function getBayUtilization(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);

    const result = await pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .execute('dbo.sp_CarWash_BayUtilization');

    const data = result.recordset.map((r) => ({
      bayNumber: Number(r.BayNumber),
      bayName: r.BayName || `Bay ${r.BayNumber}`,
      bayType: r.BayType || 'STANDARD',
      currentStatus: r.CurrentStatus || 'AVAILABLE',
      totalWashesHandled: Number(r.TotalWashesHandled || 0),
      totalRevenueGenerated: Number(r.TotalRevenueGenerated || 0),
      totalActiveMinutes: Number(r.TotalActiveMinutes || 0),
      avgServiceMinutesPerCar: Number(r.AvgServiceMinutesPerCar || 0),
      utilizationPercentage: Number(r.UtilizationPercentage || 0),
    }));

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[SalesReport getBayUtilization Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch bay utilization', error: err.message });
  }
}

/**
 * 4. GET /api/carwash/reports/payment-mix
 * Payment channel distribution (Cash, Credit, Member, etc.)
 */
async function getPaymentChannelMix(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);

    const result = await pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .execute('dbo.sp_CarWash_PaymentChannelMix');

    const data = result.recordset.map((r) => ({
      paymentChannel: (r.PaymentChannel || '').trim(),
      paymentChannelName: (r.PaymentChannelName || '').trim(),
      transactionCount: Number(r.TransactionCount || 0),
      netSales: Number(r.NetSales || 0),
      gstAmount: Number(r.GSTAmount || 0),
      totalAmount: Number(r.TotalAmount || 0),
      volumePercentage: Number(r.VolumePercentage || 0),
      revenuePercentage: Number(r.RevenuePercentage || 0),
    }));

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[SalesReport getPaymentChannelMix Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch payment channel mix', error: err.message });
  }
}

/**
 * 5. GET /api/carwash/reports/wash-trend
 * Date-wise volume and revenue trend
 */
async function getDateWiseWashTrend(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);

    const result = await pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .execute('dbo.sp_CarWash_DateWiseWashTrend');

    const data = result.recordset.map((r) => ({
      orderDate: r.OrderDate instanceof Date ? r.OrderDate.toISOString().split('T')[0] : r.OrderDate,
      dayName: r.DayName,
      completedWashes: Number(r.CompletedWashes || 0),
      cancelledOrders: Number(r.CancelledOrders || 0),
      totalOrders: Number(r.TotalOrders || 0),
      dailyRevenue: Number(r.DailyRevenue || 0),
      dailyGST: Number(r.DailyGST || 0),
    }));

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[SalesReport getDateWiseWashTrend Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch wash trend', error: err.message });
  }
}

/**
 * 6. GET /api/carwash/reports/recent-washes
 * Recent wash orders with package details, addons and pricing breakdown
 */
async function getRecentWashes(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);
    const topCount = req.query.limit ? parseInt(req.query.limit, 10) : 100;

    let records = [];
    try {
      const result = await pool.request()
        .input('TopCount', sql.Int, topCount)
        .input('StartDate', sql.Date, start)
        .input('EndDate', sql.Date, end)
        .execute('dbo.sp_CarWash_RecentWashes');
      records = result.recordset || [];
    } catch (spErr) {
      console.warn('[sp_CarWash_RecentWashes Warning]', spErr.message);
    }

    if (!records.length || records[0].AdditionalServices === undefined) {
      try {
        const fullWashesRes = await pool.request()
          .input('StartDate', sql.Date, start)
          .input('EndDate', sql.Date, end)
          .input('TopCount', sql.Int, topCount)
          .query(`
            SELECT TOP (@TopCount)
                o.OrderId,
                o.OrderNo,
                o.CustomerName,
                o.VehicleNumber,
                vt.VehicleTypeName,
                p.PackageName,
                c.CategoryName AS ServiceCategoryName,
                o.BayId,
                b.BayName,
                o.PackagePrice,
                o.GSTPercent,
                o.GSTAmount,
                o.TotalAmount,
                COALESCE(o.OriginalAmount, o.TotalAmount) AS OriginalAmount,
                ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
                o.AppliedPromoCode,
                o.DiscountType,
                o.DiscountValue,
                o.AdditionalServices,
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
                o.StartedDate,
                o.CompletedDate,
                DATEDIFF(MINUTE, o.StartedDate, o.CompletedDate) AS DurationMinutes,
                o.CreatedDate
            FROM dbo.CarWashOrder o
            LEFT JOIN dbo.CarWashDayMaster dm ON o.DayId = dm.DayId
            LEFT JOIN dbo.VehicleTypeMaster vt ON o.VehicleTypeId = vt.VehicleTypeId
            LEFT JOIN dbo.ServicePackageMaster p ON o.PackageId = p.PackageId
            LEFT JOIN dbo.ServiceCategoryMaster c ON o.ServiceCategoryId = c.ServiceCategoryId
            LEFT JOIN dbo.BayMaster b ON o.BayId = b.BayNumber
            WHERE (@StartDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) >= @StartDate)
              AND (@EndDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) <= @EndDate)
            ORDER BY o.OrderId DESC;
          `);
        if (fullWashesRes.recordset && fullWashesRes.recordset.length > 0) {
          records = fullWashesRes.recordset;
        }
      } catch (fallbackErr) {
        console.warn('[Recent Washes Direct Query Fallback Warning]', fallbackErr.message);
      }
    }

    const data = records.map((r) => ({
      orderId: r.OrderId,
      orderNo: r.OrderNo,
      customerName: cleanCustomerName(r.CustomerName),
      vehicleNumber: r.VehicleNumber,
      vehicleTypeName: r.VehicleTypeName || 'Standard Vehicle',
      packageName: r.PackageName || 'Wash Package',
      serviceCategoryName: r.ServiceCategoryName || 'Car Wash',
      bayId: r.BayId,
      bayName: r.BayName || (r.BayId ? `Bay ${r.BayId}` : 'Unassigned'),
      packagePrice: r.PackagePrice != null ? Number(r.PackagePrice) : null,
      gstPercent: r.GSTPercent != null ? Number(r.GSTPercent) : 0,
      gstAmount: r.GSTAmount != null ? Number(r.GSTAmount) : 0,
      totalAmount: Number(r.TotalAmount || 0),
      additionalServices: r.AdditionalServices || null,
      statusCode: r.StatusCode,
      statusName: r.StatusName,
      startedDate: r.StartedDate,
      completedDate: r.CompletedDate,
      durationMinutes: r.DurationMinutes,
      createdDate: r.CreatedDate,
    }));

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[SalesReport getRecentWashes Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch recent washes', error: err.message });
  }
}

/**
 * 7. GET /api/carwash/reports/recent-transactions
 * Recent financial transactions
 */
async function getRecentTransactions(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);
    const topCount = req.query.limit ? parseInt(req.query.limit, 10) : 100;

    let records = [];
    try {
      const result = await pool.request()
        .input('TopCount', sql.Int, topCount)
        .input('StartDate', sql.Date, start)
        .input('EndDate', sql.Date, end)
        .execute('dbo.sp_CarWash_RecentTransactions');
      records = result.recordset || [];
    } catch (spErr) {
      console.warn('[sp_CarWash_RecentTransactions Warning]', spErr.message);
    }

    if (!records.length || records[0].AdditionalServices === undefined) {
      try {
        const fullTxRes = await pool.request()
          .input('StartDate', sql.Date, start)
          .input('EndDate', sql.Date, end)
          .input('TopCount', sql.Int, topCount)
          .query(`
            SELECT TOP (@TopCount)
                o.OrderId,
                o.OrderNo,
                o.CustomerName,
                o.VehicleNumber,
                p.PackageName,
                o.AdditionalServices,
                ISNULL(RTRIM(o.PayMode), 'CARD') AS PayMode,
                ISNULL(pm.Description, RTRIM(o.PayMode)) AS PayModeDescription,
                ISNULL(o.PackagePrice, o.TotalAmount) AS NetAmount,
                ISNULL(o.GSTAmount, 0) AS GSTAmount,
                ISNULL(o.TotalAmount, 0) AS TotalAmount,
                ISNULL(o.PaymentStatus, 'PAID') AS PaymentStatus,
                o.PaymentReference,
                ISNULL(o.OrderSource, 'KIOSK') AS OrderSource,
                ISNULL(o.PaidDate, o.CreatedDate) AS PaidDate,
                o.CreatedDate,
                COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) AS BusinessDate
            FROM dbo.CarWashOrder o
            LEFT JOIN dbo.CarWashDayMaster dm ON o.DayId = dm.DayId
            LEFT JOIN dbo.ServicePackageMaster p ON o.PackageId = p.PackageId
            LEFT JOIN dbo.Paymode pm ON RTRIM(o.PayMode) = RTRIM(pm.PayMode)
            WHERE (o.PaymentStatus = 'PAID' OR o.StatusCode IN (30, 40, 50, 60, 70) OR o.TotalAmount > 0)
              AND o.StatusCode != 80
              AND (@StartDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) >= @StartDate)
              AND (@EndDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) <= @EndDate)
            ORDER BY o.OrderId DESC;
          `);
        if (fullTxRes.recordset && fullTxRes.recordset.length > 0) {
          records = fullTxRes.recordset;
        }
      } catch (txErr) {
        console.warn('[Transactions Fallback Warning]', txErr.message);
      }
    }

    const data = records.map((r) => ({
      orderId: r.OrderId,
      orderNo: r.OrderNo,
      customerName: cleanCustomerName(r.CustomerName),
      vehicleNumber: r.VehicleNumber,
      packageName: r.PackageName,
      additionalServices: r.AdditionalServices || null,
      payMode: (r.PayMode || '').trim(),
      payModeDescription: (r.PayModeDescription || r.PayMode || '').trim(),
      originalAmount: Number(r.OriginalAmount != null ? r.OriginalAmount : r.TotalAmount || 0),
      appliedPromoCode: r.AppliedPromoCode || null,
      discountType: r.DiscountType || null,
      discountValue: r.DiscountValue != null ? Number(r.DiscountValue) : null,
      discountAmount: Number(r.DiscountAmount || 0),
      netAmount: Number(r.NetAmount || 0),
      gstAmount: Number(r.GSTAmount || 0),
      totalAmount: Number(r.TotalAmount || 0),
      paidAmount: Number(r.PaidAmount != null ? r.PaidAmount : r.TotalAmount || 0),
      paymentStatus: r.PaymentStatus,
      paymentReference: r.PaymentReference,
      orderSource: r.OrderSource || 'KIOSK',
      paidDate: r.PaidDate,
      createdDate: r.CreatedDate,
    }));

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      count: data.length,
      data,
    });
  } catch (err) {
    console.error('[SalesReport getRecentTransactions Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch recent transactions', error: err.message });
  }
}

/**
 * Reusable SQL snippets to attribute each CarWashOrder to the staff user who handled it
 * via dbo.CarWashOrderStatusHistory.ChangedBy (since CarWashOrder has no CreatedBy column).
 */
const ORDER_USER_APPLY_SQL = `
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
const ORDER_USER_EXPR = `COALESCE(NULLIF(hUser.ChangedBy, ''), NULLIF(LTRIM(RTRIM(o.OrderSource)), ''), 'POS')`;

async function fetchSalesReportCashiers(pool, start, end) {
  const salesByUserRes = await pool.request()
    .input('StartDate', sql.Date, start)
    .input('EndDate', sql.Date, end)
    .query(`
      SELECT
        ${ORDER_USER_EXPR} AS UserKey,
        SUM(CASE
          WHEN ISNULL(o.StatusCode, 0) NOT IN (80, 90)
           AND UPPER(ISNULL(o.PaymentStatus, '')) NOT IN ('CANCELLED', 'REFUNDED')
          THEN ISNULL(o.TotalAmount, 0)
          ELSE 0
        END) AS TotalSales,
        COUNT(CASE
          WHEN ISNULL(o.StatusCode, 0) NOT IN (80, 90)
           AND UPPER(ISNULL(o.PaymentStatus, '')) NOT IN ('CANCELLED', 'REFUNDED')
          THEN 1
        END) AS BillCount
      FROM dbo.CarWashOrder o WITH (NOLOCK)
      ${ORDER_USER_APPLY_SQL}
      LEFT JOIN dbo.CarWashDayMaster dm WITH (NOLOCK) ON o.DayId = dm.DayId
      WHERE COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) BETWEEN @StartDate AND @EndDate
      GROUP BY ${ORDER_USER_EXPR};
    `).catch((err) => {
      console.warn('[fetchSalesReportCashiers sales Warning]', err.message);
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

  const matchedKeys = new Set();
  const cashiers = (usersRes.recordset || []).map((u) => {
    const userName = String(u.UserName || '').trim();
    const fullName = String(u.FullName || userName).trim();
    const userCode = String(u.UserCode || '').trim();
    const role = String(u.UserGroupName || u.UserGroupCode || 'USER').trim();
    const roleCode = String(u.UserGroupCode || '').trim();
    const match =
      (userName && userSalesMap.get(userName.toUpperCase())) ||
      (userCode && userSalesMap.get(userCode.toUpperCase())) ||
      (fullName && userSalesMap.get(fullName.toUpperCase())) ||
      null;
    if (match) matchedKeys.add(match.rawKey.toUpperCase());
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
    if (!matchedKeys.has(upperKey) && entry.sales > 0) {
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

  cashiers.sort((a, b) => {
    if (b.sales !== a.sales) return b.sales - a.sales;
    return a.fullName.localeCompare(b.fullName);
  });

  return cashiers;
}

/**
 * 8. GET /api/carwash/reports/dashboard
 * Aggregates all dashboard sections into a single comprehensive payload
 */
async function getFullDashboard(req, res) {
  try {
    const pool = await getPool();
    const { start, end, activeBusinessDate } = await resolveDateRange(req.query, pool);
    const rawUserId = req.query.userId ? String(req.query.userId).trim() : '';
    const filterByUser = Boolean(rawUserId && rawUserId.toUpperCase() !== 'ALL');

    // Always return active users with sales/bill counts for the selector modal
    const cashiers = await fetchSalesReportCashiers(pool, start, end);

    // Per-user filtered dashboard computation (used when a specific user is selected)
    if (filterByUser) {
      const ordersRes = await pool.request()
        .input('StartDate', sql.Date, start)
        .input('EndDate', sql.Date, end)
        .input('UserId', sql.NVarChar(100), rawUserId)
        .query(`
          SELECT
            o.*,
            ${ORDER_USER_EXPR} AS OrderUser,
            COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) AS EffectiveDate,
            vt.VehicleTypeName,
            p.PackageName,
            c.CategoryName AS ServiceCategoryName,
            b.BayName,
            ISNULL(pm.Description, RTRIM(o.PayMode)) AS PayModeDescription
          FROM dbo.CarWashOrder o WITH (NOLOCK)
          ${ORDER_USER_APPLY_SQL}
          LEFT JOIN dbo.CarWashDayMaster dm WITH (NOLOCK) ON o.DayId = dm.DayId
          LEFT JOIN dbo.VehicleTypeMaster vt WITH (NOLOCK) ON o.VehicleTypeId = vt.VehicleTypeId
          LEFT JOIN dbo.ServicePackageMaster p WITH (NOLOCK) ON o.PackageId = p.PackageId
          LEFT JOIN dbo.ServiceCategoryMaster c WITH (NOLOCK) ON o.ServiceCategoryId = c.ServiceCategoryId
          LEFT JOIN dbo.BayMaster b WITH (NOLOCK) ON o.BayId = b.BayNumber
          LEFT JOIN dbo.Paymode pm WITH (NOLOCK) ON RTRIM(o.PayMode) = RTRIM(pm.PayMode)
          WHERE COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) BETWEEN @StartDate AND @EndDate
            AND UPPER(LTRIM(RTRIM(${ORDER_USER_EXPR}))) = UPPER(LTRIM(RTRIM(@UserId)))
          ORDER BY o.OrderId DESC;
        `);

      const userOrders = ordersRes.recordset || [];
      let totalCompletedWashes = 0;
      let totalClosedWashes = 0;
      let totalActiveWashes = 0;
      let totalCancelledWashes = 0;
      let totalRevenue = 0;
      let totalGSTAmount = 0;
      let paidSales = 0;
      let dealerCreditOutstanding = 0;
      let pendingPayments = 0;
      let durationSum = 0;
      let durationCnt = 0;
      const custSet = new Set();
      const vehSet = new Set();
      const pkgMap = new Map();
      const addonMap = new Map();
      const bayMap = new Map();
      const payMap = new Map();
      const trendMap = new Map();

      for (const o of userOrders) {
        const sc = Number(o.StatusCode || 0);
        const ps = String(o.PaymentStatus || '').trim().toUpperCase();
        const isCancelled = sc === 80 || sc === 90 || ps === 'CANCELLED';
        const tot = Number(o.TotalAmount || 0);
        const gst = Number(o.GSTAmount || 0);
        const net = Number((tot - gst).toFixed(2));
        const dStr = o.EffectiveDate instanceof Date ? o.EffectiveDate.toISOString().split('T')[0] : String(o.EffectiveDate || start).split('T')[0];

        const tEntry = trendMap.get(dStr) || { orderDate: dStr, dayName: dStr, completedWashes: 0, cancelledOrders: 0, totalOrders: 0, dailyRevenue: 0, dailyGST: 0 };
        tEntry.totalOrders += 1;

        if (isCancelled) {
          totalCancelledWashes += 1;
          tEntry.cancelledOrders += 1;
          trendMap.set(dStr, tEntry);
          continue;
        }

        if (sc === 70) totalClosedWashes += 1;
        if (sc >= 60) totalCompletedWashes += 1;
        if (sc >= 30 && sc < 60) totalActiveWashes += 1;

        totalRevenue += tot;
        totalGSTAmount += gst;
        tEntry.completedWashes += 1;
        tEntry.dailyRevenue += tot;
        tEntry.dailyGST += gst;
        trendMap.set(dStr, tEntry);

        if (ps === 'PAID') {
          paidSales += tot;
        } else {
          const paid = Number(o.PaidAmount || 0);
          paidSales += paid;
          const unpaid = Math.max(0, tot - paid);
          if (String(o.PayMode || '').toUpperCase().includes('CREDIT') || o.DealerId != null) {
            dealerCreditOutstanding += unpaid;
          } else {
            pendingPayments += unpaid;
          }
        }

        const cName = cleanCustomerName(o.CustomerName);
        custSet.add(cName.toUpperCase());
        if (o.VehicleNumber) vehSet.add(String(o.VehicleNumber).trim().toUpperCase());

        if (o.StartedDate && o.CompletedDate) {
          const mins = (new Date(o.CompletedDate).getTime() - new Date(o.StartedDate).getTime()) / 60000;
          if (mins >= 0 && mins < 1440) {
            durationSum += mins;
            durationCnt += 1;
          }
        }

        // Package breakdown
        const pkgName = o.PackageName || 'A La Carte Services';
        const pkgKey = `${o.PackageId || 0}-${pkgName}`;
        const pEntry = pkgMap.get(pkgKey) || {
          serviceCategoryId: o.ServiceCategoryId || 1,
          serviceCategoryName: o.ServiceCategoryName || 'Car Wash',
          packageId: o.PackageId || 0,
          packageName: pkgName,
          totalWashes: 0,
          netSales: 0,
          gstSales: 0,
          grossRevenue: 0,
          isAddon: false,
        };
        pEntry.totalWashes += 1;
        pEntry.netSales += net;
        pEntry.gstSales += gst;
        pEntry.grossRevenue += tot;
        pkgMap.set(pkgKey, pEntry);

        // Add-on breakdown
        if (o.AdditionalServices) {
          const parts = String(o.AdditionalServices).split(/,\s*/).filter(Boolean);
          for (const part of parts) {
            const m = part.match(/^(.*?)\s*\(\$([0-9.]+)\)$/);
            const aName = m ? m[1].trim() : part.trim();
            const aPrice = m ? parseFloat(m[2]) : 0;
            const aEntry = addonMap.get(aName) || { count: 0, revenue: 0 };
            aEntry.count += 1;
            aEntry.revenue += aPrice;
            addonMap.set(aName, aEntry);
          }
        }

        // Bay utilization
        if (o.BayId) {
          const bEntry = bayMap.get(o.BayId) || {
            bayNumber: Number(o.BayId),
            bayName: o.BayName || `Bay ${o.BayId}`,
            bayType: 'STANDARD',
            currentStatus: 'AVAILABLE',
            totalWashesHandled: 0,
            totalRevenueGenerated: 0,
            totalActiveMinutes: 0,
            avgServiceMinutesPerCar: 0,
            utilizationPercentage: 0,
          };
          bEntry.totalWashesHandled += 1;
          bEntry.totalRevenueGenerated += tot;
          bayMap.set(o.BayId, bEntry);
        }

        // Payment mix
        const pmKey = String(o.PayMode || 'CASH').trim().toUpperCase();
        const pmEntry = payMap.get(pmKey) || {
          paymentChannel: pmKey,
          paymentChannelName: String(o.PayModeDescription || pmKey).trim(),
          transactionCount: 0,
          netSales: 0,
          gstAmount: 0,
          totalAmount: 0,
          volumePercentage: 0,
          revenuePercentage: 0,
        };
        pmEntry.transactionCount += 1;
        pmEntry.netSales += net;
        pmEntry.gstAmount += gst;
        pmEntry.totalAmount += tot;
        payMap.set(pmKey, pmEntry);
      }

      const activeOrders = userOrders.filter((o) => ![80, 90].includes(Number(o.StatusCode || 0)) && String(o.PaymentStatus || '').trim().toUpperCase() !== 'CANCELLED');
      const totalActiveCount = activeOrders.length;
      const totalNetRevenue = Number((totalRevenue - totalGSTAmount).toFixed(2));

      const serviceDistribution = Array.from(pkgMap.values()).map((p) => ({
        ...p,
        netSales: Number(p.netSales.toFixed(2)),
        gstSales: Number(p.gstSales.toFixed(2)),
        grossRevenue: Number(p.grossRevenue.toFixed(2)),
        washSharePercentage: totalActiveCount > 0 ? Number(((p.totalWashes / totalActiveCount) * 100).toFixed(1)) : 0,
        revenueSharePercentage: totalRevenue > 0 ? Number(((p.grossRevenue / totalRevenue) * 100).toFixed(1)) : 0,
      }));
      const addonDistribution = Array.from(addonMap.entries()).map(([name, stat], idx) => ({
        serviceCategoryId: 4,
        serviceCategoryName: 'A La Carte / Add-on',
        packageId: 9000 + idx + 1,
        packageName: name,
        totalWashes: stat.count,
        netSales: Number(stat.revenue.toFixed(2)),
        gstSales: 0,
        grossRevenue: Number(stat.revenue.toFixed(2)),
        washSharePercentage: 0,
        revenueSharePercentage: 0,
        isAddon: true,
      }));
      const paymentChannelMix = Array.from(payMap.values()).map((p) => ({
        ...p,
        netSales: Number(p.netSales.toFixed(2)),
        gstAmount: Number(p.gstAmount.toFixed(2)),
        totalAmount: Number(p.totalAmount.toFixed(2)),
        volumePercentage: totalActiveCount > 0 ? Number(((p.transactionCount / totalActiveCount) * 100).toFixed(1)) : 0,
        revenuePercentage: totalRevenue > 0 ? Number(((p.totalAmount / totalRevenue) * 100).toFixed(1)) : 0,
      }));

      return res.status(200).json({
        success: true,
        period: { startDate: start, endDate: end },
        activeBusinessDate,
        cashiers,
        summary: {
          totalWashes: totalActiveCount,
          totalCompletedWashes: totalCompletedWashes,
          totalClosedWashes,
          totalActiveWashes,
          totalCancelledWashes,
          totalBookings: userOrders.length,
          totalRevenue: Number(totalRevenue.toFixed(2)),
          totalNetRevenue,
          totalGSTAmount: Number(totalGSTAmount.toFixed(2)),
          totalUniqueCustomers: custSet.size,
          totalUniqueVehicles: vehSet.size,
          averageOrderValue: totalActiveCount > 0 ? Number((totalRevenue / totalActiveCount).toFixed(2)) : 0,
          avgWashDurationMinutes: durationCnt > 0 ? Number((durationSum / durationCnt).toFixed(1)) : 0,
          totalSales: Number(totalRevenue.toFixed(2)),
          netSales: totalNetRevenue,
          paidSales: Number(paidSales.toFixed(2)),
          dealerCreditOutstanding: Number(dealerCreditOutstanding.toFixed(2)),
          pendingPayments: Number(pendingPayments.toFixed(2)),
          totalOutstandingAmount: Number((dealerCreditOutstanding + pendingPayments).toFixed(2)),
        },
        serviceDistribution,
        addonDistribution,
        bayUtilization: Array.from(bayMap.values()),
        paymentChannelMix,
        washTrend: Array.from(trendMap.values()).sort((a, b) => a.orderDate.localeCompare(b.orderDate)),
        recentWashes: activeOrders.slice(0, 100).map((r) => ({
          orderId: r.OrderId,
          orderNo: r.OrderNo,
          customerName: cleanCustomerName(r.CustomerName),
          vehicleNumber: r.VehicleNumber,
          vehicleTypeName: r.VehicleTypeName || 'Standard Vehicle',
          packageName: r.PackageName || 'Wash Package',
          serviceCategoryName: r.ServiceCategoryName || 'Car Wash',
          bayId: r.BayId,
          bayName: r.BayName || (r.BayId ? `Bay ${r.BayId}` : 'Unassigned'),
          packagePrice: r.PackagePrice != null ? Number(r.PackagePrice) : null,
          gstPercent: r.GSTPercent != null ? Number(r.GSTPercent) : 0,
          gstAmount: r.GSTAmount != null ? Number(r.GSTAmount) : 0,
          totalAmount: Number(r.TotalAmount || 0),
          additionalServices: r.AdditionalServices || null,
          statusCode: r.StatusCode,
          statusName: r.StatusName || (r.StatusCode === 70 ? 'CLOSED' : 'COMPLETED'),
          startedDate: r.StartedDate,
          completedDate: r.CompletedDate,
          durationMinutes: r.StartedDate && r.CompletedDate ? Math.round((new Date(r.CompletedDate) - new Date(r.StartedDate)) / 60000) : null,
          createdDate: r.CreatedDate,
        })),
        recentTransactions: activeOrders.slice(0, 100).map((r) => ({
          orderId: r.OrderId,
          orderNo: r.OrderNo,
          customerName: cleanCustomerName(r.CustomerName),
          vehicleNumber: r.VehicleNumber,
          packageName: r.PackageName,
          additionalServices: r.AdditionalServices || null,
          payMode: (r.PayMode || '').trim() || 'CARD',
          payModeDescription: (r.PayModeDescription || r.PayMode || '').trim() || 'Card Payment',
          netAmount: Number((Number(r.TotalAmount || 0) - Number(r.GSTAmount || 0)).toFixed(2)),
          gstAmount: Number(r.GSTAmount || 0),
          totalAmount: Number(r.TotalAmount || 0),
          paymentStatus: r.PaymentStatus || 'PAID',
          paymentReference: r.PaymentReference,
          orderSource: r.OrderSource || 'KIOSK',
          paidDate: r.PaidDate,
          createdDate: r.CreatedDate,
        })),
      });
    }

    // Execute queries using connection pool
    const summaryRes = await pool.request().input('StartDate', sql.Date, start).input('EndDate', sql.Date, end).execute('dbo.sp_CarWash_SalesSummary');
    const { serviceDistribution, addonDistribution } = await fetchServiceAndAddonDistribution(pool, start, end);
    const bayRes = await pool.request().input('StartDate', sql.Date, start).input('EndDate', sql.Date, end).execute('dbo.sp_CarWash_BayUtilization');
    const paymentRes = await pool.request().input('StartDate', sql.Date, start).input('EndDate', sql.Date, end).execute('dbo.sp_CarWash_PaymentChannelMix');
    const trendRes = await pool.request().input('StartDate', sql.Date, start).input('EndDate', sql.Date, end).execute('dbo.sp_CarWash_DateWiseWashTrend');
    
    // Fetch Recent Washes with AdditionalServices & Pricing Breakdown
    let rawWashes = [];
    try {
      const washesRes = await pool.request()
        .input('TopCount', sql.Int, 100)
        .input('StartDate', sql.Date, start)
        .input('EndDate', sql.Date, end)
        .execute('dbo.sp_CarWash_RecentWashes');
      rawWashes = washesRes.recordset || [];
    } catch (spWError) {
      console.warn('[sp_CarWash_RecentWashes Fallback in getFullDashboard]', spWError.message);
    }

    if (!rawWashes.length || rawWashes[0].AdditionalServices === undefined) {
      try {
        const fullWashesRes = await pool.request()
          .input('StartDate', sql.Date, start)
          .input('EndDate', sql.Date, end)
          .input('TopCount', sql.Int, 100)
          .query(`
            SELECT TOP (@TopCount)
                o.OrderId,
                o.OrderNo,
                o.CustomerName,
                o.VehicleNumber,
                vt.VehicleTypeName,
                p.PackageName,
                c.CategoryName AS ServiceCategoryName,
                o.BayId,
                b.BayName,
                o.PackagePrice,
                o.GSTPercent,
                o.GSTAmount,
                o.TotalAmount,
                COALESCE(o.OriginalAmount, o.TotalAmount) AS OriginalAmount,
                ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
                o.AppliedPromoCode,
                o.DiscountType,
                o.DiscountValue,
                o.AdditionalServices,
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
                o.StartedDate,
                o.CompletedDate,
                DATEDIFF(MINUTE, o.StartedDate, o.CompletedDate) AS DurationMinutes,
                o.CreatedDate
            FROM dbo.CarWashOrder o
            LEFT JOIN dbo.CarWashDayMaster dm ON o.DayId = dm.DayId
            LEFT JOIN dbo.VehicleTypeMaster vt ON o.VehicleTypeId = vt.VehicleTypeId
            LEFT JOIN dbo.ServicePackageMaster p ON o.PackageId = p.PackageId
            LEFT JOIN dbo.ServiceCategoryMaster c ON o.ServiceCategoryId = c.ServiceCategoryId
            LEFT JOIN dbo.BayMaster b ON o.BayId = b.BayNumber
            WHERE (o.PaymentStatus = 'PAID' OR o.StatusCode IN (30, 40, 50, 60, 70) OR o.TotalAmount > 0)
              AND o.StatusCode != 80
              AND (@StartDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) >= @StartDate)
              AND (@EndDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) <= @EndDate)
            ORDER BY o.OrderId DESC;
          `);
        if (fullWashesRes.recordset && fullWashesRes.recordset.length > 0) {
          rawWashes = fullWashesRes.recordset;
        }
      } catch (wErr) {
        console.warn('[Full Washes Query Fallback Warning]', wErr.message);
      }
    }

    let rawTransactions = [];
    try {
      const fullTxRes = await pool.request()
        .input('StartDate', sql.Date, start)
        .input('EndDate', sql.Date, end)
        .input('TopCount', sql.Int, 100)
        .query(`
          SELECT TOP (@TopCount)
              o.OrderId,
              o.OrderNo,
              o.CustomerName,
              o.VehicleNumber,
              p.PackageName,
              o.AdditionalServices,
              ISNULL(RTRIM(o.PayMode), 'CARD') AS PayMode,
              ISNULL(pm.Description, RTRIM(o.PayMode)) AS PayModeDescription,
              ISNULL(o.PackagePrice, o.TotalAmount) AS NetAmount,
              ISNULL(o.GSTAmount, 0) AS GSTAmount,
              ISNULL(o.TotalAmount, 0) AS TotalAmount,
              COALESCE(o.OriginalAmount, o.TotalAmount) AS OriginalAmount,
              ISNULL(o.DiscountAmount, 0) AS DiscountAmount,
              o.AppliedPromoCode,
              o.DiscountType,
              o.DiscountValue,
              ISNULL(o.PaymentStatus, 'PAID') AS PaymentStatus,
              o.PaymentReference,
              ISNULL(o.OrderSource, 'KIOSK') AS OrderSource,
              ISNULL(o.PaidDate, o.CreatedDate) AS PaidDate,
              o.CreatedDate,
              COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) AS BusinessDate
          FROM dbo.CarWashOrder o
          LEFT JOIN dbo.CarWashDayMaster dm ON o.DayId = dm.DayId
          LEFT JOIN dbo.ServicePackageMaster p ON o.PackageId = p.PackageId
          LEFT JOIN dbo.Paymode pm ON RTRIM(o.PayMode) = RTRIM(pm.PayMode)
          WHERE (o.PaymentStatus = 'PAID' OR o.StatusCode IN (30, 40, 50, 60, 70) OR o.TotalAmount > 0)
            AND o.StatusCode != 80
            AND (@StartDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) >= @StartDate)
            AND (@EndDate IS NULL OR COALESCE(o.BusinessDate, dm.BusinessDate, CAST(o.CreatedDate AS DATE)) <= @EndDate)
          ORDER BY o.OrderId DESC;
        `);
      if (fullTxRes.recordset && fullTxRes.recordset.length > 0) {
        rawTransactions = fullTxRes.recordset;
      }
    } catch (txErr) {
      console.warn('[Full Transactions Query Fallback Warning]', txErr.message);
    }

    // Merge any washes from rawWashes that have TotalAmount > 0 if not already present
    const existingTxIds = new Set(rawTransactions.map(r => r.OrderId));
    rawWashes.forEach(w => {
      if (!existingTxIds.has(w.OrderId) && Number(w.TotalAmount || 0) > 0) {
        rawTransactions.push({
          OrderId: w.OrderId,
          OrderNo: w.OrderNo,
          CustomerName: cleanCustomerName(w.CustomerName),
          VehicleNumber: w.VehicleNumber,
          PackageName: w.PackageName,
          AdditionalServices: w.AdditionalServices,
          PayMode: 'CARD',
          PayModeDescription: 'Card / Electronic',
          NetAmount: Number(w.TotalAmount || 0),
          GSTAmount: 0,
          TotalAmount: Number(w.TotalAmount || 0),
          PaymentStatus: 'PAID',
          OrderSource: 'KIOSK',
          PaidDate: w.CompletedDate || w.StartedDate || w.CreatedDate,
          CreatedDate: w.CreatedDate,
        });
        existingTxIds.add(w.OrderId);
      }
    });

    rawTransactions.sort((a, b) => (b.OrderId || 0) - (a.OrderId || 0));

    const sRow = summaryRes.recordset[0] || {};
    const trendCompletedSum = (trendRes.recordset || []).reduce(
      (sum, r) => sum + Number(r.CompletedWashes || r.TotalOrders || 0), 0
    );
    const calculatedTotalWashes = Number(
      sRow.TotalWashes || 
      (Number(sRow.TotalCompletedWashes || 0) + Number(sRow.TotalClosedWashes || 0)) || 
      trendCompletedSum || 
      0
    );

    const finRes = await pool.request()
      .input('StartDate', sql.Date, start)
      .input('EndDate', sql.Date, end)
      .query(`
        SELECT
          ISNULL(SUM(COALESCE(OriginalAmount, TotalAmount)), 0) AS GrossSales,
          ISNULL(SUM(ISNULL(DiscountAmount, 0)), 0) AS TotalDiscount,
          COUNT(CASE WHEN ISNULL(DiscountAmount, 0) > 0 THEN 1 END) AS DiscountedOrdersCount,
          ISNULL(SUM(TotalAmount), 0) AS TotalSales,
          ISNULL(SUM(TotalAmount - ISNULL(GstAmount, 0)), 0) AS NetSales,
          ISNULL(SUM(CASE WHEN PaymentStatus = 'PAID' THEN TotalAmount ELSE ISNULL(PaidAmount, 0) END), 0) AS PaidSales,
          ISNULL(SUM(CASE WHEN PaymentStatus <> 'PAID' AND (UPPER(ISNULL(PayMode,'')) LIKE '%CREDIT%' OR DealerId IS NOT NULL) THEN TotalAmount - ISNULL(PaidAmount, 0) ELSE 0 END), 0) AS DealerCreditOutstanding,
          ISNULL(SUM(CASE WHEN PaymentStatus <> 'PAID' AND NOT (UPPER(ISNULL(PayMode,'')) LIKE '%CREDIT%' OR DealerId IS NOT NULL) THEN TotalAmount - ISNULL(PaidAmount, 0) ELSE 0 END), 0) AS PendingPayments
        FROM dbo.CarWashOrder WITH (NOLOCK)
        WHERE COALESCE(BusinessDate, CAST(CreatedDate AS DATE)) BETWEEN @StartDate AND @EndDate
          AND ISNULL(StatusCode, 0) <> 90
          AND UPPER(ISNULL(PaymentStatus, '')) <> 'CANCELLED';
      `).catch(() => ({ recordset: [{}] }));
    const finRow = finRes.recordset[0] || {};

    // Include add-on promo discounts from dbo.OrderAddonPayment for the same period
    let addonDiscountTotal = 0;
    try {
      const addonFinRes = await pool.request()
        .input('StartDate', sql.Date, start)
        .input('EndDate', sql.Date, end)
        .query(`
          IF OBJECT_ID('dbo.OrderAddonPayment', 'U') IS NOT NULL
             AND COL_LENGTH('dbo.OrderAddonPayment', 'DiscountAmount') IS NOT NULL
            SELECT ISNULL(SUM(ISNULL(ap.DiscountAmount, 0)), 0) AS AddonDiscountTotal
            FROM dbo.OrderAddonPayment ap WITH (NOLOCK)
            INNER JOIN dbo.CarWashOrder o WITH (NOLOCK) ON ap.OrderId = o.OrderId
            WHERE ap.PaymentStatus = 'PAID'
              AND COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) BETWEEN @StartDate AND @EndDate
              AND ISNULL(o.StatusCode, 0) <> 90
              AND UPPER(ISNULL(o.PaymentStatus, '')) <> 'CANCELLED';
          ELSE
            SELECT 0 AS AddonDiscountTotal;
        `);
      addonDiscountTotal = Number(addonFinRes.recordset?.[0]?.AddonDiscountTotal || 0);
    } catch (addonFinErr) {
      console.warn('[SalesReport addon discount notice]', addonFinErr.message);
    }

    const totalDiscountWithAddons = Number((Number(finRow.TotalDiscount || 0) + addonDiscountTotal).toFixed(2));
    const grossSalesWithAddons = Number((Number(finRow.TotalSales || 0) + totalDiscountWithAddons).toFixed(2));
    const dealerCreditOut = Number(finRow.DealerCreditOutstanding || 0);
    const pendingPayOut = Number(finRow.PendingPayments || 0);

    return res.status(200).json({
      success: true,
      period: { startDate: start, endDate: end },
      activeBusinessDate,
      cashiers,
      summary: {
        totalWashes: calculatedTotalWashes,
        totalCompletedWashes: calculatedTotalWashes,
        totalClosedWashes: Number(sRow.TotalClosedWashes || 0),
        totalActiveWashes: Number(sRow.TotalActiveWashes || 0),
        totalCancelledWashes: Number(sRow.TotalCancelledWashes || 0),
        totalBookings: Number(sRow.TotalBookings || 0),
        totalRevenue: grossSalesWithAddons,
        totalNetRevenue: Number(finRow.NetSales || sRow.TotalNetRevenue || 0),
        totalGSTAmount: Number(sRow.TotalGSTAmount || 0),
        totalUniqueCustomers: Number(sRow.TotalUniqueCustomers || 0),
        totalUniqueVehicles: Number(sRow.TotalUniqueVehicles || 0),
        averageOrderValue: Number(sRow.AverageOrderValue || 0),
        avgWashDurationMinutes: Number(sRow.AvgWashDurationMinutes || 0),
        totalSales: Number(finRow.TotalSales || 0),
        grossSales: grossSalesWithAddons,
        totalDiscount: totalDiscountWithAddons,
        discountedOrdersCount: Number(finRow.DiscountedOrdersCount || 0),
        netSales: Number(finRow.NetSales || 0),
        paidSales: Number(finRow.PaidSales || 0),
        dealerCreditOutstanding: dealerCreditOut,
        pendingPayments: pendingPayOut,
        totalOutstandingAmount: Number((dealerCreditOut + pendingPayOut).toFixed(2)),
      },
      serviceDistribution,
      addonDistribution,
      bayUtilization: bayRes.recordset.map((r) => ({
        bayNumber: Number(r.BayNumber),
        bayName: r.BayName || `Bay ${r.BayNumber}`,
        bayType: r.BayType || 'STANDARD',
        currentStatus: r.CurrentStatus || 'AVAILABLE',
        totalWashesHandled: Number(r.TotalWashesHandled || 0),
        totalRevenueGenerated: Number(r.TotalRevenueGenerated || 0),
        totalActiveMinutes: Number(r.TotalActiveMinutes || 0),
        avgServiceMinutesPerCar: Number(r.AvgServiceMinutesPerCar || 0),
        utilizationPercentage: Number(r.UtilizationPercentage || 0),
      })),
      paymentChannelMix: paymentRes.recordset.map((r) => ({
        paymentChannel: (r.PaymentChannel || '').trim(),
        paymentChannelName: (r.PaymentChannelName || '').trim(),
        transactionCount: Number(r.TransactionCount || 0),
        netSales: Number(r.NetSales || 0),
        gstAmount: Number(r.GSTAmount || 0),
        totalAmount: Number(r.TotalAmount || 0),
        volumePercentage: Number(r.VolumePercentage || 0),
        revenuePercentage: Number(r.RevenuePercentage || 0),
      })),
      washTrend: trendRes.recordset.map((r) => ({
        orderDate: r.OrderDate instanceof Date ? r.OrderDate.toISOString().split('T')[0] : r.OrderDate,
        dayName: r.DayName,
        completedWashes: Number(r.CompletedWashes || 0),
        cancelledOrders: Number(r.CancelledOrders || 0),
        totalOrders: Number(r.TotalOrders || 0),
        dailyRevenue: Number(r.DailyRevenue || 0),
        dailyGST: Number(r.DailyGST || 0),
      })),
      recentWashes: rawWashes.map((r) => ({
        orderId: r.OrderId,
        orderNo: r.OrderNo,
        customerName: cleanCustomerName(r.CustomerName),
        vehicleNumber: r.VehicleNumber,
        vehicleTypeName: r.VehicleTypeName || 'Standard Vehicle',
        packageName: r.PackageName || 'Wash Package',
        serviceCategoryName: r.ServiceCategoryName || 'Car Wash',
        bayId: r.BayId,
        bayName: r.BayName || (r.BayId ? `Bay ${r.BayId}` : 'Unassigned'),
        packagePrice: r.PackagePrice != null ? Number(r.PackagePrice) : null,
        gstPercent: r.GSTPercent != null ? Number(r.GSTPercent) : 0,
        gstAmount: r.GSTAmount != null ? Number(r.GSTAmount) : 0,
        totalAmount: Number(r.TotalAmount || 0),
        originalAmount: r.OriginalAmount != null ? Number(r.OriginalAmount) : Number(r.TotalAmount || 0),
        discountAmount: r.DiscountAmount != null ? Number(r.DiscountAmount) : 0,
        appliedPromoCode: r.AppliedPromoCode || null,
        discountType: r.DiscountType || null,
        discountValue: r.DiscountValue != null ? Number(r.DiscountValue) : null,
        additionalServices: r.AdditionalServices || null,
        statusCode: r.StatusCode,
        statusName: r.StatusName,
        startedDate: r.StartedDate,
        completedDate: r.CompletedDate,
        durationMinutes: r.DurationMinutes,
        createdDate: r.CreatedDate,
      })),
      recentTransactions: rawTransactions.map((r) => ({
        orderId: r.OrderId,
        orderNo: r.OrderNo,
        customerName: cleanCustomerName(r.CustomerName),
        vehicleNumber: r.VehicleNumber,
        packageName: r.PackageName,
        additionalServices: r.AdditionalServices || null,
        payMode: (r.PayMode || '').trim() || 'CARD',
        payModeDescription: (r.PayModeDescription || r.PayMode || '').trim() || 'Card Payment',
        netAmount: Number(r.NetAmount || 0),
        gstAmount: Number(r.GSTAmount || 0),
        totalAmount: Number(r.TotalAmount || 0),
        originalAmount: r.OriginalAmount != null ? Number(r.OriginalAmount) : Number(r.TotalAmount || 0),
        discountAmount: r.DiscountAmount != null ? Number(r.DiscountAmount) : 0,
        appliedPromoCode: r.AppliedPromoCode || null,
        discountType: r.DiscountType || null,
        discountValue: r.DiscountValue != null ? Number(r.DiscountValue) : null,
        paymentStatus: r.PaymentStatus || 'PAID',
        paymentReference: r.PaymentReference,
        orderSource: r.OrderSource || 'KIOSK',
        paidDate: r.PaidDate,
        createdDate: r.CreatedDate,
      })),
    });
  } catch (err) {
    console.error('[SalesReport getFullDashboard Error]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch full sales dashboard', error: err.message });
  }
}

module.exports = {
  getSalesSummary,
  getServiceWiseSales,
  getBayUtilization,
  getPaymentChannelMix,
  getDateWiseWashTrend,
  getRecentWashes,
  getRecentTransactions,
  getFullDashboard,
};

