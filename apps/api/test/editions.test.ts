import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';

let server: Server;
let base = '';
before(() => {
  process.env.PLATFORM_ADMINS = 'boss@tijar.test';
  server = createApp(new Db(':memory:')).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) };
}
const reg = async (email: string, businessName: string) => (await call('', 'POST', '/auth/register', { businessName, name: 'Owner', email, password: 'test-pass-123' })).body.accessToken as string;

test('business editions: type locked once chosen, requests approved by the SaaS owner, switch keeps each type’s settings', async () => {
  const boss = await reg('boss@tijar.test', 'Tijar HQ');
  const shop = await reg('shop@test.dev', 'Ali Traders');

  // first choice is free; after that the type is locked
  const ws = (await call(shop, 'POST', '/workspace/preset', { businessType: 'retail' })).body;
  assert.equal(ws.businessType, 'retail');
  assert.deepEqual(ws.types, ['retail']);
  assert.equal((await call(shop, 'POST', '/workspace/preset', { businessType: 'restaurant' })).status, 403);
  assert.equal((await call(shop, 'PUT', '/workspace', { ...ws, businessType: 'restaurant' })).status, 403);
  assert.equal((await call(shop, 'POST', '/workspace/switch', { businessType: 'restaurant' })).status, 403);

  // the owner prices each type; the shop asks to add restaurant
  assert.equal((await call(shop, 'PUT', '/platform/editions/prices', { prices: { restaurant: 999 } })).status, 403);
  assert.equal((await call(boss, 'PUT', '/platform/editions/prices', { prices: { restaurant: 1500, freelancer: 800 } })).body.restaurant, 1500);
  assert.equal((await call(shop, 'GET', '/editions')).body.prices.restaurant, 1500);
  const req = (await call(shop, 'POST', '/editions/requests', { kind: 'add', businessType: 'restaurant', note: 'We opened a cafe' })).status;
  assert.equal(req, 201);
  assert.equal((await call(shop, 'POST', '/editions/requests', { kind: 'add', businessType: 'restaurant' })).status, 409, 'one open request per type');
  assert.equal((await call(shop, 'POST', '/editions/requests', { kind: 'add', businessType: 'retail' })).status, 400, 'already on the account');

  const open = (await call(boss, 'GET', '/platform/editions')).body.requests;
  assert.equal(open.length, 1);
  assert.equal(open[0].tenantName, 'Ali Traders');
  const done = (await call(boss, 'POST', `/platform/editions/requests/${open[0].id}/decide`, { approve: true })).body;
  assert.equal(done.status, 'approved');
  assert.equal(done.price, 1500, 'price defaults to the list price');
  assert.equal((await call(boss, 'POST', `/platform/editions/requests/${open[0].id}/decide`, { approve: false })).status, 409);

  // now both types; changing modules on retail survives a round trip through restaurant
  let cur = (await call(shop, 'GET', '/workspace')).body;
  assert.deepEqual(cur.types.sort(), ['restaurant', 'retail']);
  cur = (await call(shop, 'PUT', '/workspace', { ...cur, terms: { ...cur.terms, clients: 'Buyers' } })).body;
  const rest = (await call(shop, 'POST', '/workspace/switch', { businessType: 'restaurant' })).body;
  assert.equal(rest.businessType, 'restaurant');
  assert.notEqual(rest.terms.clients, 'Buyers');
  assert.ok(rest.editions.retail, 'retail settings kept aside');
  const back = (await call(shop, 'POST', '/workspace/switch', { businessType: 'retail' })).body;
  assert.equal(back.businessType, 'retail');
  assert.equal(back.terms.clients, 'Buyers');

  // a change request replaces the type in use
  await call(shop, 'POST', '/editions/requests', { kind: 'change', businessType: 'freelancer' });
  const rej = (await call(boss, 'GET', '/platform/editions')).body.requests.find((r: any) => r.status === 'open');
  await call(boss, 'POST', `/platform/editions/requests/${rej.id}/decide`, { approve: true, price: 500, reply: 'Done' });
  const after = (await call(shop, 'GET', '/workspace')).body;
  assert.equal(after.businessType, 'freelancer');
  assert.deepEqual(after.types.sort(), ['freelancer', 'restaurant']);
  assert.equal((await call(shop, 'GET', '/editions')).body.requests[0].price, 500);
});
