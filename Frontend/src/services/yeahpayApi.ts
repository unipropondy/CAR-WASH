import { apiFetch, getApiBaseUrl } from './apiConfig';

export interface ProcessYeahPayRequest {
  orderId?: number;
  payMode: 'YEAHPAY_QR' | 'YEAHPAY_CARD' | 'YEAHPAY_WECHAT' | 'YEAHPAY_ALIPAY' | string;
  cashierName?: string;
  amount?: number;
  deviceSn?: string;
  salt?: string;
  bizOrderId?: string;
  timeoutMs?: number;
}

export interface YeahPayResponse {
  success: boolean;
  code: number;
  message?: string;
  msg?: string;
  bizOrderId?: string;
  orderId?: number;
  statusCode?: number;
  qrCode?: string;
  qrImageUrl?: string;
  data?: any;
}

/**
 * Dispatches payment transaction to backend, which communicates with YeahPay Smart Terminal.
 * Uses 180,000ms (3 minutes) timeout by default to allow customer time to scan SGQR or tap card.
 */
export async function processYeahPayPayment(
  payload: ProcessYeahPayRequest,
  token?: string,
  timeoutMs: number = 180000
): Promise<YeahPayResponse> {
  const mode = String(payload.payMode).toUpperCase();
  const endpoint = mode.includes('CARD')
    ? '/api/yeahpay/card-payment'
    : mode.includes('WECHAT')
      ? '/api/yeahpay/wechat-payment'
      : mode.includes('ALIPAY')
        ? '/api/yeahpay/alipay-payment'
        : '/api/yeahpay/paynow-payment';
  const url = `${getApiBaseUrl()}${endpoint}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const effectiveTimeout = payload.timeoutMs || timeoutMs;

  const res = await apiFetch(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    effectiveTimeout
  );

  const json = await res.json();
  if (!res.ok || (!json.success && json.code !== 0)) {
    throw new Error(json.msg || json.message || `YeahPay payment failed (HTTP ${res.status})`);
  }

  return json;
}

export async function queryYeahPayOrder(
  payload: { bizOrderId: string; bizRefundId?: string; deviceSn?: string; salt?: string },
  token?: string
): Promise<YeahPayResponse> {
  const url = `${getApiBaseUrl()}/api/yeahpay/query`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await apiFetch(
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    30000
  );

  const json = await res.json();
  if (!res.ok || (!json.success && json.code !== 0)) {
    throw new Error(json.msg || json.message || `YeahPay query failed (HTTP ${res.status})`);
  }

  return json;
}
