import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer, type Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { GARMENTS, checkMeasurements, compareMeasurements, fashionPrompt, garmentOf, parseMeasure, parseSpokenMeasurements, showMeasure, DEFAULT_MODEL, blankDesign } from '../../../packages/shared/src/index';

let server: Server;
let mock: Server;
let base = '';
const seen: { path: string; auth: string; type: string }[] = [];
before(async () => {
  server = createApp(new Db(':memory:')).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  // a stand-in for the image service: records the call and returns a tiny PNG
  mock = createServer((req, res) => {
    seen.push({ path: req.url ?? '', auth: String(req.headers.authorization ?? ''), type: String(req.headers['content-type'] ?? '') });
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }] }));
    });
  }).listen(0);
  await new Promise((r) => mock.once('listening', r));
});
after(() => {
  server.close();
  mock.close();
  delete process.env.OPENAI_API_KEY;
  delete process.env.FASHION_AI_BASE_URL;
});
async function call(token: string, method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text();
  let parsed: any = t;
  try {
    parsed = JSON.parse(t);
  } catch {}
  return { status: res.status, body: parsed };
}
const reg = async (email: string) => (await call('', 'POST', '/auth/register', { businessName: 'Silai Studio', name: 'Owner', email, password: 'test-pass-123' })).body.accessToken as string;

test('measurement helpers: units, voice entry, checks and comparison', () => {
  assert.equal(parseMeasure('40 1/2'), 40.5);
  assert.equal(parseMeasure('40½'), 40.5);
  assert.equal(parseMeasure('38.25'), 38.25);
  assert.equal(parseMeasure('abc'), null);
  assert.equal(showMeasure(40.5, 'in'), '40½"');
  assert.equal(showMeasure(101.6, 'cm'), '101.6 cm');
  const sk = garmentOf('shalwar_kameez');
  const v = parseSpokenMeasurements('Chest 40, waist 36 and a half, shoulder 18, sleeve 24, kamar 99, length 42', sk.fields);
  assert.equal(v.values.chest, 40);
  assert.equal(v.values.shoulder, 18);
  assert.equal(v.values.sleeve_length, 24);
  assert.equal(v.values.shirt_length, 42);
  assert.equal(v.values.waist, 99, 'the later "kamar" (Urdu for waist) wins');
  const w = checkMeasurements(sk, { ...v.values }, 'in');
  assert.ok(w.some((x) => x.key === 'waist' && x.kind === 'unusual'));
  assert.ok(w.some((x) => x.key === 'neck' && x.kind === 'missing'));
  assert.deepEqual(compareMeasurements({ chest: 40, waist: 36 }, { chest: 41, waist: 36 }), [{ key: 'chest', before: 40, after: 41, diff: 1 }]);
  assert.ok(GARMENTS.length >= 20);
  const p = fashionPrompt({ ...blankDesign(), color: 'Navy', colorHex: '#1F2D4D' }, { ...DEFAULT_MODEL, age: 'child' });
  assert.match(p, /navy shalwar kameez/i);
  assert.match(p, /ban collar/i);
  assert.match(p, /fully clothed/);
});

