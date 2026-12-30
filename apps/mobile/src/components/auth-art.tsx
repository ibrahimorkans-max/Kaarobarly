import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AuthCubes } from '@/components/auth-cubes';
import { LogoLockup, LogoMark } from '@/components/logo';
import { LANGS, setLang, tr, useLang } from '@/lib/i18n';

/** Colours of the sign-in pages: Tijar navy to emerald beside a white sheet. */
export const AUTH = {
  bg: '#EEF7F4',
  card: '#FFFFFF',
  accent: '#0F8A6F',
  accentDark: '#0B6F59',
  accentSoft: '#D8F1E8',
  text: '#132430',
  sub: '#6E7F88',
  border: '#D7E8E3',
  input: '#FFFFFF',
  danger: '#D92D20',
  success: '#12A15E',
};

const PANEL = ['#0F2A3B', '#0D5A55', '#0F8A6F'] as const;
/** From this width the pages are one wide card: picture on the left, form on the right. */
const SPLIT = 820;

/** Slow floating for the picture; still when the device asks for less motion. */
function Float({ children }: { children: ReactNode }) {
  const y = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let loop: Animated.CompositeAnimation | undefined;
    let gone = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((off) => {
        if (off || gone) return;
        const step = (toValue: number) => Animated.timing(y, { toValue, duration: 2600, easing: Easing.inOut(Easing.sin), useNativeDriver: Platform.OS !== 'web' });
        loop = Animated.loop(Animated.sequence([step(-9), step(0)]));
        loop.start();
      })
      .catch(() => {});
    return () => {
      gone = true;
      loop?.stop();
    };
  }, [y]);
  return <Animated.View style={{ transform: [{ translateY: y }] }}>{children}</Animated.View>;
}

/** Page frame for the sign-in pages: the brand panel with its headline, then the form on a white sheet. */
export function AuthShell({ title, subtitle, headline, children, back = true, footer }: { title: string; subtitle?: string; headline?: string; children: ReactNode; back?: boolean; footer?: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const split = width >= SPLIT;
  const say = headline || 'Bill, stock and grow your business in one place';
  const backBtn = (color: string) =>
    back ? (
      <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))} hitSlop={12} style={{ width: 36, height: 40, justifyContent: 'center' }}>
        <Ionicons name="arrow-back" size={24} color={color} />
      </Pressable>
    ) : null;
  const form = (
    <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center' }}>
      <Text accessibilityRole="header" style={{ fontSize: split ? 26 : 24, fontWeight: '800', color: AUTH.text, textAlign: 'center' }}>{tr(title)}</Text>
      {!!subtitle && <Text style={{ fontSize: 14.5, color: AUTH.sub, textAlign: 'center', marginTop: 6, lineHeight: 21 }}>{tr(subtitle)}</Text>}
      <View style={{ gap: 14, marginTop: 20 }}>{children}</View>
      {footer && <View style={{ marginTop: 20, alignItems: 'center' }}>{footer}</View>}
    </View>
  );

  if (split) {
    const cardW = Math.min(width - 64, 1080);
    const panelW = Math.round(cardW * 0.37);
    const art = Math.min(panelW * 1.12, 400);
    return (
      <LinearGradient colors={['#CFEBE1', '#A9D8CA', '#E4F4EE']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, overflow: 'hidden' }}>
        <View pointerEvents="none" style={{ position: 'absolute', right: -70, bottom: -80, opacity: 0.35 }}>
          <AuthCubes size={300} />
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 32 }}>
          <View style={{ width: cardW, minHeight: Math.min(Math.max(height - 64, 560), 660), flexDirection: 'row', borderRadius: 28, backgroundColor: PANEL[0], boxShadow: '0 30px 70px rgba(15,42,59,0.28)' } as any}>
            <LinearGradient colors={PANEL} start={{ x: 0, y: 0 }} end={{ x: 0.5, y: 1 }} style={[StyleSheet.absoluteFill, { borderRadius: 28 }]} />
            <View style={{ width: panelW, padding: 32, zIndex: 2 }} pointerEvents="none">
              <LogoLockup size={38} onDark />
              <Text style={{ color: '#fff', fontSize: 23, lineHeight: 32, fontWeight: '700', marginTop: 24 }}>{tr(say)}</Text>
              <View style={{ flex: 1, minHeight: art, justifyContent: 'center' }}>
                <View style={{ marginLeft: Math.round(panelW * 0.03) }}>
                  <Float>
                    <AuthCubes size={art} />
                  </Float>
                </View>
              </View>
            </View>
            <View style={{ flex: 1, backgroundColor: AUTH.card, borderRadius: 28, paddingTop: 20, paddingBottom: 32, paddingLeft: 84, paddingRight: 44 }}>
              <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                {backBtn(AUTH.text) ?? <View />}
                <LangButton />
              </View>
              <View style={{ flex: 1, justifyContent: 'center', paddingTop: 6 }}>{form}</View>
            </View>
          </View>
        </ScrollView>
      </LinearGradient>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: AUTH.card }}>
      <ScrollView keyboardShouldPersistTaps="handled" bounces={false} contentContainerStyle={{ flexGrow: 1 }}>
        <LinearGradient colors={PANEL} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ paddingTop: insets.top + 8, paddingHorizontal: 22, paddingBottom: 46 }}>
          <View style={{ height: 40, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {backBtn('#fff')}
              <LogoMark size={30} variant="dark" />
            </View>
            <LangButton onDark />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 8 }}>
            <Text style={{ flex: 1, color: '#fff', fontSize: 21, lineHeight: 30, fontWeight: '700' }}>{tr(say)}</Text>
            <View pointerEvents="none" style={{ marginRight: -14 }}>
              <Float>
                <AuthCubes size={Math.min(width * 0.42, 190)} />
              </Float>
            </View>
          </View>
        </LinearGradient>
        <View style={{ flexGrow: 1, marginTop: -28, backgroundColor: AUTH.card, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 26, paddingHorizontal: 24, paddingBottom: insets.bottom + 24 }}>{form}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Language picker on the sign-in pages, so the app can be read before signing in. */
