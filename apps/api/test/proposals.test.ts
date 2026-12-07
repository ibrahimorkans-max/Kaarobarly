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
const later = new Date(Date.now() + 15 * 86400_000).toISOString().slice(0, 10);

test('project proposals: priced features, optional extras, milestones, accept → milestone invoices', async () => {
  const token = (await call('', 'POST', '/auth/register', { businessName: 'Design Studio', name: 'Ali', email: 'prp@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const businessId = (await call(token, 'GET', '/businesses')).body[0].id as string;
  const client = (await call(token, 'POST', '/clients', { name: 'Ahmed Store' })).body;
  const templates = (await call(token, 'GET', '/proposals/templates')).body;
  assert.ok(templates.some((t: any) => t.id === 'website'));

  const body = {
    businessId, clientId: client.id, title: 'Website for Ahmed Store', summary: 'A 5-page site', requirements: '5 pages, Urdu and English', validUntil: later,
    sections: [
      { name: 'Design', features: [{ name: 'Home page', description: '', days: 3, price: 25_000 }, { name: 'Logo refresh', description: '', days: 2, price: 10_000, optional: true }] },
      { name: 'Development', features: [{ name: 'Build', description: 'Responsive', days: 5, price: 40_000 }, { name: 'Blog', description: '', days: 2, price: 15_000, optional: true, included: true }] },
    ],
    milestones: [{ name: 'Advance', percent: 40, when: 'On signing' }, { name: 'Launch', percent: 60, when: 'On launch' }],
    discount: 5_000,
  };
  assert.equal((await call(token, 'POST', '/proposals', { ...body, milestones: [{ name: 'A', percent: 50, when: '' }] })).status, 422, 'milestones must add to 100%');
  const p = (await call(token, 'POST', '/proposals', body)).body;
  assert.equal(p.number, 'PRP-0001');
  assert.equal(p.subtotal, 80_000); // optional logo not chosen, blog chosen
  assert.equal(p.optionalAvailable, 10_000);
  assert.equal(p.total, 75_000);
  assert.equal(p.days, 10);
  assert.equal((await call(token, 'POST', `/proposals/${p.id}/status`, { status: 'sent' })).body.status, 'sent');

  const acc = (await call(token, 'POST', `/proposals/${p.id}/accept`)).body;
  assert.equal(acc.proposal.status, 'accepted');
  assert.equal(acc.invoiceIds.length, 2);
  const totals = [];
  for (const id of acc.invoiceIds) {
    const inv = (await call(token, 'GET', `/invoices/${id}`)).body.invoice;
    assert.equal(inv.status, 'draft');
    totals.push(inv.total);
  }
  assert.deepEqual(totals, [30_000, 45_000]);
  // accepting again changes nothing; accepted proposals are locked
  assert.deepEqual((await call(token, 'POST', `/proposals/${p.id}/accept`)).body.invoiceIds, acc.invoiceIds);
  assert.equal((await call(token, 'PUT', `/proposals/${p.id}`, body)).status, 409);

  // without milestones: one invoice with the included features and the discount
  const p2 = (await call(token, 'POST', '/proposals', { ...body, milestones: [] })).body;
  const one = (await call(token, 'POST', `/proposals/${p2.id}/accept`)).body;
  const inv = (await call(token, 'GET', `/invoices/${one.invoiceIds[0]}`)).body.invoice;
  assert.equal(inv.lines.length, 3);
  assert.equal(inv.total, 75_000);
  assert.equal((await call(token, 'GET', '/proposals')).body.length, 2);
});