test('tailor type, measurement profiles keep a history of every change', async () => {
  const t = await reg('tailor1@test.dev');
  const client = (await call(t, 'POST', '/clients', { name: 'Ahmed Khan', phone: '03001234567' })).body;
  const made = await call(t, 'POST', '/tailor/measurements', { clientId: client.id, garment: 'shalwar_kameez', name: 'Eid suit', values: { chest: 40, waist: 36, 'Pocket depth': 6 }, bodyShape: ['Broad shoulders'], fit: 'slim' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.deepEqual(made.body.values, { chest: 40, waist: 36, 'Pocket depth': 6 });
  const up = await call(t, 'PUT', `/tailor/measurements/${made.body.id}`, { ...made.body, values: { chest: 41, waist: 36 }, changeNote: 'Gained weight' });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.versions.length, 1);
  assert.deepEqual(up.body.versions[0].values, { chest: 40, waist: 36, 'Pocket depth': 6 });
  assert.equal(up.body.versions[0].note, 'Gained weight');
  // saving the same values again adds no version
  assert.equal((await call(t, 'PUT', `/tailor/measurements/${made.body.id}`, { ...up.body })).body.versions.length, 1);
  assert.equal((await call(t, 'GET', `/tailor/measurements?clientId=${client.id}`)).body.length, 1);
  assert.equal((await call(t, 'GET', '/tailor/measurements?q=ahmed')).body.length, 1);
  assert.equal((await call(t, 'POST', '/tailor/measurements', { clientId: 'nope', garment: 'shirt', values: {} })).status, 404);
  assert.equal((await call(t, 'DELETE', `/tailor/measurements/${made.body.id}`)).status, 200);
  assert.equal((await call(t, 'GET', `/tailor/measurements/${made.body.id}`)).status, 404);
});

test('stitching orders: billed through an invoice, advance and payments, stages, repeat, cancel, tracking page', async () => {
  const t = await reg('tailor2@test.dev');
  const businessId = (await call(t, 'GET', '/businesses')).body[0].id as string;
  const client = (await call(t, 'POST', '/clients', { name: 'Bilal' })).body;
  const prof = (await call(t, 'POST', '/tailor/measurements', { clientId: client.id, garment: 'kurta', values: { chest: 40 } })).body;
  const worker = (await call(t, 'POST', '/employees', { businessId, name: 'Ustad Rafiq', designation: 'Master tailor', rate: 0 })).body;
  const fabric = (await call(t, 'POST', '/services', { name: 'Wash & wear (metre)', defaultPrice: 800_00, trackStock: true, unit: 'm' })).body;
  const design = (await call(t, 'GET', '/tailor/designs')).body[0];
  assert.ok(design?.preset, 'the library starts with preset designs');

  const o = await call(t, 'POST', '/tailor/orders', {
    clientId: client.id, deliveryDate: '2099-01-10', urgent: true, workerId: worker.id,
    items: [
      { garment: 'kurta', profileId: prof.id, designId: design.id, qty: 2, price: 1500_00 },
      { garment: 'kurta', profileId: prof.id, qty: 1, price: 1000_00, fabricItemId: fabric.id, fabricQty: 3500, fabricPrice: 800_00 },
    ],
    advance: { amount: 2000_00, method: 'easypaisa' },
  });
  assert.equal(o.status, 201, JSON.stringify(o.body));
  assert.match(o.body.number, /^ST-00001$/);
  assert.equal(o.body.status, 'measured', 'every garment has measurements');
  assert.equal(o.body.total, 3000_00 + 1000_00 + 2800_00);
  assert.equal(o.body.paid, 2000_00);
  assert.equal(o.body.balance, 4800_00);
  assert.equal(o.body.workerName, 'Ustad Rafiq');
  const inv = (await call(t, 'GET', `/invoices/${o.body.invoiceId}`)).body.invoice;
  assert.equal(inv.status, 'final');
  assert.equal(inv.reference, 'ST-00001');
  const mv = (await call(t, 'GET', `/stock/${fabric.id}`)).body.moves.find((m: any) => m.refId === inv.id);
  assert.equal(mv?.qty, -3500, 'the shop fabric leaves stock');

  assert.equal((await call(t, 'POST', `/tailor/orders/${o.body.id}/pay`, { amount: 9999_00 })).status, 422);
  const paid = await call(t, 'POST', `/tailor/orders/${o.body.id}/pay`, { amount: 800_00, method: 'jazzcash' });
  assert.equal(paid.body.balance, 4000_00);

  // a price change revises the bill
  const ed = await call(t, 'PUT', `/tailor/orders/${o.body.id}`, { ...o.body, items: [{ ...o.body.items[0], price: 1600_00 }, o.body.items[1]], reason: 'Extra embroidery' });
  assert.equal(ed.status, 200, JSON.stringify(ed.body));
  assert.equal(ed.body.total, 7000_00);
  assert.equal(ed.body.balance, 4200_00);

  for (const s of ['cutting', 'stitching', 'ready']) assert.equal((await call(t, 'POST', `/tailor/orders/${o.body.id}/status`, { status: s })).status, 200);
  const full = (await call(t, 'GET', `/tailor/orders/${o.body.id}`)).body;
  assert.deepEqual(full.history.map((h: any) => h.status), ['received', 'measured', 'cutting', 'stitching', 'ready']);
  const dash = (await call(t, 'GET', '/tailor/dashboard')).body;
  assert.equal(dash.counts.ready, 1);
  assert.equal(dash.counts.urgent, 1);
  assert.equal(dash.pendingBalance, 4200_00);
  assert.equal(dash.workers.find((w: any) => w.id === worker.id).open, 0, 'a ready order is no longer work in hand');
  assert.equal((await call(t, 'GET', '/tailor/orders?status=ready')).body.length, 1);
  assert.equal((await call(t, 'GET', '/tailor/calendar?month=2099-01')).body[0].ready, 1);

  const page = await fetch(`${base}/o/${full.token}`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /Ready for delivery/);
  assert.doesNotMatch(html, /7,000|4,200/, 'no prices on the public page');
  assert.equal((await fetch(`${base}/o/notatoken1`)).status, 404);

  const rep = await call(t, 'POST', `/tailor/orders/${o.body.id}/repeat`);
  assert.equal(rep.status, 201);
  assert.equal(rep.body.number, 'ST-00002');
  assert.equal(rep.body.paid, 0);
  const c = await call(t, 'POST', `/tailor/orders/${rep.body.id}/status`, { status: 'cancelled', note: 'Customer changed mind' });
  assert.equal(c.body.status, 'cancelled');
  assert.equal((await call(t, 'GET', `/invoices/${rep.body.invoiceId}`)).body.invoice.status, 'cancelled');
  assert.equal((await call(t, 'PUT', `/tailor/orders/${rep.body.id}`, { ...rep.body, reason: '' })).status, 409);

  // another customer's measurements cannot be used
  const other = (await call(t, 'POST', '/clients', { name: 'Other' })).body;
  assert.equal((await call(t, 'POST', '/tailor/orders', { clientId: other.id, items: [{ garment: 'kurta', profileId: prof.id, price: 1 }] })).status, 422);
});

test('designs, custom templates, and AI previews: no key → clear message; with key → real call, consent, approval link', async () => {
  const t = await reg('tailor3@test.dev');
  const d = await call(t, 'POST', '/tailor/designs', { name: 'Mehndi kurta', category: 'Kurta', config: { garment: 'kurta', color: 'Mustard', colorHex: '#C9A227', options: { collar: 'Ban collar', embroidery: 'Mirror work' }, notes: '' }, price: 2500_00 });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  assert.equal((await call(t, 'POST', '/tailor/designs', { name: 'x', config: { garment: 'kurta', color: 'Red', colorHex: 'red', options: {} } })).status, 422);
  const s = await call(t, 'PUT', '/tailor/settings', { garments: [{ key: 'gown', name: 'Gown', group: 'women', fields: ['chest', 'waist'], extra: ['Train length'] }], unit: 'cm', deliveryDays: 10 });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.unit, 'cm');

  delete process.env.OPENAI_API_KEY;
  const st = (await call(t, 'GET', '/tailor/ai/status')).body;
  assert.equal(st.setUp, false);
  assert.match(st.message, /not set up/);
  const no = await call(t, 'POST', '/tailor/ai/model', { designId: d.body.id });
  assert.equal(no.status, 503);
  assert.match(no.body.error, /not set up/);
  assert.equal(seen.length, 0, 'nothing is called without a key');

  process.env.OPENAI_API_KEY = 'sk-test-123';
  process.env.FASHION_AI_BASE_URL = `http://127.0.0.1:${(mock.address() as any).port}`;
  const client = (await call(t, 'POST', '/clients', { name: 'Sana' })).body;
  const order = (await call(t, 'POST', '/tailor/orders', { clientId: client.id, items: [{ garment: 'kurta', designId: d.body.id, price: 2500_00 }] })).body;
  const gen = await call(t, 'POST', '/tailor/ai/model', { designId: d.body.id, orderId: order.id, clientId: client.id, model: { gender: 'female', pose: 'Walking', background: 'Wedding venue' } });
  assert.equal(gen.status, 200, JSON.stringify(gen.body));
  assert.equal(seen[0].path, '/images/generations');
  assert.equal(seen[0].auth, 'Bearer sk-test-123');
  assert.match(gen.body.prompt, /mustard kurta/i);
  assert.match(gen.body.prompt, /mirror work/i);
  assert.equal(gen.body.hasImage, true);
  assert.match((await call(t, 'GET', `/tailor/previews/${gen.body.id}`)).body.image, /^data:image\/png;base64,/);

  // try-on needs a photo saved with consent
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  assert.equal((await call(t, 'POST', '/tailor/photos', { clientId: client.id, image: photo })).status, 422);
  const ph = await call(t, 'POST', '/tailor/photos', { clientId: client.id, image: photo, consent: true });
  assert.equal(ph.status, 201, JSON.stringify(ph.body));
  const tr = await call(t, 'POST', '/tailor/ai/tryon', { designId: d.body.id, clientId: client.id, photoId: ph.body.id });
  assert.equal(tr.status, 200, JSON.stringify(tr.body));
  assert.equal(seen[1].path, '/images/edits');
  assert.match(seen[1].type, /multipart\/form-data/);
  assert.equal(tr.body.kind, 'tryon');

  // the customer approves on the public link; the order moves on
  const look = await fetch(`${base}/look/${gen.body.token}`);
  assert.equal(look.status, 200);
  assert.match(await look.text(), /AI preview/);
  assert.equal((await fetch(`${base}/look/${gen.body.token}/image`)).headers.get('content-type'), 'image/png');
  const ok = await fetch(`${base}/look/${gen.body.token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'approved' }) });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(`${base}/look/${gen.body.token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision: 'changes' }) })).status, 409);
  assert.equal((await call(t, 'GET', `/tailor/orders/${order.id}`)).body.status, 'design_approved');

  // deleting the customer's photo removes their try-ons too
  assert.equal((await call(t, 'DELETE', `/tailor/photos/${ph.body.id}`)).status, 204);
  const left = (await call(t, 'GET', `/tailor/previews?clientId=${client.id}`)).body;
  assert.deepEqual(left.map((p: any) => p.kind), ['model']);
  assert.equal((await call(t, 'GET', '/tailor/ai/status')).body.used, 2, 'each picture counts toward the AI allowance');
});
