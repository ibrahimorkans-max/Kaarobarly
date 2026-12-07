import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { onMenuNow, tableState } from '../../../packages/shared/src/index';

let server: Server;
let base = '';
before(() => {
  server = createApp(new Db(':memory:')).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* html */
  }
  return { status: res.status, body: parsed };
}
const ol = (s: any, qty = 1000, extra: object = {}) => ({ serviceId: s.id, name: s.name, qty, unit: '', unitPrice: s.defaultPrice, section: s.kitchenSection ?? '', ...extra });

test('menu hours pass midnight; table colour states', () => {
  assert.equal(onMenuNow({ availFrom: '07:00', availTo: '11:00' }, '08:30'), true);
  assert.equal(onMenuNow({ availFrom: '07:00', availTo: '11:00' }, '12:00'), false);
  assert.equal(onMenuNow({ availFrom: '18:00', availTo: '02:00' }, '01:00'), true);
  assert.equal(onMenuNow({}, '03:00'), true);
  assert.equal(tableState(undefined), 'free');
  assert.equal(tableState({ lines: [{ sent: 0 } as any], billAt: '' }), 'seated');
  assert.equal(tableState({ lines: [{ sent: 1000 } as any], billAt: '' }), 'ordered');
  assert.equal(tableState({ lines: [{ sent: 1000 } as any], billAt: '' }, [{ status: 'ready', cancel: false }]), 'ready');
  assert.equal(tableState({ lines: [], billAt: '2026-01-01' }), 'bill');
});

