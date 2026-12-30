import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { now, type Db, type Row } from './core';
import { channels } from './messaging';
import { HttpError } from './perm';
import { trialSettings } from './saas';

/**
 * How people get in: who may sign up, what the login and sign-up pages say, codes, and
 * "Continue with Google / Facebook". Everything is set by the SaaS owner in the app. Server only.
 */

// ================================================================ settings

export const PROVIDERS = ['google', 'facebook'] as const;
export type Provider = (typeof PROVIDERS)[number];

interface ProviderKeys {
  on: boolean;
  clientId: string;
  clientSecret: string;
}
export interface SigninSettings {
  /** new businesses may create an account */
  signupOpen: boolean;
  /** headline beside the forms; empty = the built-in one, which is translated */
  loginHeadline: string;
  signupHeadline: string;
  askPhone: 'off' | 'optional' | 'required';
  /** sign in with a code instead of the password */
  codeLogin: boolean;
  /** how long a code works */
  codeMinutes: number;
  /** shown on the forgot-password page */
  supportWhatsApp: string;
  supportEmail: string;
}
const DEFAULTS: SigninSettings = { signupOpen: true, loginHeadline: '', signupHeadline: '', askPhone: 'optional', codeLogin: true, codeMinutes: 10, supportWhatsApp: '', supportEmail: '' };

const read = <T>(db: Db, key: string, fallback: T): T => {
  try {
    const r = db.get('select value from platform_setting where key = ?', key);
    return r ? { ...fallback, ...JSON.parse(r.value) } : fallback;
  } catch {
    return fallback;
  }
};
const write = (db: Db, key: string, value: unknown) =>
  db.run('insert into platform_setting (key, value, updated_at) values (?,?,?) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at', key, JSON.stringify(value), now());

export const settings = (db: Db): SigninSettings => read(db, 'signin', DEFAULTS);
const keys = (db: Db, p: Provider): ProviderKeys => read(db, `social_${p}`, { on: false, clientId: '', clientSecret: '' });
const live = (k: ProviderKeys) => k.on && !!k.clientId && !!k.clientSecret;

/** What the login, sign-up and forgot-password pages need before anyone is signed in. */
export function options(db: Db) {
  const { codeMinutes: _m, ...s } = settings(db);
  return { ...s, ...channels(db), google: live(keys(db, 'google')), facebook: live(keys(db, 'facebook')), trialDays: trialSettings(db).days };
}

/** For the owner's screen; secrets are never sent back, only whether they are saved. */
export function adminSettings(db: Db, origin: string) {
  const p = (name: Provider) => {
    const k = keys(db, name);
    return { on: k.on, clientId: k.clientId, hasSecret: !!k.clientSecret, ready: live(k), callback: callbackUrl(origin, name) };
  };
  return { settings: settings(db), google: p('google'), facebook: p('facebook'), channels: channels(db) };
}

export const settingsSchema = z.object({
  signupOpen: z.boolean(),
  loginHeadline: z.string().trim().max(120),
  signupHeadline: z.string().trim().max(120),
  askPhone: z.enum(['off', 'optional', 'required']),
  codeLogin: z.boolean(),
  codeMinutes: z.number().int().min(5, 'Codes can last 5 to 60 minutes').max(60, 'Codes can last 5 to 60 minutes'),
  supportWhatsApp: z.string().trim().max(30).regex(/^$|^\+?[\d\s()-]{10,}$/, 'Enter the support number with the country code'),
  supportEmail: z.union([z.literal(''), z.string().trim().email('Enter a valid support email').max(200)]),
});
export const saveSettings = (db: Db, body: z.infer<typeof settingsSchema>) => write(db, 'signin', body);

