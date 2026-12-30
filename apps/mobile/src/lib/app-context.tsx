import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { tr } from './i18n';
import { Animated, Platform, StyleSheet, Text, useColorScheme } from 'react-native';
import { Alert, Platform as RNPlatform } from 'react-native';
import { api, clearSession, remoteForEngine, restoreSession, setSignedOutHandler, storeSession, storeUser } from './api';
import { engine } from './engine';
import { unregisterPush } from './push';
import { local } from './storage';
import { loadWorkspace, resetWorkspace } from './workspace';
import type { Permission, User } from './shared';

// ---------------------------------------------------------------- theme

const light = {
  dark: false,
  bg: '#EEF4F3',
  card: '#FFFFFF',
  text: '#132430',
  sub: '#6E7F88',
  border: '#E1EAE9',
  input: '#F4F8F7',
  primary: '#0F8A6F',
  onPrimary: '#FFFFFF',
  primarySoft: '#DDF3EC',
  danger: '#B42318',
  dangerSoft: '#FDE8E6',
  warn: '#9A5B00',
  warnSoft: '#FCEFD3',
  success: '#1E9E55',
  successSoft: '#E2F6EA',
  info: '#1D4ED8',
  infoSoft: '#E0E9FD',
  neutralSoft: '#E7EFEE',
};
export type Theme = typeof light;
const dark: Theme = {
  dark: true,
  bg: '#08151D',
  card: '#10222C',
  text: '#EFF6F5',
  sub: '#93A6AE',
  border: '#1D3440',
  input: '#152A35',
  primary: '#3DDBB4',
  onPrimary: '#04211A',
  primarySoft: '#0F3631',
  danger: '#FF8A7E',
  dangerSoft: '#3A1714',
  warn: '#F5B955',
  warnSoft: '#35280F',
  success: '#5FD38D',
  successSoft: '#12301E',
  info: '#8DB0FF',
  infoSoft: '#152445',
  neutralSoft: '#12262F',
};

export type ThemeMode = 'system' | 'light' | 'dark';
const ThemeCtx = createContext<{ theme: Theme; mode: ThemeMode; setMode: (m: ThemeMode) => void }>({ theme: light, mode: 'system', setMode: () => {} });

export const useTheme = () => useContext(ThemeCtx).theme;
export const useThemeMode = () => useContext(ThemeCtx);

// ---------------------------------------------------------------- auth

interface AuthState {
  user: User | null;
  ready: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** returns which ways a verification code can be sent (to show the verify screen) */
  register: (input: { businessName: string; name: string; email: string; password: string; phone?: string; referralCode?: string }) => Promise<{ email: boolean; whatsapp: boolean }>;
  /** a session from a code sign-in or a password reset */
  adoptSession: (s: { accessToken: string; refreshToken: string; user: User }) => Promise<void>;
  /** the signed-in user changed (verified email, new number) */
  updateUser: (u: User) => void;
  /** force: skip the unsynced-changes warning (used after the account was deleted) */
  signOut: (force?: boolean) => Promise<void>;
  can: (p: Permission) => boolean;
}
const AuthCtx = createContext<AuthState>(null as any);
export const useAuth = () => useContext(AuthCtx);

const deviceName = `${Platform.OS} app`;

// ---------------------------------------------------------------- toast

type ToastKind = 'success' | 'error';
const ToastCtx = createContext<(message: string, kind?: ToastKind) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
type ToastState = { toast: { message: string; kind: ToastKind } | null; opacity: Animated.Value };
const ToastStateCtx = createContext<ToastState | null>(null);

/**
 * Draws the current message. The app renders one at the root; every Modal (sheets, pickers) renders
 * its own as well, because on Android a Modal is a separate window that covers the root one.
 */
export function ToastView() {
  const s = useContext(ToastStateCtx);
  const { theme } = useContext(ThemeCtx);
  if (!s?.toast) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={[styles.toast, { opacity: s.opacity, backgroundColor: s.toast.kind === 'error' ? theme.danger : theme.success }]}>
      <Text style={[styles.toastText, { color: theme.dark ? '#0A0E13' : '#FFFFFF' }]}>{s.toast.message}</Text>
    </Animated.View>
  );
}

