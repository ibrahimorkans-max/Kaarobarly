import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import type { AuthOption } from '@/components/auth-art';
import { API_URL, api } from './api';
import type { User } from './shared';
import { local, secure } from './storage';

/** What the SaaS owner set for the login, sign-up and forgot-password pages. */
export interface SigninOptions {
  signupOpen: boolean;
  loginHeadline: string;
  signupHeadline: string;
  askPhone: 'off' | 'optional' | 'required';
  codeLogin: boolean;
  supportWhatsApp: string;
  supportEmail: string;
  email: boolean;
  whatsapp: boolean;
  google: boolean;
  facebook: boolean;
}
const DEFAULTS: SigninOptions = { signupOpen: true, loginHeadline: '', signupHeadline: '', askPhone: 'optional', codeLogin: true, supportWhatsApp: '', supportEmail: '', email: false, whatsapp: false, google: false, facebook: false };
const KEY = 'kaarobarly.signinOptions';
let known = DEFAULTS;

/** Shows the last known settings at once, then the current ones. `ready` once the server (or its absence) has answered. */
export function useSigninOptions(): SigninOptions & { ready: boolean } {
  const [o, setO] = useState({ ...known, ready: false });
  useEffect(() => {
    let gone = false;
    const show = (v: SigninOptions, ready: boolean) => {
      known = v;
      if (!gone) setO({ ...v, ready });
    };
    (async () => {
      const saved = await local.get<SigninOptions>(KEY);
      if (saved) show({ ...DEFAULTS, ...saved }, false);
      try {
        const now = { ...DEFAULTS, ...(await api<SigninOptions>('/auth/options', { auth: false })) };
        show(now, true);
        void local.set(KEY, now);
      } catch {
        show(known, true);
      }
    })();
    return () => {
      gone = true;
    };
  }, []);
  return o;
}

// ---------------------------------------------------------------- Google and Facebook

export type Provider = 'google' | 'facebook';
export type Session = { accessToken: string; refreshToken: string; user: User };
type Claim = Session | { signup: { provider: Provider; name: string; email: string } };
const VERIFIER = 'kaarobarly.socialVerifier';

/** Open Google or Facebook. The answer comes back to the /social page. */
export async function startSocial(provider: Provider) {
  // only this device knows the verifier, so nobody else can use the answer
  const verifier = Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join('');
  const challenge = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier);
  await secure.set(VERIFIER, verifier);
  const web = Platform.OS === 'web';
  // the Windows app opens the normal browser, which hands the answer back through the app's own link
  const windows = web && !!(globalThis as any).kaarobarlyDesktop;
  const back = web && !windows ? location.origin + location.pathname.replace(/\/(login|signup|social).*$/, '') + '/social' : 'kaarobarly://social';
  const url = `${API_URL}/auth/social/${provider}/start?${new URLSearchParams({ return: back, challenge })}`;
  if (web) {
    location.assign(url);
    return;
  }
  const r = await WebBrowser.openAuthSessionAsync(url, back);
  if (r.type !== 'success') return;
  const q = new URL(r.url.replace('kaarobarly://', 'https://app/')).searchParams;
  // navigate, not push: Android may have opened the page from the link already
  router.navigate({ pathname: '/social', params: { code: q.get('code') ?? '', error: q.get('error') ?? '' } });
}
export const socialVerifier = async () => (await secure.get(VERIFIER)) ?? '';

let last: { code: string; answer: Promise<Claim> } | null = null;
/** Ask once per code, however many times the page is drawn. */
export function claimSocial(code: string): Promise<Claim> {
  if (last?.code !== code) last = { code, answer: socialVerifier().then((verifier) => api<Claim>('/auth/social/claim', { auth: false, body: { code, verifier, deviceName: `${Platform.OS} app` } })) };
  return last.answer;
}

export function socialOptions(o: SigninOptions, onError: (message: string) => void): AuthOption[] {
  const go = (p: Provider) => () => startSocial(p).catch((e) => onError(e.message));
  return [
    ...(o.google ? [{ icon: 'logo-google' as const, color: '#DB4437', label: 'Continue with Google', short: 'Google', onPress: go('google') }] : []),
    ...(o.facebook ? [{ icon: 'logo-facebook' as const, color: '#1877F2', label: 'Continue with Facebook', short: 'Facebook', onPress: go('facebook') }] : []),
  ];
}