export const providerSchema = z.object({
  on: z.boolean(),
  clientId: z.string().trim().max(300),
  /** empty = keep the saved one */
  clientSecret: z.string().trim().max(300).default(''),
});
export function saveProvider(db: Db, p: Provider, body: z.infer<typeof providerSchema>) {
  const clientSecret = body.clientSecret || keys(db, p).clientSecret;
  if (body.on && (!body.clientId || !clientSecret)) throw new HttpError(422, 'Add the ID and the secret before turning this on.');
  write(db, `social_${p}`, { on: body.on, clientId: body.clientId, clientSecret });
}

// ================================================================ Google and Facebook

/** Where each service is; tests point these at a fake one. */
const services = {
  google: () => {
    const fake = process.env.GOOGLE_OAUTH_URL;
    return { authorize: fake ? `${fake}/auth` : 'https://accounts.google.com/o/oauth2/v2/auth', token: fake ? `${fake}/token` : 'https://oauth2.googleapis.com/token', profile: fake ? `${fake}/userinfo` : 'https://openidconnect.googleapis.com/v1/userinfo', scope: 'openid email profile' };
  },
  facebook: () => {
    const fake = process.env.FACEBOOK_OAUTH_URL;
    const graph = fake ?? 'https://graph.facebook.com/v21.0';
    return { authorize: fake ? `${fake}/auth` : 'https://www.facebook.com/v21.0/dialog/oauth', token: `${graph}/oauth/access_token`, profile: `${graph}/me?fields=id,name,email`, scope: 'email,public_profile' };
  },
};

const LIFE = 10 * 60_000;
interface Pending {
  provider: Provider;
  returnTo: string;
  /** hash of a secret only the app that started this knows; without it the result is useless */
  challenge: string;
  at: number;
}
interface Profile {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
}
const started = new Map<string, Pending>();
const finished = new Map<string, Pending & { profile: Profile }>();
function keep<T extends { at: number }>(map: Map<string, T>, key: string, value: T) {
  for (const [k, v] of map) if (Date.now() - v.at > LIFE) map.delete(k);
  if (map.size >= 10_000) throw new HttpError(503, 'Too many sign-ins at once. Try again in a minute.');
  map.set(key, value);
}
const fresh = <T extends { at: number }>(v: T | undefined) => (v && Date.now() - v.at <= LIFE ? v : undefined);
const token = () => randomBytes(32).toString('base64url');

export const callbackUrl = (origin: string, p: Provider) => `${origin}/auth/social/${p}/callback`;

/** Only our own app and web app may receive the result. */
export function allowedReturn(url: string, origin: string) {
  if (url === 'kaarobarly://social' || url === `${origin}/app/social`) return true;
  return process.env.NODE_ENV !== 'production' && /^http:\/\/localhost:\d+\/social$/.test(url);
}

export function start(db: Db, p: Provider, origin: string, returnTo: string, challenge: string): string {
  const k = keys(db, p);
  if (!live(k)) throw new HttpError(503, 'This way of signing in is not switched on.');
  if (!allowedReturn(returnTo, origin)) throw new HttpError(422, 'Unknown return address.');
  if (!/^[0-9a-f]{64}$/.test(challenge)) throw new HttpError(422, 'Please start again from the app.');
  const state = token();
  keep(started, state, { provider: p, returnTo, challenge, at: Date.now() });
  const s = services[p]();
  return `${s.authorize}?${new URLSearchParams({ client_id: k.clientId, redirect_uri: callbackUrl(origin, p), response_type: 'code', scope: s.scope, state, ...(p === 'google' ? { prompt: 'select_account' } : {}) })}`;
}

/** The service sends the person back here. Answers with where to go next. */
export async function callback(db: Db, p: Provider, origin: string, q: { state: string; code: string; error: string }): Promise<string> {
  const st = fresh(started.get(q.state));
  started.delete(q.state);
  if (!st || st.provider !== p) throw new HttpError(422, 'This sign-in has expired. Please start again from the app.');
  if (q.error || !q.code) return `${st.returnTo}?error=cancelled`;
  try {
    const profile = await fetchProfile(p, keys(db, p), callbackUrl(origin, p), q.code);
    const id = token();
    keep(finished, id, { ...st, at: Date.now(), profile });
    return `${st.returnTo}?code=${id}`;
  } catch (e: any) {
    console.warn(`${p} sign-in failed:`, e?.message ?? e);
    return `${st.returnTo}?error=failed`;
  }
}

