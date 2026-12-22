import { getApiBaseUrl } from './apiConfig';
import { useAuthStore } from '../features/auth/store/authStore';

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
  const res = await fetch(`${getApiBaseUrl()}/api/cash-drawer/open`, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({
      ...payload,
      username: user?.userName || 'CASHIER',
      userId: String(user?.userId || user?.userName || 'CASHIER'),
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
