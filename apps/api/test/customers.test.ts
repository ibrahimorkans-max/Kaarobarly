import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { cleanTags, daysToBirthday, fillMessage, waLink } from '../../../packages/shared/src/index';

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
const iso = (d: Date) => d.toISOString().slice(0, 10);

test('birthdays, tags, messages and WhatsApp links', () => {
  assert.equal(daysToBirthday('1990-12-10', '2026-12-08'), 2);
  assert.equal(daysToBirthday('12-07', '2026-12-08'), 364);
  assert.equal(daysToBirthday('', '2026-12-08'), null);
  assert.equal(daysToBirthday('02-29', '2027-02-27'), 1);
  assert.deepEqual(cleanTags(' VIP, wholesale,vip ,'), ['vip', 'wholesale']);
  assert.equal(fillMessage('Hi {name}, {business} misses you', { name: 'Ali Khan', business: 'Mart' }), 'Hi Ali, Mart misses you');
  assert.equal(waLink('0300-1234567', 'Hi'), 'https://wa.me/923001234567?text=Hi');
});

test('growth: stamp cards, segments and campaigns, feedback, heatmap, summary, schedule, branch transfers', async () => {
  const owner = (await call('', 'POST', '/auth/register', { businessName: 'Chai Corner', name: 'Owner', email: 'cg@test.dev', password: 'test-pass-123' })).body.accessToken as string;
  const main = (await call(owner, 'GET', '/businesses')).body[0];
  const chai = (await call(owner, 'POST', '/services', { name: 'Chai', defaultPrice: 10_000, trackStock: true })).body;
  const cake = (await call(owner, 'POST', '/services', { name: 'Cake', defaultPrice: 30_000 })).body;
  await call(owner, 'POST', '/stock/adjust', { itemId: chai.id, qty: 100_000, mode: 'opening' });

  // customers with birthdays and tags; bad birthdays refused
  const soon = new Date(Date.now() + 3 * 86_400_000);
  const ali = (await call(owner, 'POST', '/clients', { name: 'Ali', phone: '03001234567', tags: ['vip'], birthday: `1990-${iso(soon).slice(5)}` })).body;
  assert.deepEqual(ali.tags, ['vip']);
  const sara = (await call(owner, 'POST', '/clients', { name: 'Sara', phone: '03007654321' })).body;
  assert.equal((await call(owner, 'POST', '/clients', { name: 'Bad', birthday: '13-40' })).status, 422);
  // an older app saving the client without the new fields keeps them
  await call(owner, 'PUT', `/clients/${ali.id}`, { name: 'Ali Raza', phone: '03001234567' });
  assert.deepEqual((await call(owner, 'GET', `/clients/${ali.id}`)).body.tags, ['vip']);

  // stamp card: one per chai, 3 for a reward
  await call(owner, 'PUT', '/stamps/settings', { enabled: true, need: 3, reward: 'Free chai', itemIds: [chai.id] });
  const shift = (await call(owner, 'POST', '/pos/shifts', { businessId: main.id })).body;
  const sale = (clientId: string, lines: any[]) => call(owner, 'POST', '/pos/sales', { shiftId: shift.id, clientId, lines, tenders: [{ tender: 'cash', amount: lines.reduce((s, l) => s + (l.qty / 1000) * l.unitPrice, 0) }] });
  const s1 = await sale(ali.id, [{ serviceId: chai.id, name: 'Chai', qty: 2000, unitPrice: 10_000 }, { serviceId: cake.id, name: 'Cake', qty: 1000, unitPrice: 30_000 }]);
  assert.equal(s1.status, 201);
  assert.equal(s1.body.stampsEarned, 2);
  await sale(ali.id, [{ serviceId: chai.id, name: 'Chai', qty: 1000, unitPrice: 10_000 }]);
  const card = (await call(owner, 'GET', `/clients/${ali.id}/stamps`)).body;
  assert.equal(card.stamps, 3);
  assert.equal(card.ready, 1);
  assert.equal((await call(owner, 'POST', `/clients/${ali.id}/stamps/redeem`)).body.stamps, 0);
  assert.equal((await call(owner, 'POST', `/clients/${ali.id}/stamps/redeem`)).status, 422);

  // segments: vip, spent, birthday soon, inactive
  const seg = async (s: object) => ((await call(owner, 'POST', '/customers/segment', s)).body as any[]).map((m) => m.name);
  assert.deepEqual(await seg({ tag: 'vip' }), ['Ali Raza']);
  assert.deepEqual(await seg({ minSpend: 40_000 }), ['Ali Raza']);
  assert.deepEqual(await seg({ birthdayDays: 7 }), ['Ali Raza']);
  assert.deepEqual(await seg({ activeDays: 30 }), ['Ali Raza']);
  assert.deepEqual(await seg({ inactiveDays: 30 }), []);
  assert.ok((await seg({})).includes('Sara'));
  const camp = await call(owner, 'POST', '/campaigns', { name: 'Birthday treat', segment: { birthdayDays: 7 }, message: 'Happy birthday {name}!', recipients: 1 });
  assert.equal(camp.status, 201);
  assert.equal((await call(owner, 'GET', '/campaigns')).body.length, 1);

  // feedback from the receipt QR: once per receipt
  const page = await call('', 'GET', `/f/${s1.body.invoice.id}`);
  assert.equal(page.status, 200);
  assert.match(page.body, /How was your visit/);
  assert.equal((await call('', 'POST', `/f/${s1.body.invoice.id}`, { rating: 4, comment: 'Great chai' })).status, 201);
  assert.equal((await call('', 'POST', `/f/${s1.body.invoice.id}`, { rating: 5 })).status, 409);
  assert.equal((await call('', 'GET', '/f/nope')).status, 404);
  const fb = (await call(owner, 'GET', '/feedback')).body;
  assert.equal(fb.count, 1);
  assert.equal(fb.avg100, 400);
  assert.equal(fb.recent[0].comment, 'Great chai');

  // heatmap counts both sales in one hour cell
  const hm = (await call(owner, 'GET', `/reports/heatmap?from=2000-01-01&to=2100-01-01&tz=0`)).body;
  assert.equal(hm.count.flat().reduce((a: number, b: number) => a + b, 0), 2);
  assert.equal(hm.max >= 1, true);
  const sum = (await call(owner, 'GET', '/reports/summary')).body;
  assert.match(sum.text, /Sales: 2/);
  assert.match(sum.text, /Chai/);

  // schedule needs an address; send now fails cleanly without email set up
  assert.equal((await call(owner, 'PUT', '/reports/schedule', { daily: true, weekly: false, at: '21:00', emails: [] })).status, 422);
  assert.equal((await call(owner, 'PUT', '/reports/schedule', { daily: true, weekly: true, at: '21:00', emails: ['owner@example.com'] })).status, 200);
  assert.equal((await call(owner, 'POST', '/reports/schedule/send', {})).status, 503);

  // branches: stock moves follow the branch; transfers move shelf stock
  const branch = (await call(owner, 'POST', '/businesses', { legalName: 'Mall Branch' })).body;
  assert.ok(branch.id, JSON.stringify(branch));
  const st = (await call(owner, 'GET', '/branches/stock')).body;
  assert.equal(st.items.find((i: any) => i.itemId === chai.id).byBranch[main.id], 97_000);
  assert.equal((await call(owner, 'POST', '/branches/transfers', { fromId: main.id, toId: branch.id, lines: [{ itemId: chai.id, qty: 200_000 }] })).status, 422);
  const tr = await call(owner, 'POST', '/branches/transfers', { fromId: main.id, toId: branch.id, lines: [{ itemId: chai.id, qty: 20_000 }], note: 'Weekend stock' });
  assert.equal(tr.status, 201);
  assert.equal(tr.body.toName, 'Mall Branch');
  const after = (await call(owner, 'GET', '/branches/stock')).body.items.find((i: any) => i.itemId === chai.id);
  assert.equal(after.byBranch[main.id], 77_000);
  assert.equal(after.byBranch[branch.id], 20_000);
  assert.equal(after.total, 97_000);
  assert.equal((await call(owner, 'GET', '/branches/transfers')).body.length, 1);
});
