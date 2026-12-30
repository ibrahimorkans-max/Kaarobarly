import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { payLines } from '../../../packages/shared/src/index';

let server: Server;
let base = '';
let db: Db;
before(() => {
  db = new Db(':memory:');
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text();
  let parsed: any = t;
  try {
    parsed = JSON.parse(t);
  } catch {}
  return { status: res.status, body: parsed };
}
/** the call must succeed */
async function ok(token: string, method: string, path: string, body?: unknown) {
  const r = await call(token, method, path, body);
  assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}
test('payment information is saved, shown to customers and kept when an older app saves the profile', async () => {
  const reg = await ok('', 'POST', '/auth/register', { businessName: 'Pay Test', name: 'Owner', email: 'pay@demo.test', password: 'test-pass-123' });
  const token = reg.accessToken;
  const [biz] = await ok(token, 'GET', '/businesses');
  assert.equal(biz.accountName, '');
  const saved = await ok(token, 'PUT', `/businesses/${biz.id}`, { ...biz, accountName: 'Pay Test Traders', accountNumber: '01230456', bankName: 'Meezan <Bank>' });
  assert.deepEqual(payLines(saved), [['Account name', 'Pay Test Traders'], ['Account number', '01230456'], ['Bank name', 'Meezan <Bank>']]);
  const { accountName: _a, accountNumber: _n, bankName: _b, ...old } = saved;
  const kept = await ok(token, 'PUT', `/businesses/${biz.id}`, { ...old, phone: '0300' });
  assert.equal(kept.accountNumber, '01230456');
  const c = await ok(token, 'POST', '/clients', { name: 'Ali' });
  const link = await ok(token, 'POST', `/clients/${c.id}/portal`, { enabled: true });
  const t = link.portalToken ?? link.token ?? String(link.url ?? '').split('/').pop();
  const page = await (await fetch(base + '/p/' + t)).text();
  assert.match(page, /Account number<\/div><div class="v num">01230456</);
  assert.match(page, /Meezan &lt;Bank&gt;/);
});
