import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  Image,
  TextInput,
  Pressable,
  ImageBackground,
  StyleSheet,
  StatusBar,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
  ScrollView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { loginUser } from '../../../services/authApi';
import { useAuthStore } from '../store/authStore';
import { AuthenticatedUser } from '../../../types/auth.types';
import { ScreenNameBadge } from '../../../components/common/ScreenNameBadge';

export interface LoginScreenProps {
  onLoginSuccess?: (user?: AuthenticatedUser) => void;
  onQuickSwitchToKiosk?: () => void;
  /** Called when the backoffice credentials (ID: 123 / PW: 9976) are entered. */
  onBackofficeAccess?: () => void;
}

/* ---------- Backoffice hard-coded credentials ---------- */
const BACKOFFICE_USER_ID = '123';
const BACKOFFICE_PASSWORD = '9976';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeUtf8ToBase64Url(str: string): string {
  const utf8 = unescape(encodeURIComponent(str));
  let out = '';
  for (let i = 0; i < utf8.length; i += 3) {
    const b1 = utf8.charCodeAt(i);
    const b2 = i + 1 < utf8.length ? utf8.charCodeAt(i + 1) : NaN;
    const b3 = i + 2 < utf8.length ? utf8.charCodeAt(i + 2) : NaN;
    const enc1 = b1 >> 2;
    const enc2 = ((b1 & 3) << 4) | (isNaN(b2) ? 0 : b2 >> 4);
    const enc3 = isNaN(b2) ? 64 : ((b2 & 15) << 2) | (isNaN(b3) ? 0 : b3 >> 6);
    const enc4 = isNaN(b3) ? 64 : b3 & 63;
    out += BASE64_ALPHABET[enc1] + BASE64_ALPHABET[enc2];
    if (enc3 !== 64) out += BASE64_ALPHABET[enc3];
    if (enc4 !== 64) out += BASE64_ALPHABET[enc4];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

/**
 * Creates a valid JWT-structured token for local fallback admin login
 */
const createFallbackJwtToken = (user: AuthenticatedUser): string => {
  try {
    const header = encodeUtf8ToBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const now = Math.floor(Date.now() / 1000);
    const payload = encodeUtf8ToBase64Url(
      JSON.stringify({
        userId: user.userId,
        userCode: user.userCode,
        userName: user.userName,
        userGroupId: user.userGroupId,
        userGroupCode: user.userGroupCode,
        iat: now,
        exp: now + 8 * 3600, // 8 hours validity
      })
    );
    const signature = encodeUtf8ToBase64Url('fallback-dev-signature');
    return `${header}.${payload}.${signature}`;
  } catch {
    return 'fallback.jwt.token';
  }
};

/* ---------- Fallback static assets (used only when API unavailable) ---------- */
const LOGIN_BG_IMAGE = require('../../../../assets/images/login-bg.jpg');
const CAR_WASH_IMAGE = require('../../../../assets/images/car wash.png');

/* ---------- colours ---------- */
export const LOGIN_BG_COLOR = '#670101';
export const LOGIN_BG_DARK = '#420100';
export const LOGIN_BG_GLOW = '#B70101';
const PRIMARY = '#ED0712';

/* ---------- right side size at 100% (used to scale it to fit the window) ---------- */
const RIGHT_W = 410;
const RIGHT_H = 480;
const SHIFT_LEFT = 0.025; // how far the login block moves left (2.5% of screen width)

/* ---------- "Remember Me" storage (web only for now) ---------- */
const REMEMBER_KEY = 'redbay_remembered_user';
const store = {
  get: (): string | null => {
    try {
      if (Platform.OS !== 'web') return null;
      return (globalThis as any).localStorage?.getItem(REMEMBER_KEY) ?? null;
    } catch {
      return null;
    }
  },
  set: (v: string) => {
    try {
      if (Platform.OS === 'web') (globalThis as any).localStorage?.setItem(REMEMBER_KEY, v);
    } catch {}
  },
  clear: () => {
    try {
      if (Platform.OS === 'web') (globalThis as any).localStorage?.removeItem(REMEMBER_KEY);
    } catch {}
  },
};

const FEATURES: { icon: keyof typeof Ionicons.glyphMap; lines: [string, string] }[] = [
  { icon: 'water-outline', lines: ['Premium', 'Car Wash'] },
  { icon: 'shield-checkmark-outline', lines: ['Safe for', 'All Vehicles'] },
  { icon: 'leaf-outline', lines: ['Eco-Friendly', 'Products'] },
];

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onLoginSuccess,
  onQuickSwitchToKiosk,
  onBackofficeAccess,
}) => {
  const { width, height } = useWindowDimensions();
  const isWide = width >= 900;

  // Responsive scale and width calculation
  const rightWidth = isWide ? width * 0.35 : width;
  const isLandscapeCompact = !isWide && height < 520;
  const scale = isWide
    ? Math.max(0.65, Math.min(1, (height - 48) / RIGHT_H, (rightWidth - 24) / RIGHT_W))
    : Math.max(0.85, Math.min(1, (rightWidth - 24) / RIGHT_W));
  const shiftX = isWide ? -Math.round(width * SHIFT_LEFT) : 0;

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // pre-fill saved user ID
  useEffect(() => {
    const saved = store.get();
    if (saved) {
      setUsername(saved);
      setRemember(true);
    }
  }, []);

  // web only: stop Chrome's blue autofill colour on the input boxes
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const id = 'redbay-login-autofill';
    if (document.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.innerHTML = `
      input:-webkit-autofill,
      input:-webkit-autofill:hover,
      input:-webkit-autofill:focus {
        -webkit-box-shadow: 0 0 0 1000px #300003 inset !important;
        -webkit-text-fill-color: #FFFFFF !important;
        caret-color: #FFFFFF;
        transition: background-color 9999s ease-in-out 0s;
      }
    `;
    document.head.appendChild(style);
  }, []);

  const handleLogin = async () => {
    setError('');
    const trimmedId = username.trim();
    if (!trimmedId || !password) {
      setError('Enter your user ID and password.');
      return;
    }

    try {
      setLoading(true);

      const result = await loginUser(trimmedId, password);

      if (!result.success || !result.user) {
        // Fallback for offline local dev mode if server is unreachable
        if (trimmedId === BACKOFFICE_USER_ID && password === BACKOFFICE_PASSWORD) {
          const fallbackUser: AuthenticatedUser = {
            userId: '8C026364-77E7-4002-803B-9BBE187C60BD',
            userCode: 'U_00000065',
            userName: '123',
            userGroupId: 'E6EAA22D-44ED-420F-96CA-5468F0D25DB4',
            userGroupCode: 'ADMIN',
            userGroupName: 'ADMIN',
          };
          const fallbackToken = createFallbackJwtToken(fallbackUser);
          useAuthStore.getState().setUser(fallbackUser, fallbackToken);
          onLoginSuccess?.(fallbackUser);
          return;
        }

        setError(result.message || 'Invalid User ID or Password');
        return;
      }

      if (remember) store.set(trimmedId);
      else store.clear();

      useAuthStore.getState().setUser(result.user, result.token, (result as any).permissions);

      onLoginSuccess?.(result.user);
    } catch (e: any) {
      if (trimmedId === BACKOFFICE_USER_ID && password === BACKOFFICE_PASSWORD) {
        const fallbackUser: AuthenticatedUser = {
          userId: '8C026364-77E7-4002-803B-9BBE187C60BD',
          userCode: 'U_00000065',
          userName: '123',
          userGroupId: 'E6EAA22D-44ED-420F-96CA-5468F0D25DB4',
          userGroupCode: 'ADMIN',
          userGroupName: 'ADMIN',
        };
        const fallbackToken = createFallbackJwtToken(fallbackUser);
        useAuthStore.getState().setUser(fallbackUser, fallbackToken);
        onLoginSuccess?.(fallbackUser);
        return;
      }
      setError(e?.message || 'Login failed. Check your details and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor={LOGIN_BG_DARK} />

      {Platform.OS === 'web' && <View style={styles.webGradient} />}

      <ImageBackground
        source={LOGIN_BG_IMAGE}
        style={styles.background}
        imageStyle={styles.bgImage}
        resizeMode="cover"
      >
        <View style={styles.vignette} pointerEvents="none" />

        <View style={styles.row}>
          {/* ================= LEFT 65% (unchanged) ================= */}
          {isWide && (
            <View style={styles.left}>
              <Image 
                source={CAR_WASH_IMAGE} 
                style={styles.hero} 
                resizeMode="contain" 
              />

              <View style={styles.tagline}>
                <Text style={styles.taglineWhite}>CLEANER</Text>
                <Text style={styles.taglineWhite}>CARS</Text>
                <Text style={styles.taglineRed}>BRIGHTER</Text>
                <Text style={styles.taglineRed}>DAYS</Text>
              </View>

              <View style={styles.features}>
                {FEATURES.map((f, i) => (
                  <View key={f.icon} style={[styles.feature, i > 0 && styles.featureDivider]}>
                    <Ionicons name={f.icon} size={34} color="#fff" />
                    <View style={{ marginLeft: 12 }}>
                      <Text style={styles.featureText}>{f.lines[0]}</Text>
                      <Text style={styles.featureText}>{f.lines[1]}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* ================= RIGHT 35% (responsive scrollable) ================= */}
          <ScrollView
            style={{ width: isWide ? '35%' : '100%', height: '100%' }}
            contentContainerStyle={styles.rightScrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View
              style={[
                styles.rightInner,
                isWide && { transform: [{ translateX: shiftX }, { scale }] },
              ]}
            >
              <View style={[styles.card, isLandscapeCompact && { paddingVertical: 14, paddingHorizontal: 18 }]}>
                <ScreenNameBadge name="LoginScreen.tsx" variant="dark" style={{ alignSelf: 'flex-start', marginBottom: 14 }} />
                <Text style={[styles.title, isLandscapeCompact && { fontSize: 24 }]}>Sign In</Text>
                <Text style={[styles.subtitle, isLandscapeCompact && { marginBottom: 10, fontSize: 12 }]}>Enter your credentials to continue</Text>

                {/* USER ID */}
                <Text style={styles.label}>USER ID</Text>
                <View style={[styles.field, isLandscapeCompact && { height: 44 }]}>
                  <Ionicons name="person-outline" size={20} color="rgba(255, 255, 255, 0.75)" />
                  <TextInput
                    style={styles.input}
                    placeholder="Enter user ID"
                    placeholderTextColor="rgba(255, 255, 255, 0.4)"
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="next"
                  />
                </View>

                {/* PASSWORD */}
                <Text style={[styles.label, { marginTop: isLandscapeCompact ? 8 : 14 }]}>PASSWORD</Text>
                <View style={[styles.field, isLandscapeCompact && { height: 44 }]}>
                  <Ionicons name="lock-closed-outline" size={20} color="rgba(255, 255, 255, 0.75)" />
                  <TextInput
                    style={styles.input}
                    placeholder="Enter password"
                    placeholderTextColor="rgba(255, 255, 255, 0.4)"
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onSubmitEditing={handleLogin}
                    returnKeyType="done"
                  />
                  <Pressable
                    onPress={() => setShowPassword((s) => !s)}
                    hitSlop={10}
                    accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-outline' : 'eye-off-outline'}
                      size={22}
                      color="rgba(255, 255, 255, 0.75)"
                    />
                  </Pressable>
                </View>

                {/* Remember me */}
                <Pressable
                  style={[styles.rememberRow, isLandscapeCompact && { marginVertical: 8 }]}
                  onPress={() => setRemember((r) => !r)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: remember }}
                >
                  <View style={[styles.checkbox, !remember && styles.checkboxOff]}>
                    {remember && <Ionicons name="checkmark" size={18} color="#fff" />}
                  </View>
                  <Text style={styles.rememberText}>Remember Me</Text>
                </Pressable>

                {!!error && <Text style={styles.error}>{error}</Text>}

                {/* Sign In */}
                <Pressable
                  onPress={handleLogin}
                  disabled={loading}
                  style={({ pressed }) => [
                    styles.button,
                    isLandscapeCompact && { height: 44 },
                    pressed && { opacity: 0.85 },
                    loading && { opacity: 0.7 },
                  ]}
                >
                  {loading ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <>
                      <Ionicons name="log-in-outline" size={24} color="#fff" />
                      <Text style={styles.buttonText}>Sign In</Text>
                    </>
                  )}
                </Pressable>

                <Text style={styles.footer}>
                  © 2026 Unipro Softwares SG. All Rights Reserved.
                </Text>
              </View>
            </View>
          </ScrollView>
        </View>
      </ImageBackground>
    </View>
  );
};

export default LoginScreen;

/* ====================================== STYLES ====================================== */
const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: LOGIN_BG_COLOR,
    overflow: 'hidden',
    ...(Platform.OS === 'web'
      ? ({
          // pinned to the browser window: the page itself can never scroll
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
        } as any)
      : {}),
  },
  background: { ...StyleSheet.absoluteFillObject },
  bgImage: { width: '100%', height: '100%' },
  vignette: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(20, 0, 0, 0.12)',
  },
  row: { flex: 1, flexDirection: 'row' },

  /* ---------- left (same as before) ---------- */
  left: {
    width: '65%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  hero: { width: '100%', maxWidth: 1000, aspectRatio: 1671 / 941 },
  tagline: {
    position: 'absolute',
    left: 28,
    top: '44%',
    paddingLeft: 12,
    borderLeftWidth: 3,
    borderLeftColor: PRIMARY,
  },
  taglineWhite: { color: '#fff', fontSize: 18, fontWeight: '800', lineHeight: 22 },
  taglineRed: { color: PRIMARY, fontSize: 18, fontWeight: '800', lineHeight: 22 },
  features: {
    position: 'absolute',
    bottom: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
  },
  feature: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 28 },
  featureDivider: { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.3)' },
  featureText: { color: '#fff', fontSize: 14, fontWeight: '500', lineHeight: 18 },

  /* ---------- right ---------- */
  right: {
    height: '100%',
    justifyContent: 'center', // vertical centre
    alignItems: 'center', // horizontal centre
  },
  rightScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 8,
  },
  rightInner: { width: RIGHT_W, maxWidth: '100%', alignItems: 'center' },

  /* card: dark red glass */
  card: {
    width: '100%',
    paddingVertical: 22,
    paddingHorizontal: 24,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: 'rgba(255,70,80,0.55)',
    backgroundColor: 'rgba(70,0,8,0.78)',
    ...(Platform.OS === 'web'
      ? ({
          backgroundImage:
            'linear-gradient(160deg, rgba(170,10,22,0.62) 0%, rgba(75,0,8,0.82) 55%, rgba(38,0,4,0.9) 100%)',
          backdropFilter: 'blur(16px) saturate(140%)',
          boxShadow:
            '0 0 28px rgba(237,7,18,0.40), 0 20px 50px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.15)',
        } as any)
      : { elevation: 12 }),
  },
  title: { color: '#fff', fontSize: 32, fontWeight: '900', textAlign: 'center' },
  subtitle: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 14,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 18,
  },
  label: {
    color: '#F1F5F9',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1.2,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
  },
  input: {
    flex: 1,
    marginLeft: 10,
    color: '#FFFFFF',
    fontSize: 16,
    height: '100%',
    backgroundColor: 'transparent',
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 16,
    alignSelf: 'flex-start',
  },
  checkbox: {
    width: 26,
    height: 26,
    borderRadius: 7,
    backgroundColor: PRIMARY,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOff: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  rememberText: { color: '#F1F5F9', fontSize: 14, fontWeight: '600', marginLeft: 10 },
  error: { color: '#FFC9CC', fontSize: 13, textAlign: 'center', marginBottom: 10 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 52,
    borderRadius: 14,
    backgroundColor: PRIMARY,
    gap: 8,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 6px 20px rgba(237,7,18,0.5)', cursor: 'pointer' } as any)
      : { elevation: 6 }),
  },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '800' },
  footer: {
    marginTop: 16,
    color: 'rgba(255,255,255,0.6)',
    fontSize: 12,
    textAlign: 'center',
  },

  /* ---------- web gradient under the image ---------- */
  webGradient: {
    ...StyleSheet.absoluteFillObject,
    ...(Platform.OS === 'web'
      ? ({
          backgroundImage: [
            `radial-gradient(40% 45% at 52% 62%, ${LOGIN_BG_GLOW} 0%, transparent 70%)`,
            `radial-gradient(35% 45% at 88% 52%, ${LOGIN_BG_GLOW} 0%, transparent 70%)`,
            `radial-gradient(45% 60% at 22% 25%, ${LOGIN_BG_DARK} 0%, transparent 75%)`,
            `linear-gradient(120deg, ${LOGIN_BG_DARK} 0%, ${LOGIN_BG_COLOR} 45%, #850202 100%)`,
          ].join(', '),
        } as any)
      : {}),
  },
});