function LangButton({ onDark }: { onDark?: boolean }) {
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const cur = LANGS.find((l) => l.code === lang) ?? LANGS[0];
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel="App language" onPress={() => setOpen(true)} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 34 }}>
        <Ionicons name="language-outline" size={17} color={onDark ? '#8FF0D6' : AUTH.accent} />
        <Text style={{ color: onDark ? '#fff' : AUTH.text, fontWeight: '700', fontSize: 13.5 }}>{cur.native}</Text>
        <Ionicons name="chevron-down" size={14} color={onDark ? '#D8F1E8' : AUTH.sub} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <View style={{ width: '100%', maxWidth: 340, backgroundColor: AUTH.card, borderRadius: 18, padding: 8 }}>
            {LANGS.map((l) => (
              <Pressable
                key={l.code}
                accessibilityRole="button"
                accessibilityState={{ selected: l.code === lang }}
                onPress={() => (setOpen(false), setLang(l.code))}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, paddingHorizontal: 14, borderRadius: 12, backgroundColor: l.code === lang ? AUTH.bg : pressed ? '#F3F4F6' : 'transparent' })}>
                <View>
                  <Text style={{ color: AUTH.text, fontWeight: '700', fontSize: 16 }}>{l.native}</Text>
                  {l.native !== l.name && <Text style={{ color: AUTH.sub, fontSize: 12.5 }}>{l.name}</Text>}
                </View>
                {l.code === lang && <Ionicons name="checkmark-circle" size={20} color={AUTH.accent} />}
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

/** An underlined input; its name moves above the line once there is something in it. Passwords get a show/hide eye. */
export function AuthField({ label, password, error, ...rest }: TextInputProps & { label: string; password?: boolean; error?: string }) {
  const [focus, setFocus] = useState(false);
  const [show, setShow] = useState(false);
  const up = focus || !!rest.value;
  return (
    <View>
      <Text style={{ height: 17, fontSize: 12.5, fontWeight: '600', color: error ? AUTH.danger : focus ? AUTH.accent : AUTH.sub, opacity: up ? 1 : 0 }} importantForAccessibility="no" aria-hidden>
        {tr(label)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1.5, borderColor: error ? AUTH.danger : focus ? AUTH.accent : '#B9CEC8', minHeight: 40 }}>
        <TextInput
          accessibilityLabel={label}
          placeholder={focus ? '' : tr(label)}
          placeholderTextColor={AUTH.sub}
          secureTextEntry={password && !show}
          autoCapitalize={password ? 'none' : undefined}
          style={{ flex: 1, minWidth: 0, fontSize: 16, color: AUTH.text, paddingVertical: 8, paddingHorizontal: 0, outlineStyle: 'none' } as any}
          {...rest}
          onFocus={(e) => (setFocus(true), rest.onFocus?.(e))}
          onBlur={(e) => (setFocus(false), rest.onBlur?.(e))}
        />
        {password && (
          <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} onPress={() => setShow(!show)} hitSlop={12}>
            <Ionicons name={show ? 'eye-off' : 'eye'} size={20} color={PANEL[0]} />
          </Pressable>
        )}
      </View>
      {!!error && <Text style={{ color: AUTH.danger, fontSize: 12.5, marginTop: 4 }}>{tr(error)}</Text>}
    </View>
  );
}

