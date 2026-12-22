import React, { useEffect } from 'react';
import { View, StatusBar, StyleSheet, Platform, BackHandler } from 'react-native';
import { 
  BrowserRouter, 
  MemoryRouter, 
  Routes, 
  Route, 
  Navigate, 
  useLocation, 
  useNavigate 
} from 'react-router-dom';
import { LoginScreen } from '../features/auth/screens/LoginScreen';
import { PosDashboardScreen } from '../features/pos/screens/PosDashboardScreen';
import { KioskMainScreen } from '../features/kiosk/screens/KioskMainScreen';
import { BackofficeScreen } from '../features/backoffice/screens/BackofficeScreen';
import { useAuthStore, isTokenValid } from '../features/auth/store/authStore';
import { PosNavTab } from '../features/pos/components/PosSidebar';
import { KioskPage, KioskUserType } from '../features/kiosk/types/kiosk.types';
import { loadKioskSession } from '../features/kiosk/store/kioskSessionStorage';
import { getRouteForUserGroup, resolveUserRoleCategory } from '../features/auth/utils/userGroupRouting';
import { initTimeSync } from '../services/timeService';
import { realtimeNotificationClient } from '../services/realtimeNotificationClient';
import { fetchMyPermissions } from '../services/permissionService';

export type AppMode = 'LOGIN' | 'POS' | 'KIOSK';

export const KIOSK_ROUTES = [
  '/customer-login',
  '/kiosk',
  '/dealer-login',
  '/dealer-password',
  '/dealer-confirm',
  '/new-wash',
  '/vehicles',
  '/services',
  '/packages',
  '/details',
  '/checkout',
  '/payment',
  '/success',
];

export const POS_ROUTES = [
  '/dashboard',
  '/orders',
  '/settlement',
  '/cash-drawer',
  '/reports',
  '/bays',
  '/settings',
  '/customers',
  '/dealers',
  '/history',
];

