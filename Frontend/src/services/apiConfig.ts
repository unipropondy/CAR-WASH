import { Platform } from 'react-native';
import Constants from 'expo-constants';

/**
 * RedBay Car Wash POS & Kiosk - Centralized API Configuration
 * Production URL: https://car-wash.up.railway.app (Railway Public HTTPS)
 * Works on:
 *   - Android APK (any Wi-Fi or mobile data)
 *   - Web browser (HTTPS)
 *   - Local Development
 */

export const DEFAULT_BACKEND_PORT = 5000;
export const STORAGE_CUSTOM_API_KEY = '@redbay_custom_api_url';
export const DEFAULT_LAN_API_URL = 'http://192.168.0.128:5000';

// ===========================================================================
// PRODUCTION / FALLBACK BACKEND URL
// ===========================================================================
export const PRODUCTION_API_URL = 'https://car-wash.up.railway.app';

/**
 * Normalizes URL with protocol (http:// or https://)
 * Never appends port to public Railway HTTPS URLs.
 */
export function normalizeApiUrl(rawUrl: string): string {
  let clean = rawUrl.trim().replace(/\/+$/, '');
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    clean = `https://${clean}`;
  }
  // Strip default HTTPS port 443 if present
  clean = clean.replace(/:443$/, '');
  // NEVER append port to public Railway HTTPS URLs (.up.railway.app)
  if (clean.includes('.up.railway.app')) {
    clean = clean.replace(/:\d+$/, '');
  }
  return clean;
}

// Runtime in-memory override cache
let customApiBaseUrl: string | null = null;
let runtimeAuthToken: string | null = null;

export function setRuntimeAuthToken(token: string | null): void {
  runtimeAuthToken = token && token.trim().length > 0 ? token.trim() : null;
}

// Initialize custom URL from localStorage on Web if available
if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
  try {
    const saved = window.localStorage.getItem(STORAGE_CUSTOM_API_KEY);
    if (saved && saved.trim().length > 0) {
      customApiBaseUrl = normalizeApiUrl(saved);
    }
  } catch (e) {
    // Ignore localStorage access restrictions
  }
}

/**
 * Retrieve user/admin custom configured backend URL override
 */
export function getCustomApiBaseUrl(): string | null {
  return customApiBaseUrl;
}

/**
 * Set custom backend URL at runtime (e.g. from POS Settings or Diagnostics screen)
 */
export function setCustomApiBaseUrl(url: string | null): void {
  if (url && url.trim().length > 0) {
    const cleanUrl = normalizeApiUrl(url);
    customApiBaseUrl = cleanUrl;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(STORAGE_CUSTOM_API_KEY, cleanUrl);
      } catch (e) {}
    }
  } else {
    customApiBaseUrl = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.removeItem(STORAGE_CUSTOM_API_KEY);
      } catch (e) {}
    }
  }
}

/**
 * Determine the correct API base URL dynamically based on environment.
 *
 * Evaluation Order:
 * 1. Runtime Custom API URL Override (Settings / Diagnostics)
 * 2. Environment Variable `EXPO_PUBLIC_API_URL` (from .env or build pipeline)
 * 3. Expo Constants `Constants.expoConfig?.extra?.apiUrl` (app.json)
 * 4. Local development on localhost (only when NODE_ENV !== 'production')
 * 5. PRODUCTION_API_URL (Railway Public HTTPS) - default for hosted Web & Android APK
 */
export function getApiBaseUrl(): string {
  // 1. Runtime custom override (from POS Settings screen)
  if (customApiBaseUrl && customApiBaseUrl.trim().length > 0) {
    return normalizeApiUrl(customApiBaseUrl);
  }

  // 2. On Web: if opened via localhost, LAN IP (192.168.x, 10.x, 26.x), or .local,
  // dynamically connect to the backend server running on that SAME host IP on port 5000
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location) {
    const { hostname, protocol } = window.location;
    const isLocalOrLan =
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname.endsWith('.local') ||
      /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);

    if (isLocalOrLan) {
      const scheme = protocol === 'https:' ? 'https:' : 'http:';
      return `${scheme}//${hostname}:${DEFAULT_BACKEND_PORT}`;
    }

    // When hosted on public HTTPS (e.g. Cloudflare *.workers.dev), always use production HTTPS backend
    // to strictly prevent browser "Not secure" Mixed Content warnings
    if (protocol === 'https:' || hostname.includes('workers.dev') || hostname.includes('pages.dev')) {
      return PRODUCTION_API_URL;
    }
  }

  // 3. Direct environment variable (inlined by Babel / Metro compiler at build time)
  const envApiUrl = (process.env as any)?.EXPO_PUBLIC_API_URL;
  if (envApiUrl && typeof envApiUrl === 'string' && envApiUrl.trim().length > 0) {
    const envUrl = envApiUrl.trim();
    if (
      envUrl !== 'http://' &&
      envUrl !== 'https://' &&
      !envUrl.includes('railway.internal')
    ) {
      return normalizeApiUrl(envUrl);
    }
  }

  // 4. Extra configuration in app.json (apiUrl from expo config)
  const extraUrl = Constants.expoConfig?.extra?.apiUrl;
  if (
    extraUrl &&
    typeof extraUrl === 'string' &&
    extraUrl.trim().length > 0 &&
    !extraUrl.includes('railway.internal')
  ) {
    return normalizeApiUrl(extraUrl);
  }

  // 5. Default fallback to LAN Backend for local POS and Android APK
  return DEFAULT_LAN_API_URL;
}

