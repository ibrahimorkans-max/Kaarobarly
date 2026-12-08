import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';

let server: Server;
let base = '';
before(() => {
  process.env.PLATFORM_ADMINS = 'boss2@tijar.test';
  server = createApp(new Db(':memory:')).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) };
}
const reg = async (email: string, businessName: string) => (await call('', 'POST', '/auth/register', { businessName, name: 'Owner', email, password: 'test-pass-123' })).body.accessToken as string;
const line = { serviceId: null, name: 'Work', description: '', qty: 1000, unit: '', unitPrice: 100_000, discountType: 'percent', discountValue: 0, taxRateBp: 0 };
const inv = (businessId: string, clientId: string) => ({
  businessId, clientId, issueDate: '2026-03-01', dueDate: '2099-03-10', reference: '', billingAddress: '', lines: [line],
  overallDiscountType: 'percent', overallDiscountValue: 0, charges: [], notes: '', paymentTerms: '', installments: [], finalize: true,
});
const names = (rows: any[]) => rows.map((c) => c.name).sort();

test('an added business type keeps its own customers and invoice numbers', async () => {
  const boss = await reg('boss2@tijar.test', 'Tijar HQ');
  const shop = await reg('two@test.dev', 'Two Trades');
  await call(shop, 'POST', '/workspace/preset', { businessType: 'retail' });
  const businessId = (await call(shop, 'GET', '/businesses')).body[0].id as string;

  const old = (await call(shop, 'POST', '/clients', { name: 'Old Buyer' })).body;
  assert.equal(old.businessType, '', 'single-type accounts do not tag customers');
  const first = (await call(shop, 'POST', '/invoices', inv(businessId, old.id))).body;
  assert.match(first.number, /^INV-\d{5}$/);

  // add restaurant
  await call(shop, 'POST', '/editions/requests', { kind: 'add', businessType: 'restaurant' });
  const r = (await call(boss, 'GET', '/platform/editions')).body.requests[0];
  await call(boss, 'POST', `/platform/editions/requests/${r.id}/decide`, { approve: true });

  // existing customers now belong to retail (the first type)
  assert.equal((await call(shop, 'GET', `/clients/${old.id}`)).body.businessType, 'retail');
  const shared = (await call(shop, 'POST', '/clients', { name: 'Shared Friend', businessType: '' })).body;
  assert.equal(shared.businessType, '');

  await call(shop, 'POST', '/workspace/switch', { businessType: 'restaurant' });
  const diner = (await call(shop, 'POST', '/clients', { name: 'Cafe Regular' })).body;
  assert.equal(diner.businessType, 'restaurant');
  const restList = names((await call(shop, 'GET', '/clients')).body);
  assert.ok(restList.includes('Cafe Regular') && restList.includes('Shared Friend'));
  assert.ok(!restList.includes('Old Buyer'), 'retail customers stay out of the restaurant list');

  const r1 = (await call(shop, 'POST', '/invoices', inv(businessId, diner.id))).body;
  const r2 = (await call(shop, 'POST', '/invoices', inv(businessId, diner.id))).body;
  assert.equal(r1.number, 'INV-RST-00001');
  assert.equal(r2.number, 'INV-RST-00002');

  await call(shop, 'POST', '/workspace/switch', { businessType: 'retail' });
  const retailList = names((await call(shop, 'GET', '/clients')).body);
  assert.ok(retailList.includes('Old Buyer') && retailList.includes('Shared Friend'));
  assert.ok(!retailList.includes('Cafe Regular'));
  const next = (await call(shop, 'POST', '/invoices', inv(businessId, old.id))).body;
  assert.equal(next.number, first.number.replace(/\d{5}$/, (n: string) => String(Number(n) + 1).padStart(5, '0')), 'retail keeps its series');

  // replacing restaurant with freelancer carries its customers across
  await call(shop, 'POST', '/workspace/switch', { businessType: 'restaurant' });
  await call(shop, 'POST', '/editions/requests', { kind: 'change', businessType: 'freelancer' });
  const c = (await call(boss, 'GET', '/platform/editions')).body.requests.find((x: any) => x.status === 'open');
  await call(boss, 'POST', `/platform/editions/requests/${c.id}/decide`, { approve: true });
  assert.equal((await call(shop, 'GET', `/clients/${diner.id}`)).body.businessType, 'freelancer');
  assert.ok(names((await call(shop, 'GET', '/clients')).body).includes('Cafe Regular'));
});
