import { z } from 'zod';
import {
  DEFAULT_PRESS, DELIVERY_METHODS, INQUIRY_SOURCES, JOB_MOVES, JOB_STATUS_LABELS, OPEN_JOB, PAYMENT_METHODS, PENDING_LABELS, PRESS_CUSTOMER_TYPES, PRESS_UNITS, PRICE_BASES, STARTER_PRODUCTS, VENDOR_UNITS,
  areaMilli, basisTotal, blankProduct, blankSpec, computeInvoice, customerTypeOf, formatMoney, marginOf, pickBook, priceForQty, priceVerdict, processKind, processName, productMissing, specText, vendorAmount,
  type ChallanStatus, type CostLine, type JobCost, type JobSpec, type JobStatus, type NegotiationRound, type Permission, type PressApproval, type PressApprovalKind, type PressArt, type PressChallan, type PressInquiry, type PressInspection,
  type PressJob, type PressOrder, type PressPlate, type PressProduct, type PressProductConfig, type PressQuote, type PressSettings, type PressStep, type PressVendor, type PriceBasis, type PriceBook, type QuoteItem, type VendorJobOrder, type VendorOrderStatus, type VendorRate, type VendorTerms,
} from '../../../packages/shared/src/index';
import { saveCheque } from './advanced';
import { now, today, uid, type Db, type Row } from './core';
import { INVOICE_SELECT, allocate, createInvoice, getClient, ownedRow, recordPayment } from './domain';
import { saveEntry } from './finance';
import { getSetting, setSetting } from './growth';
import { HttpError, can, type AuthContext } from './perm';
import { getPurchase, savePurchase } from './purchases';
import { saveRole } from './retail';
import { addMove, costFor, onHand } from './stock';

/**
 * Printing press (portable: also runs on the phone). What is special to a press lives here: products
 * priced by quantity, quotations, job cards, work done here or by other presses, proofs, quality and
 * delivery. Everything else is the app's own: customers are clients, vendors are suppliers, bills are
 * invoices, vendor bills are purchases, paper is stock, and money is normal payments.
 */

