import { apiFetch, getApiBaseUrl } from './apiConfig';

export interface CompanySettings {
  Id?: string;
  CompanyName: string;
  Address: string;
  GSTNo?: string;
  GSTPercentage: number;
  Phone?: string;
  Email?: string;
  ReportEmail?: string;
  CashierName?: string;
  Currency: string;
  CurrencySymbol: string;
  CompanyLogoUrl?: string;
  HalalLogoUrl?: string;
  ShowCompanyLogo?: boolean;
  ShowHalalLogo?: boolean;
  PrinterIP?: string;
  TaxMode?: string;
  KioskHeaderImage?: string | null;
  KioskTheme?: string | null;
  UpdatedOn?: string;
}

const CACHE_STORAGE_KEY = 'redbay_company_settings_cache_v1';

// In-memory cache for dynamic global settings access across all components
let cachedSettings: CompanySettings | null = null;

// Initialize cache immediately from localStorage on Web
if (typeof window !== 'undefined' && window.localStorage) {
  try {
    const stored = window.localStorage.getItem(CACHE_STORAGE_KEY);
    if (stored) {
      cachedSettings = JSON.parse(stored);
    }
  } catch (e) {
    // Ignore storage parse errors
  }
}

type SettingsListener = (settings: CompanySettings | null) => void;
const listeners = new Set<SettingsListener>();

export function subscribeCompanySettings(listener: SettingsListener): () => void {
  listeners.add(listener);
  if (cachedSettings) {
    try {
      listener(cachedSettings);
    } catch (e) {
      console.warn('Error in initial companySettings listener call:', e);
    }
  }
  return () => {
    listeners.delete(listener);
  };
}

function notifySettingsListeners(settings: CompanySettings | null): void {
  listeners.forEach((listener) => {
    try {
      listener(settings);
    } catch (e) {
      console.warn('Error in companySettings listener:', e);
    }
  });
}

export function getCachedCompanySettings(): CompanySettings | null {
  return cachedSettings;
}

export function getCachedGstRate(): number {
  return cachedSettings?.GSTPercentage != null ? Number(cachedSettings.GSTPercentage) : 0;
}

export function setCachedCompanySettings(settings: CompanySettings | null): void {
  cachedSettings = settings;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      if (settings) {
        window.localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(settings));
      } else {
        window.localStorage.removeItem(CACHE_STORAGE_KEY);
      }
    } catch (e) {
      // Ignore storage errors
    }
  }
  notifySettingsListeners(settings);
}

let lastCompanySettingsFetchAt = 0;
let inflightCompanySettingsPromise: Promise<CompanySettings> | null = null;

/**
 * Fetch company settings from dbo.CompanySettings (deduped with a 30s TTL)
 */
export async function fetchCompanySettings(forceRefresh = false): Promise<CompanySettings> {
  const cached = getCachedCompanySettings();
  if (!forceRefresh && cached && Date.now() - lastCompanySettingsFetchAt < 30000) {
    return cached;
  }
  if (inflightCompanySettingsPromise) {
    return inflightCompanySettingsPromise;
  }

  inflightCompanySettingsPromise = (async () => {
    try {
      const url = `${getApiBaseUrl()}/api/settings/company`;
      const res = await apiFetch(url);
      if (!res.ok) {
        throw new Error(`Failed to load company settings (HTTP ${res.status})`);
      }
      const json = await res.json();
      if (!json.success || !json.settings) {
        throw new Error(json.message || 'Error fetching company settings');
      }
      lastCompanySettingsFetchAt = Date.now();
      setCachedCompanySettings(json.settings);
      return json.settings;
    } finally {
      inflightCompanySettingsPromise = null;
    }
  })();

  return inflightCompanySettingsPromise;
}

/**
 * Returns the full URL to the company logo served from SQL Server.
 * Always includes a cache-bust version keyed to UpdatedOn so changes propagate.
 */
export function getCompanyLogoUrl(settings?: CompanySettings | null): string {
  const base = getApiBaseUrl().replace(/\/+$/, '');
  const customLogo = settings?.CompanyLogoUrl?.trim();
  if (customLogo) {
    if (customLogo.startsWith('data:') || customLogo.startsWith('http://') || customLogo.startsWith('https://')) {
      return customLogo;
    }
    const cleanPath = customLogo.startsWith('/') ? customLogo : `/${customLogo}`;
    return `${base}${cleanPath}`;
  }
  const v = settings?.UpdatedOn ? new Date(settings.UpdatedOn).getTime() : 1;
  return `${base}/api/company-settings/logo?v=${v}`;
}

/**
 * Returns the full URL to the company banner (the pill-logo strip) served from SQL Server.
 */
export function getCompanyBannerUrl(settings?: CompanySettings | null): string {
  const base = getApiBaseUrl();
  const v = settings?.UpdatedOn ? new Date(settings.UpdatedOn).getTime() : 1;
  return `${base}/api/company-settings/banner?v=${v}`;
}

/**
 * Returns the full URL to the Kiosk Header Image.
 * If KioskHeaderImage is null or empty, falls back to the Company Banner URL.
 */