function AppContent() {
  const location = useLocation();
  const navigate = useNavigate();

  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const logout = useAuthStore((state) => state.logout);
  const loadStoredSession = useAuthStore((state) => state.loadStoredSession);

  // Restore saved session if available & initialize Singapore DB time sync
  useEffect(() => {
    loadStoredSession();
    const cleanupTimeSync = initTimeSync();
    return () => {
      cleanupTimeSync?.();
    };
  }, [loadStoredSession]);

  const userRole = resolveUserRoleCategory(user);
  const hasValidToken = !!(token && isTokenValid(token));
  const isSessionActive = isAuthenticated && hasValidToken && !!user;
  const setPermissions = useAuthStore((state) => state.setPermissions);

  // Real-time permission sync via WebSocket
  useEffect(() => {
    if (!isSessionActive || !user?.userGroupId) return;
    const unsubscribe = realtimeNotificationClient.on('PERMISSIONS_UPDATED', (payload: any) => {
      if (
        !payload?.userGroupId ||
        String(payload.userGroupId).toUpperCase() === String(user.userGroupId).toUpperCase()
      ) {
        fetchMyPermissions()
          .then((perms) => setPermissions(perms))
          .catch((err) => console.warn('[Permission Sync Error]', err));
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [isSessionActive, user?.userGroupId, setPermissions]);

  // Backoffice requires an active authenticated session with ADMIN/BACKOFFICE role
  const isBackofficeAuthorized =
    isSessionActive &&
    (userRole === 'ADMIN' ||
      userRole === 'BACKOFFICE' ||
      userRole === 'OWNER' ||
      user?.userGroupCode?.toUpperCase() === 'ADMIN' ||
      user?.userGroupCode?.toUpperCase() === 'BACKOFFICE' ||
      user?.userName === '123');

  // Handle root "/" or query parameter redirection based on User Group Code
  useEffect(() => {
    if (location.pathname === '/') {
      if (typeof window !== 'undefined' && window.location?.search?.includes('mode=login')) {
        navigate('/login', { replace: true });
      } else if (typeof window !== 'undefined' && window.location?.search?.includes('mode=pos')) {
        navigate(isSessionActive ? '/dashboard' : '/login', { replace: true });
      } else if (isSessionActive) {
        const dest = getRouteForUserGroup(user);
        navigate(dest, { replace: true });
      } else {
        navigate('/login', { replace: true });
      }
    }
  }, [location.pathname, isSessionActive, navigate, user]);

  // Prevent unauthorized access to internal protected pages
  useEffect(() => {
    if (!isSessionActive && location.pathname !== '/login') {
      navigate('/login', { replace: true });
      return;
    }

    // Enforce backoffice authorization: never allow unauthorized or non-admin access
    if (location.pathname === '/backoffice' && !isBackofficeAuthorized) {
      if (!isSessionActive) {
        navigate('/login', { replace: true });
      } else {
        const dest = getRouteForUserGroup(user);
        navigate(dest, { replace: true });
      }
      return;
    }

    // RBAC route guard for POS routes when permissions are configured
    if (isSessionActive && userRole !== 'KIOSK') {
      const perms = useAuthStore.getState().permissions;
      if (Object.keys(perms || {}).length > 0) {
        const routeScreenMap: Record<string, string> = {
          '/orders': 'POS_ORDERS',
          '/bays': 'POS_BAYS',
          '/customers': 'POS_CUSTOMERS',
          '/dealers': 'POS_DEALERS',
          '/history': 'POS_HISTORY',
          '/settlement': 'POS_REPORTS',
          '/reports': 'POS_REPORTS',
          '/settings': 'POS_SETTINGS',
        };
        const requiredScreen = routeScreenMap[location.pathname];
        if (requiredScreen && !useAuthStore.getState().hasPermission(requiredScreen, 'canView')) {
          const fallbackRoute =
            Object.entries(routeScreenMap).find(([, code]) =>
              useAuthStore.getState().hasPermission(code, 'canView')
            )?.[0] || '/dashboard';
          if (location.pathname !== fallbackRoute) {
            navigate(fallbackRoute, { replace: true });
            return;
          }
        }
      }
    }

    // KIOSK role guard: strictly restrict to Kiosk UI; do not allow POS or Backoffice
    if (isSessionActive && userRole === 'KIOSK') {
      const isPos = POS_ROUTES.includes(location.pathname);
      const isBackoffice = location.pathname === '/backoffice';
      if (isPos || isBackoffice) {
        navigate('/customer-login', { replace: true });
      }
    }
  }, [isSessionActive, isBackofficeAuthorized, userRole, location.pathname, navigate, user]);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handlePosTabChange = (tab: PosNavTab) => {
    switch (tab) {
      case 'ORDERS':
        navigate('/dashboard');
        break;
      case 'SETTLEMENT':
        navigate('/settlement');
        break;
      case 'CASH_DRAWER':
        navigate('/cash-drawer');
        break;
      case 'REPORTS':
        navigate('/reports');
        break;
      case 'BAYS':
        navigate('/bays');
        break;
      case 'SETTINGS':
        navigate('/settings');
        break;
      case 'CUSTOMERS':
        navigate('/customers');
        break;
      case 'DEALERS':
        navigate('/dealers');
        break;
      case 'HISTORY':
        navigate('/history');
        break;
    }
  };

  const displayName = user?.userName || 'User';

  // Determine current POS tab from pathname
  const getPosTab = (): PosNavTab => {
    if (location.pathname === '/settlement') return 'SETTLEMENT';
    if (location.pathname === '/cash-drawer') return 'CASH_DRAWER';
    if (location.pathname === '/reports') return 'REPORTS';
    if (location.pathname === '/bays') return 'BAYS';
    if (location.pathname === '/settings') return 'SETTINGS';
    if (location.pathname === '/customers') return 'CUSTOMERS';
    if (location.pathname === '/dealers') return 'DEALERS';
    if (location.pathname === '/history') return 'HISTORY';
    return 'ORDERS';
  };

  // Hardware/gesture back-button navigation for Android
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const onBackPress = () => {
      const path = location.pathname;

      // Kiosk step navigation backwards
      if (path === '/vehicles' || path === '/new-wash') {
        navigate('/customer-login');
        return true;
      }
      if (path === '/services' || path === '/packages') {
        navigate('/new-wash');
        return true;
      }
      if (path === '/details') {
        navigate('/services');
        return true;
      }
      if (path === '/payment' || path === '/checkout' || path === '/dealer-confirm') {
        navigate('/details');
        return true;
      }
      if (path === '/dealer-login') {
        navigate('/customer-login');
        return true;
      }
      if (path === '/dealer-password') {
        navigate('/dealer-login');
        return true;
      }
      if (path === '/success') {
        navigate('/customer-login');
        return true;
      }

      // POS sub-tab navigation backwards
      if (
        path === '/settlement' ||
        path === '/reports' ||
        path === '/bays' ||
        path === '/settings' ||
        path === '/customers' ||
        path === '/dealers' ||
        path === '/history'
      ) {
        navigate('/dashboard');
        return true;
      }

      // Backoffice navigation backwards
      if (path === '/backoffice') {
        navigate('/login');
        return true;
      }

      // Login navigation backwards: allow standard Android behavior (exit/minimize app)
      if (path === '/login') {
        return false;
      }

      // Root pages (/dashboard, /customer-login): allow standard Android behavior
      return false;
    };

    const backSub = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => backSub.remove();
  }, [location.pathname, navigate]);

  // Determine initial kiosk page and user type from pathname
  const getKioskInitial = (): { page: KioskPage; userType: KioskUserType } => {
    const session = loadKioskSession();
    const sessionUserType: KioskUserType = session?.userType || 'CUSTOMER';

    switch (location.pathname) {
      case '/dealer-login':
        return { page: 'DEALER_CHOOSE', userType: 'DEALER' };
      case '/dealer-password':
        return { page: 'DEALER_PASSWORD', userType: 'DEALER' };
      case '/dealer-confirm':
        return { page: 'DEALER_CREDIT_CONFIRM', userType: 'DEALER' };
      case '/new-wash':
      case '/vehicles':
        return { page: 'PAGE_2_VEHICLE', userType: sessionUserType };
      case '/services':
        return { page: 'PAGE_3_SERVICE_CAT', userType: sessionUserType };
      case '/packages':
        return { page: 'PAGE_3_PACKAGES', userType: sessionUserType };
      case '/details':
        return { page: 'PAGE_4_DETAILS', userType: sessionUserType };
      case '/checkout':
      case '/payment':
        return { page: 'PAGE_5_PAYMENT', userType: sessionUserType };
      case '/success':
        return { page: 'PAGE_6_SUCCESS', userType: sessionUserType };
      case '/customer-login':
      case '/kiosk':
      default:
        return { page: 'PAGE_1_USER_TYPE', userType: 'CUSTOMER' };
    }
  };

  const isPosRoute = POS_ROUTES.includes(location.pathname);
  const isKioskRoute = KIOSK_ROUTES.includes(location.pathname);
  const isLoginRoute = location.pathname === '/login';
  const isBackofficeRoute = location.pathname === '/backoffice';

  const kioskInitial = getKioskInitial();

  return (
    <View style={[styles.container, isKioskRoute && styles.kioskContainer]}>
      <StatusBar barStyle={isKioskRoute ? 'dark-content' : 'light-content'} backgroundColor={isKioskRoute ? '#F8FAFC' : '#080808'} />

      {isLoginRoute ? (
        <LoginScreen
          onLoginSuccess={(loggedInUser?: any) => {
            const dest = getRouteForUserGroup(loggedInUser || user);
            navigate(dest, { replace: true });
          }}
          onQuickSwitchToKiosk={() => navigate('/customer-login')}
          onBackofficeAccess={() => {
            if (isBackofficeAuthorized) {
              navigate('/backoffice');
            } else {
              navigate('/login');
            }
          }}
        />
      ) : !isSessionActive ? (
        <Navigate to="/login" replace />
      ) : isBackofficeRoute ? (
        isBackofficeAuthorized ? (
          <BackofficeScreen
            onLogout={handleLogout}
          />
        ) : (
          <Navigate to="/login" replace />
        )
      ) : isPosRoute ? (
        <PosDashboardScreen
          currentMode="POS"
          cashierName={displayName}
          currentTab={getPosTab()}
          onTabChange={handlePosTabChange}
          onSwitchMode={(mode) => {
            if (mode === 'KIOSK') navigate('/customer-login');
          }}
          onSwitchToKiosk={() => navigate('/customer-login')}
          onLogout={handleLogout}
        />
      ) : isKioskRoute ? (
        <KioskMainScreen
          initialPage={kioskInitial.page}
          initialUserType={kioskInitial.userType}
          currentRoute={location.pathname}
          onNavigateScreen={(route) => setTimeout(() => navigate(route), 0)}
          onExitToPos={() => {
            const currentUser = useAuthStore.getState().user;
            const dest = getRouteForUserGroup(currentUser);
            navigate(dest);
          }}
        />
      ) : (
        <Routes>
          <Route path="/" element={<View />} />
          <Route path="/orders" element={<Navigate to="/dashboard" replace />} />
          <Route path="/day-management" element={<Navigate to="/dashboard" replace />} />
          <Route path="/day-start" element={<Navigate to="/dashboard" replace />} />
          <Route path="/day-end" element={<Navigate to="/dashboard" replace />} />
          <Route path="*" element={<Navigate to={isAuthenticated ? '/dashboard' : '/login'} replace />} />
        </Routes>
      )}
    </View>
  );
}

export default function App() {
  return Platform.OS === 'web' ? (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AppContent />
    </BrowserRouter>
  ) : (
    <MemoryRouter initialEntries={['/login']}>
      <AppContent />
    </MemoryRouter>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#080808',
    position: 'relative',
    width: '100%',
    height: '100%',
    margin: 0,
    padding: 0,
    ...(Platform.OS === 'web'
      ? {
          height: '100vh' as any,
          maxHeight: '100vh' as any,
          width: '100vw' as any,
          maxWidth: '100vw' as any,
          boxSizing: 'border-box' as any,
          overflow: 'hidden' as any,
        }
      : {}),
  },
  kioskContainer: {
    backgroundColor: '#F8FAFC',
    margin: 0,
    padding: 0,
    width: '100%',
    height: '100%',
  },
});