async function fetchProfile(p: Provider, k: ProviderKeys, redirect: string, code: string): Promise<Profile> {
  const s = services[p]();
  const json = async (url: string, init: RequestInit) => {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j?.error_description || j?.error?.message || `status ${res.status}`);
    return j;
  };
  const t = await json(s.token, { method: 'POST', body: new URLSearchParams({ client_id: k.clientId, client_secret: k.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code }) });
  const u = await json(s.profile, { headers: { authorization: `Bearer ${t.access_token}` } });
  const id = String(u.sub ?? u.id ?? '');
  if (!id) throw new Error('no account id in the answer');
  // Facebook does not say whether an email was confirmed, so it is treated as not confirmed
  return { id, email: String(u.email ?? '').trim(), emailVerified: p === 'google' && u.email_verified === true, name: String(u.name ?? '').slice(0, 200) };
}

/** The finished sign-in for this one-time code, only for the app that started it. */
function take(code: string, verifier: string) {
  const f = fresh(finished.get(code));
  const given = createHash('sha256').update(verifier).digest();
  if (!f || !timingSafeEqual(given, Buffer.from(f.challenge, 'hex'))) throw new HttpError(422, 'This sign-in has expired. Please try again.');
  return f;
}

export const claimSchema = z.object({ code: z.string().min(10).max(100), verifier: z.string().min(20).max(200), deviceName: z.string().max(100).default('') });

const link = (db: Db, u: Row, p: Provider, id: string) =>
  db.run('insert into social_login (provider, subject, tenant_id, user_id, created_at) values (?,?,?,?,?) on conflict (provider, subject) do update set tenant_id = excluded.tenant_id, user_id = excluded.user_id', p, id, u.tenant_id, u.id, now());

/** Either the account to sign in to, or the details for a new one (the code stays usable for that). */
export function claim(db: Db, code: string, verifier: string): { user: Row } | { signup: { provider: Provider; name: string; email: string } } {
  const { provider, profile } = take(code, verifier);
  const linked = db.get('select u.* from social_login s join app_user u on u.id = s.user_id where s.provider = ? and s.subject = ?', provider, profile.id);
  const user = linked ?? (profile.email ? db.get('select * from app_user where email = ?', profile.email) : undefined);
  if (user) {
    finished.delete(code);
    if (user.status !== 'active') throw new HttpError(403, 'This account is switched off. Ask your business owner.');
    if (!linked) {
      // Join them only when both sides have proved the email is theirs; otherwise someone could
      // open an account in another person's name and wait for them to arrive.
      if (!profile.emailVerified || !user.email_verified) throw new HttpError(409, 'An account with this email already exists. Sign in with your password, or use Forgot password.');
      link(db, user, provider, profile.id);
    }
    return { user };
  }
  if (!profile.email) {
    finished.delete(code);
    throw new HttpError(422, 'No email was shared with us. Please sign up with your email instead.');
  }
  if (!settings(db).signupOpen) throw new HttpError(403, SIGNUP_CLOSED);
  return { signup: { provider, name: profile.name, email: profile.email } };
}

export const SIGNUP_CLOSED = 'New accounts are closed right now. Please contact us.';

/** Used while creating the account: who the person is, and a function that ties the new account to them. */
export function claimForSignup(db: Db, code: string, verifier: string) {
  const { provider, profile } = take(code, verifier);
  return {
    profile,
    done(u: Row) {
      link(db, u, provider, profile.id);
      finished.delete(code);
    },
  };
}
