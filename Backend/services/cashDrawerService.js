const net = require('net');
const { getPool } = require('../config/db');

// Standard ESC/POS cash drawer kick command (pin 2: ESC p 0 25 250)
// Matches Frontend/src/services/printer/PrinterFormatter.ts openDrawer()
const DRAWER_KICK_CMD = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);

/**
 * Find the active POS receipt printer from dbo.PrintMaster.
 * Prefers PrinterType = 1 (POS receipt printer), then any active LAN printer.
 */
async function getActiveReceiptPrinter(pool) {
  const res = await pool.request().query(`
    SELECT TOP 1
      PrinterId,
      PrinterName,
      PrinterType,
      PrinterIP,
      ISNULL(PrinterPort, 9100) AS PrinterPort,
      IsActive
    FROM dbo.PrintMaster WITH (NOLOCK)
    WHERE ISNULL(IsActive, 1) = 1
      AND NULLIF(LTRIM(RTRIM(ISNULL(PrinterIP, ''))), '') IS NOT NULL
    ORDER BY
      CASE WHEN PrinterType = 1 THEN 0 WHEN PrinterType = 2 THEN 1 ELSE 2 END ASC,
      PrinterName ASC;
  `);
  return res.recordset[0] || null;
}

/**
 * Send ESC/POS cash drawer pulse over TCP socket to the connected receipt printer.
 * NEVER simulates or fakes success.
 */
function sendTcpDrawerPulse(ip, port, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);

    socket.connect(port, ip, () => {
      socket.write(DRAWER_KICK_CMD, (err) => {
        if (err) {
          socket.destroy();
          return finish({
            success: false,
            error: `Failed to write drawer kick command to ${ip}:${port}: ${err.message}`,
          });
        }
        socket.end();
        return finish({
          success: true,
          printerTarget: `${ip}:${port}`,
        });
      });
    });

    socket.on('error', (err) => {
      socket.destroy();
      finish({
        success: false,
        error: `Printer unreachable at ${ip}:${port} (${err.message})`,
      });
    });

    socket.on('timeout', () => {
      socket.destroy();
      finish({
        success: false,
        error: `Connection timed out while sending drawer pulse to ${ip}:${port}`,
      });
    });
  });
}

/**
 * Centralized cash drawer opening hardware function.
 * Reads configuration & active printer from SQL Server before dispatching pulse.
 */
async function triggerPhysicalDrawerOpen(pool) {
  const targetPool = pool || (await getPool());

  const printer = await getActiveReceiptPrinter(targetPool);
  if (!printer) {
    return {
      success: false,
      terminal: 'No Printer Configured',
      error: 'No active LAN receipt printer with a valid PrinterIP is configured in dbo.PrintMaster. Cannot send cash drawer kick command.',
    };
  }

  const ip = String(printer.PrinterIP || '').trim();
  const port = Number(printer.PrinterPort || 9100);
  const terminalLabel = `${printer.PrinterName || 'POS Printer'} (${ip}:${port})`;

  const pulseRes = await sendTcpDrawerPulse(ip, port, 4000);
  if (!pulseRes.success) {
    return {
      success: false,
      terminal: terminalLabel,
      error: pulseRes.error,
    };
  }

  return {
    success: true,
    terminal: terminalLabel,
    printerName: printer.PrinterName || 'POS Printer',
    ip,
    port,
  };
}

module.exports = {
  DRAWER_KICK_CMD,
  getActiveReceiptPrinter,
  sendTcpDrawerPulse,
  triggerPhysicalDrawerOpen,
};
