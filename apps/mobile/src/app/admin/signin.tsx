import * as Clipboard from 'expo-clipboard';
import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { MenuRow } from '@/components/rows';
import { Badge, Btn, Card, Chips, Field, Loader, Row, Screen, Section, Txt } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import type { Provider } from '@/lib/signin';

interface Rules {
  signupOpen: boolean;
  loginHeadline: string;
  signupHeadline: string;
  askPhone: 'off' | 'optional' | 'required';
  codeLogin: boolean;
  codeMinutes: number;
  supportWhatsApp: string;
  supportEmail: string;
}
interface Keys {
  on: boolean;
  clientId: string;
  hasSecret: boolean;
  ready: boolean;
  callback: string;
}
interface Data {
  settings: Rules;
  google: Keys;
  facebook: Keys;
  channels: { email: boolean; whatsapp: boolean };
}

function Toggle({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row style={{ justifyContent: 'space-between' }} gap={12}>
      <View style={{ flex: 1 }}>
        <Txt style={{ fontWeight: '600' }}>{label}</Txt>
        {!!sub && <Txt v="small">{sub}</Txt>}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </Row>
  );
}

/** SaaS owner: everything about how people sign up, sign in and get back in. */
export default function SigninSettings() {
  const toast = useToast();
  const { user } = useAuth();
  const { data, loading, error, reload } = useApi<Data>(user?.isPlatformAdmin ? '/platform/signin' : null);
  const [f, setF] = useState<(Omit<Rules, 'codeMinutes'> & { codeMinutes: string }) | null>(null);
  const [keys, setKeys] = useState<Record<Provider, { on: boolean; clientId: string; clientSecret: string }> | null>(null);
  const [login, setLogin] = useState('');
  const [help, setHelp] = useState<{ code: string; minutes: number; name: string; email: string } | null>(null);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (!data) return;
    // saving one section reloads the page: keep what is typed in the others
    setF((x) => x ?? { ...data.settings, codeMinutes: String(data.settings.codeMinutes) });
    setKeys((x) => x ?? { google: { on: data.google.on, clientId: data.google.clientId, clientSecret: '' }, facebook: { on: data.facebook.on, clientId: data.facebook.clientId, clientSecret: '' } });
  }, [data]);

  async function run(name: string, fn: () => Promise<unknown>, ok?: string) {
    setBusy(name);
    try {
      await fn();
      if (ok) toast(ok);
      return true;
    } catch (e: any) {
      toast(e.message, 'error');
      return false;
    } finally {
      setBusy('');
    }
  }
  const save = async () => {
    if (f && (await run('rules', () => api('/platform/signin', { method: 'PUT', body: { ...f, codeMinutes: Number(f.codeMinutes) || 0 } }), 'Saved'))) reload();
  };
  const saveKeys = async (p: Provider) => {
    if (!keys || !(await run(p, () => api(`/platform/signin/${p}`, { method: 'PUT', body: keys[p] }), 'Saved'))) return;
    setKeys({ ...keys, [p]: { ...keys[p], clientSecret: '' } });
    reload();
  };
  const copy = async (text: string) => {
    await Clipboard.setStringAsync(text);
    toast('Copied');
  };

  const provider = (p: Provider, title: string, idLabel: string, secretLabel: string, how: string) => {
    const k = keys![p];
    const set = (v: Partial<typeof k>) => setKeys({ ...keys!, [p]: { ...k, ...v } });
    const d = data![p];
    return (
      <Section title={title} action={<Badge status={d.ready ? 'paid' : 'draft'} label={d.ready ? 'On' : 'Off'} />}>
        <Card style={{ gap: 10 }}>
          <Toggle label="Show this button" value={k.on} onChange={(on) => set({ on })} />
          <Field label={idLabel} value={k.clientId} onChangeText={(v) => set({ clientId: v })} autoCapitalize="none" autoCorrect={false} />
          <Field label={secretLabel} value={k.clientSecret} onChangeText={(v) => set({ clientSecret: v })} placeholder={d.hasSecret ? 'Saved; type to change' : ''} secureTextEntry autoCapitalize="none" autoComplete="off" />
          <Txt v="label">Return address to add there</Txt>
          <Row gap={8}>
            <Txt selectable style={{ flex: 1, fontSize: 13 }}>{d.callback}</Txt>
            <Btn small kind="secondary" icon="copy-outline" title="Copy" onPress={() => copy(d.callback)} />
          </Row>
          <Txt v="small">{how}</Txt>
          <Btn icon="save-outline" title="Save" loading={busy === p} onPress={() => saveKeys(p)} />
        </Card>
      </Section>
    );
  };

  if (!user?.isPlatformAdmin) return <Screen>{null}</Screen>;
  const connected = [data?.channels.email && 'Email', data?.channels.whatsapp && 'WhatsApp'].filter(Boolean).join(' · ');
  return (
    <Screen onRefresh={reload}>
      <Stack.Screen options={{ title: 'Login & sign-up' }} />
      <Loader loading={loading && !data} error={data ? '' : error} onRetry={reload}>
        {data && f && keys && (
          <>
            <Section title="Help a locked-out customer">
              <Card style={{ gap: 10 }}>
                <Txt v="small">Make a reset code and give it to the customer. They open Forgot Password, tap "I have a code" and choose a new password. Check that it is really them first.</Txt>
                <Field label="Customer's email or WhatsApp number" value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" />
                <Btn
                  icon="key-outline"
                  title="Make a reset code"
                  loading={busy === 'help'}
                  disabled={login.trim().length < 3}
                  onPress={() => (setHelp(null), run('help', async () => setHelp(await api('/platform/reset-code', { body: { login: login.trim() } }))))}
                />
                {help && (
                  <Row gap={10} style={{ justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}>
                      <Txt selectable style={{ fontSize: 28, fontWeight: '800', letterSpacing: 5 }}>{help.code}</Txt>
                      <Txt v="small">{`${help.name} · ${help.email} · ${help.minutes} min`}</Txt>
                    </View>
                    <Btn small kind="secondary" icon="copy-outline" title="Copy" onPress={() => copy(help.code)} />
                  </Row>
                )}
              </Card>
            </Section>

            <Section title="Forgotten passwords">
              <MenuRow icon="git-network-outline" title="Email and WhatsApp" sub={connected || 'Not connected yet: codes cannot be sent'} onPress={() => router.push('/admin/integrations')} />
              <Card style={{ gap: 10 }}>
                <Field label="A code works for (minutes)" value={f.codeMinutes} onChangeText={(v) => setF({ ...f, codeMinutes: v.replace(/\D/g, '') })} keyboardType="number-pad" hint="5 to 60" />
                <Field label="Support WhatsApp number" value={f.supportWhatsApp} onChangeText={(v) => setF({ ...f, supportWhatsApp: v })} keyboardType="phone-pad" placeholder="0300 1234567" />
                <Field label="Support email" value={f.supportEmail} onChangeText={(v) => setF({ ...f, supportEmail: v })} keyboardType="email-address" autoCapitalize="none" hint="Both are shown on the Forgot Password page. Leave empty to hide." />
                <Btn icon="save-outline" title="Save" loading={busy === 'rules'} onPress={save} />
              </Card>
            </Section>

            <Section title="Signing up and in">
              <Card style={{ gap: 14 }}>
                <Toggle label="New accounts can sign up" sub="Off: only people who already have an account can come in." value={f.signupOpen} onChange={(v) => setF({ ...f, signupOpen: v })} />
                <Toggle label="Sign in with a code" sub="By email or WhatsApp, instead of the password." value={f.codeLogin} onChange={(v) => setF({ ...f, codeLogin: v })} />
                <Txt v="label">WhatsApp number when signing up</Txt>
                <Chips value={f.askPhone} onChange={(v) => setF({ ...f, askPhone: v })} options={[{ value: 'off', label: 'Do not ask' }, { value: 'optional', label: 'Optional' }, { value: 'required', label: 'Required' }]} />
                <Field label="Headline on the login page" value={f.loginHeadline} onChangeText={(v) => setF({ ...f, loginHeadline: v })} maxLength={120} placeholder="Bill, stock and grow your business in one place" />
                <Field label="Headline on the sign-up page" value={f.signupHeadline} onChangeText={(v) => setF({ ...f, signupHeadline: v })} maxLength={120} placeholder="Join Tijar to sell, bill and grow" hint="Leave empty for the standard words, which are translated. Your own words show as typed." />
                <Btn icon="save-outline" title="Save" loading={busy === 'rules'} onPress={save} />
              </Card>
            </Section>

            {provider('google', 'Continue with Google', 'Client ID', 'Client secret', 'In Google Cloud Console open APIs & Services, Credentials, and create an OAuth client of type Web application. Add the return address above to it.')}
            {provider('facebook', 'Continue with Facebook', 'App ID', 'App secret', 'In Meta for Developers create an app with Facebook Login. Add the return address above under Valid OAuth Redirect URIs, allow the email permission and make the app live.')}
          </>
        )}
      </Loader>
    </Screen>
  );
}