test('restaurant: tokens, merge tables, bill asked, cancel ticket with PIN, recall, 86, riders and delivery charge, table QR', async () => {
  const owner = (await call('', 'POST', '/auth/register', { businessName: 'Karahi House', name: 'Owner', email: 'rs@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const karahi = (await call(owner, 'POST', '/services', { name: 'Chicken karahi', defaultPrice: 150_000, kitchenSection: 'Kitchen' })).body;
  const halwa = (await call(owner, 'POST', '/services', { name: 'Halwa puri', defaultPrice: 40_000, kitchenSection: 'Kitchen', availFrom: '07:00', availTo: '11:30' })).body;
  assert.equal(halwa.availFrom, '07:00');
  assert.equal((await call(owner, 'POST', '/services', { name: 'Bad', defaultPrice: 1, availFrom: '25:00' })).status, 422);
  await call(owner, 'PUT', '/restaurant/tables', { tables: [{ name: 'T1', seats: 4 }, { name: 'T2', seats: 4 }] });
  await call(owner, 'PUT', '/restaurant/settings', { riders: [{ name: 'Asif', phone: '0300' }], deliveryFee: 15_000, qrOrdering: true });

  // tokens count up through the day
  const t1 = (await call(owner, 'POST', '/orders', { kind: 'dine_in', table: 'T1', guests: 2, lines: [ol(karahi)] })).body;
  const t2 = (await call(owner, 'POST', '/orders', { kind: 'dine_in', table: 'T2', guests: 3, lines: [ol(karahi)] })).body;
  assert.equal(t2.token, t1.token + 1);

  // delivery orders from the counter get the delivery charge
  const del = (await call(owner, 'POST', '/orders', { kind: 'delivery', customer: 'Ali', phone: '0301', address: 'Street 1', lines: [ol(karahi)] })).body;
  assert.ok(del.lines.some((l: any) => l.name === 'Delivery charge' && l.unitPrice === 15_000));
  await call(owner, 'PUT', `/orders/${del.id}`, { rider: 'Asif', deliveryStatus: 'on_the_way' });
  const riders = (await call(owner, 'GET', '/restaurant/riders')).body;
  assert.equal(riders[0].rider, 'Asif');
  assert.equal(riders[0].total, 165_000);

  // send T2 to the kitchen, then merge T2 into T1: lines, guests and tickets move; T2 is free
  await call(owner, 'POST', `/orders/${t2.id}/kot`);
  const merged = (await call(owner, 'POST', `/orders/${t1.id}/merge`, { from: t2.id })).body;
  assert.equal(merged.lines.length, 2);
  assert.equal(merged.guests, 5);
  assert.equal((await call(owner, 'GET', '/orders')).body.filter((o: any) => o.table === 'T2').length, 0);
  assert.ok((await call(owner, 'GET', '/kots')).body.every((k: any) => k.orderId === t1.id));

  // bill asked
  assert.ok((await call(owner, 'PUT', `/orders/${t1.id}`, { bill: true })).body.billAt);

  // a waiter cancelling a dish the kitchen has needs the manager's PIN; it sends a cancel ticket
  await call(owner, 'PUT', '/pos/approval-pin', { pin: '2468' });
  await call(owner, 'POST', '/users', { name: 'Waiter', email: 'rsw@test.dev', password: 'test-pass-123', role: 'staff' });
  const waiter = (await call('', 'POST', '/auth/login', { email: 'rsw@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const sentIdx = merged.lines.findIndex((l: any) => l.sent > 0);
  const noPin = await call(waiter, 'POST', `/orders/${t1.id}/void`, { index: sentIdx, qty: 1000, reason: 'Guest changed mind' });
  assert.equal(noPin.status, 403);
  assert.equal(noPin.body.needsApproval, true);
  const v = await call(waiter, 'POST', `/orders/${t1.id}/void`, { index: sentIdx, qty: 1000, reason: 'Guest changed mind', approvalPin: '2468' });
  assert.equal(v.status, 200);
  assert.equal(v.body.kot.cancel, true);
  assert.equal(v.body.order.lines.length, 1);
  // an unsent dish just goes, no PIN
  await call(owner, 'PUT', `/orders/${t1.id}`, { lines: [...v.body.order.lines, ol(karahi)] });
  assert.equal((await call(waiter, 'POST', `/orders/${t1.id}/void`, { index: 1, qty: 1000, reason: 'Typo' })).body.kot, null);

  // bump then recall
  const k = (await call(owner, 'GET', '/kots')).body.find((x: any) => !x.cancel);
  await call(owner, 'POST', `/kots/${k.id}/status`, { status: 'served' });
  assert.equal((await call(owner, 'POST', '/kots/recall')).body.id, k.id);

  // 86: sold out today, back on
  await call(owner, 'PUT', `/services/${karahi.id}/sold-out`, { on: true, date: '2026-12-08' });
  assert.equal((await call(owner, 'GET', '/services?limit=100')).body.find((s: any) => s.id === karahi.id).soldOutOn, '2026-12-08');

  // table QR: guest menu and order (not sent to the kitchen until staff do it)
  const token = (await call(owner, 'GET', '/restaurant/settings')).body.token as string;
  assert.ok(token);
  const page = await call('', 'GET', `/s/${token}/t/T2`);
  assert.equal(page.status, 200);
  assert.match(page.body, /Halwa puri/);
  assert.equal((await call('', 'GET', `/s/${token}/t/T9`)).status, 404);
  assert.equal((await call('', 'POST', `/s/${token}/t/T2/order`, { lines: [{ serviceId: karahi.id, qty: 1 }], date: '2026-12-08' })).status, 422);
  assert.equal((await call('', 'POST', `/s/${token}/t/T2/order`, { lines: [{ serviceId: halwa.id, qty: 2 }], time: '15:00' })).status, 422);
  assert.equal((await call('', 'POST', `/s/${token}/t/T2/order`, { lines: [{ serviceId: halwa.id, qty: 2 }], time: '08:00', note: 'extra chana' })).status, 201);
  const qr = (await call(owner, 'GET', '/orders')).body.find((o: any) => o.table === 'T2');
  assert.equal(qr.lines[0].qty, 2000);
  assert.equal(qr.lines[0].sent, 0);
  assert.equal(qr.lines[0].note, 'extra chana');
  // off again: the page closes
  await call(owner, 'PUT', '/restaurant/settings', { riders: [], deliveryFee: 0, qrOrdering: false });
  assert.equal((await call('', 'GET', `/s/${token}/t/T2`)).status, 404);
});
