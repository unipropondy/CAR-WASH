import { create } from 'zustand';
import { Platform } from 'react-native';
import { AuthenticatedUser } from '../../../types/auth.types';
import { PermissionAction, PermissionMap } from '../../../types/permission.types';
import { setRuntimeAuthToken } from '../../../services/apiConfig';

export const AUTH_USER_KEY = 'redbay_authenticated_user';
export const AUTH_TOKEN_KEY = 'redbay_auth_token';
export const AUTH_PERMISSIONS_KEY = 'redbay_auth_permissions';

interface AuthState {
  user: AuthenticatedUser | null;
  token: string | null;
  permissions: PermissionMap;
  isAuthenticated: boolean;
  setUser: (user: AuthenticatedUser, token?: string, permissions?: PermissionMap) => void;
  setPermissions: (permissions: PermissionMap) => void;
  hasPermission: (screenCode: string, action?: PermissionAction) => boolean;
  logout: () => void;
  loadStoredSession: () => void;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Pure-JS Base64Url decoder (works on Android Hermes, iOS, and Web without relying on global `atob`).
 */
function decodeBase64UrlToUtf8(base64Url: string): string {
  let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bitsCollected = 0;

  for (let i = 0; i < base64.length; i++) {
    const idx = BASE64_CHARS.indexOf(base64[i]);
    if (idx === -1) continue;
    buffer = (buffer << 6) | idx;
    bitsCollected += 6;
    if (bitsCollected >= 8) {
      bitsCollected -= 8;
      bytes.push((buffer >> bitsCollected) & 0xff);
    }
  }

  const percentEncoded = bytes
    .map((b) => '%' + ('00' + b.toString(16)).slice(-2))
    .join('');
  return decodeURIComponent(percentEncoded);
}

/**
 * Validates JWT token structure and expiration
 */
export function isTokenValid(token: string | null): boolean {
  if (!token || typeof token !== 'string' || token.trim().length === 0) {
    return false;
  }
  try {
    const parts = token.split('.');
    if (parts.length !== 3) {
      return false;
    }
    const jsonPayload = decodeBase64UrlToUtf8(parts[1]);
    const decoded = JSON.parse(jsonPayload);
    if (decoded && decoded.exp) {
      const isExpired = Date.now() >= decoded.exp * 1000;
      if (isExpired) return false;
    }
    return true;
  } catch {
    return false;
  }
}

const getStoredAuthState = () => {
  if (Platform.OS === 'web') {
    try {
      // Clear any legacy persistent authentication from localStorage to ensure
      // fresh links always require the user to sign in
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(AUTH_USER_KEY);
        localStorage.removeItem(AUTH_TOKEN_KEY);
      }

      if (typeof sessionStorage !== 'undefined') {
        const storedUser = sessionStorage.getItem(AUTH_USER_KEY);
        const storedToken = sessionStorage.getItem(AUTH_TOKEN_KEY);
        const storedPerms = sessionStorage.getItem(AUTH_PERMISSIONS_KEY);
        if (storedUser && storedToken && isTokenValid(storedToken)) {
          const user = JSON.parse(storedUser) as AuthenticatedUser;
          const permissions = storedPerms ? (JSON.parse(storedPerms) as PermissionMap) : {};
          return { user, token: storedToken, permissions, isAuthenticated: true };
        }
        // If token is missing, expired, or invalid, clear sessionStorage
        sessionStorage.removeItem(AUTH_USER_KEY);
        sessionStorage.removeItem(AUTH_TOKEN_KEY);
        sessionStorage.removeItem(AUTH_PERMISSIONS_KEY);
      }
    } catch (e) {
      console.warn('Failed to load initial session from storage', e);
    }
  }
  return { user: null, token: null, permissions: {}, isAuthenticated: false };
};

const initialAuth = getStoredAuthState();

export const useAuthStore = create<AuthState>((set, get) => ({
  user: initialAuth.user,
  token: initialAuth.token,
  permissions: initialAuth.permissions,
  isAuthenticated: initialAuth.isAuthenticated,

  setUser: (user: AuthenticatedUser, token?: string, permissions?: PermissionMap) => {
    const valid = isTokenValid(token || null);
    const nextPerms = permissions || get().permissions || {};
    if (Platform.OS === 'web') {
      try {
        if (typeof sessionStorage !== 'undefined') {
          if (valid && token) {
            sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
            sessionStorage.setItem(AUTH_TOKEN_KEY, token);
            sessionStorage.setItem(AUTH_PERMISSIONS_KEY, JSON.stringify(nextPerms));
          } else {
            sessionStorage.removeItem(AUTH_USER_KEY);
            sessionStorage.removeItem(AUTH_TOKEN_KEY);
            sessionStorage.removeItem(AUTH_PERMISSIONS_KEY);
          }
        }
        // Always ensure persistent localStorage does not hold sensitive tokens
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(AUTH_USER_KEY);
          localStorage.removeItem(AUTH_TOKEN_KEY);
        }
      } catch (e) {
        console.warn('Failed to persist session to sessionStorage', e);
      }
    }
    setRuntimeAuthToken(valid ? (token || null) : null);
    set({
      user: valid ? user : null,
      token: valid ? (token || null) : null,
      permissions: valid ? nextPerms : {},
      isAuthenticated: valid,
    });
  },

  setPermissions: (permissions: PermissionMap) => {
    if (Platform.OS === 'web') {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.setItem(AUTH_PERMISSIONS_KEY, JSON.stringify(permissions || {}));
        }
      } catch (e) {
        console.warn('Failed to persist permissions to sessionStorage', e);
      }
    }
    set({ permissions: permissions || {} });
  },

  hasPermission: (screenCode: string, action: PermissionAction = 'canView') => {
    const { user, permissions } = get();
    if (!user) return false;
    const perm = permissions[screenCode];
    if (!perm) return false;
    return Boolean(perm[action]);
  },

  logout: () => {
    setRuntimeAuthToken(null);
    if (Platform.OS === 'web') {
      try {
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem(AUTH_USER_KEY);
          sessionStorage.removeItem(AUTH_TOKEN_KEY);
          sessionStorage.removeItem(AUTH_PERMISSIONS_KEY);
        }
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(AUTH_USER_KEY);
          localStorage.removeItem(AUTH_TOKEN_KEY);
        }
      } catch (e) {
        console.warn('Failed to clear session from storage', e);
      }
    }
    set({ user: null, token: null, permissions: {}, isAuthenticated: false });
  },

  loadStoredSession: () => {
    const stored = getStoredAuthState();
    set(stored);
  },
}));

/**
 * Convenience hook for any screen to get all 6 action flags at once:
 * const { canView, canAdd, canEdit, canDelete, canPrint, canApprove } = useScreenPermission('POS_BAYS');
 */
export function useScreenPermission(screenCode: string) {
  const hasPermission = useAuthStore((state) => state.hasPermission);
  return {
    canView: hasPermission(screenCode, 'canView'),
    canAdd: hasPermission(screenCode, 'canAdd'),
    canEdit: hasPermission(screenCode, 'canEdit'),
    canDelete: hasPermission(screenCode, 'canDelete'),
    canPrint: hasPermission(screenCode, 'canPrint'),
    canApprove: hasPermission(screenCode, 'canApprove'),
  };
}
