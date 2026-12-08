import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { landedPerUnit } from '../src/stock';
import { unitPriceFor } from '../../../packages/shared/src/index';

let server: Server;
let base = '';
before(() => {
  server = createApp(new Db(':memory:')).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) };
}
const reg = async (email: string) => (await call('', 'POST', '/auth/register', { businessName: 'Batch Five', name: 'Owner', email, password: 'test-pass-123' })).body.accessToken as string;

test('branch prices: a branch sells at its own shelf price; lists, sales and tiers still apply', async () => {
  const item = { defaultPrice: 10_000, branchPrices: { b2: 11_000 }, listPrices: { wholesale: 9_000 }, tiers: [{ minQty: 12_000, price: 8_500 }] };
  assert.equal(unitPriceFor(item, { branch: 'b1' }), 10_000);
  assert.equal(unitPriceFor(item, { branch: 'b2' }), 11_000);
  assert.equal(unitPriceFor(item, { branch: 'b2', list: 'wholesale' }), 9_000);
  assert.equal(unitPriceFor(item, { branch: 'b2', qty: 12_000 }), 8_500);

  const t = await reg('bp@test.dev');
  const { id: _id, ...first } = (await call(t, 'GET', '/businesses')).body[0];
  const made = await call(t, 'POST', '/businesses', { ...first, legalName: 'Second Branch', tradingName: 'Second Branch' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const b2 = made.body;
  const s = (await call(t, 'POST', '/services', { name: 'Tea', defaultPrice: 10_000, branchPrices: { [b2.id]: 12_000 } })).body;
  assert.deepEqual(s.branchPrices, { [b2.id]: 12_000 });
  const kept = (await call(t, 'PUT', `/services/${s.id}`, { name: 'Tea pack' })).body;
  assert.deepEqual(kept.branchPrices, { [b2.id]: 12_000 }, 'an older app that does not send branch prices keeps them');
});

test('landed cost is shared by value, and FIFO / average costing price what is sold', async () => {
  assert.deepEqual(landedPerUnit([{ qty: 10_000, unitPrice: 100_00 }, { qty: 10_000, unitPrice: 300_00 }], 400_00), [10_00, 30_00]);
  assert.deepEqual(landedPerUnit([{ qty: 2_000, unitPrice: 0 }, { qty: 2_000, unitPrice: 0 }], 100), [25, 25]);

  const t = await reg('fifo@test.dev');
  const businessId = (await call(t, 'GET', '/businesses')).body[0].id as string;
  const rice = (await call(t, 'POST', '/services', { name: 'Rice', defaultPrice: 500_00, trackStock: true })).body;
  const buy = (date: string, qty: number, unitPrice: number, landedCost = 0) =>
    call(t, 'POST', '/purchases', { businessId, supplier: 'Mill', date, lines: [{ itemId: rice.id, name: 'Rice', qty, unitPrice }], landedCost });
  const b1 = await buy('2026-01-01', 10_000, 100_00, 100_00);
  assert.equal(b1.status, 201, JSON.stringify(b1.body));
  assert.equal(b1.body.total, 1000_00, 'landed cost is not added to the supplier bill');
  assert.equal(b1.body.landedCost, 100_00);
  await buy('2026-02-01', 10_000, 200_00);

  const client = (await call(t, 'POST', '/clients', { name: 'Buyer' })).body;
  const sell = async (qty: number) => {
    const inv = (await call(t, 'POST', '/invoices', {
      businessId, clientId: client.id, issueDate: '2026-03-01', dueDate: '2026-03-01', reference: '', billingAddress: '',
      lines: [{ serviceId: rice.id, name: 'Rice', description: '', qty, unit: '', unitPrice: 500_00, discountType: 'percent', discountValue: 0, taxRateBp: 0 }],
      overallDiscountType: 'percent', overallDiscountValue: 0, charges: [], notes: '', paymentTerms: '', installments: [], finalize: true,
    })).body;
    const mv = (await call(t, 'GET', `/stock/${rice.id}`)).body.moves.find((m: any) => m.refId === inv.id);
    return mv.unitCost as number;
  };

  // latest (the default): the last buying price
  assert.equal(await sell(1_000), 200_00);
  assert.equal((await call(t, 'PUT', '/stock/costing', { method: 'nope' })).status, 422);
  await call(t, 'PUT', '/stock/costing', { method: 'fifo' });
  // 1 already gone from the first lot (110 each with freight); the next 10 = 9 × 110 + 1 × 200
  assert.equal(await sell(10_000), Math.round((9 * 110_00 + 200_00) / 10));
  // left: 9 from the second lot at 200
  assert.equal((await call(t, 'GET', `/stock/${rice.id}`)).body.item.value, 9 * 200_00);

  await call(t, 'PUT', '/stock/costing', { method: 'average' });
  assert.equal((await call(t, 'GET', '/stock/costing')).body.method, 'average');
  // (10 × 110 + 10 × 200) / 20 = 155
  assert.equal(await sell(1_000), 155_00);
});

test('floor plan: tables keep their spot and shape; duplicate names are refused', async () => {
  const t = await reg('floor@test.dev');
  const r = await call(t, 'PUT', '/restaurant/tables', { tables: [{ name: 'T1', area: 'Hall', seats: 4, x: 2, y: 1, shape: 'round' }, { name: 'T2', area: 'Hall', seats: 6 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.map((x: any) => [x.name, x.x, x.y, x.shape]), [['T1', 2, 1, 'round'], ['T2', -1, -1, 'square']]);
  assert.equal((await call(t, 'PUT', '/restaurant/tables', { tables: [{ name: 'T1', area: '' }, { name: 't1', area: '' }] })).status, 422);
});

test('attendance: selfie and location checks', async () => {
  const r = (await call('', 'POST', '/auth/register', { businessName: 'Att Co', name: 'Owner', email: 'att@test.dev', password: 'test-pass-123' })).body;
  const t = r.accessToken as string;
  const businessId = (await call(t, 'GET', '/businesses')).body[0].id as string;
  await call(t, 'POST', '/employees', { businessId, name: 'Me', payType: 'monthly', rate: 0, userId: r.user.id });
  const s = (await call(t, 'GET', '/attendance/settings')).body;
  assert.deepEqual((await call(t, 'GET', '/attendance/rules')).body, { selfie: false, location: false });

  const shop = { lat: 31.5204, lng: 74.3587 };
  await call(t, 'PUT', '/attendance/settings', { startTime: '09:30', selfie: true, geo: { ...shop, radius: 100 } });
  assert.deepEqual((await call(t, 'GET', '/attendance/rules')).body, { selfie: true, location: true });
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const noSelfie = await call(t, 'POST', '/attendance/check', { code: s.code, ...shop });
  assert.equal(noSelfie.status, 422);
  assert.match(noSelfie.body.error ?? noSelfie.body.message, /selfie/i);
  assert.equal((await call(t, 'POST', '/attendance/check', { code: s.code, photo })).status, 422, 'location needed');
  // about 1.1 km north
  const far = await call(t, 'POST', '/attendance/check', { code: s.code, photo, lat: shop.lat + 0.01, lng: shop.lng, accuracy: 20 });
  assert.equal(far.status, 422);
  assert.match(far.body.error ?? far.body.message, /m from the shop/);
  const ok = await call(t, 'POST', '/attendance/check', { code: s.code, photo, lat: shop.lat + 0.0003, lng: shop.lng, accuracy: 15 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.action, 'in');

  const day = (await call(t, 'GET', '/attendance')).body.find((d: any) => d.employeeName === 'Me');
  assert.equal(day.hasPhoto, true);
  assert.ok(day.distIn > 20 && day.distIn < 50, String(day.distIn));
  assert.equal((await call(t, 'GET', `/attendance/${day.id}/photos`)).body.in, photo);
  // the settings save keeps selfie and spot when an older app sends only the start time
  assert.equal((await call(t, 'PUT', '/attendance/settings', { startTime: '10:00' })).body.selfie, true);
});

test('customer display: the counter posts its cart and a display device reads it', async () => {
  const t = await reg('disp@test.dev');
  assert.deepEqual((await call(t, 'GET', '/pos/display')).body, []);
  const put = await call(t, 'PUT', '/pos/display', { shop: 'Batch Five', state: 'cart', lines: [{ name: 'Tea', qty: 2000, unit: 'cup', total: 20_000 }], total: 20_000, currency: 'PKR', precision: 2 });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const list = (await call(t, 'GET', '/pos/display')).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].cashier, 'Owner');
  assert.equal(list[0].lines[0].name, 'Tea');
  assert.equal((await call(t, 'PUT', '/pos/display', { state: 'nope' })).status, 422);
});