export function getKioskHeaderImageUrl(settings?: CompanySettings | null): string | null {
  const imagePath = settings?.KioskHeaderImage;
  const base = getApiBaseUrl().replace(/\/+$/, '');
  const v = settings?.UpdatedOn ? new Date(settings.UpdatedOn).getTime() : 1;

  if (imagePath && typeof imagePath === 'string' && imagePath.trim().length > 0) {
    const cleanPath = imagePath.startsWith('/') ? imagePath : `/${imagePath}`;
    if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
      return cleanPath.includes('?') ? `${cleanPath}&v=${v}` : `${cleanPath}?v=${v}`;
    }
    return `${base}${cleanPath}?v=${v}`;
  }

  // Fallback to existing company banner endpoint if available
  return `${base}/api/company-settings/banner?v=${v}`;
}

/**
 * Upload or replace the Kiosk Header Image.
 * Supports File object or Base64 string.
 * Automatically falls back to /api/company-settings/banner if the dedicated
 * /kiosk-header endpoint is not yet deployed on the active backend server.
 */
export async function uploadKioskHeaderImage(
  fileOrBase64: File | Blob | string,
  fileName?: string
): Promise<{ kioskHeaderImage: string }> {
  const baseUrl = getApiBaseUrl().replace(/\/+$/, '');
  const dedicatedUrl = `${baseUrl}/api/company-settings/kiosk-header`;
  const bannerFallbackUrl = `${baseUrl}/api/company-settings/banner`;

  let response: Response | null = null;
  let useFallback = false;

  // 1. First attempt: Dedicated /api/company-settings/kiosk-header endpoint
  try {
    if (typeof fileOrBase64 === 'string') {
      response = await apiFetch(dedicatedUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: fileOrBase64,
          fileName: fileName || 'kiosk_header.png',
        }),
      });
    } else {
      const formData = new FormData();
      formData.append('image', fileOrBase64, fileName || (fileOrBase64 as File).name || 'kiosk_header.png');
      response = await fetch(dedicatedUrl, {
        method: 'POST',
        body: formData,
      });
    }

    if (response.status === 404) {
      useFallback = true;
    }
  } catch (err) {
    useFallback = true;
  }

  // 2. Fallback attempt: Existing /api/company-settings/banner endpoint (already deployed on Railway & DB)
  if (useFallback || !response || !response.ok) {
    try {
      if (typeof fileOrBase64 === 'string') {
        response = await apiFetch(bannerFallbackUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image: fileOrBase64,
            fileName: fileName || 'banner.png',
          }),
        });
      } else {
        const formData = new FormData();
        formData.append('banner', fileOrBase64, fileName || (fileOrBase64 as File).name || 'banner.png');
        response = await fetch(bannerFallbackUrl, {
          method: 'POST',
          body: formData,
        });
      }
    } catch (fallbackErr: any) {
      throw new Error(fallbackErr.message || 'Failed to upload header banner to server.');
    }
  }

  if (!response || !response.ok) {
    const errJson = await response?.json().catch(() => ({}));
    throw new Error(errJson?.message || `Upload failed with HTTP ${response?.status || '500'}`);
  }

  const json = await response.json().catch(() => ({}));
  const newImagePath = json.kioskHeaderImage || json.imageUrl || '/api/company-settings/banner';

  // Refresh and update cache
  if (cachedSettings) {
    const updated = {
      ...cachedSettings,
      KioskHeaderImage: newImagePath,
      UpdatedOn: new Date().toISOString(),
    };
    setCachedCompanySettings(updated);
  } else {
    fetchCompanySettings().catch(() => {});
  }

  return { kioskHeaderImage: newImagePath };
}

/**
 * Remove the Kiosk Header Image.
 */
export async function removeKioskHeaderImage(): Promise<void> {
  const baseUrl = getApiBaseUrl().replace(/\/+$/, '');
  const url = `${baseUrl}/api/company-settings/kiosk-header`;

  const response = await apiFetch(url, {
    method: 'DELETE',
  });

  if (!response.ok) {
    const errJson = await response.json().catch(() => ({}));
    throw new Error(errJson.message || `Failed to remove kiosk header image (HTTP ${response.status})`);
  }

  // Update cache
  if (cachedSettings) {
    const updated = {
      ...cachedSettings,
      KioskHeaderImage: null,
      UpdatedOn: new Date().toISOString(),
    };
    setCachedCompanySettings(updated);
  } else {
    fetchCompanySettings().catch(() => {});
  }
}


/**
 * Update company settings in dbo.CompanySettings
 */
export async function updateCompanySettings(data: Partial<CompanySettings>): Promise<CompanySettings> {
  const url = `${getApiBaseUrl()}/api/settings/company`;
  const res = await apiFetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: data.CompanyName,
      address: data.Address,
      gstNo: data.GSTNo,
      gstPercentage: data.GSTPercentage,
      phone: data.Phone,
      email: data.Email,
      reportEmail: data.ReportEmail || (data as any).reportEmail,
      currency: data.Currency,
      currencySymbol: data.CurrencySymbol,
      taxMode: data.TaxMode,
      kioskTheme: data.KioskTheme,
      companyLogoUrl: data.CompanyLogoUrl,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Failed to update company settings (HTTP ${res.status})`);
  }

  const json = await res.json();
  if (!json.success || !json.settings) {
    throw new Error(json.message || 'Error updating company settings');
  }
  setCachedCompanySettings(json.settings);
  return json.settings;
}

export async function updateKioskTheme(themeId: string): Promise<CompanySettings> {
  return updateCompanySettings({ KioskTheme: themeId });
}


