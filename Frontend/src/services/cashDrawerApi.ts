import { NativeModules, Platform } from 'react-native';
import { getApiBaseUrl } from './apiConfig';
import { useAuthStore } from '../features/auth/store/authStore';
import { posPrinter } from './printer/UniversalPrinter';
import { uint8ArrayToBase64 } from './printer/drivers/SunmiPrinter';

// Standard ESC/POS cash drawer kick pulse (pin 2: ESC p 0 25 250)
const DRAWER_KICK_BYTES = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);

async function tryLocalAndroidDrawerKick(): Promise<{ tried: boolean; success: boolean; terminal?: string; error?: string }> {
  if (Platform.OS !== 'android') return { tried: false, success: false };
  const mod = NativeModules?.UniversalPrinterModule;
  if (!mod) return { tried: false, success: false };

  const cfg = posPrinter.getConfigManager().getConfig();
  const base64 = uint8ArrayToBase64(DRAWER_KICK_BYTES);
  const timeout = Math.max(2500, cfg.timeoutMs || 4000);

  try {
    if (cfg.type === 'SUNMI' && mod.printSunmiRaw) {
      await mod.printSunmiRaw(base64, false);
      return { tried: true, success: true, terminal: `SUNMI Built-in (${cfg.printerName || 'APK'})` };
    }
    if (cfg.type === 'USB' && mod.printUsbRaw) {
      await mod.printUsbRaw(base64);
      return { tried: true, success: true, terminal: `USB Printer (${cfg.printerName || 'APK'})` };
    }
    const ip = (cfg.lanIp || '').trim();
    const port = Number(cfg.lanPort || 9100);
    if (ip && mod.printLanRaw) {
      await mod.printLanRaw(ip, port, base64, timeout);
      return { tried: true, success: true, terminal: `${cfg.printerName || 'LAN Printer'} (${ip}:${port})` };
    }
  } catch (err: any) {
    return { tried: true, success: false, error: err?.message || 'Local Android drawer pulse failed' };
  }
  return { tried: false, success: false };
}

export interface CashDrawerConfig {
  settingId?: number | null;
  isEnabled: boolean;
  outletName: string;
  updatedBy: string;
  updatedByUserId?: string;
  updatedAt: string | null;
}

export interface CashDrawerActivityLog {
  logId: number;
  userId: string;
  username: string;
  actionType: string;
  actionReason: string;
  amount: number | null;
  remarks: string;
  source: string;
  terminal: string;
  status: 'Success' | 'Failed' | string;
  errorMessage?: string | null;
  createdAt: string;
}

export interface CashDrawerLogsResponse {
  data: CashDrawerActivityLog[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function getHeaders(): Record<string, string> {
  const token = useAuthStore.getState().token;
  const h: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

export async function fetchCashDrawerConfig(): Promise<CashDrawerConfig> {
  const res = await fetch(`${getApiBaseUrl()}/api/cash-drawer/config`, {
    method: 'GET',
    headers: getHeaders(),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to load Cash Drawer configuration');
  }
  return json.data;
}

export async function updateCashDrawerConfig(isEnabled: boolean, outletName?: string): Promise<CashDrawerConfig> {
  const res = await fetch(`${getApiBaseUrl()}/api/cash-drawer/config`, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify({ isEnabled, outletName }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to save Cash Drawer configuration');
  }
  return json.data;
}

export async function openCashDrawerApi(payload: {
  actionType: string;
  actionReason: string;
  amount?: number | null;
  remarks?: string;
  source: 'POS' | 'Settlement' | 'Backoffice';
}): Promise<{ success: boolean; opened: boolean; disabled?: boolean; message: string; terminal?: string }> {
  const user = useAuthStore.getState().user;
  const userMeta = {
    username: user?.userName || 'CASHIER',
    userId: String(user?.userId || user?.userName || 'CASHIER'),
  };

  // On Android APK, try local printer hardware directly first (LAN / SUNMI / USB)
  if (Platform.OS === 'android') {
    const isOther = String(payload.actionReason || '').trim().toLowerCase() === 'other';
    if (isOther && !String(payload.remarks || '').trim()) {
      return {
        success: false,
        opened: false,
        message: 'Remarks are mandatory when opening the drawer for "Other".',
      };
    }

    let cfgEnabled = true;
    try {
      const cfg = await fetchCashDrawerConfig();
      cfgEnabled = Boolean(cfg.isEnabled);
    } catch {
      // Backend will still enforce IsEnabled below
    }
    if (!cfgEnabled) {
      return {
        success: false,
        opened: false,
        disabled: true,
        message: 'Cash Drawer is currently disabled in Backoffice configuration.',
      };
    }

    const localRes = await tryLocalAndroidDrawerKick();
    if (localRes.tried && localRes.success) {
      // Log the real success in SQL Server without sending a duplicate backend TCP pulse
      try {
        await fetch(`${getApiBaseUrl()}/api/cash-drawer/open`, {
          method: 'POST',
          headers: getHeaders(),
          body: JSON.stringify({
            ...payload,
            ...userMeta,
            clientHardwareHandled: true,
            clientHardwareSuccess: true,
            clientTerminal: localRes.terminal,
          }),
        });
      } catch {
        // Drawer already physically opened; do not report false hardware failure
      }
      return {
        success: true,
        opened: true,
        terminal: localRes.terminal,
        message: `Cash drawer opened successfully via ${localRes.terminal}.`,
      };
    }
  }

  const res = await fetch(`${getApiBaseUrl()}/api/cash-drawer/open`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      ...payload,
      ...userMeta,
    }),
  });
  const json = await res.json();
  return {
    success: Boolean(json.success),
    opened: Boolean(json.opened),
    disabled: Boolean(json.disabled),
    message: json.message || (json.opened ? 'Cash drawer opened' : 'Failed to open cash drawer'),
    terminal: json.terminal,
  };
}

export async function fetchCashDrawerLogs(params?: {
  fromDate?: string;
  toDate?: string;
  user?: string;
  actionType?: string;
  page?: number;
  limit?: number;
}): Promise<CashDrawerLogsResponse> {
  const qs = new URLSearchParams();
  if (params?.fromDate) qs.append('fromDate', params.fromDate);
  if (params?.toDate) qs.append('toDate', params.toDate);
  if (params?.user?.trim()) qs.append('user', params.user.trim());
  if (params?.actionType && params.actionType !== 'ALL') qs.append('actionType', params.actionType);
  if (params?.page) qs.append('page', String(params.page));
  if (params?.limit) qs.append('limit', String(params.limit));

  const res = await fetch(`${getApiBaseUrl()}/api/cash-drawer/logs${qs.toString() ? `?${qs.toString()}` : ''}`, {
    method: 'GET',
    headers: getHeaders(),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to load Cash Drawer activity logs');
  }
  return {
    data: json.data || [],
    pagination: json.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function verifyCashDrawerAdminPassword(
  password: string
): Promise<{ success: boolean; verifiedBy?: string; message?: string }> {
  const res = await fetch(`${getApiBaseUrl()}/api/cash-drawer/verify-admin`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({ password }),
  });
  const json = await res.json();
  return {
    success: Boolean(res.ok && json.success),
    verifiedBy: json.verifiedBy,
    message: json.message || (res.ok ? 'Verified' : 'Invalid admin password.'),
  };
}