export const API_BASE_URL = getApiBaseUrl();

export interface BackendHealthResult {
  ok: boolean;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  url: string;
  latencyMs: number;
  database?: string;
  timestamp?: string;
  error?: string;
}

/**
 * Ping backend health endpoint to verify connectivity.
 */
export async function checkBackendHealth(targetBaseUrl?: string): Promise<BackendHealthResult> {
  const baseUrl = (targetBaseUrl || getApiBaseUrl()).replace(/\/+$/, '');
  const testUrl = `${baseUrl}/api/health`;
  const startTime = Date.now();

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;

  try {
    const res = await fetch(testUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });
    if (timeoutId) clearTimeout(timeoutId);

    const latencyMs = Date.now() - startTime;
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return {
        ok: true,
        status: data.database === 'CONNECTED' ? 'ONLINE' : 'DEGRADED',
        url: baseUrl,
        latencyMs,
        database: data.database || 'UNKNOWN',
        timestamp: data.timestamp || new Date().toISOString(),
      };
    } else {
      return {
        ok: false,
        status: 'OFFLINE',
        url: baseUrl,
        latencyMs,
        error: `HTTP ${res.status}: ${res.statusText || 'Server Error'}`,
      };
    }
  } catch (err: any) {
    if (timeoutId) clearTimeout(timeoutId);
    const latencyMs = Date.now() - startTime;
    const isTimeout = err?.name === 'AbortError';
    return {
      ok: false,
      status: 'OFFLINE',
      url: baseUrl,
      latencyMs,
      error: isTimeout
        ? 'Connection timed out after 8 seconds'
        : err?.message || 'Network unreachable',
    };
  }
}

/**
 * Universal safe fetch with configurable timeout, centralized URL resolution.
 */
export async function apiFetch(
  endpointOrUrl: string,
  options: RequestInit = {},
  timeoutMs: number = 20000
): Promise<Response> {
  const baseUrl = getApiBaseUrl();
  const fullUrl = endpointOrUrl.startsWith('http://') || endpointOrUrl.startsWith('https://')
    ? endpointOrUrl
    : `${baseUrl}${endpointOrUrl.startsWith('/') ? '' : '/'}${endpointOrUrl}`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.headers as Record<string, string>),
    };

    // Attach JWT Authorization header if present and not already specified
    if (!headers['Authorization']) {
      if (runtimeAuthToken) {
        headers['Authorization'] = `Bearer ${runtimeAuthToken}`;
      } else if (Platform.OS === 'web') {
        try {
          const token =
            (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('redbay_auth_token')) ||
            (typeof localStorage !== 'undefined' && localStorage.getItem('redbay_auth_token'));
          if (token) {
            headers['Authorization'] = `Bearer ${token}`;
          }
        } catch {}
      }
    }

    const response = await fetch(fullUrl, {
      ...options,
      headers,
      signal: controller?.signal,
    });

    return response;
  } catch (error: any) {
    const isTimeout = error?.name === 'AbortError';

    // Check if client is entirely offline (Web)
    const isOffline = Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOffline) {
      throw new Error(
        'No internet connection detected on this device. Please check your network and tap Retry.'
      );
    }

    if (isTimeout) {
      throw new Error(
        `Connection timed out (${Math.round(timeoutMs / 1000)}s) connecting to backend. Verify the server is running.`
      );
    }

    const message = error?.message || 'Network request failed';
    throw new Error(
      `Cannot reach backend server (${baseUrl}): ${message}. Verify server status and internet connection.`
    );
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

/**
 * Resolves an image path or URL into a fully-qualified, device-reachable URL.
 * Automatically rewrites localhost/127.0.0.1 to the current device's LAN base URL,
 * normalizes slashes, and handles both relative paths and absolute URLs.
 */
export function resolveApiUrl(pathOrUrl?: string | null): string {
  if (!pathOrUrl || typeof pathOrUrl !== 'string') return '';
  if (pathOrUrl.startsWith('data:')) return pathOrUrl;

  const baseUrl = getApiBaseUrl().replace(/\/+$/, '');
  const cleanPath = pathOrUrl.replace(/\\/g, '/').trim();

  // If already absolute http:// or https://
  if (cleanPath.startsWith('http://') || cleanPath.startsWith('https://')) {
    // If URL contains localhost or 127.0.0.1, rewrite to the active reachable baseUrl
    if (cleanPath.includes('://localhost') || cleanPath.includes('://127.0.0.1')) {
      return cleanPath.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/, baseUrl);
    }
    return cleanPath;
  }

  // Relative path (e.g. /uploads/promotions/... or uploads/promotions/...)
  const normalizedPath = cleanPath.startsWith('/') ? cleanPath : `/${cleanPath}`;
  return `${baseUrl}${normalizedPath}`;
}