/** Two short fields side by side where there is room for them. */
export function AuthPair({ children }: { children: [ReactNode, ReactNode] }) {
  const wide = useWindowDimensions().width >= SPLIT;
  if (!wide) return <>{children}</>;
  return (
    <View style={{ flexDirection: 'row', gap: 22 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{children[0]}</View>
      <View style={{ flex: 1, minWidth: 0 }}>{children[1]}</View>
    </View>
  );
}

export function AuthError({ text }: { text: string }) {
  if (!text) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={{ color: AUTH.danger, textAlign: 'center', lineHeight: 20 }}>
      {tr(text)}
    </Text>
  );
}

export function AuthButton({ title, onPress, loading, disabled }: { title: string; onPress: () => void; loading?: boolean; disabled?: boolean }) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({ height: 52, borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', marginTop: 4, backgroundColor: AUTH.accentDark, opacity: off ? 0.6 : pressed ? 0.85 : 1 })}>
      <LinearGradient colors={['#0F2A3B', '#0F8A6F']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
      <Text style={{ color: '#fff', fontSize: 16, fontWeight: '800' }}>{loading ? tr('Please wait…') : tr(title)}</Text>
    </Pressable>
  );
}

export interface AuthOption {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  label: string;
  /** shown instead of the label where the icon says the rest */
  short?: string;
  onPress: () => void;
}
/** Other ways in: Google, Facebook, a code by WhatsApp or email. Shows only what the owner switched on. */
export function AuthOptions({ items }: { items: AuthOption[] }) {
  if (!items.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {items.map((i) => (
        <Pressable
          key={i.label}
          accessibilityRole="button"
          accessibilityLabel={tr(i.label)}
          onPress={i.onPress}
          style={({ pressed }) => ({ flexGrow: 1, flexBasis: 150, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, minHeight: 46, borderRadius: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: AUTH.border, opacity: pressed ? 0.7 : 1, boxShadow: '0 3px 10px rgba(15,42,59,0.06)' }) as any}>
          <Ionicons name={i.icon} size={19} color={i.color} />
          <Text style={{ color: AUTH.text, fontWeight: '700', fontSize: 13.5, flexShrink: 1 }}>{i.short ?? tr(i.label)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function AuthOr() {
  return <Text style={{ color: AUTH.sub, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>– {tr('OR')} –</Text>;
}

/** Six boxes for a one-time code; typing goes into one hidden input. */
export function CodeBoxes({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone?: (v: string) => void }) {
  const [focus, setFocus] = useState(false);
  return (
    <View>
      <TextInput
        accessibilityLabel="6-digit code"
        value={value}
        onChangeText={(t) => {
          const v = t.replace(/\D/g, '').slice(0, 6);
          onChange(v);
          if (v.length === 6) onDone?.(v);
        }}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={6}
        autoFocus
        onFocus={() => setFocus(true)}
        onBlur={() => setFocus(false)}
        style={{ position: 'absolute', opacity: 0.02, width: '100%', height: 60, zIndex: 2 } as any}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }} pointerEvents="none">
        {Array.from({ length: 6 }, (_, i) => {
          const active = focus && i === Math.min(value.length, 5);
          return (
            <View key={i} style={{ flex: 1, maxWidth: 54, height: 60, borderRadius: 14, backgroundColor: '#fff', borderWidth: 1.5, borderColor: active ? AUTH.accent : value[i] ? '#8FD8C3' : AUTH.border, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 24, fontWeight: '800', color: AUTH.text }}>{value[i] ?? ''}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export function AuthLink({ text, link, onPress }: { text: string; link: string; onPress: () => void }) {
  return (
    <Text style={{ color: AUTH.sub, fontSize: 14 }}>
      {tr(text)}{' '}
      <Text accessibilityRole="link" onPress={onPress} style={{ color: AUTH.accent, fontWeight: '800' }}>
        {tr(link)}
      </Text>
    </Text>
  );
}