const text = (max = 500) => z.string().trim().max(max).default('');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const minor = z.number().int().min(0).max(1e13);
const count = z.number().int().min(0).max(1e9);
const file = z.string().max(1_500_000).default('');
const requestId = z.string().min(8).max(64).optional();
const recordedAt = z.string().max(40).optional();
const chargeList = z.array(z.object({ label: z.string().trim().min(1).max(100), amount: z.number().int().min(0).max(1e13) })).max(30).default([]);
const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};
const sum = <T>(list: T[], f: (x: T) => number) => list.reduce((a, x) => a + f(x), 0);
const addDays = (d: string, days: number) => new Date(Date.parse(`${d}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

// ---------------------------------------------------------------- who may do and see what

const has = (auth: AuthContext, p: Permission) => can({ auth }, p);
const seesPrices = (auth: AuthContext) => has(auth, 'invoices.view');
const seesCosts = (auth: AuthContext) => has(auth, 'press.costs');
const seesVendorRates = (auth: AuthContext) => seesCosts(auth) || has(auth, 'press.vendors');
const isManager = (auth: AuthContext) => auth.role === 'owner' || has(auth, 'approvals.decide');
/** Someone who only works in the press (operator, quality checker, rider, vendor coordinator): no prices anywhere. */
export const floorOnly = (auth: AuthContext) => (has(auth, 'press.operate') || has(auth, 'press.vendors')) && !seesPrices(auth) && !has(auth, 'pos.sell');
const FLOOR_PATHS = /^\/(press|workspace|businesses|attendance|expense-claims|purchase-requests|approvals)(\/|$)/;
/** Shop-floor logins may only use the press pages, so no other list can show them a price or a balance. */
export function floorGuard<A extends { get: any; post: any; put: any; delete: any }>(app: A): A {
  const wrap = (m: 'get' | 'post' | 'put' | 'delete') => (path: string, ...handlers: any[]) => {
    if (FLOOR_PATHS.test(path)) return app[m](path, ...handlers);
    const stock = /^\/stock(\/|$)/.test(path);
    return app[m](path, (req: any, _res: any, next: (e?: unknown) => void) => (floorOnly(req.auth) && !(stock && has(req.auth, 'stock.manage')) ? next(new HttpError(403, 'You do not have permission to do this.')) : next()), ...handlers);
  };
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), delete: wrap('delete') } as A;
}
export function needAny(...perms: Permission[]) {
  return (req: any, _res: any, next: (e?: unknown) => void) => (perms.some((p) => can(req, p)) ? next() : next(new HttpError(403, 'You do not have permission to do this.')));
}

/** The phone copy of someone who may not see prices has no prices in it. */
const FLOOR_DROP = new Set(['invoice', 'installment', 'invoice_version', 'recurring_invoice', 'payment', 'payment_allocation', 'transfer', 'client_refund', 'finance_entry', 'purchase', 'quotation', 'proposal', 'credit_note', 'cheque', 'loan', 'loan_txn', 'budget', 'day_close', 'payroll_run', 'payslip', 'purchase_order', 'goods_receipt', 'gift_card', 'press_quote', 'press_product_price', 'press_invoice', 'pos_held', 'pos_shift', 'pos_cash_move', 'table_order', 'stitch_order', 'stitch_status', 'loyalty_txn', 'recon_match']);
const ZERO: Record<string, string[]> = {
  client: ['opening_balance', 'credit_limit'], service: ['default_price', 'cost_price', 'mrp', 'sale_price'], supplier: ['opening_balance'], stock_move: ['unit_cost'], employee: ['rate', 'sales_target', 'commission_bp'], money_account: ['opening_balance'],
  press_order: ['discount'], press_job: ['rate', 'amount'],
};
export function snapshotRow(auth: AuthContext, table: string, r: Row): Row | null {
  const floor = floorOnly(auth);
  if (floor && FLOOR_DROP.has(table)) return null;
  let out = r;
  if (floor && ZERO[table]) out = { ...out, ...Object.fromEntries(ZERO[table].map((c) => [c, 0])) };
  if (floor && table === 'service') out = { ...out, list_prices: '{}', branch_prices: '{}', tiers: '[]', packs: '[]' };
  if (floor && table === 'press_order') out = { ...out, charges: '[]' };
  if (floor && table === 'press_job') out = { ...out, extras: '[]' };
  if (!table.startsWith('press_') && table !== 'tenant_setting') return out;
  if (!seesCosts(auth)) {
    if (table === 'press_cost') return null;
    if (table === 'press_job') out = { ...out, est_cost: 0, cost_lines: '[]' };
    if (table === 'press_quote') out = { ...out, items: JSON.stringify(json<QuoteItem[]>(out.items, []).map((i) => ({ ...i, costLines: [], options: i.options.map((o) => ({ ...o, cost: 0 })) }))) };
    if (table === 'press_product') out = { ...out, config: JSON.stringify({ ...json<PressProductConfig>(out.config, blankProduct()), expectedCost: 0 }) };
    if (table === 'press_plate') out = { ...out, cost: 0 };
    if (table === 'tenant_setting' && out.key === 'press') out = { ...out, value: JSON.stringify(hideRates(json<PressSettings>(out.value, DEFAULT_PRESS))) };
  }
  if (!seesVendorRates(auth)) {
    if (table === 'press_vendor_rate' || table === 'press_ask') return null;
    if (table === 'press_offer' && out.ref_type !== 'quote') return null;
    if (table === 'press_vendor_order') out = { ...out, rate: 0, min_charge: 0, extras: 0, deductions: 0, advance: 0 };
  }
  if (!seesPrices(auth)) {
    if (table === 'press_offer' && out.ref_type === 'quote') return null;
    if (table === 'press_challan') out = { ...out, cash: 0 };
    if (table === 'press_log') out = { ...out, data: '{}' };
    if (table === 'press_approval') return null;
  }
  return out;
}
const hideRates = (s: PressSettings): PressSettings => ({ ...s, overheadPct: 0, marginPct: 0, minMarginPct: 0, billTolerance: 0, finishing: s.finishing.map((f) => ({ ...f, rate: 0, min: 0 })), machines: s.machines.map((m) => ({ ...m, hourly: 0, platePrice: 0, runPrice: 0 })) });

/** Ready-made roles for a press, made once and then edited like any custom role. */
const ROLES: { name: string; permissions: Permission[] }[] = [
  { name: 'Press operator', permissions: ['press.operate', 'expenses.claim'] },
  { name: 'Quality checker', permissions: ['press.operate', 'expenses.claim'] },
  { name: 'Dispatch / rider', permissions: ['press.operate', 'expenses.claim'] },
  { name: 'Storekeeper', permissions: ['press.operate', 'stock.manage', 'purchases.request', 'expenses.claim'] },
  { name: 'Vendor coordinator', permissions: ['press.operate', 'press.vendors', 'expenses.claim'] },
];
export function addRoles(db: Db, auth: AuthContext) {
  const added: string[] = [];
  for (const r of ROLES) {
    if (db.get('select 1 from custom_role where tenant_id = ? and name = ? collate nocase', auth.tenantId, r.name)) continue;
    saveRole(db, auth, { ...r, baseRole: 'viewer', discountLimitBp: 0, refundMax: 0 });
    added.push(r.name);
  }
  return { added };
}

// ---------------------------------------------------------------- settings

const pct = z.number().min(0).max(100);
const machineSchema = z.object({
  id: z.string().min(1).max(64), name: z.string().trim().min(1, 'Name every machine').max(80), type: z.enum(['offset', 'digital', 'large']), maxW: z.number().min(0).max(1000), maxH: z.number().min(0).max(1000), minW: z.number().min(0).max(1000).default(0), minH: z.number().min(0).max(1000).default(0),
  gripper: z.number().min(0).max(5).default(0), colours: z.number().int().min(1).max(12).default(4), speed: z.number().min(0).max(1e6).default(0), setupMinutes: z.number().min(0).max(1e4).default(0), hourly: minor.default(0), setupSheets: z.number().int().min(0).max(1e5).default(0), wastePct: pct.default(0),
  platePrice: minor.default(0), runPrice: minor.default(0), minImpressions: z.number().int().min(0).max(1e7).default(0),
});
export const settingsSchema = z.object({
  codes: z.record(z.string().max(64), z.string().trim().toUpperCase().regex(/^[A-Z0-9]{0,5}$/, 'Branch codes are up to 5 letters or numbers')).default({}),
  ownMachines: z.boolean().default(true),
  machines: z.array(machineSchema).max(60).default([]),
  finishing: z.array(z.object({ name: z.string().trim().min(1, 'Name every finishing rate').max(60), unit: z.enum(['pc', 'sheet', 'sqin', 'thousand', 'job']), rate: z.number().min(0).max(1e13), min: minor.default(0) })).max(60).default([]),
  parents: z.array(z.object({ w: z.number().min(1).max(500), h: z.number().min(1).max(500) })).max(30).default(DEFAULT_PRESS.parents),
  overheadPct: pct.default(10), marginPct: z.number().min(0).max(500).default(25), marginOn: z.enum(['price', 'cost']).default('price'), minMarginPct: pct.default(15),
  advancePct: z.object(Object.fromEntries(PRESS_CUSTOMER_TYPES.map((t) => [t, pct.default(0)])) as Record<string, any>).default(DEFAULT_PRESS.advancePct as any),
  minOrder: minor.default(0), taxBp: z.number().int().min(0).max(10_000).default(0), bleed: z.number().min(0).max(2).default(0.125), quoteDays: z.number().int().min(1).max(365).default(15), terms: text(2000),
  billTolerance: minor.default(0), payBeforeDispatch: z.boolean().default(true), docLang: z.enum(['en', 'ur']).default('en'),
});
export const pressSettings = (db: Db, tenantId: string): PressSettings => {
  const s = getSetting<Partial<PressSettings>>(db, tenantId, 'press', {});
  return { ...DEFAULT_PRESS, ...s, advancePct: { ...DEFAULT_PRESS.advancePct, ...(s.advancePct ?? {}) } };
};
export const viewSettings = (db: Db, auth: AuthContext) => (seesCosts(auth) ? pressSettings(db, auth.tenantId) : hideRates(pressSettings(db, auth.tenantId)));
export function saveSettings(db: Db, auth: AuthContext, body: z.infer<typeof settingsSchema>): PressSettings {
  setSetting(db, auth.tenantId, 'press', body);
  db.audit(auth.tenantId, auth.userId, 'press.settings', 'tenant', auth.tenantId);
  return pressSettings(db, auth.tenantId);
}

// ---------------------------------------------------------------- small helpers

const own = (db: Db, table: string, tenantId: string, id: string, what: string): Row => {
  const r = db.get(`select * from ${table} where id = ? and tenant_id = ?`, id, tenantId);
  if (!r) throw new HttpError(404, `${what} not found.`);
  return r;
};
/** Two people editing the same record: the second is warned instead of overwriting. */
function sameVersion(r: Row, ver: number | undefined) {
  if (ver !== undefined && ver !== r.ver) throw new HttpError(409, 'Someone else changed this meanwhile. Reload it and try again.');
}
function saveFile(db: Db, auth: AuthContext, image: string): string | null {
  if (!image) return null;
  if (!/^data:image\/(png|jpe?g|webp);base64,/.test(image)) throw new HttpError(422, 'Only pictures (PNG, JPG, WEBP) can be attached. Share larger files as a link.');
  const id = uid();
  db.run('insert into press_file (id, tenant_id, image, created_at) values (?,?,?,?)', id, auth.tenantId, image, now());
  return id;
}
export const getFile = (db: Db, tenantId: string, id: string) => ({ image: own(db, 'press_file', tenantId, id, 'Picture').image as string });
function log(db: Db, auth: AuthContext, e: { jobId?: string | null; orderId?: string | null; kind: string; from?: string; to?: string; note?: string; data?: unknown }) {
  db.run(
    'insert into press_log (id, tenant_id, job_id, order_id, kind, from_st, to_st, note, data, by_id, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)',
    uid(), auth.tenantId, e.jobId ?? null, e.orderId ?? null, e.kind, e.from ?? '', e.to ?? '', (e.note ?? '').slice(0, 1000), JSON.stringify(e.data ?? {}), auth.userId, auth.name ?? '', now(),
  );
}
/** Numbers per business, document and year; never reused. */
function docNumber(db: Db, tenantId: string, businessId: string, prefix: string, key: string): string {
  const yy = today().slice(2, 4);
  return `${prefix}-${yy}-${String(db.nextCounter(tenantId, `press_${key}:${businessId}:${yy}`)).padStart(5, '0')}`;
}
/** The time work really happened (sent by a phone that was offline), if it is believable. */
const realTime = (at: string | undefined) => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) && t <= Date.now() + 60_000 && t > Date.now() - 14 * 864e5 ? new Date(t).toISOString() : now();
};
const businessFor = (db: Db, tenantId: string, id?: string | null): Row => {
  const b = id ? db.get("select * from business where id = ? and tenant_id = ? and status = 'active'", id, tenantId) : db.get("select * from business where tenant_id = ? and status = 'active' order by created_at limit 1", tenantId);
  if (!b) throw new HttpError(422, 'Add your business details first.');
  return b;
};
const cash = (v: number) => formatMoney(v);

// ---------------------------------------------------------------- products

const slabSchema = z.object({ from: z.number().int().min(1).max(1e13), type: z.enum(['unit', 'thousand', 'fixed']), price: z.number().int().min(1, 'Every price slab needs a price').max(1e15) });
const bookSchema = z.object({
  validFrom: isoDate.optional(), variant: text(60), customerType: z.union([z.enum(PRESS_CUSTOMER_TYPES), z.literal('')]).default(''), clientId: z.string().nullable().default(null),
  minQty: z.number().int().min(0).max(1e13), minPrice: minor, slabs: z.array(slabSchema).max(30).default([]),
});
const sizeUnit = z.enum(['in', 'mm', 'cm', 'ft']);
export const productSchema = z.object({
  name: text(120), category: text(80), unit: z.enum(PRESS_UNITS).default('pc'), qtyStep: z.number().int().min(0).max(1e12).default(1000), belowRule: z.enum(['charge', 'approve', 'refuse']).default('charge'), includes: text(300),
  width: z.number().min(0).max(1e5).default(0), height: z.number().min(0).max(1e5).default(0), sizeUnit: sizeUnit.default('in'), sized: z.boolean().default(true), usesPaper: z.boolean().default(true), paper: text(120), gsm: z.number().int().min(0).max(2000).default(0),
  printed: z.boolean().default(true), frontColours: z.number().int().min(0).max(8).default(0), backColours: z.number().int().min(0).max(8).default(0), finishing: z.array(z.object({ name: z.string().trim().min(1).max(60), price: z.number().int().min(0).max(1e13).default(0) })).max(40).default([]),
  variants: z.array(z.string().trim().min(1).max(60)).max(30).default([]), steps: z.array(z.string().trim().min(1).max(40)).max(30).default([]), doneBy: z.enum(['shop', 'vendor']).default('shop'), vendorId: z.string().nullable().default(null), expectedCost: z.number().int().min(0).max(1e13).optional(),
  designCharge: minor.default(0), days: z.number().int().min(0).max(365).default(0), taxBp: z.number().int().min(0).max(10_000).default(0), description: text(1000),
  /** the general price; dated from today unless said otherwise, older prices stay as history */
  price: bookSchema.optional(),
  active: z.boolean().default(false), ver: z.number().int().optional(),
});
const PRICE_SELECT = 'select p.*, c.name as client_name from press_product_price p left join client c on c.id = p.client_id';
const mapBook = (r: Row): PriceBook => ({ id: r.id, validFrom: r.valid_from, variant: r.variant, customerType: r.customer_type, clientId: r.client_id, clientName: r.client_name ?? '', minQty: r.min_qty, minPrice: r.min_price, slabs: json(r.slabs, []) });
const booksOf = (db: Db, productId: string) => db.all(`${PRICE_SELECT} where p.product_id = ? order by p.valid_from, p.created_at, p.seq`, productId).map(mapBook);
const general = (books: PriceBook[]) => pickBook(books.filter((b) => !b.variant && !b.customerType && !b.clientId), { date: '9999-12-31' });
function mapProduct(db: Db, auth: AuthContext | null, r: Row): PressProduct {
  const config = { ...blankProduct(), ...json<Partial<PressProductConfig>>(r.config, {}) };
  const prices = booksOf(db, r.id);
  const missing = productMissing({ name: r.name, category: r.category, ...config }, general(prices));
  if (auth && !seesCosts(auth)) config.expectedCost = 0;
  return { id: r.id, name: r.name, category: r.category, status: r.status, ver: r.ver, ...config, prices: auth && !seesPrices(auth) ? [] : prices, missing: auth && !seesPrices(auth) ? [] : missing };
}
export function listProducts(db: Db, auth: AuthContext, status = ''): PressProduct[] {
  return db.all("select * from press_product where tenant_id = ? and (? = '' or status = ?) order by case status when 'active' then 0 when 'draft' then 1 else 2 end, name collate nocase", auth.tenantId, status, status).map((r) => mapProduct(db, auth, r));
}
/** The usual products of a press as drafts, waiting for the shop's own prices. */
export function addStarter(db: Db, auth: AuthContext): PressProduct[] {
  return db.tx(() => {
    for (const p of STARTER_PRODUCTS) {
      if (db.get('select 1 from press_product where tenant_id = ? and name = ? collate nocase', auth.tenantId, p.name)) continue;
      db.run("insert into press_product (id, tenant_id, name, category, status, config, ver, created_at, updated_at) values (?,?,?,?,'draft',?,1,?,?)", uid(), auth.tenantId, p.name, p.category, JSON.stringify({ ...blankProduct(), ...p.config }), now(), now());
    }
    return listProducts(db, auth);
  });
}
export const getProduct = (db: Db, auth: AuthContext, id: string) => mapProduct(db, auth, own(db, 'press_product', auth.tenantId, id, 'Product'));
function addBook(db: Db, auth: AuthContext, productId: string, b: z.infer<typeof bookSchema>) {
  const starts = new Set<number>();
  for (const s of b.slabs) {
    if (s.from <= b.minQty) throw new HttpError(422, 'A price slab must start above the minimum quantity.');
    if (starts.has(s.from)) throw new HttpError(422, 'Two price slabs start at the same quantity.');
    starts.add(s.from);
  }
  if (b.clientId && !db.get('select 1 from client where id = ? and tenant_id = ?', b.clientId, auth.tenantId)) throw new HttpError(404, 'Customer not found.');
  const seq = db.get('select count(*) as n from press_product_price where product_id = ?', productId)!.n;
  db.run(
    'insert into press_product_price (id, tenant_id, product_id, valid_from, variant, customer_type, client_id, min_qty, min_price, slabs, seq, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    uid(), auth.tenantId, productId, b.validFrom ?? today(), b.variant, b.customerType, b.clientId, b.minQty, b.minPrice, JSON.stringify([...b.slabs].sort((x, y) => x.from - y.from)), seq, auth.name ?? '', now(),
  );
}
export function saveProduct(db: Db, auth: AuthContext, body: z.infer<typeof productSchema>, id?: string): PressProduct {
  return db.tx(() => {
    const { name, category, price, active, ver, ...config } = body;
    if (body.vendorId && !db.get('select 1 from supplier where id = ? and tenant_id = ?', body.vendorId, auth.tenantId)) throw new HttpError(404, 'Vendor not found.');
    const cur = id ? own(db, 'press_product', auth.tenantId, id, 'Product') : null;
    if (cur) sameVersion(cur, ver);
    if (config.expectedCost === undefined || !seesCosts(auth)) config.expectedCost = cur ? (json<PressProductConfig>(cur.config, blankProduct()).expectedCost ?? 0) : 0;
    if (cur) db.run('update press_product set name=?, category=?, config=?, ver=ver+1, updated_at=? where id=?', name, category, JSON.stringify(config), now(), id);
    else {
      id = uid();
      db.run("insert into press_product (id, tenant_id, name, category, status, config, ver, created_at, updated_at) values (?,?,?,?,'draft',?,1,?,?)", id, auth.tenantId, name || 'New product', category, JSON.stringify(config), now(), now());
    }
    if (price && (price.minQty > 0 || price.minPrice > 0 || price.slabs.length)) {
      const g = general(booksOf(db, id!));
      const sorted = JSON.stringify([...price.slabs].sort((x, y) => x.from - y.from));
      if (!g || price.validFrom || g.minQty !== price.minQty || g.minPrice !== price.minPrice || JSON.stringify(g.slabs) !== sorted) addBook(db, auth, id!, { ...price, variant: '', customerType: '', clientId: null });
    }
    const p = getProduct(db, { ...auth, role: 'owner', perms: undefined }, id!);
    if (active && p.missing.length) throw new HttpError(422, `Fill these before making it active: ${p.missing.join(', ')}.`, { missing: p.missing });
    const status = active ? 'active' : p.missing.length || !cur || cur.status !== 'archived' ? 'draft' : 'archived';
    db.run('update press_product set status = ? where id = ?', status, id);
    db.audit(auth.tenantId, auth.userId, 'press.product', 'press_product', id!, { name, status });
    return getProduct(db, auth, id!);
  });
}
export const priceBookSchema = bookSchema;
/** A special price: for a variant, a customer type or one named customer. */
export function addPrice(db: Db, auth: AuthContext, id: string, body: z.infer<typeof bookSchema>): PressProduct {
  return db.tx(() => {
    const p = getProduct(db, auth, id);
    if (body.minQty <= 0 || body.minPrice <= 0) throw new HttpError(422, 'A price needs a minimum quantity and a minimum order price.');
    if (body.variant && !p.variants.includes(body.variant)) throw new HttpError(422, 'Add this variant to the product first.');
    addBook(db, auth, id, body);
    db.audit(auth.tenantId, auth.userId, 'press.price', 'press_product', id, { minPrice: body.minPrice });
    return getProduct(db, auth, id);
  });
}
export function copyProduct(db: Db, auth: AuthContext, id: string): PressProduct {
  return db.tx(() => {
    const r = own(db, 'press_product', auth.tenantId, id, 'Product');
    const nid = uid();
    db.run("insert into press_product (id, tenant_id, name, category, status, config, ver, created_at, updated_at) values (?,?,?,?,'draft',?,1,?,?)", nid, auth.tenantId, `${r.name} (copy)`, r.category, r.config, now(), now());
    const books = booksOf(db, id);
    const keys = new Set<string>();
    // only the prices in force now
    for (const b of [...books].reverse()) {
      const k = `${b.variant}|${b.customerType}|${b.clientId ?? ''}`;
      if (keys.has(k)) continue;
      keys.add(k);
      addBook(db, auth, nid, { ...b, validFrom: today() });
    }
    return getProduct(db, auth, nid);
  });
}
export function archiveProduct(db: Db, auth: AuthContext, id: string): PressProduct {
  own(db, 'press_product', auth.tenantId, id, 'Product');
  db.run("update press_product set status = 'archived', ver = ver + 1 where id = ?", id);
  return getProduct(db, auth, id);
}

/** Raise or lower many prices together; quotations still open are listed for review, never changed. */
export const bulkSchema = z.object({ percent: z.number().min(-90).max(500).refine((v) => v !== 0, 'Enter a percentage'), productIds: z.array(z.string()).max(500).default([]), validFrom: isoDate.optional() });
export function bulkPrices(db: Db, auth: AuthContext, body: z.infer<typeof bulkSchema>) {
  return db.tx(() => {
    const f = (v: number) => Math.max(1, Math.round(v * (1 + body.percent / 100)));
    let changed = 0;
    for (const r of db.all("select id from press_product where tenant_id = ? and status <> 'archived'", auth.tenantId)) {
      if (body.productIds.length && !body.productIds.includes(r.id)) continue;
      const g = general(booksOf(db, r.id));
      if (!g) continue;
      addBook(db, auth, r.id, { ...g, validFrom: body.validFrom, minPrice: f(g.minPrice), slabs: g.slabs.map((s) => ({ ...s, price: f(s.price) })) });
      changed++;
    }
    db.audit(auth.tenantId, auth.userId, 'press.bulk_price', 'tenant', auth.tenantId, { percent: body.percent, changed });
    return { changed, review: listQuotes(db, auth, 'open').map((q) => ({ id: q.id, number: q.number, clientName: q.clientName, total: q.total })) };
  });
}

// ---------------------------------------------------------------- the price of one item

export const priceSchema = z.object({ productId: z.string().min(1), variant: text(60), clientId: z.string().nullable().default(null), qty: z.number().int().min(1, 'Enter the quantity').max(1e9), width: z.number().min(0).default(0), height: z.number().min(0).default(0), sizeUnit: sizeUnit.default('in'), finishing: z.array(z.string().max(60)).max(40).default([]), amount: minor.optional() });
/** What a product costs the shop: its expected cost, else its usual vendor's saved rates for its steps. */
function expectedCost(db: Db, tenantId: string, p: PressProduct, qty: number, area: number): number {
  if (p.expectedCost > 0) return basisTotal(p.unit === 'sqft' ? 'sqft' : 'pc', p.expectedCost, qty, area);
  if (p.doneBy !== 'vendor' || !p.vendorId) return 0;
  return sum(p.steps, (s) => {
    const r = latestRate(db, tenantId, p.vendorId!, s);
    return r ? vendorAmount({ ...r, units: r.unit === 'sqft' ? area : r.units }, qty, qty) : 0;
  });
}
export function quotePrice(db: Db, auth: AuthContext, body: z.infer<typeof priceSchema>) {
  const p = getProduct(db, { ...auth, role: 'owner', perms: undefined }, body.productId);
  const client = body.clientId ? ownedRow(db, 'client', auth.tenantId, body.clientId) : null;
  const book = pickBook(p.prices, { date: today(), variant: body.variant, customerType: client ? customerTypeOf(client.category) : 'walk-in', clientId: body.clientId });
  if (!book) throw new HttpError(422, 'This product has no price yet. Set its minimum quantity and minimum order price first.');
  const area = p.unit === 'sqft' ? areaMilli(body.width, body.height, body.sizeUnit, body.qty) : 0;
  if (p.unit === 'sqft' && area <= 0) throw new HttpError(422, 'Enter the width and height.');
  const milli = p.unit === 'sqft' ? area : body.qty * 1000;
  const q = priceForQty(book, milli);
  // the last price this customer paid only helps for the same quantity: a rate for 300 is no guide for 5,000
  const last = body.clientId ? db.get("select j.amount, j.qty, j.created_at from press_job j join press_order o on o.id = j.order_id where j.tenant_id = ? and j.client_id = ? and j.product_id = ? and j.parent_id is null and j.price_open = 0 and o.status <> 'cancelled' and json_extract(j.spec, '$.variant') is ? order by j.created_at desc limit 1", auth.tenantId, body.clientId, p.id, body.variant || null) : null;
  let suggested = q.total;
  let source = book.clientId ? 'Customer’s special price' : 'Product price';
  if (!book.clientId && last && last.qty === body.qty && p.unit !== 'sqft') {
    suggested = Math.max(last.amount, book.minPrice);
    source = 'Last price for this customer';
  } else if (!book.clientId && book.customerType) source = 'Price for this customer type';
  const finishing = sum(p.finishing.filter((f) => body.finishing.includes(f.name)), (f) => basisTotal(p.unit === 'sqft' ? 'sqft' : 'pc', f.price, body.qty, area));
  const cost = expectedCost(db, auth.tenantId, p, body.qty, area);
  const s = pressSettings(db, auth.tenantId);
  const amount = body.amount ?? suggested;
  return {
    suggested, source, each: q.each, minimum: q.minimum, minPrice: book.minPrice, minQty: book.minQty, belowMinQty: q.belowMinQty, belowRule: p.belowRule, better: q.better, area, finishing, designCharge: p.designCharge, days: p.days, taxBp: p.taxBp,
    last: last ? { amount: last.amount as number, qty: last.qty as number, date: String(last.created_at).slice(0, 10) } : null,
    stepOk: p.unit === 'sqft' || p.qtyStep <= 0 || (body.qty * 1000) % p.qtyStep === 0, qtyStep: p.qtyStep,
    verdict: priceVerdict(amount, cost, book.minPrice, s.minMarginPct),
    ...(seesCosts(auth) ? { cost, profit: cost ? amount - cost : 0, margin: cost ? marginOf(amount, cost) : 0 } : {}),
  };
}

// ---------------------------------------------------------------- inquiries

export const inquirySchema = z.object({
  clientId: z.string().nullable().default(null), name: text(200), phone: text(50), source: z.enum(INQUIRY_SOURCES).default('counter'),
  items: z.array(z.object({ title: z.string().trim().min(1, 'Say what they want printed').max(200), productId: z.string().nullable().default(null), qty: count.default(0), notes: text(1000) })).min(1, 'Add at least one item').max(40),
  salesperson: text(120), followUp: z.union([isoDate, z.literal('')]).default(''), notes: text(2000), photo: file,
});
const mapInquiry = (r: Row): PressInquiry => ({ id: r.id, clientId: r.client_id, name: r.client_name || r.name, phone: r.client_phone || r.phone, source: r.source, items: json(r.items, []), salesperson: r.salesperson, followUp: r.follow_up, status: r.status, lostReason: r.lost_reason, notes: r.notes, fileId: r.file_id, createdAt: r.created_at });
const INQUIRY_SELECT = 'select i.*, c.name as client_name, c.phone as client_phone from press_inquiry i left join client c on c.id = i.client_id';
export const listInquiries = (db: Db, tenantId: string, status = '', q = ''): PressInquiry[] => {
  const like = `%${q.trim().toLowerCase()}%`;
  return db.all(`${INQUIRY_SELECT} where i.tenant_id = ? and (? = '' or i.status = ?) and (? = '%%' or lower(coalesce(c.name, i.name)) like ? or lower(i.items) like ? or i.phone like ?) order by case when i.status = 'open' then 0 else 1 end, case when i.follow_up = '' then '9999' else i.follow_up end, i.created_at desc limit 300`, tenantId, status, status, like, like, like, like).map(mapInquiry);
};
export const getInquiry = (db: Db, tenantId: string, id: string): PressInquiry => {
  const r = db.get(`${INQUIRY_SELECT} where i.id = ? and i.tenant_id = ?`, id, tenantId);
  if (!r) throw new HttpError(404, 'Inquiry not found.');
  return mapInquiry(r);
};
export function saveInquiry(db: Db, auth: AuthContext, body: z.infer<typeof inquirySchema>, id?: string): PressInquiry {
  return db.tx(() => {
    if (body.clientId) ownedRow(db, 'client', auth.tenantId, body.clientId);
    else if (!body.name && !body.phone) throw new HttpError(422, 'Choose the customer, or enter a name or phone.');
    const cur = id ? own(db, 'press_inquiry', auth.tenantId, id, 'Inquiry') : null;
    const fileId = saveFile(db, auth, body.photo) ?? cur?.file_id ?? null;
    const vals = [body.clientId, body.name, body.phone, body.source, JSON.stringify(body.items), body.salesperson || (cur ? '' : (auth.name ?? '')), body.followUp, body.notes, fileId];
    if (id) db.run('update press_inquiry set client_id=?, name=?, phone=?, source=?, items=?, salesperson=?, follow_up=?, notes=?, file_id=? where id=?', ...vals, id);
    else {
      id = uid();
      db.run("insert into press_inquiry (id, tenant_id, client_id, name, phone, source, items, salesperson, follow_up, notes, file_id, status, created_at) values (?,?,?,?,?,?,?,?,?,?,?,'open',?)", id, auth.tenantId, ...vals, now());
    }
    return getInquiry(db, auth.tenantId, id);
  });
}
export const loseSchema = z.object({ reason: z.string().trim().min(2, 'Say why it was lost').max(300) });
export function loseInquiry(db: Db, auth: AuthContext, id: string, reason: string): PressInquiry {
  own(db, 'press_inquiry', auth.tenantId, id, 'Inquiry');
  db.run("update press_inquiry set status = 'lost', lost_reason = ? where id = ?", reason, id);
  return getInquiry(db, auth.tenantId, id);
}

// ---------------------------------------------------------------- quotations: revisions, negotiation, approval

const specSchema = z.object({
  width: z.number().min(0).max(1e5).default(0), height: z.number().min(0).max(1e5).default(0), sizeUnit: sizeUnit.default('in'), paper: text(120), gsm: z.number().int().min(0).max(2000).default(0), paperBy: z.enum(['shop', 'vendor', 'customer']).default('shop'),
  frontColours: z.number().int().min(0).max(8).default(0), backColours: z.number().int().min(0).max(8).default(0), spot: text(120), pages: z.number().int().min(0).max(5000).default(0), copies: z.number().int().min(0).max(10).default(0), serialFrom: count.default(0), serialTo: count.default(0), setsPerBook: z.number().int().min(0).max(1000).default(0),
  finishing: z.array(z.string().trim().min(1).max(60)).max(40).default([]), material: text(120), installation: z.boolean().default(false), ups: z.number().int().min(0).max(10000).default(0), notes: text(1000), variant: z.string().trim().max(60).optional(),
});
const specIn = specSchema.default(blankSpec() as any);
const costLines = z.array(z.object({ label: z.string().max(100), calc: z.string().max(200).default(''), amount: z.number().int().min(0).max(1e13) })).max(60).default([]);
const quoteItemSchema = z.object({
  productId: z.string().nullable().default(null), title: z.string().trim().min(1, 'Every item needs a title').max(200), variant: text(60), spec: specIn, basis: z.enum(PRICE_BASES).default('lump'),
  options: z.array(z.object({ qty: z.number().int().min(1, 'Enter the quantity').max(1e9), amount: minor, cost: minor.default(0) })).min(1).max(10), chosen: z.number().int().min(0).max(9).default(0), extras: chargeList, costLines,
}).refine((i) => i.chosen < i.options.length, 'Choose one of the quantities');
export const quoteSchema = z.object({
  clientId: z.string().min(1, 'Choose a customer'), businessId: z.string().optional(), inquiryId: z.string().nullable().default(null), items: z.array(quoteItemSchema).min(1, 'Add at least one item').max(40),
  discount: minor.default(0), taxBp: z.number().int().min(0).max(10_000).optional(), validUntil: isoDate.optional(), terms: text(2000), notes: text(2000), ver: z.number().int().optional(),
});
const quoteLines = (items: QuoteItem[]) => items.map((i) => ({ amount: i.options[i.chosen].amount + sum(i.extras, (e) => e.amount), cost: i.options[i.chosen].cost }));
/** Order arithmetic goes through the invoice engine, so an order and its bill always agree to the paisa. */
function totalsOf(amounts: number[], charges: { label: string; amount: number }[], discount: number, taxBp: number, biz: Row) {
  return computeInvoice({
    lines: amounts.filter((a) => a > 0).map((a) => ({ qty: 1000, unitPrice: a, discountType: 'percent' as const, discountValue: 0, taxRateBp: taxBp })),
    overallDiscountType: 'fixed', overallDiscountValue: Math.min(discount, sum(amounts, (a) => a)), charges, taxInclusive: !!biz.tax_inclusive, rounding: biz.rounding, precision: biz.currency_precision,
  });
}
/** The least an item may be sold for without asking: its product's minimum order price. */
function minPriceOf(db: Db, tenantId: string, productId: string | null, variant: string, client: Row): number {
  if (!productId) return 0;
  return pickBook(booksOf(db, productId), { date: today(), variant, customerType: customerTypeOf(client.category), clientId: client.id })?.minPrice ?? 0;
}
const QUOTE_SELECT = "select q.*, c.name as client_name, c.phone as client_phone, c.whatsapp as client_whatsapp, c.category, b.currency, b.currency_precision, b.tax_inclusive, b.rounding from press_quote q join client c on c.id = q.client_id join business b on b.id = q.business_id";
const roundsOf = (db: Db, type: string, id: string): NegotiationRound[] => db.all('select * from press_offer where ref_type = ? and ref_id = ? order by round', type, id).map((r) => ({ id: r.id, round: r.round, side: r.side, amount: r.amount, person: r.person, channel: r.channel, note: r.note, by: r.by_name, at: r.created_at }));
function mapQuote(db: Db, auth: AuthContext, r: Row, full = false): PressQuote {
  const items = json<QuoteItem[]>(r.items, []);
  const per = quoteLines(items);
  const t = totalsOf(per.map((p) => p.amount), [], r.discount, r.tax_bp, r as Row);
  const net = t.taxableAmount;
  const cost = per.every((p) => p.cost > 0) ? sum(per, (p) => p.cost) : 0;
  const s = pressSettings(db, auth.tenantId);
  const minPrice = sum(items, (i) => minPriceOf(db, auth.tenantId, i.productId, i.variant, { id: r.client_id, category: r.category }));
  const root = r.root_id;
  const order = db.get("select id from press_order where quote_id in (select id from press_quote where root_id = ?) and status <> 'cancelled'", root);
  const status = r.status === 'sent' && r.valid_until < today() ? 'expired' : r.status;
  return {
    id: r.id, number: r.number, revision: r.revision, clientId: r.client_id, clientName: r.client_name, clientPhone: r.client_whatsapp || r.client_phone || '', businessId: r.business_id, inquiryId: r.inquiry_id,
    items: seesCosts(auth) ? items : items.map((i) => ({ ...i, costLines: [], options: i.options.map((o) => ({ ...o, cost: 0 })) })),
    discount: r.discount, taxBp: r.tax_bp, total: t.total, status, date: r.date, validUntil: r.valid_until, terms: r.terms, notes: r.notes, lostReason: r.lost_reason, orderId: order?.id ?? null,
    verdict: priceVerdict(net, cost, minPrice, s.minMarginPct), approved: !!r.approved, ...(seesCosts(auth) ? { cost, profit: cost ? net - cost : 0, margin: cost ? marginOf(net, cost) : 0 } : {}),
    rounds: full ? db.all('select id from press_quote where root_id = ? order by revision', root).flatMap((x) => roundsOf(db, 'quote', x.id)) : [],
    revisions: full ? db.all('select id from press_quote where root_id = ? order by revision', root).map((x) => { const y = db.get(`${QUOTE_SELECT} where q.id = ?`, x.id)!; return { id: y.id, revision: y.revision, status: y.status, total: totalsOf(quoteLines(json(y.items, [])).map((p) => p.amount), [], y.discount, y.tax_bp, y).total }; }) : [],
    currency: r.currency, currencyPrecision: r.currency_precision, ver: r.ver, createdAt: r.created_at,
  };
}
export function getQuote(db: Db, auth: AuthContext, id: string): PressQuote {
  const r = db.get(`${QUOTE_SELECT} where q.id = ? and q.tenant_id = ?`, id, auth.tenantId);
  if (!r) throw new HttpError(404, 'Quotation not found.');
  return mapQuote(db, auth, r, true);
}
export function listQuotes(db: Db, auth: AuthContext, status = '', q = ''): PressQuote[] {
  const like = `%${q.trim().toLowerCase()}%`;
  return db.all(`${QUOTE_SELECT} where q.tenant_id = ? and q.status <> 'replaced' and (? = '%%' or lower(c.name) like ? or lower(q.number) like ? or lower(q.items) like ? or c.phone like ?) order by q.created_at desc limit 300`, auth.tenantId, like, like, like, like, like)
    .map((r) => mapQuote(db, auth, r)).filter((x) => !status || (status === 'open' ? x.status === 'draft' || x.status === 'sent' : x.status === status));
}
export function saveQuote(db: Db, auth: AuthContext, body: z.infer<typeof quoteSchema>, id?: string): PressQuote {
  return db.tx(() => {
    ownedRow(db, 'client', auth.tenantId, body.clientId);
    const s = pressSettings(db, auth.tenantId);
    const cur = id ? own(db, 'press_quote', auth.tenantId, id, 'Quotation') : null;
    if (cur) {
      sameVersion(cur, body.ver);
      if (cur.status === 'accepted') throw new HttpError(409, 'An accepted quotation cannot be changed. Change the order instead.');
      if (cur.status === 'replaced') throw new HttpError(409, 'A newer revision of this quotation exists.');
      if (cur.client_id !== body.clientId) throw new HttpError(422, 'The customer of a quotation cannot be changed.');
    }
    const biz = businessFor(db, auth.tenantId, body.businessId ?? cur?.business_id);
    const validUntil = body.validUntil ?? addDays(today(), s.quoteDays);
    if (validUntil < today()) throw new HttpError(422, 'The validity date has already passed.');
    // costs the writer cannot see are kept from the saved copy
    const old = cur ? json<QuoteItem[]>(cur.items, []) : [];
    const items = body.items.map((i) => {
      if (i.productId) own(db, 'press_product', auth.tenantId, i.productId, 'Product');
      const same = old.find((o) => o.title === i.title && o.productId === i.productId);
      const p = i.productId ? getProduct(db, { ...auth, role: 'owner', perms: undefined }, i.productId) : null;
      const options = i.options.map((o) => ({ ...o, cost: o.cost || (seesCosts(auth) ? 0 : (same?.options.find((x) => x.qty === o.qty)?.cost ?? 0)) || (p ? expectedCost(db, auth.tenantId, p, o.qty, areaMilli(i.spec.width, i.spec.height, i.spec.sizeUnit, o.qty)) : 0) }));
      return { ...i, options, costLines: i.costLines.length || seesCosts(auth) ? i.costLines : (same?.costLines ?? []) };
    });
    const vals = [JSON.stringify(items), body.discount, body.taxBp ?? cur?.tax_bp ?? s.taxBp, validUntil, body.terms, body.notes];
    // a price that went down needs a new approval
    if (cur && cur.status === 'draft') db.run('update press_quote set items=?, discount=?, tax_bp=?, valid_until=?, terms=?, notes=?, approved=0, ver=ver+1 where id=?', ...vals, id);
    else {
      const nid = uid();
      const number = cur?.number ?? docNumber(db, auth.tenantId, biz.id, 'Q', 'quote');
      if (cur) db.run("update press_quote set status = 'replaced', ver = ver + 1 where id = ?", id);
      const revision = cur ? db.get('select max(revision) as n from press_quote where root_id = ?', cur.root_id)!.n + 1 : 1;
      db.run(
        "insert into press_quote (id, tenant_id, root_id, number, revision, client_id, business_id, inquiry_id, items, discount, tax_bp, valid_until, terms, notes, status, date, ver, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,1,?,?)",
        nid, auth.tenantId, cur?.root_id ?? nid, number, revision, body.clientId, biz.id, body.inquiryId ?? cur?.inquiry_id ?? null, ...vals, today(), auth.name ?? '', now(),
      );
      id = nid;
    }
    const inq = db.get('select inquiry_id from press_quote where id = ?', id)!.inquiry_id;
    if (inq) db.run("update press_inquiry set status = 'quoted' where id = ? and tenant_id = ? and status = 'open'", inq, auth.tenantId);
    db.audit(auth.tenantId, auth.userId, 'press.quote', 'press_quote', id!);
    return getQuote(db, auth, id!);
  });
}
export const quoteStatusSchema = z.object({ status: z.enum(['sent', 'accepted', 'rejected']), reason: text(500), chosen: z.array(z.number().int().min(0).max(9)).max(40).optional() });
export function setQuoteStatus(db: Db, auth: AuthContext, id: string, body: z.infer<typeof quoteStatusSchema>): PressQuote & { approval?: string } {
  return db.tx(() => {
    const r = own(db, 'press_quote', auth.tenantId, id, 'Quotation');
    if (body.chosen && body.status === 'accepted') {
      const items = json<QuoteItem[]>(r.items, []).map((it, i) => ({ ...it, chosen: Math.min(body.chosen![i] ?? it.chosen, it.options.length - 1) }));
      db.run('update press_quote set items = ? where id = ?', JSON.stringify(items), id);
    }
    const q = getQuote(db, auth, id);
    if (['accepted', 'rejected', 'replaced'].includes(q.status)) throw new HttpError(409, `This quotation is already ${q.status}.`);
    if (body.status !== 'rejected') {
      if (q.status === 'expired') throw new HttpError(409, 'This quotation has expired. Save a new revision with a new date.');
      if (q.verdict !== 'ok' && !q.approved) {
        if (!isManager(auth)) {
          ask(db, auth, 'quote', id, { title: `${q.number} R${q.revision} · ${q.clientName}`, why: [q.verdict === 'below' ? 'below_cost' : 'margin'], amount: q.total, reason: body.reason });
          return { ...getQuote(db, auth, id), approval: 'A manager has been asked to approve this price.' };
        }
        if (!body.reason) throw new HttpError(422, `${q.verdict === 'below' ? 'This price is below cost' : 'This price is below the limit'}. Write a reason to approve it.`, { needsReason: true });
        db.run('update press_quote set approved = 1 where id = ?', id);
        log(db, auth, { kind: 'approve_price', note: body.reason, data: { quote: q.number, total: q.total } });
      }
    }
    db.run('update press_quote set status = ?, lost_reason = ?, ver = ver + 1 where id = ?', body.status, body.status === 'rejected' ? body.reason : '', id);
    if (q.inquiryId && body.status !== 'sent') db.run('update press_inquiry set status = ?, lost_reason = ? where id = ?', body.status === 'accepted' ? 'won' : 'lost', body.status === 'rejected' ? body.reason : '', q.inquiryId);
    db.audit(auth.tenantId, auth.userId, `press.quote_${body.status}`, 'press_quote', id);
    return getQuote(db, auth, id);
  });
}

export const offerSchema = z.object({ side: z.enum(['us', 'them']), amount: z.number().int().min(1, 'Enter the price').max(1e13), person: text(120), channel: text(40), note: text(500) });
/** One round of bargaining; rounds are only ever added. */
function addOffer(db: Db, auth: AuthContext, type: 'quote' | 'vendor' | 'ask', id: string, b: z.infer<typeof offerSchema>) {
  const n = db.get('select count(*) as n from press_offer where ref_type = ? and ref_id = ?', type, id)!.n + 1;
  db.run('insert into press_offer (id, tenant_id, ref_type, ref_id, round, side, amount, person, channel, note, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)', uid(), auth.tenantId, type, id, n, b.side, b.amount, b.person, b.channel, b.note, auth.name ?? '', now());
}
export function quoteOffer(db: Db, auth: AuthContext, id: string, body: z.infer<typeof offerSchema>) {
  return db.tx(() => {
    const r = db.get(`${QUOTE_SELECT} where q.id = ? and q.tenant_id = ?`, id, auth.tenantId);
    if (!r) throw new HttpError(404, 'Quotation not found.');
    addOffer(db, auth, 'quote', id, body);
    const items = json<QuoteItem[]>(r.items, []);
    const per = quoteLines(items);
    const cost = per.every((p) => p.cost > 0) ? sum(per, (p) => p.cost) : 0;
    // the offer is compared before tax
    const net = r.tax_bp && !r.tax_inclusive ? Math.round((body.amount * 10_000) / (10_000 + r.tax_bp)) : body.amount;
    const verdict = priceVerdict(net, cost, sum(items, (i) => minPriceOf(db, auth.tenantId, i.productId, i.variant, { id: r.client_id, category: r.category })), pressSettings(db, auth.tenantId).minMarginPct);
    return { quote: getQuote(db, auth, id), verdict, ...(seesCosts(auth) && cost ? { profit: net - cost, margin: marginOf(net, cost) } : {}) };
  });
}

// ---------------------------------------------------------------- approvals

function ask(db: Db, auth: AuthContext, kind: PressApprovalKind, refId: string, a: { title: string; why?: string[]; amount?: number; reason?: string; ownerOnly?: boolean; orderId?: string | null; payload?: unknown }) {
  const dup = db.get("select id from press_approval where tenant_id = ? and kind = ? and ref_id = ? and status = 'open'", auth.tenantId, kind, refId);
  if (dup) {
    db.run('update press_approval set reason = ?, why = ?, amount = ?, payload = ? where id = ?', a.reason ?? '', JSON.stringify(a.why ?? []), a.amount ?? 0, JSON.stringify(a.payload ?? {}), dup.id);
    return dup.id as string;
  }
  const id = uid();
  db.run(
    "insert into press_approval (id, tenant_id, kind, ref_id, order_id, title, why, amount, reason, owner_only, payload, status, asked_by, asked_by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,'open',?,?,?)",
    id, auth.tenantId, kind, refId, a.orderId ?? null, a.title, JSON.stringify(a.why ?? []), a.amount ?? 0, a.reason ?? '', a.ownerOnly ? 1 : 0, JSON.stringify(a.payload ?? {}), auth.userId, auth.name ?? '', now(),
  );
  return id;
}
const mapApproval = (auth: AuthContext, r: Row): PressApproval => ({ id: r.id, kind: r.kind, refId: r.ref_id, orderId: r.order_id, title: r.title, reason: r.reason, why: json(r.why, []), amount: seesPrices(auth) ? r.amount : 0, status: r.status, ownerOnly: !!r.owner_only, askedBy: r.asked_by_name, mine: r.asked_by === auth.userId, decidedBy: r.decided_by_name, note: r.note, createdAt: r.created_at });
export const listApprovals = (db: Db, auth: AuthContext, status = 'open'): PressApproval[] =>
  db.all(`select * from press_approval where tenant_id = ? and (? = '' or status = ?) ${isManager(auth) ? '' : 'and asked_by = ?'} order by created_at desc limit 200`, auth.tenantId, status, status, ...(isManager(auth) ? [] : [auth.userId])).map((r) => mapApproval(auth, r));
/** For the app's one list of things waiting for a decision. */
export const approvalItems = (db: Db, auth: AuthContext) =>
  isManager(auth) ? listApprovals(db, auth).filter((a) => !a.ownerOnly || auth.role === 'owner').map((a) => ({ kind: 'press' as const, id: a.id, title: a.title, sub: a.why.map((w) => PENDING_LABELS[w] ?? w).join(', ') || a.reason, amount: a.amount, date: a.createdAt.slice(0, 10), byName: a.askedBy })) : [];
export const decideSchema = z.object({ approve: z.boolean(), note: text(500) });
export function decide(db: Db, auth: AuthContext, id: string, body: z.infer<typeof decideSchema>): PressApproval {
  return db.tx(() => {
    const a = own(db, 'press_approval', auth.tenantId, id, 'Request');
    if (a.status !== 'open') throw new HttpError(409, 'This request was already decided.');
    if (!isManager(auth) || (a.owner_only && auth.role !== 'owner')) throw new HttpError(403, a.owner_only ? 'Only the owner can approve this.' : 'Only a manager can approve this.');
    if (a.asked_by === auth.userId && auth.role !== 'owner') throw new HttpError(403, 'Someone else must approve your own request.');
    db.run('update press_approval set status = ?, decided_by_name = ?, note = ?, decided_at = ? where id = ?', body.approve ? 'approved' : 'refused', auth.name ?? '', body.note, now(), id);
    const p = json<any>(a.payload, {});
    const why = `Approved by ${auth.name}: ${body.note || a.reason}`;
    if (body.approve) {
      if (a.kind === 'order') db.run("update press_order set status = 'open', ver = ver + 1 where id = ? and status = 'pending'", a.ref_id);
      if (a.kind === 'quote') db.run('update press_quote set approved = 1 where id = ?', a.ref_id);
      if (a.kind === 'dispatch') db.run('update press_order set released = 1 where id = ?', a.ref_id);
      if (a.kind === 'reprint') doReprint(db, auth, a.ref_id, { ...p, reason: why });
      if (a.kind === 'bill') postBill(db, auth, a.ref_id, p);
      if (a.kind === 'stock') doIssue(db, auth, a.ref_id, p);
      if (a.kind === 'cancel') doCancel(db, auth, a.ref_id, p);
    }
    log(db, auth, { orderId: a.order_id, kind: 'approval', to: body.approve ? 'approved' : 'refused', note: `${a.title}${body.note ? `: ${body.note}` : ''}` });
    db.audit(auth.tenantId, auth.userId, `press.${body.approve ? 'approve' : 'refuse'}`, 'press_approval', id, { kind: a.kind });
    return mapApproval(auth, db.get('select * from press_approval where id = ?', id)!);
  });
}

// ---------------------------------------------------------------- orders

const orderItemSchema = z.object({
  productId: z.string().nullable().default(null), title: z.string().trim().min(1, 'Every item needs a title').max(200), variant: text(60), qty: z.number().int().min(1, 'Enter the quantity').max(1e9), spec: specIn,
  basis: z.enum(PRICE_BASES).default('lump'), rate: z.number().int().min(0).max(1e15).default(0), extras: chargeList, cost: minor.default(0), costLines, steps: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
});
export const orderSchema = z.object({
  clientId: z.string().min(1, 'Choose a customer'), businessId: z.string().optional(), quoteId: z.string().nullable().default(null), items: z.array(orderItemSchema).max(40).default([]), dueAt: isoDate, priority: z.enum(['normal', 'urgent']).default('normal'),
  poNo: text(80), acceptance: text(300), charges: chargeList, discount: minor.default(0), taxBp: z.number().int().min(0).max(10_000).optional(), notes: text(2000), priceOpen: z.boolean().default(false),
  advance: z.object({ amount: z.number().int().min(1).max(1e13), method: z.enum(PAYMENT_METHODS).default('cash'), reference: text(200) }).optional(),
  /** why the usual limits are waived */
  reason: text(500), clientRequestId: requestId,
});

export function createOrder(db: Db, auth: AuthContext, body: z.infer<typeof orderSchema>): PressOrder {
  return db.tx(() => {
    if (body.clientRequestId) {
      const dup = db.get('select id from press_order where tenant_id = ? and client_request_id = ?', auth.tenantId, body.clientRequestId);
      if (dup) return getOrder(db, auth, dup.id);
    }
    const s = pressSettings(db, auth.tenantId);
    const owner = { ...auth, role: 'owner' as const, perms: undefined };
    let priceOk = false;
    let items = body.items;
    let { discount, taxBp } = body;
    let quote: PressQuote | null = null;
    if (body.quoteId) {
      quote = getQuote(db, owner, body.quoteId);
      if (quote.status !== 'accepted') throw new HttpError(409, 'Mark the quotation as accepted first.');
      if (quote.orderId) throw new HttpError(409, 'This quotation already became an order.');
      if (quote.clientId !== body.clientId) throw new HttpError(422, 'This quotation belongs to another customer.');
      items = quote.items.map((i) => ({ productId: i.productId, title: i.title, variant: i.variant, qty: i.options[i.chosen].qty, spec: i.spec as any, basis: 'lump' as const, rate: i.options[i.chosen].amount, extras: i.extras, cost: i.options[i.chosen].cost, costLines: i.costLines, steps: undefined }));
      discount = quote.discount;
      taxBp = quote.taxBp;
      priceOk = quote.approved || quote.verdict === 'ok';
    }
    if (!items.length) throw new HttpError(422, 'Add at least one item.');
    const client = getClient(db, auth.tenantId, body.clientId);
    const biz = businessFor(db, auth.tenantId, body.businessId ?? quote?.businessId);
    if (body.dueAt < today()) throw new HttpError(422, 'The due date has already passed.');
    const type = customerTypeOf(client.category);
    const why = new Set<string>();
    const jobs = items.map((i) => {
      let min = 0;
      let cost = i.cost;
      let steps = i.steps ?? [];
      let supplier: { doneBy: string; vendorId: string | null } = { doneBy: 'shop', vendorId: null };
      const area = areaMilli(i.spec.width, i.spec.height, i.spec.sizeUnit, i.qty);
      const amount = body.priceOpen ? 0 : basisTotal(i.basis, i.rate, i.qty, area);
      if (i.productId) {
        const p = getProduct(db, owner, i.productId);
        if (p.status !== 'active') throw new HttpError(422, `${p.name} is still a draft. Fill in its minimum quantity, minimum order price and other required fields first.`);
        const book = pickBook(p.prices, { date: today(), variant: i.variant, customerType: type, clientId: client.id })!;
        min = book.minPrice;
        const milli = p.unit === 'sqft' ? area : i.qty * 1000;
        if (!quote && p.unit !== 'sqft' && p.qtyStep > 0 && milli % p.qtyStep) throw new HttpError(422, `${p.name} is sold in steps of ${(p.qtyStep / 1000).toLocaleString('en-US')}.`);
        if (milli < book.minQty && p.belowRule !== 'charge' && !priceOk) {
          if (p.belowRule === 'refuse') throw new HttpError(422, `The minimum quantity for ${p.name} is ${(book.minQty / 1000).toLocaleString('en-US')}.`);
          why.add('below_qty');
        }
        if (!cost) cost = expectedCost(db, auth.tenantId, p, i.qty, area);
        if (!i.steps) steps = p.steps;
        supplier = { doneBy: p.doneBy, vendorId: p.vendorId };
      }
      if (!body.priceOpen && !priceOk) {
        if (min && amount < min) why.add('below_min');
        const net = amount + sum(i.extras, (e) => e.amount);
        if (cost > 0 && net < cost) why.add('below_cost');
        else if (cost > 0 && marginOf(net, cost) < s.minMarginPct) why.add('margin');
      }
      return { ...i, amount, cost, steps, supplier };
    });
    const itemsTotal = sum(jobs, (j) => j.amount + sum(j.extras, (e) => e.amount));
    if (discount > itemsTotal) throw new HttpError(422, 'The discount is more than the order.');
    if (discount && !priceOk && !body.priceOpen) {
      // a discount counts against the profit of the whole order
      const cost = jobs.every((j) => j.cost > 0) ? sum(jobs, (j) => j.cost) : 0;
      if (cost && itemsTotal - discount < cost) why.add('below_cost');
      else if (cost && marginOf(itemsTotal - discount, cost) < s.minMarginPct) why.add('margin');
      const minAll = sum(jobs, (j) => minPriceOf(db, auth.tenantId, j.productId, j.variant, { id: client.id, category: client.category }));
      if (itemsTotal - discount < minAll) why.add('below_min');
    }
    if (!body.priceOpen && s.minOrder && itemsTotal - discount < s.minOrder) why.add('below_min');
    if (body.priceOpen) why.add('price_open');
    const total = totalsOf(jobs.map((j) => j.amount + sum(j.extras, (e) => e.amount)), body.charges, discount, taxBp ?? s.taxBp, biz).total;
    const advance = body.advance?.amount ?? 0;
    if (advance > total && !body.priceOpen) throw new HttpError(422, 'The advance is more than the order total.');
    const need = Math.ceil((total * s.advancePct[type]) / 100);
    if (advance < need) why.add('advance');
    if (type !== 'walk-in') {
      const busy = availableCredit(db, auth.tenantId, client.id);
      if ((client.creditLimit ?? 0) > 0 && total - advance > busy.available) why.add('credit');
      if (busy.overdue > 0) why.add('overdue');
    }
    const ownerOnly = why.has('credit');
    const allowed = !why.size || (ownerOnly ? auth.role === 'owner' : isManager(auth));
    if (why.size && allowed && !body.reason) throw new HttpError(422, `${[...why].map((w) => PENDING_LABELS[w]).join(', ')}. Write a reason to go ahead.`, { needsReason: true, why: [...why] });

    const id = uid();
    const code = s.codes[biz.id] || 'P';
    const number = docNumber(db, auth.tenantId, biz.id, code, 'order');
    db.run(
      'insert into press_order (id, tenant_id, number, client_id, business_id, quote_id, status, pending_why, due_at, priority, po_no, acceptance, charges, discount, tax_bp, notes, released, client_request_id, ver, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,1,?,?)',
      id, auth.tenantId, number, client.id, biz.id, quote?.id ?? null, allowed ? 'open' : 'pending', JSON.stringify([...why]), body.dueAt, body.priority, body.poNo, body.acceptance, JSON.stringify(body.charges), discount, taxBp ?? s.taxBp, body.notes, body.clientRequestId ?? null, auth.name ?? '', now(),
    );
    jobs.forEach((j, i) => insertJob(db, auth, { orderId: id, clientId: client.id, number: `${number}-${letter(i)}`, item: j, priceOpen: body.priceOpen }));
    if (body.advance) {
      const p = recordPayment(db, auth, { clientId: client.id, businessId: biz.id, amount: advance, date: today(), method: body.advance.method, reference: body.advance.reference, notes: `Advance for ${number}`, proof: '', autoAllocate: false }, has(auth, 'payments.verify'));
      db.run('update payment set press_order_id = ? where id = ?', id, p.id);
    }
    if (!allowed) ask(db, auth, 'order', id, { orderId: id, title: `${number} · ${client.name}`, why: [...why], amount: total, reason: body.reason, ownerOnly });
    log(db, auth, { orderId: id, kind: 'order', to: allowed ? 'open' : 'pending', note: body.reason, data: { why: [...why], total } });
    if (quote?.inquiryId) db.run("update press_inquiry set status = 'won' where id = ?", quote.inquiryId);
    db.audit(auth.tenantId, auth.userId, 'press.order', 'press_order', id, { number, total, why: [...why], reason: body.reason });
    return getOrder(db, auth, id);
  });
}
/** A, B … Z, AA, AB … */
const letter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : letter(Math.floor(i / 26) - 1) + letter(i % 26));

/** Credit limit less what is owed and less confirmed orders not billed yet (net of their advances). */
function availableCredit(db: Db, tenantId: string, clientId: string) {
  const c = getClient(db, tenantId, clientId);
  const owner: AuthContext = { userId: '', tenantId, role: 'owner', sessionId: '', name: '' };
  const open = db.all("select * from press_order where tenant_id = ? and client_id = ? and status = 'open'", tenantId, clientId).map((r) => mapOrder(db, owner, r, false));
  const unbilled = sum(open, (o) => Math.max(0, o.total - o.invoiced - freeAdvance(db, o.id)));
  const overdue = db.all(`${INVOICE_SELECT} where i.tenant_id = ? and i.client_id = ? and i.status = 'final' and i.due_date < ?`, tenantId, clientId, today()).reduce((a, r) => a + Math.max(0, r.total - r.paid), 0);
  return { available: (c.creditLimit ?? 0) - Math.round(c.outstanding ?? 0) - unbilled, overdue };
}

function insertJob(db: Db, auth: AuthContext, j: { orderId: string; clientId: string; number: string; priceOpen: boolean; parentId?: string; item: { productId: string | null; title: string; variant: string; qty: number; spec: any; basis: PriceBasis; rate: number; amount: number; extras: { label: string; amount: number }[]; cost: number; costLines: CostLine[]; steps: string[]; supplier: { doneBy: string; vendorId: string | null } } }): string {
  const id = uid();
  const i = j.item;
  db.run(
    "insert into press_job (id, tenant_id, order_id, client_id, number, product_id, title, qty, spec, basis, rate, amount, extras, price_open, est_cost, cost_lines, status, parent_id, ver, created_at, updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'confirmed',?,1,?,?)",
    id, auth.tenantId, j.orderId, j.clientId, j.number, i.productId, i.title, i.qty, JSON.stringify({ ...blankSpec(), ...i.spec, ...(i.variant ? { variant: i.variant } : {}) }), i.basis, i.rate, i.amount, JSON.stringify(i.extras), j.priceOpen ? 1 : 0, i.cost, JSON.stringify(i.costLines), j.parentId ?? null, now(), now(),
  );
  i.steps.forEach((p, k) => insertStep(db, auth.tenantId, id, { seq: k + 1, process: p, doneBy: i.supplier.doneBy as 'shop', supplierId: i.supplier.vendorId }));
  log(db, auth, { jobId: id, orderId: j.orderId, kind: 'status', to: 'confirmed' });
  return id;
}
function insertStep(db: Db, tenantId: string, jobId: string, s: { seq: number; process: string; doneBy?: 'shop' | 'vendor'; machineId?: string | null; supplierId?: string | null; workerId?: string | null; plannedDate?: string; shift?: string; unit?: string; note?: string }) {
  const id = uid();
  db.run(
    "insert into press_step (id, tenant_id, job_id, seq, process, done_by, machine_id, supplier_id, worker_id, planned_date, shift, unit, note, status) values (?,?,?,?,?,?,?,?,?,?,?,?,?,'pending')",
    id, tenantId, jobId, s.seq, s.process, s.doneBy ?? 'shop', s.machineId ?? null, s.supplierId ?? null, s.workerId ?? null, s.plannedDate ?? '', s.shift ?? '', s.unit ?? 'pc', s.note ?? '',
  );
  return id;
}

const linkedPaid = "from payment p where p.press_order_id = ? and p.verification_status <> 'rejected'";
/** Advance on an order not yet set against a bill. */
const freeAdvance = (db: Db, orderId: string): number => db.get(`select coalesce(sum(p.amount - coalesce((select sum(a.amount) from payment_allocation a where a.payment_id = p.id), 0)), 0) as s ${linkedPaid}`, orderId)!.s;

const ORDER_SELECT = 'select o.*, c.name as client_name, c.phone as client_phone, c.whatsapp as client_whatsapp, b.currency, b.currency_precision, b.tax_inclusive, b.rounding from press_order o join client c on c.id = o.client_id join business b on b.id = o.business_id';
interface BillPart { jobId: string; qty: number; amount: number }
function billedParts(db: Db, orderId: string) {
  return db.all("select x.*, i.number, i.total as inv_total from press_invoice x join invoice i on i.id = x.invoice_id where x.order_id = ? and i.status = 'final' order by x.created_at", orderId);
}
function mapOrder(db: Db, auth: AuthContext, r: Row, full: boolean): PressOrder {
  if (r.currency === undefined) r = db.get(`${ORDER_SELECT} where o.id = ?`, r.id)!;
  const jobRows = db.all('select * from press_job where order_id = ? order by created_at, number', r.id);
  const billable = jobRows.filter((j) => j.status !== 'cancelled').map((j) => j.amount + sum(json<{ amount: number }[]>(j.extras, []), (e) => e.amount));
  const charges = json<{ label: string; amount: number }[]>(r.charges, []);
  const t = totalsOf(billable, charges, r.discount, r.tax_bp, r);
  const links = billedParts(db, r.id);
  const invoices = links.map((l) => {
    const inv = db.get(`${INVOICE_SELECT} where i.id = ?`, l.invoice_id)!;
    const share = l.inv_total > 0 ? l.amount / l.inv_total : 1;
    return { id: inv.id as string, number: (inv.number ?? '') as string, total: l.amount as number, balance: Math.round(Math.max(0, inv.total - inv.paid) * share) };
  });
  const invoiced = sum(links, (l) => l.amount);
  const billedGross = sum(links, (l) => sum(json<BillPart[]>(l.lines, []), (x) => x.amount));
  const allBilled = links.length > 0 && billedGross >= sum(billable, (b) => b);
  const cancelled = r.status === 'cancelled';
  const total = cancelled ? invoiced : t.total;
  const free = freeAdvance(db, r.id);
  // what is still owed: unpaid bills, plus what is not billed yet, less the advance still held
  const balance = Math.max(0, sum(invoices, (i) => i.balance) + (allBilled || cancelled ? 0 : Math.max(0, total - invoiced)) - (cancelled ? 0 : free));
  const money = seesPrices(auth);
  const settled = allBilled && invoices.every((i) => i.balance === 0);
  const priceOpen = jobRows.some((j) => j.price_open && j.status !== 'cancelled');
  const pay = full && money ? db.all('select id, number, amount, method, date, verification_status from payment where press_order_id = ? order by created_at', r.id) : [];
  return {
    id: r.id, number: r.number, clientId: r.client_id, clientName: r.client_name, clientPhone: r.client_whatsapp || r.client_phone || '', businessId: r.business_id, quoteId: r.quote_id, status: r.status, pendingWhy: r.status === 'pending' ? json(r.pending_why, []) : [],
    dueAt: r.due_at, priority: r.priority, poNo: r.po_no, acceptance: r.acceptance, charges: money ? charges : [], discount: money ? r.discount : 0, taxBp: r.tax_bp, notes: r.notes, itemsTotal: money ? sum(billable, (b) => b) : 0, tax: money ? t.taxAmount : 0,
    total: money ? total : 0, paid: money ? Math.max(0, total - balance) : 0, balance: money ? balance : 0, invoiced: money ? invoiced : 0, priceOpen, released: !!r.released, settled,
    jobs: jobRows.map((j) => mapJob(db, auth, j, { order: r, settled })), invoices: money ? invoices : [], payments: pay.map((p) => ({ id: p.id, number: p.number, amount: p.amount, method: p.method, date: p.date, status: p.verification_status })),
    challans: full ? db.all('select * from press_challan where order_id = ? order by created_at desc', r.id).map((c) => mapChallan(db, auth, c)) : [], currency: r.currency, currencyPrecision: r.currency_precision, ver: r.ver, createdAt: r.created_at,
  };
}
export function getOrder(db: Db, auth: AuthContext, id: string): PressOrder {
  const r = db.get(`${ORDER_SELECT} where o.id = ? and o.tenant_id = ?`, id, auth.tenantId);
  if (!r) throw new HttpError(404, 'Order not found.');
  return mapOrder(db, auth, r, true);
}
export function listOrders(db: Db, auth: AuthContext, f: { status?: string; q?: string; clientId?: string } = {}): PressOrder[] {
  const like = `%${(f.q ?? '').trim().toLowerCase()}%`;
  const all = db.all(
    `${ORDER_SELECT} where o.tenant_id = ? and (? = '' or o.client_id = ?) and (? = '%%' or lower(c.name) like ? or c.phone like ? or lower(o.number) like ? or exists (select 1 from press_job j where j.order_id = o.id and lower(j.title) like ?)) order by o.created_at desc limit 400`,
    auth.tenantId, f.clientId ?? '', f.clientId ?? '', like, like, like, like, like,
  ).map((r) => mapOrder(db, auth, r, false));
  const done = (o: PressOrder) => o.status === 'cancelled' || (o.jobs.length > 0 && o.jobs.every((j) => j.status === 'closed' || j.status === 'cancelled'));
  if (f.status === 'open') return all.filter((o) => !done(o));
  if (f.status === 'unpaid') return all.filter((o) => o.status === 'open' && o.balance > 0);
  if (f.status === 'pending' || f.status === 'cancelled') return all.filter((o) => o.status === f.status);
  if (f.status === 'closed') return all.filter((o) => done(o) && o.status !== 'cancelled');
  return all;
}
export const orderUpdateSchema = z.object({ dueAt: isoDate.optional(), priority: z.enum(['normal', 'urgent']).optional(), poNo: z.string().trim().max(80).optional(), acceptance: z.string().trim().max(300).optional(), notes: z.string().trim().max(2000).optional(), charges: chargeList.unwrap().optional(), discount: minor.optional(), reason: text(500), ver: z.number().int().optional() });
export function updateOrder(db: Db, auth: AuthContext, id: string, body: z.infer<typeof orderUpdateSchema>): PressOrder {
  return db.tx(() => {
    const r = own(db, 'press_order', auth.tenantId, id, 'Order');
    sameVersion(r, body.ver);
    if (r.status === 'cancelled') throw new HttpError(409, 'This order is cancelled.');
    const money = body.charges !== undefined || body.discount !== undefined;
    if (money && billedParts(db, id).length) throw new HttpError(409, 'This order is already billed. Use a credit or debit note.');
    if (body.discount !== undefined && body.discount > r.discount && !isManager(auth)) throw new HttpError(403, 'Only a manager can give more discount on a confirmed order.');
    db.run('update press_order set due_at=?, priority=?, po_no=?, acceptance=?, notes=?, charges=?, discount=?, ver=ver+1 where id=?', body.dueAt ?? r.due_at, body.priority ?? r.priority, body.poNo ?? r.po_no, body.acceptance ?? r.acceptance, body.notes ?? r.notes, body.charges ? JSON.stringify(body.charges) : r.charges, body.discount ?? r.discount, id);
    const o = getOrder(db, { ...auth, role: 'owner', perms: undefined }, id);
    if (o.discount > o.itemsTotal) throw new HttpError(422, 'The discount is more than the order.');
    log(db, auth, { orderId: id, kind: 'change', note: body.reason, data: { from: { dueAt: r.due_at, discount: r.discount, charges: json(r.charges, []) }, to: { dueAt: o.dueAt, discount: o.discount, charges: o.charges } } });
    db.audit(auth.tenantId, auth.userId, 'press.order_update', 'press_order', id, { reason: body.reason });
    return getOrder(db, auth, id);
  });
}

export const paySchema = z.object({
  amount: z.number().int().min(1, 'Enter the amount').max(1e13), method: z.enum(PAYMENT_METHODS).default('cash'), reference: text(200), date: isoDate.optional(), keepExtra: z.boolean().default(false), clientRequestId: requestId,
  cheque: z.object({ number: z.string().trim().min(1, 'Enter the cheque number').max(60), bank: z.string().trim().min(1, 'Enter the bank').max(100), date: isoDate }).optional(),
});
/** Money for an order: an advance until it is billed, then set against the bill. */
export function payOrder(db: Db, auth: AuthContext, id: string, body: z.infer<typeof paySchema>): PressOrder {
  return db.tx(() => {
    if (body.clientRequestId && (db.get('select 1 from payment where tenant_id = ? and client_request_id = ?', auth.tenantId, body.clientRequestId) || db.get('select 1 from cheque where tenant_id = ? and press_request_id = ?', auth.tenantId, body.clientRequestId))) return getOrder(db, auth, id);
    const o = getOrder(db, { ...auth, role: 'owner', perms: undefined }, id);
    if (o.status === 'cancelled') throw new HttpError(409, 'This order is cancelled.');
    if (body.method === 'cheque' && !body.cheque) throw new HttpError(422, 'Enter the cheque number, bank and date.');
    if (body.amount > o.balance && !body.keepExtra && !o.priceOpen) throw new HttpError(422, `Only ${cash(o.balance)} is left to pay.`, { overBy: body.amount - o.balance });
    const date = body.date ?? today();
    const reference = body.cheque ? `Cheque ${body.cheque.number} · ${body.cheque.bank}` : body.reference;
    let paymentId: string | null = null;
    // a post-dated cheque is only "in hand": it counts when it is deposited and clears
    if (!body.cheque || body.cheque.date <= today()) {
      const p = recordPayment(db, auth, { clientId: o.clientId, businessId: o.businessId, amount: body.amount, date, method: body.method, reference, notes: `Payment for ${o.number}`, proof: '', autoAllocate: false, clientRequestId: body.clientRequestId }, has(auth, 'payments.verify'));
      db.run('update payment set press_order_id = ? where id = ?', id, p.id);
      paymentId = p.id;
      useAdvance(db, auth, id);
    }
    if (body.cheque) {
      const c = saveCheque(db, auth, { businessId: o.businessId, direction: 'in', number: body.cheque.number, bank: body.cheque.bank, party: o.clientName, clientId: o.clientId, supplierId: null, amount: body.amount, chequeDate: body.cheque.date, receivedDate: date, accountId: null, paymentId, purchaseId: null, notes: o.number } as any);
      db.run('update cheque set press_order_id = ?, press_request_id = ?, status = ? where id = ?', id, body.clientRequestId ?? null, paymentId ? 'deposited' : 'pending', c.id);
    }
    return getOrder(db, auth, id);
  });
}
/** Money that came in for an order by another route (a cheque that cleared later). */
export function linkPayment(db: Db, auth: AuthContext, orderId: string, paymentId: string) {
  db.run('update payment set press_order_id = ? where id = ?', orderId, paymentId);
  useAdvance(db, auth, orderId);
}
/** Set the order's own advance against its unpaid bills. */
function useAdvance(db: Db, auth: AuthContext, orderId: string) {
  for (const l of billedParts(db, orderId)) {
    const inv = db.get(`${INVOICE_SELECT} where i.id = ?`, l.invoice_id)!;
    let left = Math.max(0, inv.total - inv.paid);
    for (const p of db.all(`select p.id, p.amount - coalesce((select sum(a.amount) from payment_allocation a where a.payment_id = p.id), 0) as free ${linkedPaid} order by p.date, p.created_at`, orderId)) {
      const take = Math.min(left, p.free);
      if (take <= 0) continue;
      allocate(db, auth.tenantId, p.id, inv.id, take);
      left -= take;
    }
  }
}

export const invoiceSchema = z.object({ orderIds: z.array(z.string().min(1)).min(1).max(100), mode: z.enum(['full', 'delivered']).default('full'), date: isoDate.optional(), dueDate: isoDate.optional() });
/** Bill orders: everything left, or only what was delivered; several orders of one customer can share a bill. */
export function billOrders(db: Db, auth: AuthContext, body: z.infer<typeof invoiceSchema>): { invoiceId: string; number: string; order: PressOrder } {
  return db.tx(() => {
    const owner = { ...auth, role: 'owner' as const, perms: undefined };
    const orders = [...new Set(body.orderIds)].map((id) => getOrder(db, owner, id));
    const first = orders[0];
    if (orders.some((o) => o.clientId !== first.clientId || o.businessId !== first.businessId)) throw new HttpError(422, 'One bill can only cover orders of the same customer and business.');
    const lines: any[] = [];
    const charges: { label: string; amount: number }[] = [];
    let discount = 0;
    const parts: { order: PressOrder; lines: BillPart[]; discount: number; charges: { label: string; amount: number }[]; total: number }[] = [];
    for (const o of orders) {
      if (o.status !== 'open') throw new HttpError(409, o.status === 'pending' ? `${o.number} is still waiting for approval.` : `${o.number} is cancelled.`);
      if (o.priceOpen) throw new HttpError(422, `Agree the price of ${o.number} before billing it.`);
      const row = db.get(`${ORDER_SELECT} where o.id = ?`, o.id)!;
      const before = billedParts(db, o.id);
      const done = new Map<string, number>();
      for (const b of before) for (const l of json<BillPart[]>(b.lines, [])) done.set(l.jobId, (done.get(l.jobId) ?? 0) + l.amount);
      const mine: BillPart[] = [];
      const live = o.jobs.filter((j) => j.status !== 'cancelled');
      for (const j of live) {
        const full = j.amount + sum(j.extras, (e) => e.amount);
        const upTo = body.mode === 'full' || j.delivered >= j.target ? full : Math.round((full * j.delivered) / Math.max(1, j.target));
        const amount = upTo - (done.get(j.id) ?? 0);
        if (amount <= 0) continue;
        mine.push({ jobId: j.id, qty: body.mode === 'full' ? j.qty : j.delivered, amount });
        lines.push({ serviceId: null, name: `${j.title} · ${j.number}`, description: `${(body.mode === 'full' ? j.qty : j.delivered).toLocaleString('en-US')} pcs${body.mode === 'delivered' && j.delivered < j.target ? ' delivered so far' : ''}${specText(j.spec) ? ` · ${specText(j.spec)}` : ''}`.slice(0, 2000), qty: 1000, unit: 'job', unitPrice: amount, discountType: 'percent', discountValue: 0, taxRateBp: o.taxBp });
      }
      if (!mine.length) throw new HttpError(422, body.mode === 'delivered' && o.jobs.some((j) => !done.get(j.id)) ? `Nothing new was delivered on ${o.number}.` : `${o.number} is already billed.`);
      // the order's discount and charges follow the part billed, so the bills add up to the order
      const gross = sum(live, (j) => j.amount + sum(j.extras, (e) => e.amount));
      const f = gross > 0 ? Math.min(1, (sum([...done.values()], (v) => v) + sum(mine, (m) => m.amount)) / gross) : 1;
      const disc = Math.round(o.discount * f) - sum(before, (b) => b.discount);
      const ch = o.charges.map((c, i) => ({ label: c.label, amount: Math.round(c.amount * f) - sum(before, (b) => json<{ amount: number }[]>(b.charges, [])[i]?.amount ?? 0) }));
      discount += disc;
      charges.push(...ch.filter((c) => c.amount));
      parts.push({ order: o, lines: mine, discount: disc, charges: ch, total: totalsOf(mine.map((m) => m.amount), ch, disc, o.taxBp, row).total });
    }
    const date = body.date ?? today();
    const days = db.get('select value from tenant_setting where tenant_id = ? and key = ?', auth.tenantId, `press_days:${first.clientId}`);
    const dueDate = body.dueDate ?? addDays(date, Number(json<{ days?: number }>(days?.value, {}).days) || 0);
    const inv = createInvoice(db, auth, {
      businessId: first.businessId, clientId: first.clientId, issueDate: date, dueDate, reference: orders.map((o) => o.poNo || o.number).join(', ').slice(0, 200), billingAddress: '', lines, overallDiscountType: 'fixed', overallDiscountValue: discount, charges, notes: '', paymentTerms: '', installments: [], overrideCreditLimit: true, finalize: true,
    }, has(auth, 'payments.verify'));
    let left = inv.total;
    parts.forEach((p, i) => {
      const amount = i === parts.length - 1 ? left : Math.min(left, p.total);
      left -= amount;
      db.run('insert into press_invoice (id, tenant_id, invoice_id, order_id, amount, lines, discount, charges, created_at) values (?,?,?,?,?,?,?,?,?)', uid(), auth.tenantId, inv.id, p.order.id, amount, JSON.stringify(p.lines), p.discount, JSON.stringify(p.charges), now());
    });
    for (const o of orders) useAdvance(db, auth, o.id);
    log(db, auth, { orderId: first.id, kind: 'bill', note: inv.number ?? '' });
    return { invoiceId: inv.id, number: inv.number ?? '', order: getOrder(db, auth, first.id) };
  });
}
export const termsSchema = z.object({ days: z.number().int().min(0).max(365), type: z.enum(PRESS_CUSTOMER_TYPES) });
/** Credit days and customer type live beside the customer's normal profile. */
export function saveTerms(db: Db, auth: AuthContext, clientId: string, body: z.infer<typeof termsSchema>) {
  ownedRow(db, 'client', auth.tenantId, clientId);
  const label = body.type === 'walk-in' ? 'Walk-in' : body.type[0].toUpperCase() + body.type.slice(1);
  db.run('update client set category = ? where id = ?', label, clientId);
  setSetting(db, auth.tenantId, `press_days:${clientId}`, { days: body.days });
  return clientPress(db, auth, clientId);
}
export function clientPress(db: Db, auth: AuthContext, clientId: string) {
  const c = getClient(db, auth.tenantId, clientId);
  const cr = availableCredit(db, auth.tenantId, clientId);
  const type = customerTypeOf(c.category);
  return { id: c.id, name: c.name, phone: c.whatsapp || c.phone, type, days: getSetting(db, auth.tenantId, `press_days:${clientId}`, { days: 0 }).days, creditLimit: c.creditLimit ?? 0, balance: Math.round(c.outstanding ?? 0), credit: Math.round(c.credit ?? 0), overdue: cr.overdue, available: cr.available, advancePct: pressSettings(db, auth.tenantId).advancePct[type] };
}

export const cancelSchema = z.object({ reason: z.string().trim().min(2, 'Write the reason').max(500), charge: minor.default(0) });
export function cancelOrder(db: Db, auth: AuthContext, id: string, body: z.infer<typeof cancelSchema>): PressOrder {
  return db.tx(() => {
    const o = getOrder(db, auth, id);
    if (o.status === 'cancelled') throw new HttpError(409, 'This order is already cancelled.');
    if (!isManager(auth)) {
      ask(db, auth, 'cancel', id, { orderId: id, title: `Cancel ${o.number} · ${o.clientName}`, amount: o.total, reason: body.reason, payload: body });
      return getOrder(db, auth, id);
    }
    doCancel(db, auth, id, body);
    return getOrder(db, auth, id);
  });
}
function doCancel(db: Db, auth: AuthContext, id: string, body: z.infer<typeof cancelSchema>) {
  const o = getOrder(db, { ...auth, role: 'owner', perms: undefined }, id);
  if (o.invoices.length) throw new HttpError(409, 'This order is already billed. Cancel its bill first.');
  if (o.jobs.some((j) => j.delivered > 0)) throw new HttpError(409, 'Part of this order was delivered. Bill what was delivered instead.');
  if (db.get("select 1 from press_vendor_order v join press_job j on j.id = v.job_id where j.order_id = ? and v.status in ('sent','accepted','progress','part_received')", id)) throw new HttpError(409, 'A vendor is still working on this order. Close or cancel the vendor order first.');
  for (const j of o.jobs) {
    if (j.status === 'cancelled') continue;
    db.run("update press_job set status = 'cancelled', ver = ver + 1, updated_at = ? where id = ?", now(), j.id);
    log(db, auth, { jobId: j.id, orderId: id, kind: 'status', from: j.status, to: 'cancelled', note: body.reason });
  }
  db.run("update press_order set status = 'cancelled', cancel_reason = ?, ver = ver + 1 where id = ?", body.reason, id);
  db.run("update press_approval set status = 'refused', note = 'Order cancelled' where order_id = ? and status = 'open'", id);
  // work already done is billed; the rest of the advance stays as the customer's credit, to refund or use again
  if (body.charge > 0) {
    const inv = createInvoice(db, auth, { businessId: o.businessId, clientId: o.clientId, issueDate: today(), dueDate: today(), reference: o.number, billingAddress: '', lines: [{ serviceId: null, name: `Work done on cancelled order ${o.number}`, description: body.reason, qty: 1000, unit: 'job', unitPrice: body.charge, discountType: 'percent', discountValue: 0, taxRateBp: o.taxBp }], overallDiscountType: 'percent', overallDiscountValue: 0, charges: [], notes: '', paymentTerms: '', installments: [], overrideCreditLimit: true, finalize: true }, has(auth, 'payments.verify'));
    db.run("insert into press_invoice (id, tenant_id, invoice_id, order_id, amount, lines, discount, charges, created_at) values (?,?,?,?,?,'[]',0,'[]',?)", uid(), auth.tenantId, inv.id, id, inv.total, now());
    useAdvance(db, auth, id);
  }
  db.audit(auth.tenantId, auth.userId, 'press.cancel', 'press_order', id, body);
}

/** The same job again: specification, artwork and approval copied, prices worked out at today's rates. */
export const repeatSchema = z.object({ dueAt: isoDate, qty: z.number().int().min(1).max(1e9).optional(), amount: minor.optional(), reason: text(500), advance: orderSchema.shape.advance, clientRequestId: requestId });
export function repeatJob(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof repeatSchema>): PressOrder {
  return db.tx(() => {
    const r = own(db, 'press_job', auth.tenantId, jobId, 'Job');
    const spec = json<JobSpec & { variant?: string }>(r.spec, blankSpec());
    const qty = body.qty ?? r.qty;
    const price = body.amount ?? (r.product_id ? quotePrice(db, auth, { productId: r.product_id, variant: spec.variant ?? '', clientId: r.client_id, qty, width: spec.width, height: spec.height, sizeUnit: spec.sizeUnit, finishing: spec.finishing }).suggested : Math.round((r.amount * qty) / r.qty));
    const o = createOrder(db, auth, orderSchema.parse({ clientId: r.client_id, items: [{ productId: r.product_id, title: r.title, variant: spec.variant ?? '', qty, spec, basis: 'lump', rate: price, extras: [], steps: db.all('select process from press_step where job_id = ? order by seq', jobId).map((s) => s.process) }], dueAt: body.dueAt, notes: `Repeat of ${r.number}`, reason: body.reason, advance: body.advance, clientRequestId: body.clientRequestId }));
    const nj = o.jobs[0];
    if (!db.get('select 1 from press_art where job_id = ?', nj.id)) copyArt(db, auth, jobId, nj.id);
    db.run('update press_plate set last_used = ? where job_id = ?', today(), jobId);
    return getOrder(db, auth, o.id);
  });
}
/** Unchanged artwork the customer already approved needs no new proof. */
function copyArt(db: Db, auth: AuthContext, from: string, to: string) {
  const a = db.get("select * from press_art where job_id = ? and final = 1 and decision = 'approved'", from);
  if (!a) return;
  db.run(
    "insert into press_art (id, tenant_id, job_id, version, name, file_id, link, note, final, token, decision, decided_by, decided_at, evidence, by_name, created_at) values (?,?,?,1,?,?,?,?,1,?,'approved',?,?,?,?,?)",
    uid(), auth.tenantId, to, a.name, a.file_id, a.link, a.note, newToken(), a.decided_by, a.decided_at, `Approved earlier on ${db.get('select number from press_job where id = ?', from)!.number}`, auth.name ?? '', now(),
  );
  setStatus(db, auth, to, 'approved', 'Same artwork as before');
}

// ---------------------------------------------------------------- jobs

const newToken = () => `${uid()}${uid()}`.replace(/[^a-z0-9]/gi, '').slice(0, 40);
const STEP_SELECT = 'select s.*, e.name as worker_name, v.name as supplier_name from press_step s left join employee e on e.id = s.worker_id left join supplier v on v.id = s.supplier_id';
function stepsOf(db: Db, tenantId: string, jobId: string): PressStep[] {
  const machines = pressSettings(db, tenantId).machines;
  return db.all(`${STEP_SELECT} where s.job_id = ? order by s.seq`, jobId).map((r) => ({
    id: r.id, seq: r.seq, process: r.process, kind: processKind(r.process), doneBy: r.done_by, machineId: r.machine_id, machineName: machines.find((m) => m.id === r.machine_id)?.name ?? '', supplierId: r.supplier_id, supplierName: r.supplier_name ?? '', workerId: r.worker_id, workerName: r.worker_name ?? '',
    plannedDate: r.planned_date, shift: r.shift, unit: r.unit, status: r.status, qtyIn: r.qty_in, good: r.good, waste: r.waste, minutes: r.minutes, startedAt: r.started_at, finishedAt: r.finished_at, note: r.note,
  }));
}
const deliveredQty = (db: Db, job: Row, statuses: ChallanStatus[]) =>
  sum(db.all(`select lines from press_challan where order_id = ? and kind = 'delivery' and status in (${statuses.map(() => '?').join(',')})`, job.order_id, ...statuses), (c) => sum(json<PressChallan['lines']>(c.lines, []).filter((l) => l.jobId === job.id), (l) => l.qty));
const targetOf = (r: Row) => (r.short_choice === 'short' || r.short_choice === 'invoice' ? Math.min(r.qty, r.passed) : r.qty);
function mapJob(db: Db, auth: AuthContext, r: Row, ctx?: { order: Row; settled: boolean }, full = false): PressJob {
  const order = ctx?.order ?? db.get(`${ORDER_SELECT} where o.id = ?`, r.order_id)!;
  const settled = ctx ? ctx.settled : r.status === 'delivered' ? getOrderSettled(db, auth.tenantId, order.id) : false;
  const steps = stepsOf(db, auth.tenantId, r.id);
  const money = seesPrices(auth);
  const now_ = steps.find((s) => s.status === 'running' || s.status === 'paused') ?? steps.find((s) => s.status === 'pending');
  const working = ['planned', 'printing', 'finishing', 'rework'].includes(r.status);
  const j: PressJob = {
    id: r.id, orderId: r.order_id, number: r.number, productId: r.product_id, title: r.title, qty: r.qty, spec: json(r.spec, blankSpec()), clientId: r.client_id, clientName: order.client_name ?? '', status: r.status === 'delivered' && settled ? 'closed' : r.status, waiting: order.status === 'pending', heldFrom: r.held_from,
    priority: order.priority, dueAt: order.due_at, basis: r.basis, rate: money ? r.rate : 0, amount: money ? r.amount : 0, extras: money ? json(r.extras, []) : [], priceOpen: !!r.price_open, passed: r.passed, packed: r.packed, packs: r.packs, shelf: r.shelf, delivered: deliveredQty(db, r, ['delivered']), onChallan: deliveredQty(db, r, ['prepared', 'dispatched', 'failed']), target: targetOf(r), shortChoice: r.short_choice, redo: r.redo,
    paperReady: !!r.paper_ready, platesReady: !!r.plates_ready, parentId: r.parent_id, where: working && now_ ? (now_.doneBy === 'vendor' ? now_.supplierName || 'Vendor' : now_.machineName || 'Our shop') : '', steps, ver: r.ver, createdAt: r.created_at,
  };
  if (!full) return j;
  j.art = db.all('select * from press_art where job_id = ? order by version desc', r.id).map(mapArt);
  j.plates = db.all('select * from press_plate where job_id = ? order by created_at', r.id).map((p) => mapPlate(auth, p));
  j.inspections = db.all('select * from press_qc where job_id = ? order by created_at desc', r.id).map((q): PressInspection => ({ id: q.id, checked: q.checked, passed: q.passed, rejected: q.rejected, checklist: json(q.checklist, {}), defects: q.defects, step: q.step, fileId: q.file_id, by: q.by_name, at: q.created_at }));
  j.events = db.all('select * from press_log where job_id = ? order by created_at desc, rowid desc limit 100', r.id).map((e) => ({ id: e.id, kind: e.kind, from: e.from_st, to: e.to_st, note: e.note, by: e.by_name, at: e.created_at }));
  j.materials = db.all("select m.item_id, s.name, s.unit, -sum(m.qty) as qty, -sum(m.qty * m.unit_cost) / 1000.0 as cost from stock_move m join service s on s.id = m.item_id where m.tenant_id = ? and m.ref_type = 'press_job' and m.ref_id = ? group by m.item_id", auth.tenantId, r.id).map((m) => ({ itemId: m.item_id, name: m.name, unit: m.unit, qty: m.qty, cost: seesCosts(auth) ? Math.round(m.cost) : 0 }));
  j.vendorOrders = db.all(`${VENDOR_SELECT} where v.job_id = ? order by v.created_at`, r.id).map((v) => mapVendorOrder(db, auth, v));
  if (seesCosts(auth)) j.cost = jobCost(db, auth.tenantId, r, order);
  return j;
}
const getOrderSettled = (db: Db, tenantId: string, id: string) => mapOrderSettled(db, tenantId, id);
function mapOrderSettled(db: Db, tenantId: string, id: string): boolean {
  const r = db.get(`${ORDER_SELECT} where o.id = ? and o.tenant_id = ?`, id, tenantId)!;
  const links = billedParts(db, id);
  if (!links.length) return false;
  const gross = sum(db.all("select amount, extras from press_job where order_id = ? and status <> 'cancelled'", r.id), (j) => j.amount + sum(json<{ amount: number }[]>(j.extras, []), (e) => e.amount));
  if (sum(links, (l) => sum(json<BillPart[]>(l.lines, []), (x) => x.amount)) < gross) return false;
  return links.every((l) => { const i = db.get(`${INVOICE_SELECT} where i.id = ?`, l.invoice_id)!; return i.total <= i.paid; });
}
export const getJob = (db: Db, auth: AuthContext, id: string): PressJob => mapJob(db, auth, own(db, 'press_job', auth.tenantId, id, 'Job'), undefined, true);
export function listJobs(db: Db, auth: AuthContext, f: { status?: string; q?: string; due?: string } = {}): PressJob[] {
  const like = `%${(f.q ?? '').trim().toLowerCase()}%`;
  const rows = db.all(
    `select j.* from press_job j join press_order o on o.id = j.order_id join client c on c.id = j.client_id where j.tenant_id = ? and (? = '%%' or lower(j.number) like ? or lower(j.title) like ? or lower(c.name) like ? or c.phone like ?)
     order by case when j.status in ('delivered','cancelled') then 1 else 0 end, case o.priority when 'urgent' then 0 else 1 end, o.due_at, j.created_at limit 600`, auth.tenantId, like, like, like, like, like,
  );
  const st = f.status ?? '';
  const early = rows.filter((r) => !st || st === 'late' || (st === 'open' ? OPEN_JOB.includes(r.status) : st === 'closed' ? r.status === 'delivered' : r.status === st));
  return early.map((r) => mapJob(db, auth, r)).filter((j) => (st === 'late' ? OPEN_JOB.includes(j.status) && j.dueAt < today() : st === 'closed' || st === 'delivered' ? j.status === st : true)).filter((j) => !f.due || (OPEN_JOB.includes(j.status) && j.dueAt === f.due));
}

/** Move a job one stage; anything not in the table of moves is refused. */
function setStatus(db: Db, auth: AuthContext, jobId: string, to: JobStatus, note = '') {
  const r = db.get('select status, order_id from press_job where id = ?', jobId)!;
  if (r.status === to) return;
  if (!JOB_MOVES[r.status as JobStatus].includes(to)) throw new HttpError(409, `A job that is "${JOB_STATUS_LABELS[r.status as JobStatus]}" cannot move to "${JOB_STATUS_LABELS[to]}".`);
  db.run('update press_job set status = ?, ver = ver + 1, updated_at = ? where id = ?', to, now(), jobId);
  log(db, auth, { jobId, orderId: r.order_id, kind: 'status', from: r.status, to, note });
}
/** The job, if work on it is allowed right now. */
function workable(db: Db, auth: AuthContext, id: string): Row {
  const r = own(db, 'press_job', auth.tenantId, id, 'Job');
  const o = db.get('select status from press_order where id = ?', r.order_id)!;
  if (o.status === 'pending') throw new HttpError(409, 'This order is still waiting for a manager to approve it.');
  if (r.status === 'cancelled') throw new HttpError(409, 'This job is cancelled.');
  if (r.status === 'hold') throw new HttpError(409, 'This job is on hold. Resume it first.');
  return r;
}

export const holdSchema = z.object({ hold: z.boolean(), reason: text(300) });
export function holdJob(db: Db, auth: AuthContext, id: string, body: z.infer<typeof holdSchema>): PressJob {
  return db.tx(() => {
    const r = own(db, 'press_job', auth.tenantId, id, 'Job');
    if (body.hold) {
      if (['hold', 'delivered', 'cancelled'].includes(r.status)) throw new HttpError(409, `A job that is "${JOB_STATUS_LABELS[r.status as JobStatus]}" cannot be put on hold.`);
      if (!body.reason) throw new HttpError(422, 'Write why the job is on hold.');
      db.run("update press_job set status = 'hold', held_from = ?, hold_since = ?, ver = ver + 1 where id = ?", r.status, now(), id);
    } else {
      if (r.status !== 'hold') throw new HttpError(409, 'This job is not on hold.');
      const mins = Math.max(0, Math.round((Date.now() - Date.parse(r.hold_since || now())) / 60000));
      db.run("update press_job set status = held_from, held_from = '', hold_since = '', hold_minutes = hold_minutes + ?, ver = ver + 1 where id = ?", mins, id);
    }
    log(db, auth, { jobId: id, orderId: r.order_id, kind: 'status', from: r.status, to: body.hold ? 'hold' : r.held_from, note: body.reason });
    return getJob(db, auth, id);
  });
}

export const changeSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(), qty: z.number().int().min(1).max(1e9).optional(), spec: specSchema.optional(), basis: z.enum(PRICE_BASES).optional(), rate: z.number().int().min(0).max(1e15).optional(), extras: chargeList.unwrap().optional(),
  reason: z.string().trim().min(2, 'Write what changed and why').max(500), customerOk: text(200), ver: z.number().int().optional(),
});
/** A change after confirmation: old and new values and the price difference are kept with the job. */
export function changeJob(db: Db, auth: AuthContext, id: string, body: z.infer<typeof changeSchema>): PressJob {
  return db.tx(() => {
    const r = own(db, 'press_job', auth.tenantId, id, 'Job');
    sameVersion(r, body.ver);
    if (['delivered', 'cancelled'].includes(r.status)) throw new HttpError(409, 'This job is finished and cannot be changed.');
    const billed = billedParts(db, r.order_id).some((l) => json<BillPart[]>(l.lines, []).some((x) => x.jobId === id));
    const qty = body.qty ?? r.qty;
    const spec = { ...json<any>(r.spec, blankSpec()), ...(body.spec ?? {}) };
    const priced = body.rate !== undefined || body.extras !== undefined;
    if (billed && (priced || qty !== r.qty)) throw new HttpError(409, 'This job is already billed. Use a credit or debit note.');
    if (qty < r.packed) throw new HttpError(422, `${r.packed.toLocaleString('en-US')} pieces are already packed.`);
    if (qty !== r.qty && ['qc', 'ready', 'part_delivered'].includes(r.status) && qty > r.qty) throw new HttpError(409, 'Printing is finished. Add a new job for the extra quantity.');
    const basis = body.basis ?? (r.basis as PriceBasis);
    const rate = body.rate ?? r.rate;
    const amount = r.price_open && body.rate === undefined ? 0 : basisTotal(basis, rate, qty, areaMilli(spec.width, spec.height, spec.sizeUnit, qty));
    const extras = body.extras ?? json<{ label: string; amount: number }[]>(r.extras, []);
    const est = Math.round((r.est_cost * qty) / r.qty);
    if (priced && amount !== r.amount && !isManager(auth)) {
      const cl = db.get('select id, category from client where id = ?', r.client_id)!;
      if (priceVerdict(amount + sum(extras, (e) => e.amount), est, minPriceOf(db, auth.tenantId, r.product_id, spec.variant ?? '', cl), pressSettings(db, auth.tenantId).minMarginPct) !== 'ok') throw new HttpError(403, 'This price is below your limit. Ask a manager to change it.');
    }
    db.run('update press_job set title=?, qty=?, spec=?, basis=?, rate=?, amount=?, extras=?, est_cost=?, price_open=?, ver=ver+1, updated_at=? where id=?', body.title ?? r.title, qty, JSON.stringify(spec), basis, rate, amount, JSON.stringify(extras), est, body.rate !== undefined ? 0 : r.price_open, now(), id);
    const o = mapOrder(db, { ...auth, role: 'owner', perms: undefined }, db.get('select * from press_order where id = ?', r.order_id)!, false);
    if (o.discount > o.itemsTotal) throw new HttpError(422, 'The discount is now more than the order.');
    log(db, auth, { jobId: id, orderId: r.order_id, kind: 'change', note: `${body.reason}${body.customerOk ? ` · customer agreed: ${body.customerOk}` : ''}`, data: { from: { qty: r.qty, amount: r.amount, title: r.title }, to: { qty, amount, title: body.title ?? r.title } } });
    db.audit(auth.tenantId, auth.userId, 'press.change', 'press_job', id, { from: { qty: r.qty, amount: r.amount }, to: { qty, amount }, reason: body.reason });
    return getJob(db, auth, id);
  });
}

// ---------------------------------------------------------------- artwork and proof

const mapArt = (r: Row): PressArt => ({ id: r.id, version: r.version, name: r.name, fileId: r.file_id, link: r.link, note: r.note, final: !!r.final, by: r.by_name, at: r.created_at, token: r.token, decision: r.decision, decidedBy: r.decided_by, decidedAt: r.decided_at, evidence: r.evidence });
const approvedArt = (db: Db, jobId: string) => !!db.get("select 1 from press_art where job_id = ? and final = 1 and decision = 'approved'", jobId);
export const artSchema = z.object({ name: z.string().trim().min(1, 'Name this version').max(200), image: file, link: z.union([z.string().trim().url('Enter a full link').regex(/^https?:/i, 'Enter a full link').max(1000), z.literal('')]).default(''), note: text(1000), final: z.boolean().default(true) });
export function addArt(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof artSchema>): PressJob {
  return db.tx(() => {
    const r = workable(db, auth, jobId);
    if (['qc', 'rework', 'ready', 'part_delivered', 'delivered'].includes(r.status)) throw new HttpError(409, 'This job is already printed. Its artwork cannot change now.');
    if (body.final && ['printing', 'finishing'].includes(r.status) && !isManager(auth)) throw new HttpError(403, 'Printing has started. Only a manager can replace the artwork.');
    if (body.final) db.run('update press_art set final = 0 where job_id = ?', jobId);
    const version = db.get('select coalesce(max(version), 0) + 1 as n from press_art where job_id = ?', jobId)!.n;
    db.run('insert into press_art (id, tenant_id, job_id, version, name, file_id, link, note, final, token, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)', uid(), auth.tenantId, jobId, version, body.name, saveFile(db, auth, body.image), body.link, body.note, body.final ? 1 : 0, newToken(), auth.name ?? '', now());
    // a changed file cancels the approval, whatever stage the job had reached
    if (r.status === 'confirmed' || body.final) setStatus(db, auth, jobId, 'design', version > 1 ? `Artwork version ${version}` : '');
    return getJob(db, auth, jobId);
  });
}
export function sendProof(db: Db, auth: AuthContext, artId: string): PressJob {
  return db.tx(() => {
    const a = own(db, 'press_art', auth.tenantId, artId, 'Artwork');
    workable(db, auth, a.job_id);
    if (!a.final) throw new HttpError(422, 'Only the final version can be sent for approval.');
    if (a.decision !== '') throw new HttpError(409, 'The customer already answered on this version. Add a new version.');
    db.run('update press_art set sent_at = ? where id = ?', now(), artId);
    setStatus(db, auth, a.job_id, 'proof', `Version ${a.version}`);
    return getJob(db, auth, a.job_id);
  });
}
export const proofSchema = z.object({ decision: z.enum(['approved', 'changes']), name: z.string().trim().min(2, 'Enter the name').max(120), evidence: z.string().trim().min(2, 'Say how the customer answered: phone, counter, message…').max(500) });
function answerProof(db: Db, auth: AuthContext, a: Row, body: z.infer<typeof proofSchema>) {
  if (!a.final) throw new HttpError(409, 'A newer version of this design exists.');
  if (a.decision === 'approved') throw new HttpError(409, 'This version is already approved.');
  db.run('update press_art set decision = ?, decided_by = ?, decided_at = ?, evidence = ? where id = ?', body.decision, body.name, now(), body.evidence, a.id);
  setStatus(db, auth, a.job_id, body.decision === 'approved' ? 'approved' : 'design', `${body.name}: ${body.evidence}`);
}
export function decideProof(db: Db, auth: AuthContext, artId: string, body: z.infer<typeof proofSchema>): PressJob {
  return db.tx(() => {
    const a = own(db, 'press_art', auth.tenantId, artId, 'Artwork');
    workable(db, auth, a.job_id);
    answerProof(db, auth, a, body);
    return getJob(db, auth, a.job_id);
  });
}
/** Small jobs: one tap records the customer's own file as approved. */
export function quickApprove(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof proofSchema>): PressJob {
  return db.tx(() => {
    const r = workable(db, auth, jobId);
    if (!['confirmed', 'design', 'proof'].includes(r.status)) throw new HttpError(409, 'The proof of this job is already approved.');
    let a = db.get('select * from press_art where job_id = ? and final = 1', jobId);
    if (!a) {
      const id = uid();
      const version = db.get('select coalesce(max(version), 0) + 1 as n from press_art where job_id = ?', jobId)!.n;
      db.run("insert into press_art (id, tenant_id, job_id, version, name, link, note, final, token, by_name, created_at) values (?,?,?,?,'Customer’s file','','',1,?,?,?)", id, auth.tenantId, jobId, version, newToken(), auth.name ?? '', now());
      a = db.get('select * from press_art where id = ?', id)!;
    }
    answerProof(db, auth, a, { ...body, decision: 'approved' });
    return getJob(db, auth, jobId);
  });
}

/** The page behind a proof link: one design, no prices, valid 30 days after sending. */
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
function proofByToken(db: Db, token: string): Row | undefined {
  if (!/^[a-z0-9]{30,60}$/i.test(token)) return undefined;
  return db.get('select a.*, j.number, j.title, j.qty, j.spec, j.status as job_status, o.business_id from press_art a join press_job j on j.id = a.job_id join press_order o on o.id = j.order_id where a.token = ? and a.sent_at > ?', token, new Date(Date.now() - 30 * 864e5).toISOString());
}
export function proofPage(db: Db, token: string): string | null {
  const a = proofByToken(db, token);
  if (!a) return null;
  const shop = db.get('select trading_name, legal_name, phone from business where id = ?', a.business_id);
  const img = a.file_id ? db.get('select image from press_file where id = ?', a.file_id)?.image : '';
  const open = a.final && a.decision === '' && a.job_status === 'proof';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Design ${esc(a.number)}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f3f5f4;color:#1d1d1d}main{max-width:640px;margin:0 auto;padding:20px}h1{font-size:20px;margin:0 0 4px}.m{color:#666;font-size:14px}.c{background:#fff;border-radius:14px;padding:16px;margin-top:14px}img{max-width:100%;border-radius:8px}
input,textarea{width:100%;box-sizing:border-box;padding:11px;border:1px solid #ccc;border-radius:9px;font:inherit;margin-top:8px}button{border:0;border-radius:10px;padding:13px;font:inherit;font-weight:700;width:100%;margin-top:10px}.ok{background:#0f6e56;color:#fff}.no{background:#eee}</style></head><body><main>
<div class="m">${esc(shop?.trading_name || shop?.legal_name || '')}</div><h1>${esc(a.title)}</h1><div class="m">${esc(a.number)} · ${a.qty.toLocaleString('en-US')} pcs · version ${a.version}<br>${esc(specText(json(a.spec, {})))}</div>
<div class="c">${img ? `<img src="${esc(img)}" alt="Design">` : ''}${a.link ? `<p><a href="${esc(a.link)}" rel="noopener noreferrer" target="_blank">Open the design file</a></p>` : ''}${a.note ? `<p>${esc(a.note)}</p>` : ''}${!img && !a.link ? '<p class="m">Please ask the shop for the design file.</p>' : ''}</div>
${open ? `<div class="c"><b>Please check spelling, phone numbers, size and colours.</b><input id="n" placeholder="Your name / آپ کا نام"><textarea id="t" rows="3" placeholder="Changes you want (if any) / تبدیلی"></textarea><button class="ok" onclick="go('approved')">Approve for printing / منظور ہے</button><button class="no" onclick="go('changes')">Ask for changes / تبدیلی چاہیے</button><p id="e" class="m"></p></div>
<script>async function go(d){const n=document.getElementById('n').value.trim(),t=document.getElementById('t').value.trim(),e=document.getElementById('e');if(n.length<2){e.textContent='Please enter your name.';return}if(d==='changes'&&!t){e.textContent='Please write what to change.';return}const r=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({decision:d,name:n,comment:t})});if(r.ok)location.reload();else e.textContent=(await r.json()).error||'Please try again.'}</script>` : `<div class="c"><b>${a.decision === 'approved' ? `Approved by ${esc(a.decided_by)}` : a.decision === 'changes' ? 'Changes requested. The shop will send a new version.' : 'This link is no longer open for answers.'}</b></div>`}
${shop?.phone ? `<p class="m">Questions? Call ${esc(shop.phone)}</p>` : ''}</main></body></html>`;
}
export const publicProofSchema = z.object({ decision: z.enum(['approved', 'changes']), name: z.string().trim().min(2, 'Enter your name').max(120), comment: text(1000) });
export function publicProof(db: Db, token: string, body: z.infer<typeof publicProofSchema>) {
  return db.tx(() => {
    const a = proofByToken(db, token);
    if (!a) throw new HttpError(404, 'This link has expired. Ask the shop for a new one.');
    if (a.job_status !== 'proof' || !a.final || a.decision) throw new HttpError(409, 'This design was already answered.');
    const auth: AuthContext = { userId: '', tenantId: a.tenant_id, role: 'viewer', sessionId: '', name: `${body.name} (customer)` };
    answerProof(db, auth, a, { decision: body.decision, name: body.name, evidence: `Online${body.comment ? `: ${body.comment}` : ''}` });
    db.run('update tenant set sync_seq = sync_seq + 1 where id = ?', a.tenant_id);
    return { ok: true };
  });
}

