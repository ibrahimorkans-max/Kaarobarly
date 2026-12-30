import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { AUTH, AuthButton, AuthError, AuthField, AuthLink, AuthOptions, AuthPair, AuthShell, CodeBoxes } from '@/components/auth-art';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import type { User } from '@/lib/shared';
import { useSigninOptions } from '@/lib/signin';

type Channel = 'email' | 'whatsapp';

/**
 * Forgot password (mode=reset) or sign in with a code (mode=login): get a code by WhatsApp or
 * email, then enter it (and a new password when resetting). Ends signed in. Someone who cannot
 * receive a code asks support, who makes one in the owner panel; it is entered here the same way.
 */
export default function Forgot() {
  const params = useLocalSearchParams<{ mode?: string; channel?: string; login?: string }>();
  const mode = params.mode === 'login' ? 'login' : 'reset';
  const { adoptSession } = useAuth();
  const o = useSigninOptions();
  const [channel, setChannel] = useState<Channel>(params.channel === 'whatsapp' ? 'whatsapp' : 'email');
  const [login, setLogin] = useState(params.login ?? '');
  const [step, setStep] = useState<1 | 2>(1);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // only the ways the owner has connected
    if (o.ready && !o[channel]) setChannel(o.email ? 'email' : 'whatsapp');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.ready]);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send() {
    setError('');
    if (!login.trim()) return setError(channel === 'whatsapp' ? 'Enter your WhatsApp number' : 'Enter your email');
    setBusy(true);
    try {
      const r = await api<{ sentTo: string }>('/auth/code', { auth: false, body: { login: login.trim(), purpose: mode, channel } });
      setSentTo(r.sentTo);
      setStep(2);
      setWait(30);
      setCode('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function finish(v = code) {
    setError('');
    if (v.length !== 6) return setError('Enter the 6-digit code');
    if (mode === 'reset' && password.length < 8) return setError('Choose a new password of at least 8 characters');
    if (mode === 'reset' && password !== confirm) return setError('The two passwords are not the same');
    setBusy(true);
    try {
      const s = await api<{ accessToken: string; refreshToken: string; user: User }>(mode === 'reset' ? '/auth/reset' : '/auth/login-code', {
        auth: false,
        body: { login: login.trim(), code: v, ...(mode === 'reset' ? { password } : {}), deviceName: `${Platform.OS} app` },
      });
      await adoptSession(s);
    } catch (e: any) {
      setError(e.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  /** a code that support gave them */
  function haveCode() {
    setError('');
    if (!login.trim()) return setError('Enter your email or WhatsApp number');
    setSentTo('');
    setCode('');
    setStep(2);
  }

  const none = o.ready && !o.email && !o.whatsapp;
  const wa = o.supportWhatsApp.replace(/\D/g, '').replace(/^0(?=3)/, '92');
  const support = [
    ...(wa ? [{ icon: 'logo-whatsapp' as const, color: '#1FAF57', label: 'WhatsApp support', onPress: () => void Linking.openURL(`https://wa.me/${wa}?text=${encodeURIComponent('I forgot my Tijar password. Please send me a reset code.')}`) }] : []),
    ...(o.supportEmail ? [{ icon: 'mail' as const, color: AUTH.accent, label: 'Email support', onPress: () => void Linking.openURL(`mailto:${o.supportEmail}?subject=${encodeURIComponent('Tijar password reset')}`) }] : []),
  ];
  const back = <AuthLink text="Remembered your password?" link="Login" onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))} />;
  if (step === 1)
    return (
      <AuthShell title={mode === 'reset' ? 'Forgot Password?' : 'Sign in with a code'} subtitle={none ? (support.length ? 'Contact us and we will give you a reset code' : 'Ask Tijar support or your business owner for a reset code') : mode === 'reset' ? "No worries! We'll send you a code to reset it" : "We'll send a one-time code, no password needed"} headline={o.loginHeadline} footer={back}>
        {none ? (
          <>
            <AuthOptions items={support} />
            <AuthField label="Email or WhatsApp number" value={login} onChangeText={setLogin} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} onSubmitEditing={haveCode} />
            <AuthError text={error} />
            <AuthButton title="I have a code" onPress={haveCode} />
          </>
        ) : (
          <>
            {o.email && o.whatsapp && (
              <View style={{ flexDirection: 'row', backgroundColor: AUTH.accentSoft, borderRadius: 14, padding: 4 }}>
                {(['email', 'whatsapp'] as Channel[]).map((c) => (
                  <Pressable key={c} accessibilityRole="tab" accessibilityState={{ selected: channel === c }} onPress={() => setChannel(c)} style={{ flex: 1, height: 42, borderRadius: 11, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: channel === c ? '#fff' : 'transparent' }}>
                    <Ionicons name={c === 'email' ? 'mail-outline' : 'logo-whatsapp'} size={18} color={channel === c ? (c === 'email' ? AUTH.accent : '#25D366') : AUTH.sub} />
                    <Text style={{ fontWeight: '800', color: channel === c ? AUTH.text : AUTH.sub }}>{tr(c === 'email' ? 'Email' : 'WhatsApp')}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <AuthField
              label={channel === 'whatsapp' ? 'WhatsApp number' : 'Email Address'}
              value={login}
              onChangeText={setLogin}
              keyboardType={channel === 'whatsapp' ? 'phone-pad' : 'email-address'}
              autoCapitalize="none"
              autoCorrect={false}
              onSubmitEditing={send}
            />
            <AuthError text={error} />
            <AuthButton title="Send code" onPress={send} loading={busy} disabled={!o.ready} />
            {mode === 'reset' && (
              <Text accessibilityRole="button" onPress={haveCode} style={{ color: AUTH.accent, fontWeight: '700', textAlign: 'center' }}>
                {tr('I have a code')}
              </Text>
            )}
            {mode === 'reset' && !!support.length && (
              <>
                <Text style={{ color: AUTH.sub, textAlign: 'center', fontSize: 13 }}>{tr('Cannot get a code? Contact us')}</Text>
                <AuthOptions items={support} />
              </>
            )}
          </>
        )}
      </AuthShell>
    );

  return (
    <AuthShell title={mode === 'reset' ? 'Set a new password' : 'Enter the code'} subtitle={sentTo ? `${tr('If this account exists, a 6-digit code is on its way to')} ${sentTo}` : 'Enter the 6-digit code'} headline={o.loginHeadline}>
      <CodeBoxes value={code} onChange={setCode} onDone={mode === 'login' ? finish : undefined} />
      {mode === 'reset' && (
        <AuthPair>
          <AuthField label={`${tr('New password')} (8+)`} password value={password} onChangeText={setPassword} autoComplete="new-password" />
          <AuthField label="Confirm password" password value={confirm} onChangeText={setConfirm} autoComplete="new-password" onSubmitEditing={() => finish()} />
        </AuthPair>
      )}
      <AuthError text={error} />
      <AuthButton title={mode === 'reset' ? 'Reset password' : 'Sign in'} onPress={() => finish()} loading={busy} disabled={code.length !== 6} />
      <View style={{ alignItems: 'center', gap: 10 }}>
        {!sentTo ? null : wait > 0 ? (
          <Text style={{ color: AUTH.sub }}>
            {tr('Resend code in')} 0:{String(wait).padStart(2, '0')}
          </Text>
        ) : (
          <Text accessibilityRole="button" onPress={send} style={{ color: AUTH.accent, fontWeight: '800' }}>
            {tr('Resend code')}
          </Text>
        )}
        <Text accessibilityRole="button" onPress={() => setStep(1)} style={{ color: AUTH.sub, fontWeight: '700' }}>
          {tr(none ? 'Back' : channel === 'whatsapp' ? 'Change number' : 'Change email')}
        </Text>
      </View>
    </AuthShell>
  );
}
