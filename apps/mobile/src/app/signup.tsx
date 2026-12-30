import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, Text } from 'react-native';
import { AUTH, AuthButton, AuthError, AuthField, AuthLink, AuthOptions, AuthOr, AuthPair, AuthShell } from '@/components/auth-art';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { claimSocial, socialOptions, socialVerifier, useSigninOptions, type Session } from '@/lib/signin';

/**
 * Create an account: business, owner, email, WhatsApp and password. A code then confirms the email
 * or number. Someone arriving from Google or Facebook (`social`) only names the business.
 */
export default function Signup() {
  const { register, adoptSession } = useAuth();
  const o = useSigninOptions();
  const p = useLocalSearchParams<{ social?: string }>();
  const social = p.social ?? '';
  const [f, setF] = useState({ businessName: '', name: '', email: '', phone: '', password: '', confirm: '', referralCode: '' });
  const [partner, setPartner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const toLogin = () => (router.canGoBack() && !social ? router.back() : router.replace('/login'));

  useEffect(() => {
    if (!social) return;
    claimSocial(social)
      .then((r) => 'signup' in r && setF((x) => ({ ...x, name: x.name || r.signup.name, email: r.signup.email })))
      .catch((e) => setError(e.message));
  }, [social]);

  async function submit() {
    const e: Record<string, string> = {};
    const digits = f.phone.replace(/\D/g, '').length;
    if (f.businessName.trim().length < 2) e.businessName = 'Enter your business name';
    if (f.name.trim().length < 2) e.name = 'Enter your name';
    if (o.askPhone !== 'off' && (f.phone.trim() || o.askPhone === 'required') && digits < 10) e.phone = 'Enter the number like 0300 1234567';
    if (!social) {
      if (!/^\S+@\S+\.\S+$/.test(f.email.trim())) e.email = 'Enter a valid email';
      if (f.password.length < 8) e.password = 'At least 8 characters';
      else if (f.password !== f.confirm) e.confirm = 'The two passwords are not the same';
    }
    setErrors(e);
    setError('');
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const phone = (o.askPhone !== 'off' && f.phone.trim()) || undefined;
      const body = { businessName: f.businessName.trim(), name: f.name.trim(), phone, referralCode: f.referralCode.trim() || undefined };
      if (social) {
        await adoptSession(await api<Session>('/auth/social/register', { auth: false, body: { ...body, code: social, verifier: await socialVerifier(), deviceName: `${Platform.OS} app` } }));
        return;
      }
      const ch = await register({ ...body, email: f.email.trim(), password: f.password });
      // confirm the email or number when the service can send codes
      if (ch.email || (ch.whatsapp && phone)) router.replace('/verify');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (o.ready && !o.signupOpen)
    return (
      <AuthShell title="Create Account" headline={o.signupHeadline} footer={<AuthLink text="Already have an account?" link="Login" onPress={toLogin} />}>
        <Text style={{ color: AUTH.sub, textAlign: 'center', lineHeight: 21 }}>{tr('New accounts are closed right now. Please contact us.')}</Text>
        {!!(o.supportWhatsApp || o.supportEmail) && <Text selectable style={{ color: AUTH.text, textAlign: 'center', fontWeight: '700' }}>{[o.supportWhatsApp, o.supportEmail].filter(Boolean).join('\n')}</Text>}
      </AuthShell>
    );

  const others = social ? [] : socialOptions(o, setError);
  const name = <AuthField key="name" label="Your name" value={f.name} onChangeText={set('name')} autoCapitalize="words" autoComplete="name" error={errors.name} />;
  const phone = <AuthField key="phone" label={o.askPhone === 'required' ? 'WhatsApp number' : 'WhatsApp number (optional)'} value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel" error={errors.phone} />;
  return (
    <AuthShell
      title="Create Account"
      subtitle={social ? `${tr('Signed in as')} ${f.email}. ${tr('Just name your business to finish.')}` : 'Set up your business in a minute'}
      headline={o.signupHeadline || 'Join Tijar to sell, bill and grow'}
      footer={<AuthLink text="Already have an account?" link="Login" onPress={toLogin} />}>
      <AuthOptions items={others} />
      {!!others.length && <AuthOr />}
      <AuthPair>
        <AuthField label="Business name" value={f.businessName} onChangeText={set('businessName')} autoCapitalize="words" error={errors.businessName} />
        {name}
      </AuthPair>
      {social ? (
        o.askPhone !== 'off' && phone
      ) : (
        <>
          <AuthField label="Email Address" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" autoCorrect={false} error={errors.email} />
          {o.askPhone !== 'off' && phone}
          <AuthPair>
            <AuthField label={`${tr('Password')} (8+)`} password value={f.password} onChangeText={set('password')} autoComplete="new-password" error={errors.password} />
            <AuthField label="Confirm password" password value={f.confirm} onChangeText={set('confirm')} autoComplete="new-password" error={errors.confirm} onSubmitEditing={submit} />
          </AuthPair>
        </>
      )}
      {partner ? (
        <AuthField label="Partner code (optional)" value={f.referralCode} onChangeText={set('referralCode')} autoCapitalize="characters" />
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setPartner(true)}>
          <Text style={{ color: AUTH.accent, fontWeight: '700', fontSize: 13.5, textAlign: 'right' }}>{tr('Have a partner code?')}</Text>
        </Pressable>
      )}
      <AuthError text={error} />
      <AuthButton title="Create Account" onPress={submit} loading={busy} />
      <Text style={{ color: AUTH.sub, fontSize: 12.5, textAlign: 'center' }}>{tr('Your data stays private to your business.')}</Text>
    </AuthShell>
  );
}