// ---------------------------------------------------------------- provider

/** Open the phone's copy of the data before any screen asks for it. Never blocks sign-in on failure. */
async function startOffline(user: User | null) {
  if (!user?.tenantId) return;
  const timeout = new Promise<void>((r) => setTimeout(r, 8000));
  await Promise.race([engine.start(user, remoteForEngine).catch((e) => console.warn('Offline data could not start:', e?.message ?? e)), timeout]);
}

export function AppProviders({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [toast, setToast] = useState<{ message: string; kind: ToastKind } | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    local.get<ThemeMode>('kaarobarly.theme').then((m) => m && setModeState(m));
    setSignedOutHandler(() => setUser(null));
    restoreSession()
      .then(async (u) => {
        await startOffline(u);
        setUser(u);
      })
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);

  const theme = (mode === 'system' ? system : mode) === 'dark' ? dark : light;
  const themeValue = useMemo(
    () => ({
      theme,
      mode,
      setMode: (m: ThemeMode) => {
        setModeState(m);
        local.set('kaarobarly.theme', m);
      },
    }),
    [theme, mode],
  );

  const auth = useMemo<AuthState>(
    () => ({
      user,
      ready,
      async signIn(email, password) {
        const s = await api('/auth/login', { body: { email, password, deviceName }, auth: false });
        await storeSession(s);
        await startOffline(s.user);
        setUser(s.user);
        void loadWorkspace();
      },
      async register(input) {
        const s = await api('/auth/register', { body: { ...input, deviceName }, auth: false });
        await storeSession(s);
        await startOffline(s.user);
        setUser(s.user);
        void loadWorkspace();
        return s.verify ?? { email: false, whatsapp: false };
      },
      async adoptSession(s) {
        await storeSession(s);
        await startOffline(s.user);
        setUser(s.user);
        void loadWorkspace();
      },
      updateUser(u) {
        setUser(u);
        void storeUser(u);
      },
      async signOut(force = false) {
        const waiting = engine.state.pending + engine.state.failed;
        if (waiting > 0 && !force) {
          const msg = `${waiting} change${waiting === 1 ? ' has' : 's have'} not reached the server yet and will be lost if you sign out now. Connect to the internet and let them sync first.`;
          const ok = RNPlatform.OS === 'web' ? globalThis.confirm(`Sign out anyway?\n\n${msg}`) : await new Promise<boolean>((r) => Alert.alert('Sign out anyway?', msg, [{ text: 'Cancel', style: 'cancel', onPress: () => r(false) }, { text: 'Sign out', style: 'destructive', onPress: () => r(true) }]));
          if (!ok) return;
        }
        await unregisterPush();
        await api('/auth/logout', { method: 'POST' }).catch(() => {});
        await clearSession();
        engine.wipe();
        resetWorkspace();
        setUser(null);
      },
      can: (p) => !!user?.permissions.includes(p),
    }),
    [user, ready],
  );

  const show = useCallback(
    (message: string, kind: ToastKind = 'success') => {
      if (timer.current) clearTimeout(timer.current);
      setToast({ message: tr(message), kind });
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }).start();
      timer.current = setTimeout(
        () => Animated.timing(opacity, { toValue: 0, duration: 250, useNativeDriver: true }).start(() => setToast(null)),
        kind === 'error' ? 4500 : 2500,
      );
    },
    [opacity],
  );
  const toastState = useMemo(() => ({ toast, opacity }), [toast, opacity]);

  return (
    <ThemeCtx.Provider value={themeValue}>
      <AuthCtx.Provider value={auth}>
        <ToastCtx.Provider value={show}>
          <ToastStateCtx.Provider value={toastState}>
            {children}
            <ToastView />
          </ToastStateCtx.Provider>
        </ToastCtx.Provider>
      </AuthCtx.Provider>
    </ThemeCtx.Provider>
  );
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    left: 16,
    right: 16,
    top: Platform.select({ web: 16, default: 56 }),
    padding: 14,
    borderRadius: 12,
    alignSelf: 'center',
    maxWidth: 560,
    zIndex: 1000,
    elevation: 10,
  },
  toastText: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
});
