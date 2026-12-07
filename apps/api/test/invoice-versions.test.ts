import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { today } from '../src/core';
import { Db } from '../src/db';

let server: Server;
let base = '';
before(() => {
  server = createApp(new Db(':memory:')).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());

async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: (await res.json()) as any };
}

test('final invoices can be revised; every old version is kept; totals cannot drop below payments', async () => {
  const token = (await call('', 'POST', '/auth/register', { businessName: 'Rev Co', name: 'Owner', email: 'rev@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const businessId = (await call(token, 'GET', '/businesses')).body[0].id as string;
  const client = (await call(token, 'POST', '/clients', { name: 'Ahmed Store' })).body;
  const base = { businessId, clientId: client.id, issueDate: today(), dueDate: today() };
  const inv = (await call(token, 'POST', '/invoices', { ...base, lines: [{ name: 'Website design', qty: 1000, unitPrice: 50_000 }], finalize: true })).body;
  assert.equal(inv.version, 1);
  const number = inv.number;
  await call(token, 'POST', '/payments', { businessId, clientId: client.id, amount: 20_000, date: today(), method: 'cash', invoiceId: inv.id });

  // drafts are edited normally, not revised
  const draft = (await call(token, 'POST', '/invoices', { ...base, lines: [{ name: 'X', qty: 1000, unitPrice: 100 }] })).body;
  assert.equal((await call(token, 'PUT', `/invoices/${draft.id}/revise`, { ...base, lines: [{ name: 'X', qty: 1000, unitPrice: 200 }] })).status, 409);

  // revise: more work added
  const v2 = await call(token, 'PUT', `/invoices/${inv.id}/revise`, { ...base, lines: [{ name: 'Website design', qty: 1000, unitPrice: 50_000 }, { name: 'SEO setup', qty: 1000, unitPrice: 15_000 }], reason: 'Client added SEO' });
  assert.equal(v2.status, 200, JSON.stringify(v2.body));
  assert.equal(v2.body.version, 2);
  assert.equal(v2.body.number, number);
  assert.equal(v2.body.total, 65_000);
  assert.equal(v2.body.paid, 20_000);
  assert.equal(v2.body.balance, 45_000);

  // cannot go below what is paid
  assert.equal((await call(token, 'PUT', `/invoices/${inv.id}/revise`, { ...base, lines: [{ name: 'Small', qty: 1000, unitPrice: 10_000 }] })).status, 422);

  const v3 = (await call(token, 'PUT', `/invoices/${inv.id}/revise`, { ...base, lines: [{ name: 'Website design', qty: 1000, unitPrice: 45_000 }], reason: 'Discount agreed' })).body;
  assert.equal(v3.version, 3);
  const versions = (await call(token, 'GET', `/invoices/${inv.id}/versions`)).body;
  assert.deepEqual(versions.map((v: any) => [v.version, v.invoice.total, v.reason]), [[2, 65_000, 'Discount agreed'], [1, 50_000, 'Client added SEO']]);
  assert.equal(versions[0].editedByName, 'Owner');

  // staff cannot revise
  const made = await call(token, 'POST', '/users', { name: 'Clerk', email: 'clerk@test.dev', password: 'test-pass-123', role: 'staff' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const staff = (await call('', 'POST', '/auth/login', { email: 'clerk@test.dev', password: 'test-pass-123' })).body.accessToken;
  assert.equal((await call(staff, 'PUT', `/invoices/${inv.id}/revise`, { ...base, lines: [{ name: 'X', qty: 1000, unitPrice: 90_000 }] })).status, 403);
});
