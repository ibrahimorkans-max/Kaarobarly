import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { AUTH, AuthButton, AuthError, AuthField, AuthLink, AuthOptions, AuthOr, AuthShell } from '@/components/auth-art';
import { useAuth } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { socialOptions, useSigninOptions } from '@/lib/signin';
import { local } from '@/lib/storage';

/** Sign in with email or WhatsApp number and password, with Google or Facebook, or with a code. */
export default function Login() {
  const { signIn } = useAuth();
  const o = useSigninOptions();
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    // first launch on this device: show the introduction once
    local
      .get<boolean>('kaarobarly.onboarded')
      .then((seen) => !seen && router.replace('/onboarding'))
      .catch(() => {});
  }, []);

  async function submit() {
    setError('');
    if (!login.trim() || !password) return setError('Enter your email or WhatsApp number, and your password.');
    setBusy(true);
    try {
      await signIn(login.trim(), password);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const code = (channel: 'email' | 'whatsapp') => () => router.push({ pathname: '/forgot', params: { mode: 'login', channel, login } });
  const other = [
    ...socialOptions(o, setError),
    ...(o.codeLogin && o.whatsapp ? [{ icon: 'logo-whatsapp' as const, color: '#1FAF57', label: 'WhatsApp code', onPress: code('whatsapp') }] : []),
    ...(o.codeLogin && o.email ? [{ icon: 'mail' as const, color: AUTH.accent, label: 'Email code', onPress: code('email') }] : []),
  ];

  return (
    <AuthShell
      title="Welcome Back!"
      subtitle="Let's get you signed in"
      headline={o.loginHeadline}
      back={false}
      footer={o.signupOpen ? <AuthLink text="Don't have an account?" link="Sign up" onPress={() => router.push('/signup')} /> : undefined}>
      <AuthOptions items={other} />
      {!!other.length && <AuthOr />}
      <AuthField label="Email or WhatsApp number" value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="username" />
      <AuthField label="Password" password value={password} onChangeText={setPassword} autoComplete="current-password" onSubmitEditing={submit} returnKeyType="go" />
      <View style={{ alignItems: 'flex-end' }}>
        <Text accessibilityRole="link" onPress={() => router.push({ pathname: '/forgot', params: { mode: 'reset', login } })} style={{ color: AUTH.accent, fontWeight: '700', fontSize: 14, paddingVertical: 4 }}>
          {tr('Forgot Password?')}
        </Text>
      </View>
      <AuthError text={error} />
      <AuthButton title="Login" onPress={submit} loading={busy} />
    </AuthShell>
  );
}
