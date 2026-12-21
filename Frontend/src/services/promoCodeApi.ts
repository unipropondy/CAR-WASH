import { getApiBaseUrl } from './apiConfig';
import { useAuthStore } from '../features/auth/store/authStore';

export type PromoDiscountType = 'PERCENTAGE' | 'FIXED_AMOUNT';

export interface PromoCodeRecord {
  promoCodeId: number;
  promoCode: string;
  description: string;
  discountType: PromoDiscountType;
  discountValue: number;
  enableMinimumOrderAmount: boolean;
  minimumOrderAmount: number | null;
  maximumDiscountAmount: number | null;
  startDate: string | null;
  expiryDate: string | null;
  usageLimit: number | null;
  usedCount: number;
  isActive: boolean;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PromoCodeFormPayload {
  promoCode: string;
  description: string;
  discountType: PromoDiscountType;
  discountValue: number;
  enableMinimumOrderAmount: boolean;
  minimumOrderAmount?: number | null;
  maximumDiscountAmount?: number | null;
  startDate?: string | null;
  expiryDate?: string | null;
  usageLimit?: number | null;
  isActive: boolean;
}

export interface PromoValidationResult {
  valid: boolean;
  code?: string;
  message: string;
  promoCodeId?: number;
  promoCode?: string;
  description?: string;
  discountType?: PromoDiscountType;
  discountValue?: number;
  enableMinimumOrderAmount?: boolean;
  minimumOrderAmount?: number | null;
  shortfallAmount?: number | null;
  maximumDiscountAmount?: number | null;
  originalAmount?: number;
  discountAmount?: number;
  netAmount?: number;
  finalAmount?: number;
  totalAmount?: number;
}

function getAuthHeaders(): Record<string, string> {
  const token = useAuthStore.getState().token;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export async function fetchPromoCodes(filters?: {
  search?: string;
  status?: 'ALL' | 'ACTIVE' | 'INACTIVE';
  discountType?: 'ALL' | 'PERCENTAGE' | 'FIXED_AMOUNT';
}): Promise<PromoCodeRecord[]> {
  const baseUrl = getApiBaseUrl();
  const params = new URLSearchParams();
  if (filters?.search?.trim()) params.append('search', filters.search.trim());
  if (filters?.status && filters.status !== 'ALL') params.append('status', filters.status);
  if (filters?.discountType && filters.discountType !== 'ALL') params.append('discountType', filters.discountType);
  const qs = params.toString() ? `?${params.toString()}` : '';

  const res = await fetch(`${baseUrl}/api/promo-codes${qs}`, {
    method: 'GET',
    headers: getAuthHeaders(),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to load promo codes');
  }
  return json.data || [];
}

export async function createPromoCodeApi(payload: PromoCodeFormPayload): Promise<PromoCodeRecord> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/promo-codes`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to create promo code');
  }
  return json.data;
}

export async function updatePromoCodeApi(id: number, payload: PromoCodeFormPayload): Promise<PromoCodeRecord> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/promo-codes/${id}`, {
    method: 'PUT',
    headers: getAuthHeaders(),
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to update promo code');
  }
  return json.data;
}

export async function togglePromoCodeApi(id: number, isActive?: boolean): Promise<PromoCodeRecord> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/promo-codes/${id}/toggle`, {
    method: 'PATCH',
    headers: getAuthHeaders(),
    body: JSON.stringify(isActive !== undefined ? { isActive } : {}),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to update promo code status');
  }
  return json.data;
}

export async function validatePromoCodeApi(params: {
  promoCode: string;
  orderAmount?: number;
  orderId?: number;
}): Promise<PromoValidationResult> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/promo-codes/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok || !json.valid) {
    return {
      valid: false,
      code: json.code,
      message: json.message || 'Invalid promo code.',
      minimumOrderAmount: json.minimumOrderAmount ?? null,
      shortfallAmount: json.shortfallAmount ?? null,
    };
  }
  return {
    valid: true,
    ...json.data,
    message: json.message || json.data?.message || 'Promo code applied!',
  };
}

export async function applyPromoToOrderApi(orderId: number, promoCode: string): Promise<PromoValidationResult> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/carwash/orders/${orderId}/apply-promo`, {
    method: 'POST',
    headers: getAuthHeaders(),
    body: JSON.stringify({ promoCode }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    return {
      valid: false,
      code: json.code,
      message: json.message || 'Failed to apply promo code.',
      minimumOrderAmount: json.minimumOrderAmount ?? null,
      shortfallAmount: json.shortfallAmount ?? null,
    };
  }
  return {
    valid: true,
    ...json.data,
    message: json.message || 'Promo code applied!',
  };
}

export async function removePromoFromOrderApi(orderId: number): Promise<any> {
  const baseUrl = getApiBaseUrl();
  const res = await fetch(`${baseUrl}/api/carwash/orders/${orderId}/remove-promo`, {
    method: 'POST',
    headers: getAuthHeaders(),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.message || 'Failed to remove promo code.');
  }
  return json.data;
}
