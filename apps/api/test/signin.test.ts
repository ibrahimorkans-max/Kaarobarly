import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from '../src/app';
import { Db } from '../src/db';

let server: Server;
let fake: Server;
let base = '';
let db: Db;
/** who the fake Google/Facebook says is signing in */
let person: Record<string, unknown> = {};
const tokenCalls: URLSearchParams[] = [];

before(() => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url!.includes('token')) {
        tokenCalls.push(new URLSearchParams(body));
        res.end('{"access_token":"at"}');
      } else res.end(JSON.stringify(person));
    });
  }).listen(0);
  const url = `http://127.0.0.1:${(fake.address() as any).port}`;
  process.env.GOOGLE_OAUTH_URL = url;
  process.env.FACEBOOK_OAUTH_URL = url;
  process.env.PLATFORM_ADMINS = 'boss@sign.dev';
  db = new Db(':memory:');
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => {
  server.close();
  fake.close();
});

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
}
const register = (email: string, more = {}) => call('', 'POST', '/auth/register', { businessName: 'Shop', name: 'Sara', email, password: 'test-pass-123', ...more });
const verifier = 'v'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('hex');
/** go through the service's pages the way a browser does; returns the one-time code for the app */
async function visit(provider: string, who: Record<string, unknown>) {
  person = who;
  const go = await fetch(`${base}/auth/social/${provider}/start?return=${encodeURIComponent('kaarobarly://social')}&challenge=${challenge}`, { redirect: 'manual' });
  assert.equal(go.status, 302);
  const state = new URL(go.headers.get('location')!).searchParams.get('state')!;
  const back = await fetch(`${base}/auth/social/${provider}/callback?state=${state}&code=abc`, { redirect: 'manual' });
  assert.equal(back.status, 302);
  const to = back.headers.get('location')!;
  assert.ok(to.startsWith('kaarobarly://social?code='), to);
  // the same answer cannot be used twice
  assert.equal((await fetch(`${base}/auth/social/${provider}/callback?state=${state}&code=abc`, { redirect: 'manual' })).status, 422);
  return to.split('code=')[1];
}

const rules = { signupOpen: true, loginHeadline: 'Hello shop', signupHeadline: '', askPhone: 'optional', codeLogin: true, codeMinutes: 15, supportWhatsApp: '+92 300 1112223', supportEmail: 'help@sign.dev' };
let boss = '';

test('the owner sets how people sign in and sign up; customers cannot', async () => {
  boss = (await register('boss@sign.dev')).body.accessToken;
  const shop = (await register('shop@sign.dev')).body.accessToken;
  assert.equal((await call(shop, 'GET', '/platform/signin')).status, 403);
  assert.equal((await call(shop, 'PUT', '/platform/signin', rules)).status, 403);
  assert.equal((await call(shop, 'POST', '/platform/reset-code', { login: 'boss@sign.dev' })).status, 403);

  assert.equal((await call(boss, 'PUT', '/platform/signin', { ...rules, codeMinutes: 1 })).status, 422);
  assert.equal((await call(boss, 'PUT', '/platform/signin', { ...rules, askPhone: 'required', signupOpen: false, codeLogin: false })).status, 200);
  assert.equal((await register('new@sign.dev')).status, 403, 'sign-up is closed');
  assert.equal((await call('', 'POST', '/auth/code', { login: 'shop@sign.dev', purpose: 'login', channel: 'email' })).status, 403);
  assert.equal((await call('', 'POST', '/auth/login-code', { login: 'shop@sign.dev', code: '123456' })).status, 403);

  await call(boss, 'PUT', '/platform/signin', { ...rules, askPhone: 'required' });
  assert.equal((await register('new@sign.dev')).status, 422, 'the number is required');
  assert.equal((await register('new@sign.dev', { phone: '0300 7654321' })).status, 201);

  await call(boss, 'PUT', '/platform/signin', rules);
  const o = (await call('', 'GET', '/auth/options')).body;
  assert.equal(o.loginHeadline, 'Hello shop');
  assert.equal(o.supportEmail, 'help@sign.dev');
  assert.equal(o.google, false);
});

