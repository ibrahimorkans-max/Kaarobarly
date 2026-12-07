import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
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
const line = (s: any, qty: number, extra: object = {}) => ({ serviceId: s.id, name: s.name, qty, unitPrice: s.defaultPrice, ...extra });

test('prices: list, tiers and scheduled sale, lowest wins', () => {
  const item = { defaultPrice: 10_000, listPrices: { wholesale: 9_000 }, tiers: [{ minQty: 12_000, price: 8_500 }], salePrice: 9_500, saleFrom: '2026-12-01', saleTo: '2026-12-31' };
  assert.equal(unitPriceFor(item, { date: '2026-11-30' }), 10_000);
  assert.equal(unitPriceFor(item, { date: '2026-12-05' }), 9_500);
  assert.equal(unitPriceFor(item, { list: 'wholesale', date: '2026-11-30' }), 9_000);
  assert.equal(unitPriceFor(item, { qty: 12_000, date: '2026-11-30' }), 8_500);
});

test('counter rules: reasons, manager PIN, credit limits on udhaar only, serials and warranty, drawer log, refund limit, custom roles', async () => {
  const owner = (await call('', 'POST', '/auth/register', { businessName: 'Mobile Mart', name: 'Owner', email: 'rt@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const businessId = (await call(owner, 'GET', '/businesses')).body[0].id as string;
  const phone = (await call(owner, 'POST', '/services', { name: 'Phone X', defaultPrice: 5_000_000, costPrice: 4_000_000, trackStock: true, trackSerial: true, warrantyMonths: 12 })).body;
  const cover = (await call(owner, 'POST', '/services', { name: 'Cover', defaultPrice: 100_000, costPrice: 50_000, trackStock: true, packs: [{ unit: 'Box of 10', qty: 10_000, price: 900_000 }], listPrices: { wholesale: 80_000 } })).body;
  assert.equal(cover.packs[0].unit, 'Box of 10');
  assert.equal(cover.listPrices.wholesale, 80_000);
  await call(owner, 'POST', '/stock/adjust', { itemId: phone.id, qty: 10_000, mode: 'opening' });
  await call(owner, 'POST', '/stock/adjust', { itemId: cover.id, qty: 100_000, mode: 'opening' });

  // rules: reasons required, below cost blocked, staff 5% discount, staff refunds up to 2,000
  await call(owner, 'PUT', '/pos/limits', { discountBp: { staff: 500 }, refundMax: { staff: 200_000 }, requireReason: true, blockBelowCost: true });
  assert.equal((await call(owner, 'PUT', '/pos/approval-pin', { pin: '12' })).status, 422);
  assert.equal((await call(owner, 'PUT', '/pos/approval-pin', { pin: '4321' })).status, 200);

  await call(owner, 'POST', '/users', { name: 'Cashier', email: 'rtc@test.dev', password: 'test-pass-123', role: 'staff' });
  const cashier = (await call('', 'POST', '/auth/login', { email: 'rtc@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const limits = (await call(cashier, 'GET', '/pos/limits')).body;
  assert.equal(limits.mine.discountBp, 500);
  const shift = (await call(cashier, 'POST', '/pos/shifts', { businessId })).body;
  const sale = (b: object) => call(cashier, 'POST', '/pos/sales', { shiftId: shift.id, ...b });

  // serial number required; warranty end date added to the line
  assert.equal((await sale({ lines: [line(phone, 1000)], tenders: [{ tender: 'cash', amount: 5_000_000 }] })).status, 422);
  const p = await sale({ lines: [line(phone, 1000, { description: 'IMEI 356938035643809' })], tenders: [{ tender: 'cash', amount: 5_000_000 }] });
  assert.equal(p.status, 201);
  assert.match(p.body.invoice.lines[0].description, /IMEI 356938035643809 · Warranty until \d{4}-\d{2}-\d{2}/);

  // a discount needs a reason; above 5% it also needs the manager's PIN
  const disc = { lines: [line(cover, 1000)], billDiscountType: 'percent', billDiscountValue: 1000, tenders: [{ tender: 'cash', amount: 90_000 }] };
  const noReason = await sale(disc);
  assert.equal(noReason.status, 422);
  assert.equal(noReason.body.needsReason, true);
  const noPin = await sale({ ...disc, discountReason: 'Regular customer' });
  assert.equal(noPin.status, 403);
  assert.equal(noPin.body.needsApproval, true);
  assert.equal((await sale({ ...disc, discountReason: 'Regular customer', approvalPin: '0000' })).status, 403);
  const ok = await sale({ ...disc, discountReason: 'Regular customer', approvalPin: '4321' });
  assert.equal(ok.status, 201);
  assert.match(ok.body.invoice.notes, /Discount: Regular customer/);

  // below cost needs the manager too
  assert.equal((await sale({ lines: [{ ...line(cover, 1000), unitPrice: 40_000 }], tenders: [{ tender: 'cash', amount: 40_000 }] })).status, 403);

  // credit limit: paying cash is fine even over the limit; udhaar beyond it needs the PIN
  const cust = (await call(owner, 'POST', '/clients', { name: 'Bilal', creditLimit: 150_000, priceList: 'wholesale' })).body;
  assert.equal(cust.priceList, 'wholesale');
  assert.equal((await sale({ clientId: cust.id, lines: [line(cover, 3000)], tenders: [{ tender: 'cash', amount: 300_000 }] })).status, 201);
  assert.equal((await sale({ clientId: cust.id, lines: [line(cover, 2000)], tenders: [{ tender: 'credit', amount: 200_000 }] })).status, 403);
  assert.equal((await sale({ clientId: cust.id, lines: [line(cover, 1000)], tenders: [{ tender: 'credit', amount: 100_000 }] })).status, 201);

  // drawer opened without a sale must say why; reprints counted
  assert.equal((await call(cashier, 'POST', `/pos/shifts/${shift.id}/events`, { kind: 'no_sale' })).status, 422);
  assert.equal((await call(cashier, 'POST', `/pos/shifts/${shift.id}/events`, { kind: 'no_sale', reason: 'Change for 5000 note' })).status, 201);
  await call(cashier, 'POST', `/pos/shifts/${shift.id}/events`, { kind: 'reprint', ref: p.body.invoice.number });
  assert.equal((await call(cashier, 'GET', `/pos/reprints?ref=${encodeURIComponent(p.body.invoice.number)}`)).body.count, 1);
  assert.equal((await call(cashier, 'POST', `/pos/shifts/${shift.id}/events`, { kind: 'void', reason: 'Wrong items' })).status, 403);
  const events = (await call(cashier, 'GET', `/pos/shifts/${shift.id}/events`)).body;
  assert.deepEqual(events.map((e: any) => e.kind), ['approval', 'no_sale', 'reprint']);
  assert.equal(events[0].approvedBy, 'Owner');

  // returns over the cashier's refund limit need the PIN
  const ret = { shiftId: shift.id, invoiceId: p.body.invoice.id, lines: [{ serviceId: phone.id, name: phone.name, qty: 1000, unitPrice: 5_000_000 }], reason: 'Faulty screen' };
  assert.equal((await call(cashier, 'POST', '/pos/returns', ret)).status, 403);
  assert.equal((await call(cashier, 'POST', '/pos/returns', { ...ret, approvalPin: '4321' })).status, 201);

  // custom role: a stock keeper who can manage stock but not sell
  const role = (await call(owner, 'POST', '/roles', { name: 'Stock keeper', baseRole: 'staff', permissions: ['invoices.view', 'stock.manage', 'users.manage'] })).body;
  assert.deepEqual(role.permissions, ['invoices.view', 'stock.manage'], 'never team management');
  const cashierId = (await call(owner, 'GET', '/users')).body.find((u: any) => u.email === 'rtc@test.dev').id;
  await call(owner, 'PUT', `/users/${cashierId}/custom-role`, { roleId: role.id });
  const keeper = (await call('', 'POST', '/auth/login', { email: 'rtc@test.dev', password: 'test-pass-123' })).body;
  assert.deepEqual(keeper.user.permissions, ['invoices.view', 'stock.manage']);
  assert.equal((await call(keeper.accessToken, 'POST', '/pos/shifts', { businessId })).status, 403);
  assert.equal((await call(keeper.accessToken, 'POST', '/stock/adjust', { itemId: cover.id, qty: 1000, mode: 'opening' })).status < 300, true);
  assert.equal((await call(owner, 'GET', '/roles')).body[0].users, 1);
});