// ---------------------------------------------------------------- plates and dies

const mapPlate = (auth: AuthContext, r: Row): PressPlate => ({ id: r.id, kind: r.kind, label: r.label, jobId: r.job_id, ...(r.job_number !== undefined ? { jobNumber: r.job_number ?? '' } : {}), size: r.size, colour: r.colour, side: r.side, location: r.location, condition: r.condition, madeBy: r.made_by, remadeReason: r.remade_reason, cost: seesCosts(auth) ? r.cost : 0, lastUsed: r.last_used });
export const plateSchema = z.object({ kind: z.enum(['plate', 'die']).default('plate'), label: z.string().trim().min(1, 'Name the plate or die').max(120), jobId: z.string().nullable().default(null), size: text(60), colour: text(60), side: text(30), location: text(80), condition: text(60), madeBy: z.enum(['shop', 'vendor']).default('shop'), remadeReason: text(300), cost: minor.default(0) });
export const listPlates = (db: Db, auth: AuthContext, q = '') => {
  const like = `%${q.trim().toLowerCase()}%`;
  return db.all("select p.*, j.number as job_number from press_plate p left join press_job j on j.id = p.job_id where p.tenant_id = ? and (? = '%%' or lower(p.label) like ? or lower(p.location) like ? or lower(coalesce(j.number, '')) like ?) order by p.created_at desc limit 300", auth.tenantId, like, like, like, like).map((r) => mapPlate(auth, r));
};
export function savePlate(db: Db, auth: AuthContext, body: z.infer<typeof plateSchema>, id?: string): PressPlate {
  return db.tx(() => {
    if (body.jobId) {
      const j = workable(db, auth, body.jobId);
      if (!approvedArt(db, j.id)) throw new HttpError(409, 'No plate can be made before the customer approves the proof.');
      if (!id && !body.remadeReason && body.kind === 'plate') db.run('update press_job set plates_ready = 1 where id = ?', j.id);
    }
    const vals = [body.kind, body.label, body.jobId, body.size, body.colour, body.side, body.location, body.condition, body.madeBy, body.remadeReason, body.cost];
    if (id) {
      const cur = own(db, 'press_plate', auth.tenantId, id, 'Plate');
      if (!seesCosts(auth)) vals[10] = cur.cost;
      db.run('update press_plate set kind=?, label=?, job_id=?, size=?, colour=?, side=?, location=?, condition=?, made_by=?, remade_reason=?, cost=? where id=?', ...vals, id);
    } else {
      id = uid();
      db.run('insert into press_plate (id, tenant_id, kind, label, job_id, size, colour, side, location, condition, made_by, remade_reason, cost, last_used, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, auth.tenantId, ...vals, today(), now());
    }
    return mapPlate(auth, db.get('select * from press_plate where id = ?', id)!);
  });
}

// ---------------------------------------------------------------- steps: plan, start, pause, finish

const stepIn = z.object({ id: z.string().optional(), process: z.string().trim().min(1).max(40), doneBy: z.enum(['shop', 'vendor']).default('shop'), machineId: z.string().nullable().default(null), supplierId: z.string().nullable().default(null), workerId: z.string().nullable().default(null), plannedDate: z.union([isoDate, z.literal('')]).default(''), shift: text(30), unit: z.enum(['pc', 'sheet']).default('pc'), note: text(300) });
export const planSchema = z.object({ steps: z.array(stepIn).min(1, 'Add at least one step').max(30), ready: z.boolean().default(false), reason: text(300) });
/** Set the steps in order; steps already started keep their place and figures. */
export function planJob(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof planSchema>): PressJob {
  return db.tx(() => {
    const r = workable(db, auth, jobId);
    if (['qc', 'ready', 'part_delivered', 'delivered'].includes(r.status)) throw new HttpError(409, 'All steps of this job are finished.');
    const s = pressSettings(db, auth.tenantId);
    const cur = stepsOf(db, auth.tenantId, jobId);
    const keep = new Set(body.steps.map((x) => x.id).filter(Boolean));
    for (const c of cur) if (!keep.has(c.id)) {
      if (c.status !== 'pending') throw new HttpError(409, `${processName(c.process)} has already started and cannot be removed.`);
      db.run('delete from press_step where id = ?', c.id);
    }
    body.steps.forEach((x, i) => {
      if (x.machineId && !s.machines.some((m) => m.id === x.machineId)) throw new HttpError(404, 'Machine not found.');
      if (x.supplierId && !db.get('select 1 from supplier where id = ? and tenant_id = ?', x.supplierId, auth.tenantId)) throw new HttpError(404, 'Vendor not found.');
      if (x.workerId && !db.get('select 1 from employee where id = ? and tenant_id = ?', x.workerId, auth.tenantId)) throw new HttpError(404, 'Worker not found.');
      const c = x.id ? cur.find((y) => y.id === x.id) : null;
      if (x.id && !c) throw new HttpError(404, 'Step not found.');
      if (!c) return void insertStep(db, auth.tenantId, jobId, { ...x, seq: i + 1 });
      if (c.status === 'pending') db.run('update press_step set seq=?, process=?, done_by=?, machine_id=?, supplier_id=?, worker_id=?, planned_date=?, shift=?, unit=?, note=? where id=?', i + 1, x.process, x.doneBy, x.doneBy === 'shop' ? x.machineId : null, x.doneBy === 'vendor' ? x.supplierId : null, x.workerId, x.plannedDate, x.shift, x.unit, x.note, c.id);
      else db.run('update press_step set seq = ? where id = ?', i + 1, c.id);
    });
    if (body.reason) log(db, auth, { jobId, orderId: r.order_id, kind: 'plan', note: body.reason });
    if (body.ready) markPlanned(db, auth, jobId);
    return getJob(db, auth, jobId);
  });
}
/** Planned means every step has a machine or a vendor, and a date (the due date when none was given). */
function markPlanned(db: Db, auth: AuthContext, jobId: string) {
  const r = db.get('select j.status, o.due_at from press_job j join press_order o on o.id = j.order_id where j.id = ?', jobId)!;
  if (r.status !== 'approved') {
    if (['planned', 'printing', 'finishing', 'rework'].includes(r.status)) return;
    throw new HttpError(409, 'The customer must approve the proof first.');
  }
  const steps = stepsOf(db, auth.tenantId, jobId);
  if (!steps.length) throw new HttpError(422, 'Add the production steps first.');
  const s = pressSettings(db, auth.tenantId);
  for (const x of steps) {
    if (x.doneBy === 'vendor' && !x.supplierId) throw new HttpError(422, `Choose the vendor for ${processName(x.process)}.`);
    if (x.doneBy === 'shop' && x.kind === 'print' && !x.machineId) {
      if (!s.ownMachines) throw new HttpError(422, `Choose the vendor for ${processName(x.process)}.`);
      if (s.machines.length) throw new HttpError(422, `Choose the machine for ${processName(x.process)}.`);
    }
    if (!x.plannedDate) db.run('update press_step set planned_date = ? where id = ?', r.due_at, x.id);
  }
  setStatus(db, auth, jobId, 'planned');
}
export const readySchema = z.object({ paper: z.boolean().optional(), plates: z.boolean().optional() });
export function setReady(db: Db, auth: AuthContext, id: string, body: z.infer<typeof readySchema>): PressJob {
  return db.tx(() => {
    const r = workable(db, auth, id);
    if (body.plates && !approvedArt(db, id)) throw new HttpError(409, 'No plate can be made before the customer approves the proof.');
    db.run('update press_job set paper_ready = ?, plates_ready = ? where id = ?', body.paper === undefined ? r.paper_ready : body.paper ? 1 : 0, body.plates === undefined ? r.plates_ready : body.plates ? 1 : 0, id);
    return getJob(db, auth, id);
  });
}
const PRE = (auth: AuthContext, body: { override: boolean; reason: string }, message: string) => {
  if (!body.override) throw new HttpError(422, message, { canOverride: isManager(auth) });
  if (!isManager(auth)) throw new HttpError(403, `${message} Only a manager can start it anyway.`);
  if (!body.reason) throw new HttpError(422, 'Write why it starts early.', { needsReason: true });
};
export const stepActionSchema = z.object({
  action: z.enum(['start', 'pause', 'finish']), reason: text(300), override: z.boolean().default(false), at: recordedAt, qtyIn: count.optional(), good: count.optional(), waste: count.optional(), firstSheet: z.boolean().default(false), minutes: z.number().int().min(0).max(100_000).optional(),
});
export function stepAction(db: Db, auth: AuthContext, stepId: string, body: z.infer<typeof stepActionSchema>): PressJob {
  return db.tx(() => {
    const row = own(db, 'press_step', auth.tenantId, stepId, 'Step');
    const job = workable(db, auth, row.job_id);
    const steps = stepsOf(db, auth.tenantId, job.id);
    const st = steps.find((x) => x.id === stepId)!;
    const name = processName(st.process);
    const at = realTime(body.at);
    if (st.doneBy === 'vendor' && body.action !== 'finish') throw new HttpError(409, `${name} is done by a vendor. Use the vendor order.`);
    if (body.action === 'start') {
      if (st.status === 'running' || st.status === 'done') throw new HttpError(409, `${name} has already ${st.status === 'done' ? 'finished' : 'started'}.`);
      if (!approvedArt(db, job.id)) throw new HttpError(409, 'Printing cannot start before the customer approves the proof.');
      if (job.status === 'approved') markPlanned(db, auth, job.id);
      const before = steps.filter((x) => x.seq < st.seq && x.status !== 'done');
      if (st.status === 'pending' && before.length) PRE(auth, body, `${processName(before[0].process)} is not finished yet.`);
      if (st.status === 'pending' && st.kind === 'print') {
        const spec = json<JobSpec>(job.spec, blankSpec());
        if (!job.paper_ready && (spec.paper || spec.gsm)) PRE(auth, body, 'The paper is not ready.');
        if (!job.plates_ready && st.process === 'offset') PRE(auth, body, 'The plates are not ready.');
      }
      db.run("update press_step set status = 'running', started_at = case when started_at = '' then ? else started_at end, run_since = ?, by_id = ? where id = ?", at, at, auth.userId, stepId);
      const cur = db.get('select status from press_job where id = ?', job.id)!.status;
      setStatus(db, auth, job.id, st.kind === 'print' ? 'printing' : 'finishing', name);
      if (cur === (st.kind === 'print' ? 'printing' : 'finishing') || body.reason) log(db, auth, { jobId: job.id, orderId: job.order_id, kind: 'step', to: 'running', note: `${name}${body.reason ? ` · ${body.reason}` : ''}` });
    }
    const ran = row.status === 'running' && row.run_since ? Math.max(0, Math.round((Date.parse(at) - Date.parse(row.run_since)) / 60000)) : 0;
    if (body.action === 'pause') {
      if (st.status !== 'running') throw new HttpError(409, `${name} is not running.`);
      if (!body.reason) throw new HttpError(422, 'Choose why it paused.');
      db.run("update press_step set status = 'paused', minutes = minutes + ?, run_since = '' where id = ?", ran, stepId);
      log(db, auth, { jobId: job.id, orderId: job.order_id, kind: 'pause', to: 'paused', note: `${name} · ${body.reason}`, data: { reason: body.reason, machineId: st.machineId, at } });
    }
    if (body.action === 'finish') {
      if (st.status !== 'running' && st.status !== 'paused') throw new HttpError(409, st.status === 'done' ? `${name} is already finished.` : `Start ${name} first.`);
      if (st.doneBy === 'vendor') {
        if (db.get("select 1 from press_vendor_order where job_id = ? and step_ids like ? and status in ('sent','accepted','progress','part_received')", job.id, `%${stepId}%`)) throw new HttpError(409, 'The vendor order is still open. Receive or close it first.');
        if (!has(auth, 'press.vendors') && !isManager(auth)) throw new HttpError(403, 'You do not have permission to do this.');
      } else if (st.kind === 'print' && !body.firstSheet) throw new HttpError(422, 'Confirm that the first sheet was approved for colour and registration.');
      const expected = expectedIn(steps, st, job);
      const good = body.good ?? 0;
      // the first step is loaded with extra sheets, so what went in is what came out plus the waste
      const first = !steps.some((x) => x.seq < st.seq && x.status === 'done');
      const qtyIn = body.qtyIn ?? (first ? Math.max(expected, good + (body.waste ?? 0)) : expected);
      const waste = body.waste ?? Math.max(0, qtyIn - good);
      if (good <= 0) throw new HttpError(422, 'Enter the good quantity.');
      if (good + waste > qtyIn) throw new HttpError(422, `Good and waste (${(good + waste).toLocaleString('en-US')}) are more than the quantity received (${qtyIn.toLocaleString('en-US')}).`);
      finishStep(db, auth, job, stepId, { qtyIn, good, waste, minutes: body.minutes ?? row.minutes + ran, at });
    }
    return getJob(db, auth, job.id);
  });
}
const ups = (job: Row) => Math.max(1, json<JobSpec>(job.spec, blankSpec()).ups || 1);
/** Pieces a step should receive: the good output of the one before, sheets turned into pieces where needed. */
function expectedIn(steps: PressStep[], st: PressStep, job: Row): number {
  const prev = steps.filter((x) => x.seq < st.seq && x.status === 'done').pop();
  const need = job.redo || job.qty;
  const pieces = prev ? (prev.unit === 'sheet' ? prev.good * ups(job) : prev.good) : need;
  return st.unit === 'sheet' ? (prev?.unit === 'sheet' ? prev.good : Math.ceil(pieces / ups(job))) : pieces;
}
function finishStep(db: Db, auth: AuthContext, job: Row, stepId: string, f: { qtyIn: number; good: number; waste: number; minutes: number; at: string }) {
  const s = db.get('select process, unit from press_step where id = ?', stepId)!;
  db.run("update press_step set status = 'done', qty_in = ?, good = ?, waste = ?, minutes = ?, finished_at = ?, run_since = '', by_id = ? where id = ?", f.qtyIn, f.good, f.waste, f.minutes, f.at, auth.userId, stepId);
  const pieces = s.unit === 'sheet' ? f.good * ups(job) : f.good;
  const need = job.redo || job.qty;
  log(db, auth, { jobId: job.id, orderId: job.order_id, kind: 'step', to: 'done', note: `${processName(s.process)}: ${f.good.toLocaleString('en-US')} good, ${f.waste.toLocaleString('en-US')} waste${pieces < need ? ` · short by ${(need - pieces).toLocaleString('en-US')}` : ''}`, data: { ...f, stepId, process: s.process } });
  if (!db.get("select 1 from press_step where job_id = ? and status <> 'done'", job.id)) {
    const cur = db.get('select status from press_job where id = ?', job.id)!.status as JobStatus;
    if (cur === 'rework' || cur === 'planned') setStatus(db, auth, job.id, processKind(s.process) === 'print' ? 'printing' : 'finishing');
    setStatus(db, auth, job.id, 'qc', 'All steps finished');
  }
}
export const moveStepSchema = z.object({ plannedDate: isoDate.optional(), machineId: z.string().nullable().optional(), workerId: z.string().nullable().optional(), shift: z.string().trim().max(30).optional(), reason: text(300) });
export function moveStep(db: Db, auth: AuthContext, stepId: string, body: z.infer<typeof moveStepSchema>): PressJob {
  return db.tx(() => {
    const s = own(db, 'press_step', auth.tenantId, stepId, 'Step');
    const job = workable(db, auth, s.job_id);
    if (s.status === 'done') throw new HttpError(409, 'This step is finished.');
    if (body.machineId && !pressSettings(db, auth.tenantId).machines.some((m) => m.id === body.machineId)) throw new HttpError(404, 'Machine not found.');
    if (body.workerId && !db.get('select 1 from employee where id = ? and tenant_id = ?', body.workerId, auth.tenantId)) throw new HttpError(404, 'Worker not found.');
    db.run('update press_step set planned_date=?, machine_id=?, worker_id=?, shift=? where id=?', body.plannedDate ?? s.planned_date, body.machineId === undefined ? s.machine_id : body.machineId, body.workerId === undefined ? s.worker_id : body.workerId, body.shift ?? s.shift, stepId);
    log(db, auth, { jobId: job.id, orderId: job.order_id, kind: 'plan', note: `${processName(s.process)} moved${body.plannedDate ? ` to ${body.plannedDate}` : ''}${body.reason ? ` · ${body.reason}` : ''}` });
    return getJob(db, auth, job.id);
  });
}
/** Work waiting in the shop, by day: what an operator or production manager opens in the morning. */
export function schedule(db: Db, auth: AuthContext, mine = false) {
  const me = mine ? db.get('select id from employee where tenant_id = ? and user_id = ?', auth.tenantId, auth.userId)?.id : null;
  const jobs = db.all("select j.* from press_job j join press_order o on o.id = j.order_id where j.tenant_id = ? and o.status = 'open' and j.status in ('approved','planned','printing','finishing','rework')", auth.tenantId).map((r) => mapJob(db, auth, r));
  const machines = pressSettings(db, auth.tenantId).machines;
  return jobs
    .flatMap((j) => j.steps.filter((s) => s.status !== 'done' && s.doneBy === 'shop' && (!me || !s.workerId || s.workerId === me)).map((s) => {
      const m = machines.find((x) => x.id === s.machineId);
      const waiting = j.steps.find((x) => x.seq < s.seq && x.status !== 'done');
      return { step: s, job: { id: j.id, number: j.number, title: j.title, qty: j.qty, redo: j.redo, dueAt: j.dueAt, priority: j.priority, clientName: j.clientName, paperReady: j.paperReady, platesReady: j.platesReady, status: j.status, spec: j.spec }, next: !waiting, waitingFor: waiting ? processName(waiting.process) : '', expected: expectedIn(j.steps, s, { redo: j.redo, qty: j.qty, spec: JSON.stringify(j.spec) }), minutes: m ? Math.round(m.setupMinutes + (m.speed > 0 ? (j.qty / Math.max(1, j.spec.ups || 1) / m.speed) * 60 : 0)) : 0, late: j.dueAt < today() || (!!s.plannedDate && s.plannedDate > j.dueAt) };
    }))
    .sort((a, b) => (a.job.priority === b.job.priority ? 0 : a.job.priority === 'urgent' ? -1 : 1) || (a.step.plannedDate || a.job.dueAt).localeCompare(b.step.plannedDate || b.job.dueAt) || Number(b.next) - Number(a.next));
}

// ---------------------------------------------------------------- paper and other job costs

export const issueSchema = z.object({ itemId: z.string().min(1, 'Choose the paper or material'), qty: z.number().int().min(1, 'Enter the quantity').max(1e12), reason: text(300) });
export function issueStock(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof issueSchema>): PressJob & { approval?: string } {
  return db.tx(() => {
    const job = workable(db, auth, jobId);
    if (['ready', 'part_delivered', 'delivered'].includes(job.status)) throw new HttpError(409, 'This job is finished.');
    const extra = db.get("select 1 from stock_move where tenant_id = ? and ref_type = 'press_job' and ref_id = ? and item_id = ? and qty < 0", auth.tenantId, jobId, body.itemId);
    if (extra) {
      if (!body.reason) throw new HttpError(422, 'This material was already issued to the job. Write why more is needed.', { needsReason: true });
      if (!isManager(auth)) {
        const item = own(db, 'service', auth.tenantId, body.itemId, 'Material');
        ask(db, auth, 'stock', jobId, { orderId: job.order_id, title: `${job.number}: ${body.qty / 1000} ${item.unit} ${item.name}`, reason: body.reason, payload: body });
        return { ...getJob(db, auth, jobId), approval: 'A manager has been asked to approve the extra material.' };
      }
    }
    doIssue(db, auth, jobId, body);
    return getJob(db, auth, jobId);
  });
}
function doIssue(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof issueSchema>) {
  const job = own(db, 'press_job', auth.tenantId, jobId, 'Job');
  const item = own(db, 'service', auth.tenantId, body.itemId, 'Material');
  if (!item.track_stock) throw new HttpError(422, `Turn on stock counting for ${item.name} first.`);
  const have = onHand(db, auth.tenantId, item.id);
  if (body.qty > have) throw new HttpError(422, `Only ${have / 1000} ${item.unit} of ${item.name} is in stock.`);
  const biz = db.get('select business_id from press_order where id = ?', job.order_id)!.business_id;
  addMove(db, auth, { itemId: item.id, qty: -body.qty, unitCost: costFor(db, auth.tenantId, item, body.qty), date: today(), kind: 'adjust', refType: 'press_job', refId: jobId, refNumber: job.number, note: `Issued to ${job.number}${body.reason ? ` · ${body.reason}` : ''}`, branchId: biz });
  db.run('update press_job set paper_ready = 1 where id = ?', jobId);
  log(db, auth, { jobId, orderId: job.order_id, kind: 'stock', note: `Issued ${body.qty / 1000} ${item.unit} ${item.name}${body.reason ? ` · ${body.reason}` : ''}` });
}
/** Counted stock items with what is on hand, without prices. */
export const materials = (db: Db, tenantId: string) =>
  db.all("select id, name, unit from service where tenant_id = ? and track_stock = 1 and status = 'active' order by name collate nocase limit 1000", tenantId).map((r) => ({ id: r.id as string, name: r.name as string, unit: r.unit as string, onHand: onHand(db, tenantId, r.id) }));
export function returnStock(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof issueSchema>): PressJob {
  return db.tx(() => {
    const job = own(db, 'press_job', auth.tenantId, jobId, 'Job');
    const item = own(db, 'service', auth.tenantId, body.itemId, 'Material');
    const out = db.get("select -coalesce(sum(qty), 0) as q, -coalesce(sum(qty * unit_cost), 0) as v from stock_move where tenant_id = ? and ref_type = 'press_job' and ref_id = ? and item_id = ?", auth.tenantId, jobId, item.id)!;
    if (body.qty > out.q) throw new HttpError(422, `Only ${out.q / 1000} ${item.unit} is with this job.`);
    const biz = db.get('select business_id from press_order where id = ?', job.order_id)!.business_id;
    addMove(db, auth, { itemId: item.id, qty: body.qty, unitCost: Math.round(out.v / out.q), date: today(), kind: 'return', refType: 'press_job', refId: jobId, refNumber: job.number, note: `Returned from ${job.number}`, branchId: biz });
    log(db, auth, { jobId, orderId: job.order_id, kind: 'stock', note: `Returned ${body.qty / 1000} ${item.unit} ${item.name}` });
    return getJob(db, auth, jobId);
  });
}
export const COST_KINDS = ['design', 'transport', 'labour', 'other'] as const;
export const costSchema = z.object({ kind: z.enum(COST_KINDS), label: text(120), amount: z.number().int().min(1, 'Enter the amount').max(1e13), pay: z.boolean().default(false), method: z.enum(PAYMENT_METHODS).default('cash') });
const COST_CATEGORY: Record<(typeof COST_KINDS)[number], string> = { design: 'Supplies', transport: 'Fuel & transport', labour: 'Salaries', other: 'Other expense' };
/** A cost of this job only; "paid now" also records the money out. */
export function addCost(db: Db, auth: AuthContext, jobId: string, body: z.infer<typeof costSchema>): PressJob {
  return db.tx(() => {
    const job = own(db, 'press_job', auth.tenantId, jobId, 'Job');
    let entry: string | null = null;
    if (body.pay) {
      if (!has(auth, 'finance.manage')) throw new HttpError(403, 'You do not have permission to record money out.');
      entry = saveEntry(db, auth, { businessId: db.get('select business_id from press_order where id = ?', job.order_id)!.business_id, type: 'expense', category: COST_CATEGORY[body.kind], amount: body.amount, date: today(), method: body.method, party: '', notes: `${job.number}${body.label ? ` · ${body.label}` : ''}`, attachment: '' }).id;
    }
    db.run('insert into press_cost (id, tenant_id, job_id, kind, label, amount, entry_id, by_name, created_at) values (?,?,?,?,?,?,?,?,?)', uid(), auth.tenantId, jobId, body.kind, body.label, body.amount, entry, auth.name ?? '', now());
    return getJob(db, auth, jobId);
  });
}
function jobCost(db: Db, tenantId: string, r: Row, order: Row): JobCost {
  const s = pressSettings(db, tenantId);
  const paper = Math.round(-db.get("select coalesce(sum(qty * unit_cost), 0) as v from stock_move where tenant_id = ? and ref_type = 'press_job' and ref_id = ?", tenantId, r.id)!.v / 1000);
  const plates = db.get('select coalesce(sum(cost), 0) as v from press_plate where job_id = ?', r.id)!.v;
  const machine = sum(db.all('select machine_id, minutes from press_step where job_id = ?', r.id), (x) => Math.round(((x.minutes + 0) * (s.machines.find((m) => m.id === x.machine_id)?.hourly ?? 0)) / 60)) + (r.past_machine ?? 0);
  const vendor = sum(db.all('select * from press_vendor_order where job_id = ?', r.id), (v) => vendorCost(db, v));
  const kinds = new Map(db.all('select kind, sum(amount) as v from press_cost where job_id = ? group by kind', r.id).map((x) => [x.kind as string, x.v as number]));
  const child = sum(db.all("select * from press_job where parent_id = ? and status <> 'cancelled'", r.id), (c) => jobCost(db, tenantId, c, order).total);
  const transport = kinds.get('transport') ?? 0;
  const other = (kinds.get('design') ?? 0) + (kinds.get('labour') ?? 0) + (kinds.get('other') ?? 0);
  const total = paper + plates + machine + vendor + transport + other + child;
  const gross = r.amount + sum(json<{ amount: number }[]>(r.extras, []), (e) => e.amount);
  const all = db.all("select amount, extras from press_job where order_id = ? and status <> 'cancelled'", order.id);
  const orderGross = sum(all, (j) => j.amount + sum(json<{ amount: number }[]>(j.extras, []), (e) => e.amount));
  const revenue = gross - (orderGross > 0 ? Math.round((order.discount * gross) / orderGross) : 0);
  const overhead = Math.round((total * s.overheadPct) / 100);
  return { paper, plates, machine, vendor, transport, reprint: child, other, total, estimated: r.est_cost, overhead, revenue, gross: revenue - total, grossMargin: marginOf(revenue, total), profit: revenue - total - overhead, margin: marginOf(revenue, total + overhead) };
}

// ---------------------------------------------------------------- vendors

const VENDOR_SELECT = 'select v.*, s.name as supplier_name, s.phone as supplier_phone, j.number as job_number, j.title, j.spec, j.order_id from press_vendor_order v join supplier s on s.id = v.supplier_id join press_job j on j.id = v.job_id';
const termsOf = (r: Row): VendorTerms => ({ unit: r.unit, rate: r.rate, units: r.units, min: r.min_charge });
const acceptedOf = (r: Row) => Math.max(0, r.received - r.rejected);
const payableQty = (r: Row) => (r.pay_extra ? acceptedOf(r) : Math.min(acceptedOf(r), r.qty));
const owedFor = (r: Row) => Math.max(0, vendorAmount(termsOf(r), r.qty, payableQty(r)) + r.extras - r.deductions);
const vendorBill = (db: Db, r: Row) => (r.purchase_id ? db.get('select id, total from purchase where id = ?', r.purchase_id) : null);
/** What this vendor's work costs the job: the bill, else what is owed so far, else the agreed amount while it is under way. */
function vendorCost(db: Db, r: Row): number {
  const bill = vendorBill(db, r);
  if (bill) return bill.total;
  if (r.status === 'received' || r.status === 'billed') return owedFor(r);
  if (['sent', 'accepted', 'progress', 'part_received'].includes(r.status)) return vendorAmount(termsOf(r), r.qty, r.qty) + r.extras - r.deductions;
  return acceptedOf(r) > 0 ? owedFor(r) : 0;
}
function mapVendorOrder(db: Db, auth: AuthContext, r: Row): VendorJobOrder {
  const see = seesVendorRates(auth);
  const bill = vendorBill(db, r);
  const owed = bill ? getPurchase(db, auth.tenantId, bill.id).balance : 0;
  const status: VendorOrderStatus = bill ? (owed <= 0 ? 'settled' : 'billed') : r.status === 'billed' ? 'received' : r.status;
  const steps = json<string[]>(r.step_ids, []);
  return {
    id: r.id, number: r.number, jobId: r.job_id, jobNumber: r.job_number, title: r.title, specLine: specText(json(r.spec, {})), stepIds: steps, work: r.work, supplierId: r.supplier_id, supplierName: r.supplier_name, supplierPhone: r.whatsapp || r.supplier_phone || '', qty: r.qty,
    unit: r.unit, rate: see ? r.rate : 0, units: r.units, min: see ? r.min_charge : 0, includes: json(r.includes, []), paperBy: r.paper_by, returnDue: r.return_due, allowedWaste: r.allowed_waste, status, received: r.received, rejected: r.rejected, accepted: acceptedOf(r), payable: payableQty(r), payExtra: !!r.pay_extra,
    extras: see ? r.extras : 0, deductions: see ? r.deductions : 0, deductionNote: r.deduction_note, agreed: see ? vendorAmount(termsOf(r), r.qty, r.qty) : 0, amount: see ? (bill ? bill.total : owedFor(r)) : 0, advance: see ? r.advance : 0, purchaseId: see ? (bill?.id ?? null) : null, owed: see ? owed : 0, instructions: r.instructions,
    receipts: json(r.receipts, []), rounds: see ? roundsOf(db, 'vendor', r.id) : [], late: r.return_due < today() && ['sent', 'accepted', 'progress', 'part_received'].includes(r.status), createdAt: r.created_at,
  };
}
export const getVendorOrder = (db: Db, auth: AuthContext, id: string): VendorJobOrder => {
  const r = db.get(`${VENDOR_SELECT} where v.id = ? and v.tenant_id = ?`, id, auth.tenantId);
  if (!r) throw new HttpError(404, 'Vendor order not found.');
  return mapVendorOrder(db, auth, r);
};
export const listVendorOrders = (db: Db, auth: AuthContext, f: { status?: string; supplierId?: string } = {}): VendorJobOrder[] =>
  db.all(`${VENDOR_SELECT} where v.tenant_id = ? and (? = '' or v.supplier_id = ?) order by v.return_due, v.created_at desc limit 400`, auth.tenantId, f.supplierId ?? '', f.supplierId ?? '').map((r) => mapVendorOrder(db, auth, r))
    .filter((v) => (!f.status ? true : f.status === 'open' ? ['draft', 'sent', 'accepted', 'progress', 'part_received'].includes(v.status) : f.status === 'late' ? v.late : f.status === 'to_bill' ? v.status === 'received' : v.status === f.status));

export const vendorProfileSchema = z.object({ services: z.array(z.string().trim().min(1).max(40)).max(40).default([]), area: text(120), machines: text(300), turnaround: z.number().int().min(0).max(365).default(0), clientId: z.string().nullable().default(null) });
function vendorScore(db: Db, tenantId: string, supplierId: string) {
  const rows = db.all("select * from press_vendor_order where tenant_id = ? and supplier_id = ? and received > 0 and status in ('received','billed')", tenantId, supplierId);
  const late = rows.filter((r) => r.done_at && r.done_at.slice(0, 10) > r.return_due).length;
  const got = sum(rows, (r) => r.received);
  const rejectPct = got ? Math.round((sum(rows, (r) => r.rejected) / got) * 1000) / 10 : 0;
  // two parts being on time, one part good pieces
  const score = rows.length ? Math.max(0, Math.round((1 - late / rows.length) * 60 + (1 - Math.min(1, rejectPct / 20)) * 40)) : null;
  return { late, done: rows.length, rejectPct, score };
}
export function listVendors(db: Db, auth: AuthContext, q = '', service = ''): PressVendor[] {
  const like = `%${q.trim().toLowerCase()}%`;
  return db.all("select s.*, p.services, p.area, p.machines, p.turnaround, p.client_id from supplier s left join press_vendor p on p.supplier_id = s.id where s.tenant_id = ? and s.status = 'active' and (? = '%%' or lower(s.name) like ? or s.phone like ?) order by s.name collate nocase limit 500", auth.tenantId, like, like, like)
    .map((r) => {
      const orders = db.all("select id from press_vendor_order where tenant_id = ? and supplier_id = ? and status in ('sent','accepted','progress','part_received')", auth.tenantId, r.id).length;
      const owed = seesVendorRates(auth) && seesPrices(auth) ? r.opening_balance + sum(db.all('select id from purchase where supplier_id = ? and tenant_id = ?', r.id, auth.tenantId), (p) => getPurchase(db, auth.tenantId, p.id).balance) : 0;
      return { id: r.id, name: r.name, phone: r.phone, contactPerson: r.contact_person, area: r.area ?? '', services: json<string[]>(r.services, []), machines: r.machines ?? '', turnaround: r.turnaround ?? 0, clientId: r.client_id ?? null, owed, open: orders, ...vendorScore(db, auth.tenantId, r.id) };
    })
    .filter((v) => !service || !v.services.length || v.services.includes(service));
}
export function saveVendor(db: Db, auth: AuthContext, supplierId: string, b: z.infer<typeof vendorProfileSchema>): PressVendor {
  own(db, 'supplier', auth.tenantId, supplierId, 'Vendor');
  if (b.clientId) ownedRow(db, 'client', auth.tenantId, b.clientId);
  db.run(
    'insert into press_vendor (supplier_id, tenant_id, services, area, machines, turnaround, client_id) values (?,?,?,?,?,?,?) on conflict (supplier_id) do update set services=excluded.services, area=excluded.area, machines=excluded.machines, turnaround=excluded.turnaround, client_id=excluded.client_id',
    supplierId, auth.tenantId, JSON.stringify(b.services), b.area, b.machines, b.turnaround, b.clientId,
  );
  return listVendors(db, auth).find((v) => v.id === supplierId)!;
}
const mapRate = (r: Row): VendorRate => ({ id: r.id, supplierId: r.supplier_id, ...(r.supplier_name !== undefined ? { supplierName: r.supplier_name } : {}), process: r.process, unit: r.unit, rate: r.rate, units: r.units, min: r.min_charge, includes: json(r.includes, []), validFrom: r.valid_from, note: r.note });
const latestRate = (db: Db, tenantId: string, supplierId: string, process: string): VendorRate | null => {
  const r = db.get('select * from press_vendor_rate where tenant_id = ? and supplier_id = ? and process = ? and valid_from <= ? order by valid_from desc, created_at desc, seq desc limit 1', tenantId, supplierId, process, today());
  return r ? mapRate(r) : null;
};
const termFields = { unit: z.enum(VENDOR_UNITS), rate: z.number().int().min(0).max(1e15), units: z.number().int().min(0).max(1e13).default(1000), min: minor.default(0) };
export const rateSchema = z.object({ supplierId: z.string().min(1), process: z.string().trim().min(1).max(40), ...termFields, includes: z.array(z.string().max(30)).max(10).default([]), validFrom: isoDate.optional(), note: text(300) });
export const listRates = (db: Db, tenantId: string, supplierId = '', process = '') => db.all("select r.*, s.name as supplier_name from press_vendor_rate r join supplier s on s.id = r.supplier_id where r.tenant_id = ? and (? = '' or r.supplier_id = ?) and (? = '' or r.process = ?) order by r.valid_from desc, r.created_at desc, r.seq desc limit 500", tenantId, supplierId, supplierId, process, process).map(mapRate);
export function addRate(db: Db, auth: AuthContext, b: z.infer<typeof rateSchema>): VendorRate {
  own(db, 'supplier', auth.tenantId, b.supplierId, 'Vendor');
  const id = uid();
  const seq = db.get('select count(*) as n from press_vendor_rate where tenant_id = ?', auth.tenantId)!.n;
  db.run('insert into press_vendor_rate (id, tenant_id, supplier_id, process, unit, rate, units, min_charge, includes, valid_from, note, seq, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)', id, auth.tenantId, b.supplierId, b.process, b.unit, b.rate, b.units, b.min, JSON.stringify(b.includes), b.validFrom ?? today(), b.note, seq, now());
  return mapRate(db.get('select * from press_vendor_rate where id = ?', id)!);
}

// asking several vendors for a rate, and comparing
export const askSchema = z.object({ jobId: z.string().min(1), work: z.string().trim().min(1, 'Say what work is needed').max(200), supplierIds: z.array(z.string().min(1)).min(1, 'Choose at least one vendor').max(20) });
function mapAsk(db: Db, r: Row) {
  const rounds = roundsOf(db, 'ask', r.id);
  const last = rounds.filter((x) => x.side === 'them').pop();
  return { id: r.id as string, jobId: r.job_id as string, work: r.work as string, supplierId: r.supplier_id as string, supplierName: r.supplier_name as string, supplierPhone: r.supplier_phone as string, includes: json<string[]>(r.includes, []), transport: r.transport as number, readyBy: r.ready_by as string, rounds, price: last?.amount ?? 0, landed: last ? last.amount + r.transport : 0 };
}
export const compare = (db: Db, tenantId: string, jobId: string) =>
  db.all('select a.*, s.name as supplier_name, s.phone as supplier_phone from press_ask a join supplier s on s.id = a.supplier_id where a.tenant_id = ? and a.job_id = ? order by a.created_at', tenantId, jobId).map((r) => mapAsk(db, r)).sort((a, b) => (a.landed || Infinity) - (b.landed || Infinity));
export function askVendors(db: Db, auth: AuthContext, b: z.infer<typeof askSchema>) {
  return db.tx(() => {
    own(db, 'press_job', auth.tenantId, b.jobId, 'Job');
    for (const s of b.supplierIds) {
      own(db, 'supplier', auth.tenantId, s, 'Vendor');
      if (db.get('select 1 from press_ask where job_id = ? and supplier_id = ? and work = ?', b.jobId, s, b.work)) continue;
      db.run('insert into press_ask (id, tenant_id, job_id, supplier_id, work, created_at) values (?,?,?,?,?,?)', uid(), auth.tenantId, b.jobId, s, b.work, now());
    }
    return compare(db, auth.tenantId, b.jobId);
  });
}
export const askOfferSchema = offerSchema.extend({ includes: z.array(z.string().max(30)).max(10).optional(), transport: minor.optional(), readyBy: z.union([isoDate, z.literal('')]).optional() });
export function askOffer(db: Db, auth: AuthContext, id: string, b: z.infer<typeof askOfferSchema>) {
  return db.tx(() => {
    const r = own(db, 'press_ask', auth.tenantId, id, 'Request');
    addOffer(db, auth, 'ask', id, b);
    db.run('update press_ask set includes = ?, transport = ?, ready_by = ? where id = ?', b.includes ? JSON.stringify(b.includes) : r.includes, b.transport ?? r.transport, b.readyBy ?? r.ready_by, id);
    return compare(db, auth.tenantId, r.job_id);
  });
}

export const vendorOrderSchema = z.object({
  jobId: z.string().min(1), stepIds: z.array(z.string().min(1)).min(1, 'Choose the work to give out').max(30), supplierId: z.string().min(1, 'Choose the vendor'), qty: z.number().int().min(1, 'Enter the quantity').max(1e9), ...termFields, includes: z.array(z.string().max(30)).max(10).default([]),
  paperBy: z.enum(['shop', 'vendor', 'customer']).default('vendor'), returnDue: isoDate, allowedWaste: count.default(0), instructions: text(1000), saveRate: z.boolean().default(false), askId: z.string().optional(), reason: text(300),
});
export function createVendorOrder(db: Db, auth: AuthContext, b: z.infer<typeof vendorOrderSchema>): VendorJobOrder {
  return db.tx(() => {
    const job = workable(db, auth, b.jobId);
    own(db, 'supplier', auth.tenantId, b.supplierId, 'Vendor');
    if (b.rate <= 0) throw new HttpError(422, 'Enter the agreed rate.');
    if (b.returnDue < today()) throw new HttpError(422, 'The return date has already passed.');
    if (!approvedArt(db, job.id)) throw new HttpError(409, 'Work cannot go to a vendor before the customer approves the proof.');
    if (!['approved', 'planned', 'printing', 'finishing', 'rework'].includes(job.status)) throw new HttpError(409, 'All steps of this job are finished.');
    const steps = stepsOf(db, auth.tenantId, job.id).filter((s) => b.stepIds.includes(s.id));
    if (steps.length !== new Set(b.stepIds).size) throw new HttpError(404, 'Step not found.');
    const bad = steps.find((s) => s.status === 'done' || (s.doneBy === 'shop' && s.status !== 'pending'));
    if (bad) throw new HttpError(409, `${processName(bad.process)} has already ${bad.status === 'done' ? 'finished' : 'started in the shop'}.`);
    // the vendor's price must leave the least profit the shop wants, unless a manager agrees
    const agreed = vendorAmount(b, b.qty, b.qty);
    const cost = jobCost(db, auth.tenantId, job, db.get('select * from press_order where id = ?', job.order_id)!);
    if (!job.price_open && cost.revenue > 0 && !job.parent_id && !isManager(auth) && marginOf(cost.revenue, cost.total + agreed) < pressSettings(db, auth.tenantId).minMarginPct) throw new HttpError(403, 'At this rate the job earns less than the limit. Ask a manager to place this order, or agree a lower rate.');
    const id = uid();
    const number = docNumber(db, auth.tenantId, db.get('select business_id from press_order where id = ?', job.order_id)!.business_id, 'VJ', 'vendor');
    db.run(
      "insert into press_vendor_order (id, tenant_id, number, job_id, step_ids, work, supplier_id, qty, unit, rate, units, min_charge, includes, paper_by, return_due, allowed_waste, instructions, status, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'draft',?)",
      id, auth.tenantId, number, job.id, JSON.stringify(b.stepIds), steps.map((s) => processName(s.process)).join(', '), b.supplierId, b.qty, b.unit, b.rate, b.units, b.min, JSON.stringify(b.includes), b.paperBy, b.returnDue, b.allowedWaste, b.instructions, now(),
    );
    for (const s of steps) db.run("update press_step set done_by = 'vendor', supplier_id = ?, machine_id = null, planned_date = case when planned_date = '' then ? else planned_date end where id = ?", b.supplierId, b.returnDue, s.id);
    if (b.askId) db.run("update press_offer set ref_type = 'vendor', ref_id = ? where ref_type = 'ask' and ref_id = ? and tenant_id = ?", id, b.askId, auth.tenantId);
    if (b.saveRate) for (const s of steps.slice(0, 1)) addRate(db, auth, { supplierId: b.supplierId, process: s.process, unit: b.unit, rate: b.rate, units: b.units, min: b.min, includes: b.includes, note: number });
    log(db, auth, { jobId: job.id, orderId: job.order_id, kind: 'vendor', note: `${number}: ${steps.map((s) => processName(s.process)).join(', ')} given out` });
    db.audit(auth.tenantId, auth.userId, 'press.vendor_order', 'press_vendor_order', id, { number, agreed, reason: b.reason });
    return getVendorOrder(db, auth, id);
  });
}
const VENDOR_MOVES: Record<string, string[]> = { draft: ['sent', 'cancelled'], sent: ['accepted', 'progress', 'refused', 'cancelled'], accepted: ['progress', 'cancelled'], progress: ['cancelled'], part_received: [], received: [], billed: [], refused: ['sent', 'cancelled'], cancelled: [] };
export const vendorStatusSchema = z.object({ status: z.enum(['sent', 'accepted', 'progress', 'refused', 'cancelled']), note: text(300) });
export function setVendorStatus(db: Db, auth: AuthContext, id: string, b: z.infer<typeof vendorStatusSchema>): VendorJobOrder {
  return db.tx(() => {
    const v = own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
    if (!VENDOR_MOVES[v.status].includes(b.status)) throw new HttpError(409, `This vendor order cannot be marked ${b.status} now.`);
    const ids = json<string[]>(v.step_ids, []);
    if (b.status === 'sent') {
      const job = workable(db, auth, v.job_id);
      if (!approvedArt(db, job.id)) throw new HttpError(409, 'Work cannot go to a vendor before the customer approves the proof.');
      if (job.status === 'approved') markPlanned(db, auth, job.id);
      const steps = stepsOf(db, auth.tenantId, job.id);
      const mine = steps.filter((s) => ids.includes(s.id));
      const waiting = steps.find((s) => s.seq < Math.min(...mine.map((m) => m.seq)) && s.status !== 'done');
      if (waiting) throw new HttpError(422, `${processName(waiting.process)} is not finished yet.`);
      for (const s of mine) db.run("update press_step set status = 'running', started_at = case when started_at = '' then ? else started_at end where id = ? and status <> 'done'", now(), s.id);
      setStatus(db, auth, job.id, mine[0].kind === 'print' ? 'printing' : 'finishing', `With ${db.get('select name from supplier where id = ?', v.supplier_id)!.name}`);
    }
    if (b.status === 'cancelled' || b.status === 'refused') {
      if (v.received > 0) throw new HttpError(409, 'Goods were already received. Close the order instead.');
      if (v.advance > 0) throw new HttpError(409, 'An advance was paid on this order. Settle it with the vendor first.');
      releaseSteps(db, v);
    }
    db.run('update press_vendor_order set status = ? where id = ?', b.status, id);
    log(db, auth, { jobId: v.job_id, kind: 'vendor', to: b.status, note: `${v.number} ${b.note}`.trim() });
    return getVendorOrder(db, auth, id);
  });
}
/** Steps no other open vendor order covers go back to waiting, so they can be given to someone else or done here. */
function releaseSteps(db: Db, v: Row) {
  for (const s of json<string[]>(v.step_ids, [])) {
    if (db.get("select 1 from press_vendor_order where job_id = ? and id <> ? and step_ids like ? and status in ('sent','accepted','progress','part_received')", v.job_id, v.id, `%${s}%`)) continue;
    db.run("update press_step set status = 'pending' where id = ? and status <> 'done'", s);
  }
}
export const vendorOfferSchema = offerSchema;
export function vendorOffer(db: Db, auth: AuthContext, id: string, b: z.infer<typeof offerSchema>) {
  own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
  addOffer(db, auth, 'vendor', id, b);
  return getVendorOrder(db, auth, id);
}
export const vendorTermsSchema = z.object({ ...termFields, units: termFields.units.optional() as unknown as z.ZodOptional<z.ZodNumber>, extras: minor.optional(), deductions: minor.optional(), deductionNote: z.string().trim().max(300).optional(), payExtra: z.boolean().optional(), returnDue: isoDate.optional() }).partial();
/** Change the agreed rate, extras and deductions until the bill is posted. The customer's price never changes with it. */
export function vendorTerms(db: Db, auth: AuthContext, id: string, b: z.infer<typeof vendorTermsSchema>): VendorJobOrder {
  return db.tx(() => {
    const v = own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
    if (vendorBill(db, v)) throw new HttpError(409, 'The bill of this order is already posted.');
    if (['cancelled', 'refused'].includes(v.status)) throw new HttpError(409, 'This vendor order is closed.');
    if (b.deductions && !(b.deductionNote ?? v.deduction_note)) throw new HttpError(422, 'Write why money is deducted.');
    const before = vendorAmount(termsOf(v), v.qty, v.qty);
    db.run('update press_vendor_order set unit=?, rate=?, units=?, min_charge=?, extras=?, deductions=?, deduction_note=?, pay_extra=?, return_due=? where id=?', b.unit ?? v.unit, b.rate ?? v.rate, b.units ?? v.units, b.min ?? v.min_charge, b.extras ?? v.extras, b.deductions ?? v.deductions, b.deductionNote ?? v.deduction_note, b.payExtra === undefined ? v.pay_extra : b.payExtra ? 1 : 0, b.returnDue ?? v.return_due, id);
    const n = getVendorOrder(db, { ...auth, role: 'owner', perms: undefined }, id);
    if (n.agreed !== before) log(db, auth, { jobId: v.job_id, kind: 'vendor', note: `${v.number} agreed price changed`, data: { from: before, to: n.agreed } });
    db.audit(auth.tenantId, auth.userId, 'press.vendor_terms', 'press_vendor_order', id, { from: before, to: n.agreed });
    return getVendorOrder(db, auth, id);
  });
}
export const receiveSchema = z.object({ qty: count, rejected: count.default(0), note: text(300), close: z.boolean().default(false), at: recordedAt });
/** Goods back from a vendor, all or part; closing early keeps what was done and frees the rest for another vendor. */
export function receiveVendor(db: Db, auth: AuthContext, id: string, b: z.infer<typeof receiveSchema>): VendorJobOrder {
  return db.tx(() => {
    const v = own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
    const job = workable(db, auth, v.job_id);
    if (!['sent', 'accepted', 'progress', 'part_received'].includes(v.status)) throw new HttpError(409, 'This vendor order is not open.');
    if (!b.qty && !b.close) throw new HttpError(422, 'Enter the quantity received.');
    const received = v.received + b.qty;
    const rejected = v.rejected + b.rejected;
    if (rejected > received) throw new HttpError(422, 'Rejected pieces cannot be more than the pieces received.');
    const receipts = b.qty ? [...json<VendorJobOrder['receipts']>(v.receipts, []), { qty: b.qty, rejected: b.rejected, note: b.note, at: realTime(b.at), by: auth.name ?? '' }] : json(v.receipts, []);
    const done = b.close || received >= v.qty;
    db.run('update press_vendor_order set received=?, rejected=?, receipts=?, status=?, done_at=? where id=?', received, rejected, JSON.stringify(receipts), done ? 'received' : 'part_received', done ? now() : '', id);
    log(db, auth, { jobId: job.id, orderId: job.order_id, kind: 'vendor', note: `${v.number}: ${b.qty.toLocaleString('en-US')} received${b.rejected ? `, ${b.rejected.toLocaleString('en-US')} rejected` : ''}${b.close && received < v.qty ? ' · closed early' : ''}${b.note ? ` · ${b.note}` : ''}` });
    if (done) {
      const ids = json<string[]>(v.step_ids, []);
      const need = job.redo || job.qty;
      for (const s of ids) {
        const all = db.all('select * from press_vendor_order where job_id = ? and step_ids like ? and created_at >= ?', job.id, `%${s}%`, job.redo_at || '');
        if (all.some((x) => x.id !== id && ['sent', 'accepted', 'progress', 'part_received'].includes(x.status))) continue;
        // the step is over once vendors have handled the whole quantity; otherwise it waits for the rest
        const handled = sum(all.filter((x) => x.status === 'received' || x.status === 'billed'), (x) => (x.done_at && x.received < x.qty ? x.received : Math.max(x.qty, x.received)));
        const got = sum(all, (x) => x.received);
        const good = sum(all, acceptedOf);
        if (handled >= need && good > 0) finishStep(db, auth, job, s, { qtyIn: got, good, waste: got - good, minutes: 0, at: now() });
        else db.run("update press_step set status = 'pending', good = ? where id = ?", good, s);
      }
    }
    return getVendorOrder(db, auth, id);
  });
}
export const advanceSchema = z.object({ amount: z.number().int().min(1, 'Enter the amount').max(1e13), method: z.enum(PAYMENT_METHODS).default('cash') });
/** Money given to a vendor before the bill; it is set against the bill when that is posted. */
export function vendorAdvance(db: Db, auth: AuthContext, id: string, b: z.infer<typeof advanceSchema>): VendorJobOrder {
  return db.tx(() => {
    const v = own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
    if (vendorBill(db, v)) throw new HttpError(409, 'The bill is already posted. Pay it from Unpaid purchases.');
    if (v.advance > 0) throw new HttpError(409, 'An advance is already recorded. Pay the rest when the bill is posted.');
    if (['cancelled', 'refused'].includes(v.status)) throw new HttpError(409, 'This vendor order is closed.');
    if (b.amount > vendorAmount(termsOf(v), v.qty, v.qty)) throw new HttpError(422, 'The advance is more than the agreed amount.');
    const job = db.get('select j.number, o.business_id from press_job j join press_order o on o.id = j.order_id where j.id = ?', v.job_id)!;
    const name = db.get('select name from supplier where id = ?', v.supplier_id)!.name;
    const e = saveEntry(db, auth, { businessId: job.business_id, type: 'expense', category: 'Printing by vendors', amount: b.amount, date: today(), method: b.method, party: name, notes: `Advance on ${v.number} (${job.number})`, attachment: '' });
    db.run('update press_vendor_order set advance = ?, advance_entry = ?, advance_method = ? where id = ?', b.amount, e.id, b.method, id);
    return getVendorOrder(db, auth, id);
  });
}
export const billSchema = z.object({ amount: z.number().int().min(1, 'Enter the bill amount').max(1e13), billNo: text(60), date: isoDate.optional(), dueDate: isoDate.optional(), reason: text(300) });
export function billVendor(db: Db, auth: AuthContext, id: string, b: z.infer<typeof billSchema>): VendorJobOrder & { approval?: string } {
  return db.tx(() => {
    const v = own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
    if (vendorBill(db, v)) throw new HttpError(409, 'The bill of this order is already posted.');
    if (v.status !== 'received' && v.status !== 'billed') throw new HttpError(409, 'Receive the goods first, or close the order.');
    const owed = owedFor(v);
    if (Math.abs(b.amount - owed) > pressSettings(db, auth.tenantId).billTolerance) {
      if (!b.reason) throw new HttpError(422, `The bill differs from the agreed ${cash(owed)}. Write the reason.`, { needsReason: true });
      if (!isManager(auth)) {
        const name = db.get('select name from supplier where id = ?', v.supplier_id)!.name;
        ask(db, auth, 'bill', id, { title: `${v.number} · ${name}`, amount: b.amount, reason: `Agreed ${cash(owed)}, billed ${cash(b.amount)}: ${b.reason}`, payload: b });
        return { ...getVendorOrder(db, auth, id), approval: 'A manager has been asked to approve the difference.' };
      }
    }
    postBill(db, auth, id, b);
    return getVendorOrder(db, auth, id);
  });
}
/** The vendor's bill is a normal purchase bill, so it shows in the vendor's khata and Unpaid purchases. */
function postBill(db: Db, auth: AuthContext, id: string, b: z.infer<typeof billSchema>) {
  const v = own(db, 'press_vendor_order', auth.tenantId, id, 'Vendor order');
  if (vendorBill(db, v)) throw new HttpError(409, 'The bill of this order is already posted.');
  if (v.advance > b.amount) throw new HttpError(422, 'The advance is more than the bill. Get the difference back from the vendor first.');
  const job = db.get('select j.number, j.title, o.business_id from press_job j join press_order o on o.id = j.order_id where j.id = ?', v.job_id)!;
  const name = db.get('select name from supplier where id = ?', v.supplier_id)!.name;
  const date = b.date ?? today();
  const adv = v.advance > 0 ? db.get('select * from finance_entry where id = ? and tenant_id = ?', v.advance_entry, auth.tenantId) : null;
  // the advance's own money-out record becomes the paid part of the bill, so it is never counted twice
  if (adv) db.run('delete from finance_entry where id = ?', adv.id);
  const plan = [...(adv ? [{ dueDate: adv.date, amount: v.advance, paid: true, paidDate: adv.date }] : []), ...(b.amount > (adv ? v.advance : 0) ? [{ dueDate: b.dueDate ?? date, amount: b.amount - (adv ? v.advance : 0), paid: false }] : [])];
  const p = savePurchase(db, auth, { businessId: job.business_id, supplier: name, supplierId: v.supplier_id, billNo: b.billNo, date, lines: [{ itemId: null, name: `${v.work} · ${job.number}`, qty: 1000, unit: 'job', unitPrice: b.amount, batch: '', expiry: '' }], category: 'Printing by vendors', method: adv?.method ?? 'cash', accountId: adv?.account_id ?? null, notes: `${v.number}${b.reason ? ` · ${b.reason}` : ''}`, reference: v.number, taxAmount: 0, landedCost: 0, installments: plan, attachment: '', custom: {} });
  db.run("update press_vendor_order set purchase_id = ?, status = 'billed' where id = ?", p.id, id);
  log(db, auth, { jobId: v.job_id, kind: 'vendor', to: 'billed', note: `${v.number} bill posted (${p.number})` });
}

// ---------------------------------------------------------------- quality, reprints and packing

export const qcSchema = z.object({ checked: z.number().int().min(1, 'Enter the quantity checked').max(1e9), passed: count, rejected: count, checklist: z.record(z.string().max(40), z.boolean()).default({}), defects: text(500), step: text(60), photo: file, reworkFrom: z.string().nullable().default(null) });
export function inspect(db: Db, auth: AuthContext, jobId: string, b: z.infer<typeof qcSchema>): PressJob {
  return db.tx(() => {
    const job = workable(db, auth, jobId);
    if (job.status !== 'qc') throw new HttpError(409, 'This job is not waiting for a quality check.');
    if (b.passed + b.rejected !== b.checked) throw new HttpError(422, 'Passed and rejected must add up to the quantity checked.');
    if (b.rejected && !b.defects) throw new HttpError(422, 'Write what was wrong with the rejected pieces.');
    const others = db.get("select count(*) as n from app_user where tenant_id = ? and status = 'active'", auth.tenantId)?.n ?? 0;
    if (others !== 1 && !isManager(auth) && db.get("select 1 from press_step where job_id = ? and by_id = ? and done_by = 'shop'", jobId, auth.userId)) throw new HttpError(403, 'Someone else must check a job you worked on.');
    const max = sum(db.all("select good, unit from press_step where job_id = ? order by seq desc limit 1", jobId), (s) => (s.unit === 'sheet' ? s.good * ups(job) : s.good));
    const seen = db.get('select coalesce(sum(checked), 0) as n from press_qc where job_id = ? and created_at >= ?', jobId, job.redo_at || '')!.n;
    if (max && seen + b.checked > max) throw new HttpError(422, `Only ${(max - seen).toLocaleString('en-US')} pieces are waiting to be checked.`);
    db.run('insert into press_qc (id, tenant_id, job_id, checked, passed, rejected, checklist, defects, step, file_id, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)', uid(), auth.tenantId, jobId, b.checked, b.passed, b.rejected, JSON.stringify(b.checklist), b.defects, b.step, saveFile(db, auth, b.photo), auth.name ?? '', now());
    db.run('update press_job set passed = passed + ? where id = ?', b.passed, jobId);
    log(db, auth, { jobId, orderId: job.order_id, kind: 'qc', note: `${b.passed.toLocaleString('en-US')} passed, ${b.rejected.toLocaleString('en-US')} rejected${b.defects ? ` · ${b.defects}` : ''}` });
    if (b.reworkFrom && b.rejected) redo(db, auth, jobId, b.reworkFrom, b.rejected, `Rework: ${b.defects}`);
    return getJob(db, auth, jobId);
  });
}
/** Repeat a job from one step on, for `qty` pieces. Earlier figures stay in the job's history, and their machine time in its cost. */
function redo(db: Db, auth: AuthContext, jobId: string, stepId: string | null, qty: number, note: string) {
  const steps = stepsOf(db, auth.tenantId, jobId);
  const from = stepId ? steps.find((s) => s.id === stepId) : steps[0];
  if (!from) throw new HttpError(422, 'Choose the step to repeat.');
  const again = steps.filter((s) => s.seq >= from.seq);
  const machines = pressSettings(db, auth.tenantId).machines;
  const past = sum(again, (s) => Math.round((s.minutes * (machines.find((m) => m.id === s.machineId)?.hourly ?? 0)) / 60));
  setStatus(db, auth, jobId, 'rework', note);
  db.run('update press_job set redo = ?, redo_at = ?, past_machine = past_machine + ?, short_choice = ? where id = ?', qty, now(), past, '', jobId);
  for (const s of again) db.run("update press_step set status = 'pending', qty_in = 0, good = 0, waste = 0, minutes = 0, started_at = '', finished_at = '', run_since = '', by_id = '' where id = ?", s.id);
  // the steps before are complete, but only for the pieces being repeated
  if (from.seq > 1) db.run('update press_step set good = ? where job_id = ? and seq = (select max(seq) from press_step where job_id = ? and seq < ?)', qty, jobId, jobId, from.seq);
}
export const shortSchema = z.object({ choice: z.enum(['reprint', 'short', 'invoice']), reason: z.string().trim().min(2, 'Write the reason').max(500), bornBy: z.enum(['press', 'vendor', 'customer']).default('press'), fromStep: z.string().nullable().default(null) });
export function settleShort(db: Db, auth: AuthContext, jobId: string, b: z.infer<typeof shortSchema>): PressJob & { approval?: string } {
  return db.tx(() => {
    const job = workable(db, auth, jobId);
    if (job.status !== 'qc') throw new HttpError(409, 'Do the quality check first.');
    if (job.passed <= 0 && b.choice !== 'reprint') throw new HttpError(422, 'No good pieces have passed yet.');
    const short = job.qty - job.passed;
    if (short <= 0) throw new HttpError(409, 'The full quantity has passed.');
    if (b.choice === 'reprint') {
      if (!isManager(auth)) {
        ask(db, auth, 'reprint', jobId, { orderId: job.order_id, title: `${job.number}: reprint ${short.toLocaleString('en-US')}`, reason: b.reason, payload: b });
        return { ...getJob(db, auth, jobId), approval: 'A manager has been asked to approve the reprint.' };
      }
      doReprint(db, auth, jobId, b);
      return getJob(db, auth, jobId);
    }
    if (b.choice === 'invoice') {
      if (!has(auth, 'invoices.create')) throw new HttpError(403, 'You do not have permission to change the price.');
      if (billedParts(db, job.order_id).length) throw new HttpError(409, 'This order is already billed. Use a credit note for the short quantity.');
      const amount = Math.round((job.amount * job.passed) / job.qty);
      db.run("update press_job set amount = ?, rate = ?, basis = 'lump' where id = ?", amount, amount, jobId);
      log(db, auth, { jobId, orderId: job.order_id, kind: 'change', note: `Charged for ${job.passed.toLocaleString('en-US')} pieces · ${b.reason}`, data: { from: { amount: job.amount }, to: { amount } } });
    } else log(db, auth, { jobId, orderId: job.order_id, kind: 'short', note: `Customer accepts ${job.passed.toLocaleString('en-US')} pieces · ${b.reason}` });
    db.run('update press_job set short_choice = ?, ver = ver + 1 where id = ?', b.choice, jobId);
    return getJob(db, auth, jobId);
  });
}
function doReprint(db: Db, auth: AuthContext, jobId: string, b: z.infer<typeof shortSchema>) {
  const job = own(db, 'press_job', auth.tenantId, jobId, 'Job');
  if (job.status !== 'qc') throw new HttpError(409, 'This job is no longer waiting for a decision.');
  redo(db, auth, jobId, b.fromStep, job.qty - job.passed, `Reprint, cost borne by ${b.bornBy}: ${b.reason}`);
}
export const packSchema = z.object({ qty: z.number().int().min(1, 'Enter the quantity').max(1e9), packs: z.number().int().min(1).max(1e6).default(1), shelf: text(60) });
export function packJob(db: Db, auth: AuthContext, jobId: string, b: z.infer<typeof packSchema>): PressJob {
  return db.tx(() => {
    const job = workable(db, auth, jobId);
    if (!['qc', 'ready', 'part_delivered'].includes(job.status)) throw new HttpError(409, 'A job can be packed only after its final quality check has passed.');
    if (job.passed <= 0) throw new HttpError(409, 'A job can be packed only after its final quality check has passed.');
    if (job.packed + b.qty > job.passed) throw new HttpError(422, `Only ${(job.passed - job.packed).toLocaleString('en-US')} pieces have passed and are not packed.`);
    if (job.passed < job.qty && !job.short_choice) throw new HttpError(422, `${(job.qty - job.passed).toLocaleString('en-US')} pieces are short. Choose: reprint them, deliver short, or adjust the bill.`, { short: job.qty - job.passed });
    db.run('update press_job set packed = packed + ?, packs = packs + ?, shelf = case when ? <> \'\' then ? else shelf end where id = ?', b.qty, b.packs, b.shelf, b.shelf, jobId);
    if (job.status === 'qc') setStatus(db, auth, jobId, 'ready', `${b.packs} packs${b.shelf ? ` · ${b.shelf}` : ''}`);
    return getJob(db, auth, jobId);
  });
}
export const complaintSchema = z.object({ text: z.string().trim().min(2, 'Write the complaint').max(1000), outcome: z.enum(['reprint', 'credit', 'discount', 'rejected']), qty: count.default(0), bornBy: z.enum(['press', 'vendor', 'customer']).default('press') });
export function complain(db: Db, auth: AuthContext, jobId: string, b: z.infer<typeof complaintSchema>): PressJob {
  return db.tx(() => {
    const job = own(db, 'press_job', auth.tenantId, jobId, 'Job');
    if (deliveredQty(db, job, ['delivered']) <= 0) throw new HttpError(409, 'Nothing was delivered on this job yet.');
    let note = `${b.text} · ${b.outcome}`;
    if (b.outcome === 'reprint') {
      if (!isManager(auth)) throw new HttpError(403, 'Only a manager can approve a reprint.');
      if (b.qty <= 0) throw new HttpError(422, 'Enter how many to reprint.');
      const n = db.get('select count(*) as n from press_job where parent_id = ?', jobId)!.n + 1;
      const number = `${job.number}-R${n}`;
      const steps = db.all('select process, done_by, supplier_id from press_step where job_id = ? order by seq', jobId);
      const id = insertJob(db, auth, { orderId: job.order_id, clientId: job.client_id, number, priceOpen: false, parentId: jobId, item: { productId: job.product_id, title: `${job.title} (reprint)`, variant: '', qty: b.qty, spec: json(job.spec, blankSpec()), basis: 'lump', rate: 0, amount: 0, extras: [], cost: Math.round((job.est_cost * b.qty) / job.qty), costLines: [], steps: steps.map((s) => s.process), supplier: { doneBy: steps[0]?.done_by ?? 'shop', vendorId: steps[0]?.supplier_id ?? null } } });
      copyArt(db, auth, jobId, id);
      note += ` ${number}, cost borne by ${b.bornBy}`;
    }
    log(db, auth, { jobId, orderId: job.order_id, kind: 'complaint', note, data: b });
    return getJob(db, auth, jobId);
  });
}

// ---------------------------------------------------------------- challans and delivery

const mapChallan = (db: Db, auth: AuthContext, r: Row): PressChallan => ({
  id: r.id, number: r.number, kind: r.kind, orderId: r.order_id, orderNumber: r.order_id ? (db.get('select number from press_order where id = ?', r.order_id)?.number ?? '') : '', vendorOrderId: r.vendor_order_id, party: r.party, phone: r.phone, lines: json(r.lines, []), address: r.address, method: r.method, vehicle: r.vehicle, tracking: r.tracking,
  freight: seesCosts(auth) ? r.freight : 0, status: r.status, receiver: r.receiver, receiverPhone: r.receiver_phone, receivedAt: r.received_at, proofId: r.proof_id, cash: seesPrices(auth) || r.kind === 'delivery' ? r.cash : 0, note: r.note, createdAt: r.created_at,
});
export const getChallan = (db: Db, auth: AuthContext, id: string) => mapChallan(db, auth, own(db, 'press_challan', auth.tenantId, id, 'Challan'));
export const listChallans = (db: Db, auth: AuthContext, f: { status?: string; kind?: string } = {}): PressChallan[] =>
  db.all(`select * from press_challan where tenant_id = ? and (? = '' or kind = ?) and (? = '' or status = ? or (? = 'open' and status in ('prepared','dispatched','failed'))) order by created_at desc limit 300`, auth.tenantId, f.kind ?? '', f.kind ?? '', f.status ?? '', f.status ?? '', f.status ?? '').map((r) => mapChallan(db, auth, r));
export const challanSchema = z.object({
  orderId: z.string().nullable().default(null), vendorOrderId: z.string().nullable().default(null), lines: z.array(z.object({ jobId: z.string().nullable().default(null), title: text(200), qty: z.number().int().min(1, 'Enter the quantity').max(1e9), packs: count.default(0) })).min(1, 'Add what is being sent').max(40),
  address: text(1000), phone: text(50), method: z.enum(DELIVERY_METHODS).default('pickup'), vehicle: text(120), tracking: text(120), freight: minor.default(0), note: text(500),
});
export function createChallan(db: Db, auth: AuthContext, b: z.infer<typeof challanSchema>): PressChallan {
  return db.tx(() => {
    const id = uid();
    if (b.vendorOrderId) {
      const v = db.get(`${VENDOR_SELECT} where v.id = ? and v.tenant_id = ?`, b.vendorOrderId, auth.tenantId);
      if (!v) throw new HttpError(404, 'Vendor order not found.');
      const biz = db.get('select business_id from press_order where id = ?', v.order_id)!.business_id;
      if (b.lines.some((l) => !l.title)) throw new HttpError(422, 'Write what is being sent.');
      db.run("insert into press_challan (id, tenant_id, number, kind, vendor_order_id, party, phone, lines, address, method, vehicle, tracking, freight, note, status, created_at) values (?,?,?,'outward',?,?,?,?,?,?,?,?,?,?,'dispatched',?)", id, auth.tenantId, docNumber(db, auth.tenantId, biz, 'OC', 'outward'), v.id, v.supplier_name, b.phone || v.supplier_phone, JSON.stringify(b.lines.map((l) => ({ ...l, jobId: v.job_id, back: 0 }))), b.address, b.method, b.vehicle, b.tracking, b.freight, b.note, now());
      if (b.freight) db.run("insert into press_cost (id, tenant_id, job_id, kind, label, amount, by_name, created_at) values (?,?,?,'transport','Sent to vendor',?,?,?)", uid(), auth.tenantId, v.job_id, b.freight, auth.name ?? '', now());
      return getChallan(db, auth, id);
    }
    if (!b.orderId) throw new HttpError(422, 'Choose the order.');
    const o = getOrder(db, auth, b.orderId);
    if (o.status !== 'open') throw new HttpError(409, 'This order is not open.');
    const seen = new Set<string>();
    const lines = b.lines.map((l) => {
      const j = o.jobs.find((x) => x.id === l.jobId);
      if (!j) throw new HttpError(404, 'Job not found on this order.');
      if (seen.has(j.id)) throw new HttpError(422, 'The same job is listed twice.');
      seen.add(j.id);
      const free = j.packed - j.delivered - j.onChallan;
      if (l.qty > free) throw new HttpError(422, `Only ${Math.max(0, free).toLocaleString('en-US')} pieces of ${j.number} are packed and not on a challan.`);
      return { jobId: j.id, title: j.title, qty: l.qty, packs: l.packs, back: 0 };
    });
    const client = db.get('select address, city from client where id = ?', o.clientId)!;
    db.run("insert into press_challan (id, tenant_id, number, kind, order_id, party, phone, lines, address, method, vehicle, tracking, freight, note, status, created_at) values (?,?,?,'delivery',?,?,?,?,?,?,?,?,?,?,'prepared',?)", id, auth.tenantId, docNumber(db, auth.tenantId, o.businessId, 'DC', 'challan'), o.id, o.clientName, b.phone || o.clientPhone, JSON.stringify(lines), b.address || [client.address, client.city].filter(Boolean).join(', '), b.method, b.vehicle, b.tracking, b.freight, b.note, now());
    if (b.freight) db.run("insert into press_cost (id, tenant_id, job_id, kind, label, amount, by_name, created_at) values (?,?,?,'transport','Delivery',?,?,?)", uid(), auth.tenantId, lines[0].jobId, b.freight, auth.name ?? '', now());
    return getChallan(db, auth, id);
  });
}
/** Goods may leave when paid, when the customer has credit, when a manager released them, or as cash on delivery. */
function mayLeave(db: Db, auth: AuthContext, orderId: string, cod: boolean, collected: number, reason: string): string | null {
  if (!pressSettings(db, auth.tenantId).payBeforeDispatch) return null;
  const o = getOrder(db, { ...auth, role: 'owner', perms: undefined }, orderId);
  if (o.balance - collected <= 0 || o.released || cod) return null;
  const c = clientPress(db, { ...auth, role: 'owner', perms: undefined }, o.clientId);
  if (c.type !== 'walk-in' && !c.overdue && (!c.creditLimit || c.available >= 0)) return null;
  if (isManager(auth)) {
    if (!reason) throw new HttpError(422, `${seesPrices(auth) ? cash(o.balance) : 'A balance'} is still unpaid. Write a reason to let it go.`, { needsReason: true });
    db.run('update press_order set released = 1 where id = ?', orderId);
    log(db, auth, { orderId, kind: 'release', note: reason });
    return null;
  }
  ask(db, auth, 'dispatch', orderId, { orderId, title: `${o.number} · ${o.clientName}`, amount: o.balance, reason });
  return 'The order is not paid. A manager has been asked to release it.';
}
export const challanStatusSchema = z.object({ status: z.enum(['dispatched', 'delivered', 'failed', 'returned']), receiver: text(120), receiverPhone: text(50), proof: file, cash: minor.default(0), cod: z.boolean().default(false), reason: text(300), at: recordedAt, back: z.array(count).max(40).optional() });
const CHALLAN_MOVES: Record<ChallanStatus, ChallanStatus[]> = { prepared: ['dispatched', 'delivered', 'returned'], dispatched: ['delivered', 'failed', 'returned'], failed: ['dispatched', 'returned'], delivered: [], returned: [] };
export function setChallanStatus(db: Db, auth: AuthContext, id: string, b: z.infer<typeof challanStatusSchema>): PressChallan & { approval?: string } {
  return db.tx(() => {
    const c = own(db, 'press_challan', auth.tenantId, id, 'Challan');
    if (c.kind === 'outward') {
      // plates, paper or half-made goods a vendor gives back
      const lines = json<PressChallan['lines']>(c.lines, []).map((l, i) => ({ ...l, back: Math.min(l.qty, l.back + (b.back ? (b.back[i] ?? 0) : l.qty)) }));
      db.run('update press_challan set lines = ?, status = ?, received_at = ? where id = ?', JSON.stringify(lines), lines.every((l) => l.back >= l.qty) ? 'returned' : 'dispatched', realTime(b.at), id);
      return getChallan(db, auth, id);
    }
    if (!CHALLAN_MOVES[c.status as ChallanStatus].includes(b.status)) throw new HttpError(409, `A challan that is ${c.status} cannot be marked ${b.status}.`);
    if (b.status === 'dispatched' || (b.status === 'delivered' && c.status === 'prepared')) {
      const wait = mayLeave(db, auth, c.order_id, b.cod && c.method === 'rider', b.cash, b.reason);
      if (wait) return { ...getChallan(db, auth, id), approval: wait };
    }
    if (b.status === 'delivered' && !b.receiver && c.method !== 'courier') throw new HttpError(422, 'Enter who received the goods.');
    if ((b.status === 'failed' || b.status === 'returned') && !b.reason) throw new HttpError(422, 'Write the reason.');
    db.run('update press_challan set status=?, receiver=?, receiver_phone=?, received_at=?, proof_id=?, cash=?, note=case when ? <> \'\' then ? else note end where id=?', b.status, b.receiver, b.receiverPhone, b.status === 'delivered' ? realTime(b.at) : '', saveFile(db, auth, b.proof), b.status === 'delivered' ? b.cash : 0, b.reason, b.reason, id);
    if (b.status === 'delivered' && b.cash > 0) payOrder(db, auth, c.order_id, { amount: b.cash, method: 'cash', reference: c.number, keepExtra: true, clientRequestId: `press-cod-${id}`.slice(0, 64) });
    for (const l of json<PressChallan['lines']>(c.lines, [])) {
      const j = db.get('select * from press_job where id = ?', l.jobId);
      if (!j || !['ready', 'part_delivered', 'delivered'].includes(j.status)) continue;
      const got = deliveredQty(db, j, ['delivered']);
      const to: JobStatus = got >= targetOf(j) ? 'delivered' : got > 0 ? 'part_delivered' : 'ready';
      setStatus(db, auth, j.id, to, `${c.number}${b.receiver ? ` · ${b.receiver}` : ''}`);
    }
    db.audit(auth.tenantId, auth.userId, `press.challan_${b.status}`, 'press_challan', id, { number: c.number });
    return getChallan(db, auth, id);
  });
}

// ---------------------------------------------------------------- dashboard, reports, search

export function dashboard(db: Db, auth: AuthContext) {
  const d = today();
  const jobs = listJobs(db, auth, { status: 'open' });
  const orders = seesPrices(auth) ? listOrders(db, auth, { status: 'unpaid' }) : [];
  const vendor = listVendorOrders(db, auth, { status: 'open' });
  const stages: Record<string, number> = {};
  for (const j of jobs) stages[j.status] = (stages[j.status] ?? 0) + 1;
  return {
    today: d,
    counts: {
      ordersToday: db.get('select count(*) as n from press_order where tenant_id = ? and substr(created_at, 1, 10) = ?', auth.tenantId, d)!.n as number,
      open: jobs.length, dueToday: jobs.filter((j) => j.dueAt === d).length, late: jobs.filter((j) => j.dueAt < d).length, withVendors: vendor.filter((v) => v.status !== 'draft').length, vendorLate: vendor.filter((v) => v.late).length, ready: jobs.filter((j) => j.status === 'ready' || j.status === 'part_delivered').length, urgent: jobs.filter((j) => j.priority === 'urgent').length,
      approvals: isManager(auth) ? listApprovals(db, auth).length : 0, inquiries: db.get("select count(*) as n from press_inquiry where tenant_id = ? and status = 'open'", auth.tenantId)!.n as number, followUps: db.get("select count(*) as n from press_inquiry where tenant_id = ? and status = 'open' and follow_up <> '' and follow_up <= ?", auth.tenantId, d)!.n as number,
    },
    stages,
    receivable: sum(orders, (o) => o.balance),
    receivedThisMonth: seesPrices(auth) ? (db.get("select coalesce(sum(amount), 0) as s from payment where tenant_id = ? and press_order_id is not null and verification_status <> 'rejected' and substr(date, 1, 7) = ?", auth.tenantId, d.slice(0, 7))!.s as number) : 0,
    next: [...jobs].sort((a, b) => a.dueAt.localeCompare(b.dueAt)).slice(0, 10),
    products: db.get("select count(*) as n from press_product where tenant_id = ? and status = 'active'", auth.tenantId)!.n as number,
  };
}
export function report(db: Db, auth: AuthContext, from: string, to: string) {
  const inRange = (iso: string) => iso.slice(0, 10) >= from && iso.slice(0, 10) <= to;
  const jobs = db.all("select j.*, o.discount, o.id as oid, o.due_at, o.by_name, c.name as client_name from press_job j join press_order o on o.id = j.order_id join client c on c.id = j.client_id where j.tenant_id = ? and j.status <> 'cancelled' and o.status = 'open'", auth.tenantId).filter((j) => inRange(j.created_at));
  const costs = seesCosts(auth);
  const rows = jobs.map((j) => ({ id: j.id as string, number: j.number as string, title: j.title as string, client: j.client_name as string, seller: j.by_name as string, product: (j.product_id ? db.get('select name from press_product where id = ?', j.product_id)?.name : null) ?? j.title, ...(() => { const c = jobCost(db, auth.tenantId, j, { id: j.oid, discount: j.discount }); return { sales: c.revenue, cost: costs ? c.total : 0, profit: costs ? c.gross : 0 }; })() }));
  const group = (key: 'client' | 'product' | 'seller') => {
    const m = new Map<string, { name: string; jobs: number; sales: number; profit: number }>();
    for (const r of rows) {
      const g = m.get(r[key]) ?? { name: r[key], jobs: 0, sales: 0, profit: 0 };
      g.jobs++; g.sales += r.sales; g.profit += r.profit;
      m.set(r[key], g);
    }
    return [...m.values()].sort((a, b) => b.sales - a.sales);
  };
  const done = db.all("select j.id, o.due_at, (select max(l.created_at) from press_log l where l.job_id = j.id and l.to_st = 'delivered') as at from press_job j join press_order o on o.id = j.order_id where j.tenant_id = ? and j.status = 'delivered'", auth.tenantId).filter((x) => x.at && inRange(x.at));
  const quotes = listQuotes(db, auth).filter((q) => inRange(q.createdAt));
  const lost = new Map<string, number>();
  for (const x of [...quotes.filter((q) => q.status === 'rejected').map((q) => q.lostReason), ...listInquiries(db, auth.tenantId, 'lost').filter((i) => inRange(i.createdAt)).map((i) => i.lostReason)]) if (x) lost.set(x, (lost.get(x) ?? 0) + 1);
  const steps = db.all("select data from press_log where tenant_id = ? and kind = 'step' and to_st = 'done' and substr(created_at, 1, 10) between ? and ?", auth.tenantId, from, to).map((r) => json<any>(r.data, {}));
  const waste = new Map<string, { name: string; good: number; waste: number }>();
  for (const s of steps) {
    if (!s.process) continue;
    const w = waste.get(s.process) ?? { name: processName(s.process), good: 0, waste: 0 };
    w.good += s.good ?? 0; w.waste += s.waste ?? 0;
    waste.set(s.process, w);
  }
  const pauses = new Map<string, number>();
  for (const r of db.all("select data from press_log where tenant_id = ? and kind = 'pause' and substr(created_at, 1, 10) between ? and ?", auth.tenantId, from, to)) { const k = json<any>(r.data, {}).reason; if (k) pauses.set(k, (pauses.get(k) ?? 0) + 1); }
  return {
    from, to, jobs: rows.sort((a, b) => b.sales - a.sales), sales: sum(rows, (r) => r.sales), profit: sum(rows, (r) => r.profit), byCustomer: group('client'), byProduct: group('product'), bySeller: group('seller'),
    delivered: done.length, onTime: done.filter((x) => x.at.slice(0, 10) <= x.due_at).length, quotesSent: quotes.filter((q) => q.status !== 'draft').length, quotesWon: quotes.filter((q) => q.status === 'accepted').length, lost: [...lost].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n), waste: [...waste.values()], pauses: [...pauses].map(([reason, n]) => ({ reason, n })),
    vendors: listVendors(db, auth).filter((v) => v.done).map((v) => ({ name: v.name, done: v.done, late: v.late, rejectPct: v.rejectPct, score: v.score })),
  };
}
/** Work on a job at a glance, for its printed card: never a price. */
export const jobCard = (db: Db, auth: AuthContext, id: string): PressJob => {
  const j = getJob(db, auth, id);
  return { ...j, rate: 0, amount: 0, extras: [], cost: undefined, vendorOrders: [], materials: (j.materials ?? []).map((m) => ({ ...m, cost: 0 })), plates: (j.plates ?? []).map((p) => ({ ...p, cost: 0 })) };
};