test('forgot password works through support when no email or WhatsApp is connected', async () => {
  const old = (await call('', 'POST', '/auth/login', { email: 'shop@sign.dev', password: 'test-pass-123' })).body.accessToken;
  assert.equal((await call('', 'POST', '/auth/code', { login: 'shop@sign.dev', purpose: 'reset', channel: 'email' })).status, 503);
  assert.equal((await call(boss, 'POST', '/platform/reset-code', { login: 'nobody@sign.dev' })).status, 404);
  const c = (await call(boss, 'POST', '/platform/reset-code', { login: 'shop@sign.dev' })).body;
  assert.match(c.code, /^\d{6}$/);
  assert.equal(c.minutes, 15);
  assert.equal((await call('', 'POST', '/auth/login-code', { login: 'shop@sign.dev', code: c.code })).status, 422, 'a reset code only resets');
  const r = await call('', 'POST', '/auth/reset', { login: 'shop@sign.dev', code: c.code, password: 'brand-new-456' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.emailVerified, false, 'support reading a code out proves nothing about the email');
  assert.equal(r.body.user.phoneVerified, false);
  assert.equal((await call(old, 'GET', '/me')).status, 401);
  assert.equal((await call('', 'POST', '/auth/login', { email: 'shop@sign.dev', password: 'brand-new-456' })).status, 200);
});

test('continue with Google and Facebook', async () => {
  const off = await fetch(`${base}/auth/social/google/start?return=kaarobarly://social&challenge=${challenge}`, { redirect: 'manual' });
  assert.equal(off.status, 503);
  assert.equal((await call(boss, 'PUT', '/platform/signin/google', { on: true, clientId: 'gid', clientSecret: '' })).status, 422);
  for (const p of ['google', 'facebook']) {
    const s = await call(boss, 'PUT', `/platform/signin/${p}`, { on: true, clientId: `${p}-id`, clientSecret: 'shh-secret' });
    assert.equal(s.body[p].ready, true);
    assert.equal(s.body[p].callback, `${base}/auth/social/${p}/callback`);
    assert.ok(!JSON.stringify(s.body).includes('shh-secret'), 'secrets are never sent back');
  }
  assert.equal((await call('', 'GET', '/auth/options')).body.google, true);
  const evil = await fetch(`${base}/auth/social/google/start?return=${encodeURIComponent('https://evil.example/app/social')}&challenge=${challenge}`, { redirect: 'manual' });
  assert.equal(evil.status, 422, 'the result only goes to our own app');

  // a new person: details first, then the account
  let code = await visit('google', { sub: 'g1', email: 'gina@sign.dev', email_verified: true, name: 'Gina' });
  assert.equal(tokenCalls.at(-1)!.get('client_secret'), 'shh-secret');
  assert.equal((await call('', 'POST', '/auth/social/claim', { code, verifier: 'x'.repeat(43) })).status, 422, 'only the app that started it');
  assert.deepEqual((await call('', 'POST', '/auth/social/claim', { code, verifier })).body, { signup: { provider: 'google', name: 'Gina', email: 'gina@sign.dev' } });
  const made = await call('', 'POST', '/auth/social/register', { code, verifier, businessName: 'Gina Store', name: 'Gina', email: 'other@sign.dev' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal(made.body.user.email, 'gina@sign.dev', 'the email comes from Google, not from the form');
  assert.equal(made.body.user.emailVerified, true);
  assert.equal((await call('', 'POST', '/auth/social/register', { code, verifier, businessName: 'Again', name: 'Gina' })).status, 422, 'works once');
  // next time it signs in, even if the Google email has changed since
  code = await visit('google', { sub: 'g1', email: 'gina2@sign.dev', email_verified: true, name: 'Gina' });
  const again = await call('', 'POST', '/auth/social/claim', { code, verifier });
  assert.equal(again.body.user.email, 'gina@sign.dev');

  // an account whose email was never confirmed is not handed over
  code = await visit('google', { sub: 'g2', email: 'shop@sign.dev', email_verified: true, name: 'Sara' });
  assert.equal((await call('', 'POST', '/auth/social/claim', { code, verifier })).status, 409);
  db.run("update app_user set email_verified = 1 where email = 'shop@sign.dev'");
  code = await visit('facebook', { id: 'f2', email: 'shop@sign.dev', name: 'Sara' });
  assert.equal((await call('', 'POST', '/auth/social/claim', { code, verifier })).status, 409, 'Facebook does not prove the email');
  code = await visit('google', { sub: 'g2', email: 'shop@sign.dev', email_verified: true, name: 'Sara' });
  assert.equal((await call('', 'POST', '/auth/social/claim', { code, verifier })).body.user.email, 'shop@sign.dev');

  // Facebook without an email, and sign-up closed
  code = await visit('facebook', { id: 'f3', name: 'No Mail' });
  assert.equal((await call('', 'POST', '/auth/social/claim', { code, verifier })).status, 422);
  await call(boss, 'PUT', '/platform/signin', { ...rules, signupOpen: false });
  code = await visit('facebook', { id: 'f4', email: 'late@sign.dev', name: 'Late' });
  assert.equal((await call('', 'POST', '/auth/social/claim', { code, verifier })).status, 403);
  assert.equal((await call('', 'POST', '/auth/social/register', { code, verifier, businessName: 'Late Store', name: 'Late' })).status, 403);
});
