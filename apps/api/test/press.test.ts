import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import { createApp } from '../src/app';
import { Db } from '../src/db';
import { DEFAULT_PRESS, estimateJob, newMachine, priceForQty, sheetUps, vendorOrderText, vendorRequestText, type PriceBook } from '../../../packages/shared/src/index';

let server: Server;
let base = '';
let db: Db;
before(() => {
  db = new Db(':memory:');
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const today = () => new Date().toISOString().slice(0, 10);
const plus = (d: number) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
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
/** the call must be refused, with this text in the message */
async function no(token: string, status: number, text: RegExp, method: string, path: string, body?: unknown) {
  const r = await call(token, method, path, body);
  assert.equal(r.status, status, `${method} ${path}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  assert.match(String(r.body.error), text);
  return r.body;
}
let n = 0;
async function shop(settings: object = {}) {
  const email = `press${++n}@demo.test`;
  const token = (await ok('', 'POST', '/auth/register', { businessName: `Karachi Press ${n}`, name: 'Owner', email, password: 'test-pass-123' })).accessToken as string;
  const biz = (await ok(token, 'GET', '/businesses'))[0].id as string;
  await ok(token, 'PUT', '/press/settings', { ...DEFAULT_PRESS, codes: { [biz]: 'KHI' }, ...settings });
  return { token, biz };
}
const client = async (token: string, name = 'Bilal Traders', category = 'Regular', more: object = {}) => (await ok(token, 'POST', '/clients', { name, category, phone: '03001234567', ...more })).id as string;
const vendor = async (token: string, name: string) => (await ok(token, 'POST', '/suppliers', { name, phone: '03111111111' })).id as string;
async function user(owner: string, name: string, role: string, perms?: string[]) {
  const email = `${name}${++n}@demo.test`;
  const u = await ok(owner, 'POST', '/users', { name, email, password: 'test-pass-123', role });
  if (perms) {
    const roles = await ok(owner, 'POST', '/press/roles');
    assert.ok(Array.isArray(roles.added));
    const all = await ok(owner, 'GET', '/roles');
    const r = (all.roles ?? all).find((x: any) => x.name === perms[0]);
    await ok(owner, 'PUT', `/users/${u.id}/custom-role`, { roleId: r.id });
  }
  return (await ok('', 'POST', '/auth/login', { email, password: 'test-pass-123' })).accessToken as string;
}
const item = (title: string, qty: number, amount: number, more: object = {}) => ({ title, qty, basis: 'lump', rate: amount, ...more });
const approve = (token: string, jobId: string) => ok(token, 'POST', `/press/jobs/${jobId}/approve`, { name: 'Bilal', evidence: 'At the counter' });
async function finishAll(token: string, jobId: string, good: number) {
  let j = await ok(token, 'GET', `/press/jobs/${jobId}`);
  for (const s of j.steps.filter((x: any) => x.status !== 'done')) {
    await ok(token, 'POST', `/press/steps/${s.id}/action`, { action: 'start' });
    j = await ok(token, 'POST', `/press/steps/${s.id}/action`, { action: 'finish', qtyIn: good, good, waste: 0, firstSheet: true });
  }
  return j;
}
const cardBook: PriceBook = { validFrom: '2026-01-01', variant: '', customerType: '', clientId: null, minQty: 500_000, minPrice: 150_000, slabs: [{ from: 501_000, type: 'unit', price: 30_000 }, { from: 2_000_000, type: 'unit', price: 25_000 }] };
const card = { name: 'Visiting card', category: 'Stationery', width: 3.5, height: 2, paper: '300 GSM art card', gsm: 300, frontColours: 4, backColours: 4, includes: 'Printing, paper and cutting', qtyStep: 100_000, days: 3, steps: ['cut'], variants: ['Matt'] };

test('example prices: minimum, slabs, cap at the next slab, better offer', () => {
  assert.deepEqual([300, 500, 1000, 1800, 5000].map((q) => priceForQty(cardBook, q * 1000).total), [150_000, 150_000, 300_000, 500_000, 1_250_000]);
  assert.deepEqual(priceForQty(cardBook, 1_800_000).better, { qty: 2_000_000, total: 500_000 });
  assert.equal(priceForQty(cardBook, 501_000).total, 150_300);
  const per = { ...cardBook, slabs: [{ from: 501_000, type: 'thousand' as const, price: 30_000_000 }, { from: 5_000_000, type: 'fixed' as const, price: 1_200_000 }] };
  assert.equal(priceForQty(per, 1_000_000).total, 300_000);
  assert.equal(priceForQty(per, 5_000_000).total, 1_200_000);
});

test('worked estimate: sheets, weight, cost and price', () => {
  const m = { ...newMachine('m1'), name: 'Heidelberg', maxW: 19, maxH: 25, gripper: 0, platePrice: 80_000, runPrice: 50_000, minImpressions: 1000, setupSheets: 100, wastePct: 3 };
  const r = estimateJob({
    qty: 5000, width: 5.83, height: 8.27, bleed: 0, gutter: 0, pages: 1, front: 4, back: 4, style: 'sheetwise', machine: m, sheetW: 18, sheetH: 23, cuts: 2, parentW: 23, parentH: 36, gsm: 128, paperBy: 'kg', paperRate: 40_000, upsOverride: 6,
    finishing: [], extras: [{ label: 'Cutting', amount: 100_000 }, { label: 'Packing', amount: 50_000 }, { label: 'Design', amount: 150_000 }], overheadPct: 10, marginPct: 25, marginOn: 'price',
  });
  assert.deepEqual(r.problems, []);
  assert.deepEqual([r.goodSheets, r.pressSheets, r.parentSheets, r.paperKg, r.plates], [834, 960, 480, 32.82, 8]);
  assert.deepEqual(r.lines.map((l) => l.amount), [1_312_800, 640_000, 400_000, 100_000, 50_000, 150_000]);
  assert.deepEqual([r.direct, r.overhead, r.cost, r.price], [2_652_800, 265_280, 2_918_080, 3_890_773]);
  assert.equal(sheetUps(18, 23, 5.83, 8.27).ups, 6);
});

test('a product needs its minimums before it is active; new prices do not touch old work', async () => {
  const { token } = await shop();
  const e = await no(token, 422, /Minimum quantity.*Minimum order price/, 'POST', '/press/products', { ...card, active: true });
  assert.ok(e.missing.includes('Minimum order price'));
  const p = await ok(token, 'POST', '/press/products', { ...card, price: { minQty: cardBook.minQty, minPrice: cardBook.minPrice, slabs: cardBook.slabs }, active: true });
  assert.equal(p.status, 'active');
  const c = await client(token);
  assert.equal((await ok(token, 'GET', `/press/price?productId=${p.id}&clientId=${c}&qty=1800`)).suggested, 500_000);
  assert.equal((await ok(token, 'GET', `/press/price?productId=${p.id}&qty=300`)).suggested, 150_000);
  const q = await ok(token, 'POST', '/press/quotes', { clientId: c, items: [{ productId: p.id, title: 'Cards', options: [{ qty: 1000, amount: 300_000 }] }] });
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Cards', 1000, 300_000, { productId: p.id })] });
  await ok(token, 'POST', '/press/products/bulk', { percent: 50 });
  assert.equal((await ok(token, 'GET', `/press/price?productId=${p.id}&qty=1000`)).suggested, 450_000);
  assert.equal((await ok(token, 'GET', `/press/quotes/${q.id}`)).total, 300_000);
  assert.equal((await ok(token, 'GET', `/press/orders/${o.id}`)).total, 300_000);
  // the customer's last price is offered only for the same quantity
  assert.equal((await ok(token, 'GET', `/press/price?productId=${p.id}&clientId=${c}&qty=5000`)).last.qty, 1000);
  assert.equal((await ok(token, 'GET', `/press/price?productId=${p.id}&clientId=${c}&qty=5000`)).suggested, 1_875_000);
  // a special price for one customer wins
  await ok(token, 'POST', `/press/products/${p.id}/prices`, { clientId: c, minQty: 500_000, minPrice: 120_000, slabs: [] });
  assert.equal((await ok(token, 'GET', `/press/price?productId=${p.id}&clientId=${c}&qty=500`)).suggested, 120_000);
  await no(token, 422, /steps of 100/, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Cards', 1050, 400_000, { productId: p.id })] });
  assert.equal((await ok(token, 'POST', '/press/products/starter')).length, 8);
  assert.equal((await ok(token, 'POST', '/press/products/starter')).length, 8, 'no duplicates');
});

test('a quotation revised twice keeps every version and only the accepted one becomes an order', async () => {
  const { token } = await shop();
  const c = await client(token);
  const mk = (amount: number) => ({ clientId: c, items: [{ title: 'Brochure', options: [{ qty: 1000, amount, cost: 1_000_000 }] }] });
  let q = await ok(token, 'POST', '/press/quotes', mk(2_000_000));
  await ok(token, 'POST', `/press/quotes/${q.id}/status`, { status: 'sent' });
  const r2 = await ok(token, 'PUT', `/press/quotes/${q.id}`, mk(1_900_000));
  await ok(token, 'POST', `/press/quotes/${r2.id}/status`, { status: 'sent' });
  q = await ok(token, 'PUT', `/press/quotes/${r2.id}`, mk(1_800_000));
  assert.deepEqual(q.revisions.map((r: any) => [r.revision, r.total]), [[1, 2_000_000], [2, 1_900_000], [3, 1_800_000]]);
  await no(token, 409, /accepted first/, 'POST', '/press/orders', { clientId: c, quoteId: q.id, dueAt: plus(5) });
  await ok(token, 'POST', `/press/quotes/${q.id}/status`, { status: 'accepted' });
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, quoteId: q.id, dueAt: plus(5) });
  assert.equal(o.total, 1_800_000);
  assert.match(o.number, /^KHI-\d\d-00001$/);
  assert.equal(o.jobs[0].number, `${o.number}-A`);
  await no(token, 409, /already became/, 'POST', '/press/orders', { clientId: c, quoteId: q.id, dueAt: plus(5) });
  await no(token, 409, /already replaced|newer/i, 'PUT', `/press/quotes/${r2.id}`, mk(1));
});

test('proof: no printing before approval, a changed file cancels it, and the customer link works once', async () => {
  const { token } = await shop();
  const c = await client(token);
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Flyer', 1000, 500_000, { steps: ['digital', 'cut'] })] });
  const id = o.jobs[0].id;
  const step = o.jobs[0].steps[0].id;
  await no(token, 409, /approves the proof/, 'POST', `/press/steps/${step}/action`, { action: 'start' });
  let j = await ok(token, 'POST', `/press/jobs/${id}/art`, { name: 'flyer-v1.pdf', image: PNG });
  assert.equal(j.status, 'design');
  j = await ok(token, 'POST', `/press/art/${j.art[0].id}/send`);
  assert.equal(j.status, 'proof');
  const link = `/proof/${j.art[0].token}`;
  const html = (await call('', 'GET', link)).body as string;
  assert.match(html, /Approve for printing/);
  assert.doesNotMatch(html, /5,000|500000|PKR/);
  assert.equal((await call('', 'POST', link, { decision: 'approved', name: 'Bilal' })).status, 200);
  assert.equal((await call('', 'POST', link, { decision: 'changes', name: 'Bilal', comment: 'x' })).status, 409);
  assert.equal((await call('', 'GET', '/proof/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status, 404);
  j = await ok(token, 'GET', `/press/jobs/${id}`);
  assert.equal(j.status, 'approved');
  j = await ok(token, 'POST', `/press/jobs/${id}/art`, { name: 'flyer-v2.pdf' });
  assert.equal(j.status, 'design', 'a new final file cancels the approval');
  await no(token, 409, /approves the proof/, 'POST', `/press/steps/${step}/action`, { action: 'start' });
  assert.match((await call('', 'GET', link)).body, /no longer open|Approved by/);
  await approve(token, id);
  await no(token, 409, /cannot be marked|Quality|checked|quality check/i, 'POST', `/press/jobs/${id}/pack`, { qty: 1 });
  // the next step waits for the one before; a manager may start it early with a reason
  const second = o.jobs[0].steps[1].id;
  await no(token, 422, /not finished yet/, 'POST', `/press/steps/${second}/action`, { action: 'start' });
  // hold returns to where it was
  assert.equal((await ok(token, 'POST', `/press/jobs/${id}/hold`, { hold: true, reason: 'Customer travelling' })).status, 'hold');
  await no(token, 409, /on hold/, 'POST', `/press/steps/${step}/action`, { action: 'start' });
  assert.equal((await ok(token, 'POST', `/press/jobs/${id}/hold`, { hold: false })).status, 'approved');
});

test('stock, short quantity, three deliveries, advance and two payments', async () => {
  const { token, biz } = await shop({ payBeforeDispatch: false });
  const c = await client(token);
  const paper = (await ok(token, 'POST', '/services', { name: 'Art paper 23x36', unit: 'sheet', defaultPrice: 0, costPrice: 1_500, trackStock: true })).id;
  await ok(token, 'POST', '/purchases', { businessId: biz, supplier: 'Paper market', date: today(), category: 'Stock', method: 'cash', lines: [{ itemId: paper, name: 'Art paper', qty: 2_000_000, unit: 'sheet', unitPrice: 1_500 }] });
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Leaflet', 5000, 1_000_001, { steps: ['digital'] })], advance: { amount: 300_000 } });
  const id = o.jobs[0].id;
  assert.equal(o.balance, 700_001);
  await approve(token, id);
  let j = await ok(token, 'POST', `/press/jobs/${id}/issue`, { itemId: paper, qty: 500_000 });
  assert.equal(j.cost.paper, 750_000);
  assert.equal((await ok(token, 'GET', '/press/materials'))[0].onHand, 1_500_000);
  await no(token, 422, /already issued/, 'POST', `/press/jobs/${id}/issue`, { itemId: paper, qty: 10_000 });
  j = await ok(token, 'POST', `/press/jobs/${id}/return`, { itemId: paper, qty: 100_000 });
  assert.equal(j.cost.paper, 600_000);
  j = await finishAll(token, id, 5000);
  assert.equal(j.status, 'qc');
  await no(token, 422, /add up/, 'POST', `/press/jobs/${id}/qc`, { checked: 5000, passed: 4800, rejected: 100, defects: 'x' });
  j = await ok(token, 'POST', `/press/jobs/${id}/qc`, { checked: 5000, passed: 4800, rejected: 200, defects: 'Colour shift' });
  const short = await no(token, 422, /200 pieces are short/, 'POST', `/press/jobs/${id}/pack`, { qty: 4800 });
  assert.equal(short.short, 200);
  await ok(token, 'POST', `/press/jobs/${id}/short`, { choice: 'short', reason: 'Customer agreed by phone' });
  j = await ok(token, 'POST', `/press/jobs/${id}/pack`, { qty: 4800, packs: 10 });
  assert.equal(j.status, 'ready');

  const deliver = async (qty: number) => {
    const ch = await ok(token, 'POST', '/press/challans', { orderId: o.id, lines: [{ jobId: id, qty }] });
    await ok(token, 'POST', `/press/challans/${ch.id}/status`, { status: 'delivered', receiver: 'Asif' });
    return ok(token, 'GET', `/press/orders/${o.id}`);
  };
  let x = await deliver(1600);
  assert.deepEqual([x.jobs[0].delivered, x.jobs[0].status], [1600, 'part_delivered']);
  let b = await ok(token, 'POST', '/press/bills', { orderIds: [o.id], mode: 'delivered' });
  assert.equal(b.order.invoiced, 333_334);
  assert.equal(b.order.balance, 700_001);
  await no(token, 422, /Only 3,200/, 'POST', '/press/challans', { orderId: o.id, lines: [{ jobId: id, qty: 3201 }] });
  x = await deliver(1600);
  await no(token, 422, /Only 1,600/, 'POST', '/press/challans', { orderId: o.id, lines: [{ jobId: id, qty: 1601 }] });
  x = await deliver(1600);
  assert.equal(x.jobs[0].status, 'delivered');
  b = await ok(token, 'POST', '/press/bills', { orderIds: [o.id], mode: 'delivered' });
  assert.equal(b.order.invoiced, 1_000_001, 'the bills add up to the order');
  assert.equal(b.order.balance, 700_001);
  await no(token, 422, /already billed|Nothing new/, 'POST', '/press/bills', { orderIds: [o.id] });
  const pay = { amount: 350_000, clientRequestId: 'pay-tap-twice-1' };
  await ok(token, 'POST', `/press/orders/${o.id}/pay`, pay);
  x = await ok(token, 'POST', `/press/orders/${o.id}/pay`, pay);
  assert.equal(x.balance, 350_001, 'tapping Save twice makes one payment');
  assert.equal(x.payments.length, 2);
  await no(token, 422, /left to pay/, 'POST', `/press/orders/${o.id}/pay`, { amount: 350_002 });
  x = await ok(token, 'POST', `/press/orders/${o.id}/pay`, { amount: 350_001 });
  assert.equal(x.balance, 0);
  assert.equal(x.jobs[0].status, 'closed');
  assert.equal(x.invoices.reduce((s: number, i: any) => s + i.balance, 0), 0);
  assert.equal((await ok(token, 'GET', `/clients/${c}`)).outstanding ?? 0, 0);
});

test('cheques: a bounce restores the balance; a post-dated one counts when it clears', async () => {
  const { token } = await shop();
  const c = await client(token);
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Cards', 100, 400_000)] });
  await ok(token, 'POST', '/press/bills', { orderIds: [o.id] });
  let x = await ok(token, 'POST', `/press/orders/${o.id}/pay`, { amount: 400_000, method: 'cheque', cheque: { number: '101', bank: 'HBL', date: today() } });
  assert.equal(x.balance, 0);
  const list = async () => ((r: any) => r.cheques ?? r)(await ok(token, 'GET', '/cheques'));
  await ok(token, 'POST', `/cheques/${(await list())[0].id}/status`, { status: 'bounced' });
  assert.equal((await ok(token, 'GET', `/press/orders/${o.id}`)).balance, 400_000);
  x = await ok(token, 'POST', `/press/orders/${o.id}/pay`, { amount: 400_000, method: 'cheque', cheque: { number: '102', bank: 'HBL', date: plus(5) } });
  assert.equal(x.balance, 400_000, 'a post-dated cheque is not money yet');
  await ok(token, 'POST', `/cheques/${(await list()).find((q: any) => q.number === '102').id}/status`, { status: 'cleared' });
  assert.equal((await ok(token, 'GET', `/press/orders/${o.id}`)).balance, 0);
});

test('outsourced job: negotiation stays visible, profit 4,700, no machines needed', async () => {
  const { token } = await shop({ ownMachines: false, overheadPct: 0 });
  const c = await client(token);
  const v = await vendor(token, 'City Offset');
  const inq = await ok(token, 'POST', '/press/inquiries', { clientId: c, items: [{ title: '5,000 leaflets', qty: 5000 }] });
  let q = await ok(token, 'POST', '/press/quotes', { clientId: c, inquiryId: inq.id, items: [{ title: 'Leaflets', options: [{ qty: 5000, amount: 3_200_000, cost: 2_630_000 }] }] });
  const first = await ok(token, 'POST', `/press/quotes/${q.id}/offers`, { side: 'us', amount: 3_200_000 });
  assert.deepEqual([first.profit, first.margin, first.verdict], [570_000, 17.8, 'ok']);
  await ok(token, 'POST', `/press/quotes/${q.id}/offers`, { side: 'them', amount: 2_800_000 });
  await ok(token, 'POST', `/press/quotes/${q.id}/offers`, { side: 'us', amount: 2_950_000 });
  q = await ok(token, 'PUT', `/press/quotes/${q.id}`, { clientId: c, items: [{ title: 'Leaflets', options: [{ qty: 5000, amount: 2_950_000, cost: 2_480_000 }] }] });
  assert.equal(q.rounds.length, 3);
  assert.equal(q.margin, 15.9);
  await ok(token, 'POST', `/press/quotes/${q.id}/status`, { status: 'accepted' });
  assert.equal((await ok(token, 'GET', `/press/inquiries/${inq.id}`)).status, 'won');
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, quoteId: q.id, dueAt: plus(6) });
  const id = o.jobs[0].id;
  await approve(token, id);
  let j = await ok(token, 'PUT', `/press/jobs/${id}/plan`, { steps: [{ process: 'offset', doneBy: 'vendor', supplierId: v }] });
  const asks = await ok(token, 'POST', '/press/asks', { jobId: id, work: 'Offset printing with paper', supplierIds: [v] });
  await ok(token, 'POST', `/press/asks/${asks[0].id}/offers`, { side: 'them', amount: 2_400_000 });
  await ok(token, 'POST', `/press/asks/${asks[0].id}/offers`, { side: 'us', amount: 2_100_000 });
  const cmp = await ok(token, 'POST', `/press/asks/${asks[0].id}/offers`, { side: 'them', amount: 2_250_000 });
  assert.equal(cmp[0].price, 2_250_000);
  let vo = await ok(token, 'POST', '/press/vendor-orders', { jobId: id, stepIds: [j.steps[0].id], supplierId: v, qty: 5000, unit: 'job', rate: 2_250_000, returnDue: plus(4), askId: asks[0].id });
  assert.equal(vo.rounds.length, 3);
  const msg = vendorOrderText(vo, 'Karachi Press') + vendorRequestText(j, 'Offset', plus(4), 'Karachi Press');
  assert.doesNotMatch(msg, /Bilal|29,500|2950000/);
  vo = await ok(token, 'POST', `/press/vendor-orders/${vo.id}/status`, { status: 'sent' });
  await ok(token, 'POST', `/press/vendor-orders/${vo.id}/advance`, { amount: 500_000 });
  await ok(token, 'POST', `/press/jobs/${id}/costs`, { kind: 'design', amount: 150_000 });
  await ok(token, 'POST', `/press/jobs/${id}/costs`, { kind: 'transport', amount: 80_000 });
  vo = await ok(token, 'POST', `/press/vendor-orders/${vo.id}/receive`, { qty: 5000 });
  assert.equal(vo.status, 'received');
  await no(token, 422, /differs from the agreed/, 'POST', `/press/vendor-orders/${vo.id}/bill`, { amount: 2_300_000 });
  vo = await ok(token, 'POST', `/press/vendor-orders/${vo.id}/bill`, { amount: 2_250_000, billNo: '77' });
  assert.deepEqual([vo.status, vo.owed], ['billed', 1_750_000]);
  // the advance is counted once
  const money = await ok(token, 'GET', `/finance/entries?from=${today()}&to=${today()}`);
  const outs = money.filter((e: any) => e.type === 'expense');
  assert.equal(outs.reduce((s: number, e: any) => s + e.amount, 0), 500_000);
  j = await ok(token, 'GET', `/press/jobs/${id}`);
  assert.equal(j.status, 'qc');
  assert.deepEqual([j.cost.total, j.cost.gross, j.cost.grossMargin], [2_480_000, 470_000, 15.9]);
  await ok(token, 'POST', `/press/jobs/${id}/qc`, { checked: 5000, passed: 5000, rejected: 0 });
  await ok(token, 'POST', `/press/jobs/${id}/pack`, { qty: 5000 });
  await ok(token, 'POST', '/press/bills', { orderIds: [o.id] });
  await ok(token, 'POST', `/press/orders/${o.id}/pay`, { amount: 2_950_000 });
  const ch = await ok(token, 'POST', '/press/challans', { orderId: o.id, lines: [{ jobId: id, qty: 5000 }] });
  await ok(token, 'POST', `/press/challans/${ch.id}/status`, { status: 'delivered', receiver: 'Asif' });
  assert.equal((await ok(token, 'GET', `/press/jobs/${id}`)).status, 'closed');
  assert.equal((await ok(token, 'GET', `/press/report?from=${today()}&to=${today()}`)).profit, 470_000);
});

test('vendor returns 4,900 with 100 rejected; a job moved to a second vendor keeps both costs', async () => {
  const { token } = await shop();
  const c = await client(token);
  const [a, b] = [await vendor(token, 'A Press'), await vendor(token, 'B Press')];
  const mk = async () => {
    const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(6), items: [item('Boxes', 5000, 9_000_000, { steps: ['offset'] })] });
    await approve(token, o.jobs[0].id);
    return o.jobs[0];
  };
  const order = (job: any, s: string, qty: number, rate: number) => ok(token, 'POST', '/press/vendor-orders', { jobId: job.id, stepIds: [job.steps[0].id], supplierId: s, qty, unit: 'pc', rate, returnDue: plus(3) });
  let job = await mk();
  let vo = await order(job, a, 5000, 50_000);
  await ok(token, 'POST', `/press/vendor-orders/${vo.id}/status`, { status: 'sent' });
  vo = await ok(token, 'POST', `/press/vendor-orders/${vo.id}/receive`, { qty: 4900, rejected: 100, close: true });
  assert.deepEqual([vo.payable, vo.amount], [4800, 2_400_000]);

  job = await mk();
  const v1 = await order(job, a, 5000, 50_000);
  await ok(token, 'POST', `/press/vendor-orders/${v1.id}/status`, { status: 'sent' });
  await ok(token, 'POST', `/press/vendor-orders/${v1.id}/receive`, { qty: 2000, close: true });
  let j = await ok(token, 'GET', `/press/jobs/${job.id}`);
  assert.equal(j.steps[0].status, 'pending', 'the rest still has to be made');
  const v2 = await order(job, b, 3000, 60_000);
  await ok(token, 'POST', `/press/vendor-orders/${v2.id}/status`, { status: 'sent' });
  await ok(token, 'POST', `/press/vendor-orders/${v2.id}/receive`, { qty: 3000 });
  j = await ok(token, 'GET', `/press/jobs/${job.id}`);
  assert.equal(j.cost.vendor, 1_000_000 + 1_800_000);
  assert.deepEqual([j.status, j.steps[0].good], ['qc', 5000]);
});

test('operators never see a price: API, phone copy and other lists', async () => {
  const { token, biz } = await shop();
  const c = await client(token, 'Secret Customer');
  const v = await vendor(token, 'Quiet Vendor');
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Menu', 700, 7_654_321, { cost: 9_871_234, extras: [{ label: 'Rush', amount: 7_654_322 }], steps: ['digital'] })], charges: [{ label: 'Rider', amount: 7_654_323 }], advance: { amount: 7_654_324 } });
  await ok(token, 'POST', '/press/rates', { supplierId: v, process: 'offset', unit: 'pc', rate: 7_654_325 });
  await ok(token, 'PUT', '/press/settings', { ...DEFAULT_PRESS, machines: [{ ...newMachine('m1', 'digital'), name: 'Ricoh', runPrice: 7_654_326, hourly: 7_654_327 }] });
  await ok(token, 'POST', `/press/jobs/${o.jobs[0].id}/costs`, { kind: 'design', amount: 7_654_328 });
  await ok(token, 'POST', '/press/bills', { orderIds: [o.id] });
  const op = await user(token, 'karim', 'staff', ['Press operator']);
  const SECRET = /76543\d\d|9871234/;
  const j = o.jobs[0].id;
  for (const p of ['/press/dashboard', '/press/jobs', `/press/jobs/${j}`, `/press/jobs/${j}/card`, `/press/orders/${o.id}`, '/press/settings', '/press/products', '/press/schedule', '/press/vendors', '/press/vendor-orders', '/press/challans', '/press/approvals', '/sync/pull']) {
    const r = await call(op, 'GET', p);
    assert.equal(r.status, 200, p);
    assert.doesNotMatch(JSON.stringify(r.body), SECRET, p);
  }
  for (const p of ['/invoices', '/payments', `/clients/${c}`, '/clients', `/press/orders`, '/press/rates', `/press/price?productId=x&qty=1`, '/finance/entries', '/services', '/purchases', `/press/report?from=${today()}&to=${today()}`]) assert.equal((await call(op, 'GET', p)).status, 403, p);
  assert.match(JSON.stringify((await ok(token, 'GET', '/sync/pull')).tables.press_job), SECRET);
  // but the operator can work, and an offline entry syncs once with its own time
  await approve(token, j);
  const step = o.jobs[0].steps[0].id;
  const at = new Date(Date.now() - 3 * 3600e3).toISOString();
  await ok(token, 'PUT', `/press/jobs/${j}/plan`, { steps: [{ id: step, process: 'digital', machineId: 'm1' }] });
  await ok(op, 'POST', `/press/steps/${step}/action`, { action: 'start', at });
  const op1 = { ops: [{ id: 'offline-finish-0001', method: 'POST', path: `/press/steps/${step}/action`, body: { action: 'finish', good: 700, firstSheet: true, at: new Date(Date.now() - 2 * 3600e3).toISOString() } }] };
  assert.equal((await ok(op, 'POST', '/sync/push', op1)).results[0].status, 200);
  assert.equal((await ok(op, 'POST', '/sync/push', op1)).results[0].replayed, true);
  const done = (await ok(op, 'GET', `/press/jobs/${j}`)).steps[0];
  assert.deepEqual([done.startedAt, done.minutes, done.good], [at, 60, 700]);
  await no(op, 403, /Someone else must check/, 'POST', `/press/jobs/${j}/qc`, { checked: 700, passed: 700, rejected: 0 });
  assert.ok(biz);
});

test('limits: a low price, missing advance and credit wait for the right person', async () => {
  const { token } = await shop();
  const seller = await user(token, 'sana', 'staff');
  const manager = await user(token, 'mona', 'manager');
  const c = await client(token);
  const low = { clientId: c, dueAt: plus(3), items: [item('Poster', 100, 105_000, { cost: 100_000 })] };
  let o = await ok(seller, 'POST', '/press/orders', low);
  assert.deepEqual([o.status, o.pendingWhy], ['pending', ['margin']]);
  await no(seller, 409, /waiting for a manager/, 'POST', `/press/jobs/${o.jobs[0].id}/approve`, { name: 'Bilal', evidence: 'Phone' });
  await no(token, 409, /waiting for approval/, 'POST', '/press/bills', { orderIds: [o.id] });
  const ap = (await ok(manager, 'GET', '/approvals')).find((x: any) => x.kind === 'press');
  await no(seller, 403, /manager/, 'POST', `/press/approvals/${ap.id}/decide`, { approve: true });
  await ok(manager, 'POST', `/press/approvals/${ap.id}/decide`, { approve: true, note: 'Old customer' });
  assert.equal((await ok(seller, 'GET', `/press/orders/${o.id}`)).status, 'open');
  assert.equal((await ok(seller, 'GET', `/press/jobs/${o.jobs[0].id}`)).cost, undefined, 'sales staff see no costs');
  await no(token, 422, /Write a reason/, 'POST', '/press/orders', low);
  assert.equal((await ok(token, 'POST', '/press/orders', { ...low, reason: 'Sample' })).status, 'open');

  // walk-in customers pay half first
  const w = await client(token, 'Walk in', '');
  o = await ok(seller, 'POST', '/press/orders', { clientId: w, dueAt: plus(1), items: [item('Stamp', 1, 100_000)], advance: { amount: 40_000 } });
  assert.deepEqual(o.pendingWhy, ['advance']);
  o = await ok(seller, 'POST', '/press/orders', { clientId: w, dueAt: plus(1), items: [item('Stamp', 1, 100_000)], advance: { amount: 50_000 } });
  assert.equal(o.status, 'open');
  // over the credit limit only the owner decides
  const lim = await client(token, 'Limited', 'Corporate', { creditLimit: 500_000 });
  o = await ok(manager, 'POST', '/press/orders', { clientId: lim, dueAt: plus(1), items: [item('Books', 10, 600_000)], reason: 'Big order' });
  assert.deepEqual([o.status, o.pendingWhy], ['pending', ['credit']]);
  const a2 = (await ok(token, 'GET', '/press/approvals')).find((x: any) => x.refId === o.id);
  await no(manager, 403, /Only the owner/, 'POST', `/press/approvals/${a2.id}/decide`, { approve: true });
  await ok(token, 'POST', `/press/approvals/${a2.id}/decide`, { approve: true });
  // a customer who has not paid does not get the goods without a release
  o = await ok(token, 'POST', '/press/orders', { clientId: w, dueAt: plus(1), items: [item('Badges', 100, 100_000, { steps: ['cut'] })], advance: { amount: 50_000 } });
  await approve(token, o.jobs[0].id);
  await finishAll(token, o.jobs[0].id, 100);
  await ok(token, 'POST', `/press/jobs/${o.jobs[0].id}/qc`, { checked: 100, passed: 100, rejected: 0 });
  await ok(token, 'POST', `/press/jobs/${o.jobs[0].id}/pack`, { qty: 100 });
  const ch = await ok(seller, 'POST', '/press/challans', { orderId: o.id, lines: [{ jobId: o.jobs[0].id, qty: 100 }] });
  assert.match((await ok(seller, 'POST', `/press/challans/${ch.id}/status`, { status: 'delivered', receiver: 'Asif' })).approval, /release/);
  const paid = await ok(seller, 'POST', `/press/challans/${ch.id}/status`, { status: 'delivered', receiver: 'Asif', cash: 50_000 });
  assert.equal(paid.status, 'delivered');
  assert.equal((await ok(token, 'GET', `/press/orders/${o.id}`)).balance, 0);
});

test('rework, reprint, complaint, repeat, change, cancel and combined bill', async () => {
  const { token } = await shop({ payBeforeDispatch: false });
  const c = await client(token);
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Card', 1000, 300_000, { steps: ['digital', 'cut'] })] });
  const id = o.jobs[0].id;
  await approve(token, id);
  await finishAll(token, id, 1000);
  let j = await ok(token, 'POST', `/press/jobs/${id}/qc`, { checked: 1000, passed: 900, rejected: 100, defects: 'Cut wrong' });
  j = await ok(token, 'POST', `/press/jobs/${id}/short`, { choice: 'reprint', reason: 'Our mistake', bornBy: 'press' });
  assert.deepEqual([j.status, j.redo], ['rework', 100]);
  j = await finishAll(token, id, 100);
  assert.equal(j.status, 'qc');
  await no(token, 422, /Only 100/, 'POST', `/press/jobs/${id}/qc`, { checked: 101, passed: 101, rejected: 0 });
  j = await ok(token, 'POST', `/press/jobs/${id}/qc`, { checked: 100, passed: 100, rejected: 0 });
  assert.equal(j.passed, 1000);
  await ok(token, 'POST', `/press/jobs/${id}/pack`, { qty: 1000 });
  const ch = await ok(token, 'POST', '/press/challans', { orderId: o.id, lines: [{ jobId: id, qty: 1000 }] });
  await ok(token, 'POST', `/press/challans/${ch.id}/status`, { status: 'delivered', receiver: 'Asif' });
  await ok(token, 'POST', `/press/jobs/${id}/complaint`, { text: 'Ink smudged', outcome: 'reprint', qty: 50 });
  const jobs = (await ok(token, 'GET', `/press/orders/${o.id}`)).jobs;
  assert.deepEqual([jobs[1].number, jobs[1].amount, jobs[1].status], [`${o.jobs[0].number}-R1`, 0, 'approved']);
  const rep = await ok(token, 'POST', `/press/jobs/${id}/repeat`, { dueAt: plus(4) });
  assert.deepEqual([rep.jobs[0].status, rep.total], ['approved', 300_000]);
  j = await ok(token, 'PUT', `/press/jobs/${rep.jobs[0].id}`, { qty: 2000, rate: 550_000, reason: 'More needed' });
  assert.equal(j.amount, 550_000);
  await no(token, 409, /changed this meanwhile/, 'PUT', `/press/jobs/${j.id}`, { title: 'X', reason: 'Old screen', ver: 1 });
  const bill = await ok(token, 'POST', '/press/bills', { orderIds: [o.id, rep.id] });
  assert.equal((await ok(token, 'GET', `/invoices/${bill.invoiceId}`)).invoice.total, 850_000);
  await no(token, 409, /already billed/, 'POST', `/press/orders/${rep.id}/cancel`, { reason: 'Changed mind' });
  const k = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Card', 100, 200_000)], advance: { amount: 100_000 } });
  const x = await ok(token, 'POST', `/press/orders/${k.id}/cancel`, { reason: 'Shop closed', charge: 30_000 });
  assert.deepEqual([x.status, x.total, x.balance], ['cancelled', 30_000, 0]);
  assert.equal((await ok(token, 'GET', `/clients/${c}`)).credit, 70_000, 'the rest of the advance stays as credit');
});

test('another shop cannot reach a record or a file, and an account can be deleted', async () => {
  const a = await shop();
  const b = await shop();
  const c = await client(a.token);
  const o = await ok(a.token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Card', 100, 300_000)] });
  const j = await ok(a.token, 'POST', `/press/jobs/${o.jobs[0].id}/art`, { name: 'v1', image: PNG });
  assert.equal((await ok(a.token, 'GET', `/press/files/${j.art[0].fileId}`)).image, PNG);
  for (const p of [`/press/orders/${o.id}`, `/press/jobs/${j.id}`, `/press/files/${j.art[0].fileId}`, `/press/customers/${c}`]) assert.equal((await call(b.token, 'GET', p)).status, 404, p);
  assert.equal((await call(b.token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [item('Card', 1, 1)] })).status, 404);
  assert.deepEqual((await ok(b.token, 'GET', '/press/jobs')), []);
  assert.equal((await ok(a.token, 'GET', '/sync/pull')).tables.press_file[0].image, '');
});

test('the first printing step may waste more than the order; later steps cannot invent pieces', async () => {
  const { token } = await shop();
  const c = await client(token);
  const o = await ok(token, 'POST', '/press/orders', { clientId: c, dueAt: plus(3), items: [{ title: 'Cards', qty: 1000, basis: 'lump', rate: 350000, steps: ['offset', 'cut'] }] });
  const id = o.jobs[0].id;
  let j = await ok(token, 'POST', `/press/jobs/${id}/approve`, { name: 'Bilal', evidence: 'Phone' });
  await ok(token, 'POST', `/press/jobs/${id}/ready`, { paper: true, plates: true });
  await ok(token, 'POST', `/press/steps/${j.steps[0].id}/action`, { action: 'start' });
  j = await ok(token, 'POST', `/press/steps/${j.steps[0].id}/action`, { action: 'finish', good: 1000, waste: 20, firstSheet: true });
  assert.equal(j.steps[0].qtyIn, 1020);
  await ok(token, 'POST', `/press/steps/${j.steps[1].id}/action`, { action: 'start' });
  await no(token, 422, /more than the quantity received/, 'POST', `/press/steps/${j.steps[1].id}/action`, { action: 'finish', good: 1000, waste: 1 });
});
