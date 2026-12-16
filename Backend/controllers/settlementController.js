const { sql, getPool } = require('../config/db');
const net = require('net');

async function ensureCashMovementTable(pool) {
  await pool.request().query(`
    IF OBJECT_ID('dbo.CarWashCashMovement', 'U') IS NULL
    BEGIN
      CREATE TABLE dbo.CarWashCashMovement (
        MovementId INT IDENTITY(1,1) PRIMARY KEY,
        DayId INT NULL,
        BusinessDate DATE NOT NULL DEFAULT CAST(GETDATE() AS DATE),
        MovementType VARCHAR(20) NOT NULL, -- 'CASH_IN' or 'CASH_OUT'
        Amount DECIMAL(12,2) NOT NULL,
        Category NVARCHAR(100) NULL,
        Reason NVARCHAR(500) NULL,
        ReferenceNo NVARCHAR(100) NULL,
        EnteredBy NVARCHAR(100) NULL,
        CreatedDate DATETIME NOT NULL DEFAULT GETDATE()
      );
    END
  `);
}

async function getSettlementSummary(req, res) {
  try {
    const pool = await getPool();
    await ensureCashMovementTable(pool);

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
    let orderWhere = '';
    if (isRange) {
      orderReq.input('fromDate', sql.Date, fromDate);
      orderReq.input('toDate', sql.Date, toDate);
      orderWhere = 'COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) BETWEEN @fromDate AND @toDate';
    } else if (activeDayId) {
      orderReq.input('dayId', sql.Int, activeDayId);
      orderWhere = 'o.DayId = @dayId';
    } else {
      orderReq.input('bDate', sql.Date, effectiveDate);
      orderWhere = 'COALESCE(o.BusinessDate, CAST(o.CreatedDate AS DATE)) = @bDate';
    }

    if (userId && userId !== 'ALL') {
      orderReq.input('userId', sql.NVarChar(100), userId);
      orderWhere += ' AND o.CreatedBy = @userId';
    }

    const ordersRes = await orderReq.query(`
      SELECT o.*,
        sp.PackageName AS JoinedPackageName,
        vt.VehicleTypeName AS JoinedVehicleTypeName,
        sc.CategoryName AS JoinedCategoryName
      FROM dbo.CarWashOrder o WITH (NOLOCK)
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
      movReq.input('userId', sql.NVarChar(100), userId);
      movWhere += ' AND EnteredBy = @userId';
    }

    const movRes = await movReq.query(`
      SELECT *
      FROM dbo.CarWashCashMovement WITH (NOLOCK)
      WHERE ${movWhere}
      ORDER BY CreatedDate DESC, MovementId DESC;
    `);
    const cashMovements = movRes.recordset || [];

    // 4. Compute Summaries
    let totalBills = orders.length;
    let completedServices = 0;
    let pendingServices = 0;
    let cancelledBills = 0;
    let carWashServiceSales = 0;
    let additionalServiceSales = 0;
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
      CREDIT: { label: 'Credit', cashIn: 0, cashOut: 0 },
      FOC: { label: 'FOC', cashIn: 0, cashOut: 0 },
      SPLIT: { label: 'Split Payment', cashIn: 0, cashOut: 0 },
    };

    const serviceMap = new Map();
    const vehicleMap = new Map();

    for (const o of orders) {
      const status = Number(o.StatusCode || 0);
      const totalAmt = Number(o.TotalAmount || 0);
      const pkgAmt = Number(o.PackagePrice || 0);
      const gstAmt = Number(o.GstAmount || 0);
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
      const payMode = String(o.PayMode || '').toUpperCase();
      const payStatus = String(o.PaymentStatus || '').toUpperCase();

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
      totalDiscount += discAmt;
      totalGst += gstAmt;
      netSales += totalAmt;

      if (payStatus === 'UNPAID' || payStatus === 'PENDING' || payMode.includes('CREDIT')) {
        if (payMode.includes('CREDIT')) {
          paymentMap.CREDIT.cashIn += totalAmt;
        }
        if (payStatus !== 'PAID') {
          outstandingCredit += totalAmt;
        }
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
      } else {
        paymentMap.CASH.cashIn += totalAmt;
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
    }

    let otherCashIn = 0;
    let totalCashOut = 0;
    for (const m of cashMovements) {
      const amt = Number(m.Amount || 0);
      if (m.MovementType === 'CASH_IN') otherCashIn += amt;
      else if (m.MovementType === 'CASH_OUT') totalCashOut += amt;
    }

    const openingAmount = Number(dayRow?.OpeningFloat ?? dayRow?.OpeningAmount ?? 0);
    const cashPaymentsReceived = paymentMap.CASH.cashIn;
    const totalCashIn = cashPaymentsReceived + otherCashIn;
    const expectedClosingCash = Number(
      (openingAmount + cashPaymentsReceived + otherCashIn - totalCashOut - cashRefunds).toFixed(2)
    );

    // 5. Fetch cashiers for dropdown
    const usersRes = await pool.request().query(`
      SELECT DISTINCT UserName, FullName
      FROM dbo.UserMaster WITH (NOLOCK)
      WHERE IsActive = 1
      ORDER BY UserName ASC;
    `).catch(() => ({ recordset: [] }));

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
        })),
        serviceSummary: Array.from(serviceMap.values()),
        vehicleSummary: Array.from(vehicleMap.values()),
        cashiers: (usersRes.recordset || []).map((u) => ({
          userName: u.UserName,
          fullName: u.FullName || u.UserName,
        })),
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
    await ensureCashMovementTable(pool);

    const { dayId, businessDate, movementType, amount, category, reason, referenceNo, enteredBy } = req.body || {};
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
      .query(`
        INSERT INTO dbo.CarWashCashMovement (DayId, BusinessDate, MovementType, Amount, Category, Reason, ReferenceNo, EnteredBy)
        OUTPUT INSERTED.*
        VALUES (@dayId, @bDate, @mType, @amount, @category, @reason, @refNo, @enteredBy);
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

    let t = ESC + '@';
    t += ESC + 'a' + '\x01' + ESC + 'E' + '\x01';
    t += companyName + LF;
    t += ESC + 'E' + '\x00';
    if (companyAddr) t += companyAddr + LF;
    if (companyGst || companyPhone) {
      const contactLine = [companyPhone ? `Tel: ${companyPhone}` : '', companyGst ? `GST: ${companyGst}` : ''].filter(Boolean).join(' | ');
      t += contactLine + LF;
    }
    t += ESC + 'a' + '\x00';
    const meta = (l, v) => `${String(l).padEnd(16)}: ${String(v || '')}`;
    t += '='.repeat(W) + LF;
    t += meta('Shift / Day No', String(summary.dayId || '-')) + LF;
    t += meta(summary.dateRangeLabel ? 'Date Range' : 'Business Date', summary.dateRangeLabel || summary.businessDate || '') + LF;
    t += meta('Status', summary.dayStatus || 'OPEN') + LF;
    if (summary.startedDate) t += meta('Started Time', String(summary.startedDate)) + LF;
    if (summary.startedBy) t += meta('Cashier / By', summary.startedBy) + LF;
    if (summary.closedDate) t += meta('Ended Time', String(summary.closedDate)) + LF;
    if (summary.closedBy) t += meta('Closed By', summary.closedBy) + LF;
    t += meta('Printed Time', new Date().toLocaleString('en-GB', { timeZone: 'Asia/Singapore', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).replace(/[^\x20-\x7E]/g, ' ').toUpperCase()) + LF;

    // Cash Denomination Table (if provided)
    const denoms = Array.isArray(summary.denominations) ? summary.denominations.filter((d) => d.qty > 0) : [];
    if (denoms.length > 0) {
      t += '-'.repeat(W) + LF;
      t += col3('$', 'Qty', 'Amount') + LF;
      t += '-'.repeat(W) + LF;
      let denomSum = 0;
      for (const d of denoms) {
        const lineAmt = Number(d.value) * Number(d.qty);
        denomSum += lineAmt;
        t += col3(Number(d.value).toFixed(2), Number(d.qty).toFixed(2), lineAmt.toFixed(2)) + LF;
      }
      t += '-'.repeat(W) + LF;
      t += ESC + 'E' + '\x01' + pad('Total Cash', amt(denomSum)) + LF + ESC + 'E' + '\x00';
    }

    // POS Collection (Paymode | Sys$ | Mnl$ | Diff$)
    t += '-'.repeat(W) + LF;
    t += col4('Paymode', 'Sys$', 'Mnl$', 'Diff$') + LF;
    t += '-'.repeat(W) + LF;
    const expectedCash = Number(summary.cards?.closingAmount || 0);
    const manualCash = summary.manualClosing != null ? Number(summary.manualClosing) : expectedCash;
    let sysTotal = 0;
    let mnlTotal = 0;
    for (const pm of summary.paymentSummary || []) {
      const sysVal = Number(pm.cashIn || 0);
      const isCash = String(pm.key || pm.label).toUpperCase().includes('CASH');
      const mnlVal = isCash ? manualCash : sysVal;
      const diffVal = mnlVal - sysVal;
      sysTotal += sysVal;
      mnlTotal += mnlVal;
      t += col4(pm.label, sysVal.toFixed(2), mnlVal.toFixed(2), diffVal.toFixed(2)) + LF;
    }
    t += '-'.repeat(W) + LF;
    t += ESC + 'E' + '\x01';
    t += col4('Total', sysTotal.toFixed(2), mnlTotal.toFixed(2), (mnlTotal - sysTotal).toFixed(2)) + LF;
    t += ESC + 'E' + '\x00';
    t += '-'.repeat(W) + LF;
    t += pad('  Sub Total', amt(summary.salesSummary?.netSales)) + LF;
    t += pad('  GST', amt(summary.salesSummary?.gst)) + LF;
    t += pad('  Discount', amt(summary.salesSummary?.totalDiscount)) + LF;
    t += pad('  Net Total', amt(summary.cards?.netSales)) + LF;

    // Cash Flow
    t += '-'.repeat(W) + LF;
    t += ESC + 'E' + '\x01' + 'Cash Flow' + LF + ESC + 'E' + '\x00';
    const cashSales = Number((summary.paymentSummary || []).find((p) => p.key === 'CASH')?.cashIn || 0);
    t += pad('  Cash Sales', amt(cashSales)) + LF;
    t += pad('  Float Amount', amt(summary.cards?.openingAmount)) + LF;
    t += pad('  Expenses (-)', amt(summary.cards?.cashOut)) + LF;
    t += pad('  Expected Cash', amt(expectedCash)) + LF;
    t += pad('  Manual Total', amt(manualCash)) + LF;
    t += ESC + 'E' + '\x01';
    t += pad('Short/Excess', (manualCash - expectedCash).toFixed(2)) + LF;
    t += ESC + 'E' + '\x00';

    // Car Wash Sales Summary
    t += '-'.repeat(W) + LF;
    t += ESC + 'E' + '\x01' + 'OVERALL SALES SUMMARY' + LF + ESC + 'E' + '\x00';
    t += pad('Total Vehicles:', String(summary.salesSummary?.totalVehiclesServiced || 0)) + LF;
    t += pad('Total Bills:', String(summary.salesSummary?.totalCarWashBills || 0)) + LF;
    t += pad('Completed / Pending:', `${summary.salesSummary?.completedServices || 0} / ${summary.salesSummary?.pendingServices || 0}`) + LF;
    t += pad('Cancelled:', String(summary.salesSummary?.cancelledBills || 0)) + LF;
    t += pad('Service Sales:', amt(summary.salesSummary?.carWashServiceSales)) + LF;
    t += pad('Add-on Sales:', amt(summary.salesSummary?.additionalServiceSales)) + LF;
    t += pad('Outstanding Credit:', amt(summary.salesSummary?.outstandingCredit)) + LF;

    // Expense Details
    const expenses = (summary.cashMovements || []).filter((m) => m.movementType === 'CASH_OUT');
    if (expenses.length > 0) {
      t += '-'.repeat(W) + LF;
      t += 'Expense Details' + LF;
      t += col3('Ref / ID', 'Description', 'Amount') + LF;
      for (const e of expenses) {
        t += col3(e.referenceNo || String(e.movementId), e.category || e.reason || 'Expense', Number(e.amount).toFixed(2)) + LF;
      }
    }
    if ((summary.serviceSummary || []).length > 0) {
      t += '-'.repeat(W) + LF;
      t += ESC + 'E' + '\x01' + 'SERVICE SUMMARY' + LF + ESC + 'E' + '\x00';
      for (const s of summary.serviceSummary) {
        t += pad(`${s.name} (x${s.qty})`.slice(0, 34), amt(s.amount)) + LF;
      }
    }
    if ((summary.vehicleSummary || []).length > 0) {
      t += '-'.repeat(W) + LF;
      t += ESC + 'E' + '\x01' + 'VEHICLE SUMMARY' + LF + ESC + 'E' + '\x00';
      for (const v of summary.vehicleSummary) {
        t += pad(`${v.name} (x${v.qty})`.slice(0, 34), amt(v.amount)) + LF;
      }
    }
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

module.exports = {
  getSettlementSummary,
  addCashMovement,
  getSettlementHistory,
  confirmDayEnd,
  updateAmounts,
  printSettlementReport,
};
