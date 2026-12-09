import { z } from 'zod';
import {
  BODY_SHAPES,
  DEFAULT_TAILOR,
  DESIGN_OPTIONS,
  OPEN_STATUSES,
  PAYMENT_METHODS,
  STITCH_STATUSES,
  STITCH_STATUS_LABELS,
  blankDesign,
  formatMoney,
  garmentOf,
  type Design,
  type DesignConfig,
  type MeasurementProfile,
  type MeasurementVersion,
  type StitchItem,
  type StitchOrder,
  type StitchStatus,
  type TailorSettings,
} from '../../../packages/shared/src/index';
import { now, today, uid, type Db, type Row } from './core';
import { cancelInvoice, createInvoice, getInvoice, recordPayment, reviseInvoice } from './domain';
import { getSetting, setSetting } from './growth';
import { HttpError, type AuthContext } from './perm';

// Tailoring (portable: also runs on the phone). Measurements per customer and garment with a history
// of every change, stitching orders billed through a normal invoice (so payments, the ledger and
// reports just work), and a design library. AI previews are server only (fashion-ai.ts).

const text = (max = 500) => z.string().trim().max(max).default('');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const minor = z.number().int().min(0).max(1e13);
const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};
const measureValues = z.record(z.string().trim().min(1).max(60), z.number().min(0).max(500)).refine((v) => Object.keys(v).length <= 80, 'Too many measurements');

// ---------------------------------------------------------------- settings

const garmentTemplateSchema = z.object({
  key: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  ur: text(60),
  group: z.enum(['men', 'women', 'kids']).default('men'),
  fields: z.array(z.string().trim().min(1).max(40)).max(40).default([]),
  extra: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
});
export const tailorSettingsSchema = z.object({
  garments: z.array(garmentTemplateSchema).max(60).default([]),
  unit: z.enum(['in', 'cm']).default('in'),
  deliveryDays: z.number().int().min(0).max(120).default(7),
  cardTheme: z.enum(['noir', 'emerald', 'rose', 'royal', 'maroon']).default('noir'),
  cardTagline: z.string().trim().max(60).default(''),
});
export const tailorSettings = (db: Db, tenantId: string): TailorSettings => ({ ...DEFAULT_TAILOR, ...getSetting(db, tenantId, 'tailor', DEFAULT_TAILOR) });
export function saveTailorSettings(db: Db, auth: AuthContext, body: z.infer<typeof tailorSettingsSchema>): TailorSettings {
  const keys = new Set<string>();
  for (const g of body.garments) {
    if (keys.has(g.key)) throw new HttpError(422, `Two templates use the key "${g.key}".`);
    keys.add(g.key);
    if (!g.fields.length && !g.extra.length) throw new HttpError(422, `${g.name} needs at least one measurement.`);
  }
  setSetting(db, auth.tenantId, 'tailor', body);
  return tailorSettings(db, auth.tenantId);
}

// ---------------------------------------------------------------- measurement profiles

const mapProfile = (r: Row): MeasurementProfile => ({
  id: r.id,
  clientId: r.client_id,
  ...(r.client_name !== undefined ? { clientName: r.client_name } : {}),
  garment: r.garment,
  name: r.name,
  unit: r.unit === 'cm' ? 'cm' : 'in',
  values: json(r.vals, {}),
  notes: r.notes,
  bodyShape: json(r.body_shape, []),
  fit: r.fit,
  takenOn: r.taken_on,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function listProfiles(db: Db, tenantId: string, clientId = '', q = ''): MeasurementProfile[] {
  const like = `%${q.trim().toLowerCase()}%`;
  return db
    .all(
      `select m.*, c.name as client_name from measurement_profile m join client c on c.id = m.client_id
       where m.tenant_id = ? and (? = '' or m.client_id = ?) and (? = '%%' or lower(c.name) like ? or c.phone like ? or lower(m.name) like ?)
       order by m.updated_at desc limit 500`,
      tenantId, clientId, clientId, like, like, like, like,
    )
    .map(mapProfile);
}

export function getProfile(db: Db, tenantId: string, id: string): MeasurementProfile & { versions: MeasurementVersion[] } {
  const r = db.get('select m.*, c.name as client_name from measurement_profile m join client c on c.id = m.client_id where m.id = ? and m.tenant_id = ?', id, tenantId);
  if (!r) throw new HttpError(404, 'Measurements not found.');
  const versions = db
    .all('select * from measurement_version where profile_id = ? and tenant_id = ? order by created_at desc limit 50', id, tenantId)
    .map((v): MeasurementVersion => ({ id: v.id, profileId: v.profile_id, values: json(v.vals, {}), unit: v.unit === 'cm' ? 'cm' : 'in', note: v.note, by: v.by_name, at: v.created_at }));
  return { ...mapProfile(r), versions };
}

export const profileSchema = z.object({
  clientId: z.string().min(1, 'Choose a customer'),
  garment: z.string().trim().min(1).max(40),
  name: text(80),
  unit: z.enum(['in', 'cm']).default('in'),
  values: measureValues,
  notes: text(2000),
  bodyShape: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
  fit: z.enum(['slim', 'regular', 'loose', 'custom']).default('regular'),
  takenOn: isoDate.optional(),
  /** why it changed (kept with the old values) */
  changeNote: text(200),
});

export function saveProfile(db: Db, auth: AuthContext, body: z.infer<typeof profileSchema>, id?: string): MeasurementProfile & { versions: MeasurementVersion[] } {
  return db.tx(() => {
    if (!db.get('select 1 from client where id = ? and tenant_id = ?', body.clientId, auth.tenantId)) throw new HttpError(404, 'Customer not found.');
    const ts = now();
    const shapes = body.bodyShape.filter((s) => (BODY_SHAPES as readonly string[]).includes(s) || s.length <= 40);
    if (id) {
      const cur = db.get('select * from measurement_profile where id = ? and tenant_id = ?', id, auth.tenantId);
      if (!cur) throw new HttpError(404, 'Measurements not found.');
      // the old values are kept so the tailor can compare with last time
      if (cur.vals !== JSON.stringify(body.values) || cur.unit !== body.unit)
        db.run('insert into measurement_version (id, tenant_id, profile_id, vals, unit, note, by_name, created_at) values (?,?,?,?,?,?,?,?)', uid(), auth.tenantId, id, cur.vals, cur.unit, body.changeNote, auth.name ?? '', ts);
      db.run(
        'update measurement_profile set client_id=?, garment=?, name=?, unit=?, vals=?, notes=?, body_shape=?, fit=?, taken_on=?, updated_at=? where id=? and tenant_id=?',
        body.clientId, body.garment, body.name, body.unit, JSON.stringify(body.values), body.notes, JSON.stringify(shapes), body.fit, body.takenOn ?? cur.taken_on, ts, id, auth.tenantId,
      );
      db.audit(auth.tenantId, auth.userId, 'measurement.update', 'measurement_profile', id);
      return getProfile(db, auth.tenantId, id);
    }
    const nid = uid();
    db.run(
      'insert into measurement_profile (id, tenant_id, client_id, garment, name, unit, vals, notes, body_shape, fit, taken_on, created_at, updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      nid, auth.tenantId, body.clientId, body.garment, body.name, body.unit, JSON.stringify(body.values), body.notes, JSON.stringify(shapes), body.fit, body.takenOn ?? today(), ts, ts,
    );
    db.audit(auth.tenantId, auth.userId, 'measurement.create', 'measurement_profile', nid);
    return getProfile(db, auth.tenantId, nid);
  });
}

export function deleteProfile(db: Db, auth: AuthContext, id: string) {
  db.tx(() => {
    if (!db.get('select 1 from measurement_profile where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Measurements not found.');
    db.run('delete from measurement_version where profile_id = ? and tenant_id = ?', id, auth.tenantId);
    db.run('delete from measurement_profile where id = ? and tenant_id = ?', id, auth.tenantId);
    db.audit(auth.tenantId, auth.userId, 'measurement.delete', 'measurement_profile', id);
  });
}

// ---------------------------------------------------------------- stitching orders

const itemSchema = z.object({
  garment: z.string().trim().min(1).max(40),
  profileId: z.string().nullable().default(null),
  designId: z.string().nullable().default(null),
  qty: z.number().int().min(1).max(500).default(1),
  price: minor.default(0),
  fabric: text(120),
  fabricItemId: z.string().nullable().default(null),
  fabricQty: z.number().int().min(0).max(1e9).default(0),
  fabricPrice: minor.default(0),
  notes: text(500),
});
export const orderSchema = z.object({
  clientId: z.string().min(1, 'Choose a customer'),
  businessId: z.string().optional(),
  orderDate: isoDate.optional(),
  deliveryDate: isoDate.optional(),
  urgent: z.boolean().default(false),
  workerId: z.string().nullable().default(null),
  items: z.array(itemSchema).min(1, 'Add at least one garment').max(40),
  instructions: text(2000),
  notes: text(2000),
  /** advance taken when booking */
  advance: z.object({ amount: z.number().int().min(1).max(1e13), method: z.enum(PAYMENT_METHODS).default('cash'), reference: text(200) }).optional(),
});
export const orderUpdateSchema = orderSchema.omit({ advance: true }).extend({ reason: text(200) });
export const statusSchema = z.object({ status: z.enum(STITCH_STATUSES), note: text(300) });
export const orderPaymentSchema = z.object({ amount: z.number().int().min(1).max(1e13), method: z.enum(PAYMENT_METHODS).default('cash'), reference: text(200), date: isoDate.optional() });
export const photosSchema = z.object({ photos: z.array(z.string().min(20).max(1_500_000)).max(8) });

const itemsTotal = (items: StitchItem[]) => items.reduce((s, i) => s + i.qty * i.price + (i.fabricItemId ? Math.round((i.fabricQty * i.fabricPrice) / 1000) : 0), 0);

function mapOrder(db: Db, r: Row, withHistory = false): StitchOrder {
  const inv = r.invoice_id ? db.get('select number, total, currency, currency_precision, status from invoice where id = ?', r.invoice_id) : null;
  const paid = r.invoice_id && inv?.status !== 'cancelled' ? (db.get('select coalesce(sum(amount), 0) as s from payment_allocation where invoice_id = ?', r.invoice_id)?.s ?? 0) : 0;
  const total = inv && inv.status !== 'cancelled' ? inv.total : r.total;
  const o: StitchOrder = {
    id: r.id,
    number: r.number,
    clientId: r.client_id,
    clientName: r.client_name ?? '',
    clientPhone: r.client_whatsapp || r.client_phone || '',
    businessId: r.business_id,
    orderDate: r.order_date,
    deliveryDate: r.delivery_date,
    urgent: !!r.urgent,
    status: r.status,
    workerId: r.worker_id,
    workerName: r.worker_name ?? '',
    items: json(r.items, []),
    instructions: r.instructions,
    notes: r.notes,
    photos: json(r.photos, []),
    total,
    paid,
    balance: Math.max(0, total - paid),
    invoiceId: r.invoice_id,
    invoiceNumber: inv?.number ?? '',
    token: r.token,
    currency: inv?.currency ?? r.currency ?? 'PKR',
    currencyPrecision: inv?.currency_precision ?? r.currency_precision ?? 2,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  if (withHistory)
    o.history = db.all('select * from stitch_status where order_id = ? order by created_at', r.id).map((h) => ({ status: h.status, at: h.created_at, by: h.by_name, note: h.note }));
  return o;
}

const ORDER_SELECT = `select o.*, c.name as client_name, c.phone as client_phone, c.whatsapp as client_whatsapp, e.name as worker_name, b.currency, b.currency_precision
  from stitch_order o join client c on c.id = o.client_id left join employee e on e.id = o.worker_id left join business b on b.id = o.business_id`;

export function getStitchOrder(db: Db, tenantId: string, id: string): StitchOrder {
  const r = db.get(`${ORDER_SELECT} where o.id = ? and o.tenant_id = ?`, id, tenantId);
  if (!r) throw new HttpError(404, 'Order not found.');
  return mapOrder(db, r, true);
}

export interface OrderFilter {
  status?: string;
  q?: string;
  clientId?: string;
  workerId?: string;
  from?: string;
  to?: string;
}
export function listStitchOrders(db: Db, tenantId: string, f: OrderFilter = {}): StitchOrder[] {
  const like = `%${(f.q ?? '').trim().toLowerCase()}%`;
  const st = f.status ?? '';
  const rows = db.all(
    `${ORDER_SELECT} where o.tenant_id = ?
       and (? = '' or (? = 'open' and o.status in (${OPEN_STATUSES.map(() => '?').join(',')})) or o.status = ?)
       and (? = '%%' or lower(c.name) like ? or c.phone like ? or lower(o.number) like ?)
       and (? = '' or o.client_id = ?) and (? = '' or o.worker_id = ?)
       and (? = '' or o.delivery_date >= ?) and (? = '' or o.delivery_date <= ?)
     order by case when o.status in ('delivered','cancelled') then 1 else 0 end, o.urgent desc, o.delivery_date, o.created_at desc limit 500`,
    tenantId, st, st, ...OPEN_STATUSES, st, like, like, like, like, f.clientId ?? '', f.clientId ?? '', f.workerId ?? '', f.workerId ?? '', f.from ?? '', f.from ?? '', f.to ?? '', f.to ?? '',
  );
  return rows.map((r) => mapOrder(db, r));
}

function checkRefs(db: Db, tenantId: string, body: z.infer<typeof orderUpdateSchema>) {
  if (!db.get('select 1 from client where id = ? and tenant_id = ?', body.clientId, tenantId)) throw new HttpError(404, 'Customer not found.');
  if (body.workerId && !db.get('select 1 from employee where id = ? and tenant_id = ?', body.workerId, tenantId)) throw new HttpError(404, 'Worker not found.');
  for (const i of body.items) {
    if (i.profileId && !db.get('select 1 from measurement_profile where id = ? and tenant_id = ? and client_id = ?', i.profileId, tenantId, body.clientId))
      throw new HttpError(422, 'A garment uses measurements of a different customer.');
    if (i.designId && !db.get('select 1 from design where id = ? and tenant_id = ?', i.designId, tenantId)) throw new HttpError(404, 'Design not found.');
    if (i.fabricItemId && !db.get('select 1 from service where id = ? and tenant_id = ?', i.fabricItemId, tenantId)) throw new HttpError(404, 'Fabric item not found.');
  }
  const business = body.businessId
    ? db.get("select * from business where id = ? and tenant_id = ? and status = 'active'", body.businessId, tenantId)
    : db.get("select * from business where tenant_id = ? and status = 'active' order by created_at limit 1", tenantId);
  if (!business) throw new HttpError(422, 'Add your business details first.');
  const orderDate = body.orderDate ?? today();
  const days = tailorSettings(db, tenantId).deliveryDays;
  const deliveryDate = body.deliveryDate ?? new Date(Date.parse(`${orderDate}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);
  if (deliveryDate < orderDate) throw new HttpError(422, 'Delivery date cannot be before the order date.');
  return { business, orderDate, deliveryDate };
}

/** The invoice lines for an order: stitching per garment, and the shop's fabric (which also leaves stock). */
function invoiceLines(db: Db, tenantId: string, items: StitchItem[]) {
  const custom = tailorSettings(db, tenantId).garments;
  const lines: any[] = [];
  for (const i of items) {
    const g = garmentOf(i.garment, custom);
    const design = i.designId ? db.get('select name from design where id = ?', i.designId)?.name : '';
    lines.push({ serviceId: null, name: `${g.name} stitching`, description: [design, i.fabric, i.notes].filter(Boolean).join(' · ').slice(0, 2000), qty: i.qty * 1000, unit: 'pc', unitPrice: i.price, discountType: 'percent', discountValue: 0, taxRateBp: 0 });
    if (i.fabricItemId && i.fabricQty > 0) {
      const s = db.get('select name, unit from service where id = ?', i.fabricItemId)!;
      lines.push({ serviceId: i.fabricItemId, name: s.name, description: `Fabric for ${g.name}`, qty: i.fabricQty, unit: s.unit, unitPrice: i.fabricPrice, discountType: 'percent', discountValue: 0, taxRateBp: 0 });
    }
  }
  return lines;
}

function logStatus(db: Db, auth: AuthContext, orderId: string, status: StitchStatus, note = '') {
  db.run('insert into stitch_status (id, tenant_id, order_id, status, note, by_name, created_at) values (?,?,?,?,?,?,?)', uid(), auth.tenantId, orderId, status, note, auth.name ?? '', now());
}

export function createStitchOrder(db: Db, auth: AuthContext, body: z.infer<typeof orderSchema>, canVerify: boolean): StitchOrder {
  return db.tx(() => {
    const { business, orderDate, deliveryDate } = checkRefs(db, auth.tenantId, { ...body, reason: '' });
    const items = body.items as StitchItem[];
    const total = itemsTotal(items);
    if (body.advance && body.advance.amount > total) throw new HttpError(422, 'The advance is more than the order total.');
    const id = uid();
    const number = `ST-${String(db.nextCounter(auth.tenantId, 'stitch_order')).padStart(5, '0')}`;
    const ts = now();
    const status: StitchStatus = items.every((i) => i.profileId) ? 'measured' : 'received';
    // a normal invoice carries the money, so payments, the customer ledger and reports include it
    const inv = createInvoice(db, auth, {
      businessId: business.id, clientId: body.clientId, issueDate: orderDate, dueDate: deliveryDate, reference: number, billingAddress: '',
      lines: invoiceLines(db, auth.tenantId, items), overallDiscountType: 'percent', overallDiscountValue: 0, charges: [], notes: body.instructions, paymentTerms: '',
      installments: [], overrideCreditLimit: true, finalize: true,
      initialPayment: body.advance ? { amount: body.advance.amount, date: orderDate, method: body.advance.method, reference: body.advance.reference, notes: `Advance for ${number}` } : undefined,
    }, canVerify);
    db.run(
      `insert into stitch_order (id, tenant_id, number, client_id, business_id, order_date, delivery_date, urgent, status, worker_id, items, instructions, notes, photos, total, invoice_id, token, created_at, updated_at)
       values (?,?,?,?,?,?,?,?,?,?,?,?,?,'[]',?,?,?,?,?)`,
      id, auth.tenantId, number, body.clientId, business.id, orderDate, deliveryDate, body.urgent ? 1 : 0, status, body.workerId, JSON.stringify(items), body.instructions, body.notes, total, inv.id,
      uid().replace(/[^a-z0-9]/gi, '').slice(-16), ts, ts,
    );
    logStatus(db, auth, id, 'received');
    if (status === 'measured') logStatus(db, auth, id, 'measured');
    db.audit(auth.tenantId, auth.userId, 'stitch_order.create', 'stitch_order', id, { number, total });
    return getStitchOrder(db, auth.tenantId, id);
  });
}

export function updateStitchOrder(db: Db, auth: AuthContext, id: string, body: z.infer<typeof orderUpdateSchema>): StitchOrder {
  return db.tx(() => {
    const cur = db.get('select * from stitch_order where id = ? and tenant_id = ?', id, auth.tenantId);
    if (!cur) throw new HttpError(404, 'Order not found.');
    if (cur.status === 'cancelled' || cur.status === 'delivered') throw new HttpError(409, `A ${cur.status} order cannot be edited.`);
    if (body.clientId !== cur.client_id) throw new HttpError(422, 'The customer of an order cannot be changed. Cancel it and book a new one.');
    const { orderDate, deliveryDate } = checkRefs(db, auth.tenantId, { ...body, businessId: cur.business_id });
    const items = body.items as StitchItem[];
    const total = itemsTotal(items);
    if (cur.invoice_id && (cur.items !== JSON.stringify(items) || cur.instructions !== body.instructions || cur.delivery_date !== deliveryDate)) {
      const inv = getInvoice(db, auth.tenantId, cur.invoice_id);
      if (inv.status === 'final')
        reviseInvoice(db, auth, cur.invoice_id, {
          businessId: cur.business_id, clientId: cur.client_id, issueDate: inv.issueDate, dueDate: deliveryDate < inv.issueDate ? inv.issueDate : deliveryDate, reference: cur.number, billingAddress: '',
          lines: invoiceLines(db, auth.tenantId, items), overallDiscountType: 'percent', overallDiscountValue: 0, charges: [], notes: body.instructions, paymentTerms: '',
          installments: [], overrideCreditLimit: true, finalize: true,
        }, body.reason || 'Stitching order changed');
    }
    db.run(
      'update stitch_order set order_date=?, delivery_date=?, urgent=?, worker_id=?, items=?, instructions=?, notes=?, total=?, updated_at=? where id=? and tenant_id=?',
      orderDate, deliveryDate, body.urgent ? 1 : 0, body.workerId, JSON.stringify(items), body.instructions, body.notes, total, now(), id, auth.tenantId,
    );
    db.audit(auth.tenantId, auth.userId, 'stitch_order.update', 'stitch_order', id, { total });
    return getStitchOrder(db, auth.tenantId, id);
  });
}

export function setStitchStatus(db: Db, auth: AuthContext, id: string, body: z.infer<typeof statusSchema>): StitchOrder {
  return db.tx(() => {
    const cur = db.get('select * from stitch_order where id = ? and tenant_id = ?', id, auth.tenantId);
    if (!cur) throw new HttpError(404, 'Order not found.');
    if (cur.status === 'cancelled') throw new HttpError(409, 'This order is cancelled.');
    if (cur.status === body.status) return getStitchOrder(db, auth.tenantId, id);
    if (body.status === 'cancelled') {
      if (cur.invoice_id) {
        const inv = db.get('select status from invoice where id = ?', cur.invoice_id);
        if (inv?.status === 'final') cancelInvoice(db, auth, cur.invoice_id, body.note || `Stitching order ${cur.number} cancelled`);
      }
    }
    db.run('update stitch_order set status = ?, updated_at = ? where id = ?', body.status, now(), id);
    logStatus(db, auth, id, body.status, body.note);
    db.audit(auth.tenantId, auth.userId, 'stitch_order.status', 'stitch_order', id, { from: cur.status, to: body.status });
    return getStitchOrder(db, auth.tenantId, id);
  });
}

export function payStitchOrder(db: Db, auth: AuthContext, id: string, body: z.infer<typeof orderPaymentSchema>, canVerify: boolean): StitchOrder {
  return db.tx(() => {
    const o = getStitchOrder(db, auth.tenantId, id);
    if (o.status === 'cancelled') throw new HttpError(409, 'This order is cancelled.');
    if (!o.invoiceId) throw new HttpError(409, 'This order has no bill.');
    if (body.amount > o.balance) throw new HttpError(422, `Only ${formatMoney(o.balance, o.currency, o.currencyPrecision)} is left to pay.`);
    recordPayment(db, auth, { clientId: o.clientId, businessId: o.businessId, invoiceId: o.invoiceId, amount: body.amount, date: body.date ?? today(), method: body.method, reference: body.reference, notes: `Payment for ${o.number}`, proof: '', autoAllocate: false }, canVerify);
    return getStitchOrder(db, auth.tenantId, id);
  });
}

export function setOrderPhotos(db: Db, auth: AuthContext, id: string, body: z.infer<typeof photosSchema>): StitchOrder {
  if (!db.get('select 1 from stitch_order where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Order not found.');
  db.run('update stitch_order set photos = ?, updated_at = ? where id = ?', JSON.stringify(body.photos), now(), id);
  return getStitchOrder(db, auth.tenantId, id);
}

/** A new order with the same garments, measurements and design (a repeat order). */
export function repeatStitchOrder(db: Db, auth: AuthContext, id: string, canVerify: boolean): StitchOrder {
  const o = getStitchOrder(db, auth.tenantId, id);
  return createStitchOrder(db, auth, { clientId: o.clientId, businessId: o.businessId, urgent: false, workerId: o.workerId, items: o.items, instructions: o.instructions, notes: `Repeat of ${o.number}` }, canVerify);
}

// ---------------------------------------------------------------- dashboard, workers, calendar

export function tailorDashboard(db: Db, tenantId: string) {
  const d = today();
  const month = d.slice(0, 7);
  const rows = db.all(`${ORDER_SELECT} where o.tenant_id = ? and (o.status not in ('delivered','cancelled') or o.updated_at >= ?)`, tenantId, `${d}T00:00:00`).map((r) => mapOrder(db, r));
  const open = rows.filter((o) => OPEN_STATUSES.includes(o.status));
  const received = db.get(
    `select coalesce(sum(pa.amount), 0) as s from payment_allocation pa join payment p on p.id = pa.payment_id join stitch_order o on o.invoice_id = pa.invoice_id
     where o.tenant_id = ? and substr(p.date, 1, 7) = ?`,
    tenantId, month,
  )!.s;
  const pending = db.all(`${ORDER_SELECT} where o.tenant_id = ? and o.status <> 'cancelled'`, tenantId).map((r) => mapOrder(db, r)).reduce((s, o) => s + o.balance, 0);
  const workers = db
    .all("select e.id, e.name, e.designation from employee e where e.tenant_id = ? and e.status = 'active' order by e.name", tenantId)
    .map((e) => ({ id: e.id as string, name: e.name as string, role: e.designation as string, open: open.filter((o) => o.workerId === e.id).length }));
  return {
    today: d,
    counts: {
      newToday: db.get('select count(*) as n from stitch_order where tenant_id = ? and order_date = ?', tenantId, d)!.n as number,
      pending: open.length,
      ready: rows.filter((o) => o.status === 'ready').length,
      deliveredToday: rows.filter((o) => o.status === 'delivered' && o.updatedAt.slice(0, 10) === d).length,
      dueToday: open.filter((o) => o.deliveryDate === d).length,
      overdue: open.filter((o) => o.deliveryDate < d).length,
      urgent: rows.filter((o) => o.urgent && o.status !== 'delivered' && o.status !== 'cancelled').length,
      customers: db.get('select count(distinct client_id) as n from measurement_profile where tenant_id = ?', tenantId)!.n as number,
    },
    receivedThisMonth: received as number,
    pendingBalance: pending,
    upcoming: open.sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate)).slice(0, 12),
    workers,
  };
}

/** Orders due per day for the delivery calendar. */
export function deliveryCalendar(db: Db, tenantId: string, month: string) {
  return db
    .all(
      `select delivery_date as date, count(*) as n, sum(case when urgent = 1 then 1 else 0 end) as urgent, sum(case when status = 'ready' then 1 else 0 end) as ready
       from stitch_order where tenant_id = ? and substr(delivery_date, 1, 7) = ? and status not in ('delivered','cancelled') group by delivery_date order by delivery_date`,
      tenantId, month,
    )
    .map((r) => ({ date: r.date as string, orders: r.n as number, urgent: r.urgent as number, ready: r.ready as number }));
}

// ---------------------------------------------------------------- designs

const mapDesign = (r: Row): Design => ({
  id: r.id,
  name: r.name,
  category: r.category,
  config: { ...blankDesign(), ...json<Partial<DesignConfig>>(r.config, {}) },
  image: r.image,
  price: r.price,
  description: r.description,
  favourite: !!r.favourite,
  preset: !!r.preset,
  createdAt: r.created_at,
});

const PRESET_DESIGNS: { name: string; category: string; price: number; config: Partial<DesignConfig> & { options: DesignConfig['options'] } }[] = [
  { name: 'Classic white shalwar kameez', category: 'Shalwar Kameez', price: 150000, config: { garment: 'shalwar_kameez', color: 'White', colorHex: '#F7F7F2', options: { fabric: 'Wash & wear', collar: 'Ban collar', sleeve: 'Full sleeves', cuff: 'Plain cuff', buttons: 'Hidden placket', pocket: 'Side pockets', embroidery: 'None', trouser: 'Shalwar' } } },
  { name: 'Navy kurta pajama', category: 'Kurta', price: 180000, config: { garment: 'kurta', color: 'Navy', colorHex: '#1F2D4D', options: { fabric: 'Cotton', collar: 'Mandarin collar', sleeve: 'Full sleeves', cuff: 'Kurta cuff (open)', buttons: 'Fancy buttons', embroidery: 'Neck embroidery', trouser: 'Pajama' } } },
  { name: 'Eid black waistcoat', category: 'Waistcoat', price: 250000, config: { garment: 'waistcoat', color: 'Black', colorHex: '#1C1C1C', options: { fabric: 'Jamawar', collar: 'Ban collar', buttons: 'Fancy buttons', pocket: 'Chest pocket', lining: 'Full lining' } } },
  { name: 'Off-white wedding sherwani', category: 'Sherwani', price: 1200000, config: { garment: 'sherwani', color: 'Off-white', colorHex: '#EDE6D6', options: { fabric: 'Silk', collar: 'Sherwani collar', sleeve: 'Full sleeves', buttons: 'Fancy buttons', embroidery: 'Hand work (tilla / zari)', trouser: 'Churidar', lining: 'Full lining' } } },
  { name: 'Charcoal two-piece suit', category: 'Suit', price: 900000, config: { garment: 'suit', color: 'Charcoal', colorHex: '#3A3F45', options: { fabric: 'Wool', collar: 'Shirt collar', sleeve: 'Full sleeves', buttons: 'Visible buttons', pocket: 'Both', trouser: 'Pant style', lining: 'Full lining' } } },
  { name: 'Peach ladies suit', category: 'Shalwar Kameez', price: 200000, config: { garment: 'ladies_suit', color: 'Peach', colorHex: '#F2B79A', options: { fabric: 'Lawn', neck: 'Round', sleeve: 'Three-quarter sleeves', embroidery: 'Light embroidery', trouser: 'Tulip shalwar', decor: 'Lace' } } },
  { name: 'Maroon bridal dress', category: 'Bridal dress', price: 3500000, config: { garment: 'bridal', color: 'Maroon', colorHex: '#6E1F2E', options: { fabric: 'Velvet', neck: 'Sweetheart', sleeve: 'Full sleeves', embroidery: 'Hand work (tilla / zari)', trouser: 'Churidar', lining: 'Full lining', decor: 'Sequins' } } },
  { name: 'School uniform (white)', category: "Kids' clothing", price: 80000, config: { garment: 'uniform', color: 'White', colorHex: '#F7F7F2', options: { fabric: 'Wash & wear', collar: 'Shirt collar', sleeve: 'Half sleeves', pocket: 'Chest pocket', trouser: 'Straight trouser' } } },
];

export function listDesigns(db: Db, tenantId: string, q = '', category = ''): Design[] {
  // a starting set the first time, so the library is never empty
  if (!db.get('select 1 from design where tenant_id = ? limit 1', tenantId) && !db.get("select 1 from tenant_setting where tenant_id = ? and key = 'tailor_presets'", tenantId)) {
    db.tx(() => {
      for (const p of PRESET_DESIGNS)
        db.run(
          'insert into design (id, tenant_id, name, category, config, image, price, description, favourite, preset, created_at) values (?,?,?,?,?,?,?,?,0,1,?)',
          uid(), tenantId, p.name, p.category, JSON.stringify({ ...blankDesign(p.config.garment), ...p.config }), '', p.price, '', now(),
        );
      setSetting(db, tenantId, 'tailor_presets', { at: now() });
    });
  }
  const like = `%${q.trim().toLowerCase()}%`;
  return db
    .all("select * from design where tenant_id = ? and (? = '%%' or lower(name) like ? or lower(description) like ?) and (? = '' or category = ?) order by favourite desc, created_at desc", tenantId, like, like, like, category, category)
    .map(mapDesign);
}
export function getDesign(db: Db, tenantId: string, id: string): Design {
  const r = db.get('select * from design where id = ? and tenant_id = ?', id, tenantId);
  if (!r) throw new HttpError(404, 'Design not found.');
  return mapDesign(r);
}

const optionKeys = Object.keys(DESIGN_OPTIONS) as (keyof typeof DESIGN_OPTIONS)[];
export const designSchema = z.object({
  name: z.string().trim().min(1, 'Name the design').max(80),
  category: text(60),
  config: z.object({
    garment: z.string().trim().min(1).max(40),
    color: z.string().trim().min(1).max(40),
    colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colour must be like #1F2D4D'),
    options: z.partialRecord(z.enum(optionKeys as [string, ...string[]]), z.string().trim().max(60)).default({}),
    notes: text(500),
  }),
  image: z.string().max(1_500_000).default(''),
  price: minor.default(0),
  description: text(1000),
  favourite: z.boolean().default(false),
});
export function saveDesign(db: Db, auth: AuthContext, body: z.infer<typeof designSchema>, id?: string): Design {
  if (id) {
    if (!db.get('select 1 from design where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Design not found.');
    db.run('update design set name=?, category=?, config=?, image=?, price=?, description=?, favourite=? where id=?', body.name, body.category, JSON.stringify(body.config), body.image, body.price, body.description, body.favourite ? 1 : 0, id);
    return getDesign(db, auth.tenantId, id);
  }
  const nid = uid();
  db.run(
    'insert into design (id, tenant_id, name, category, config, image, price, description, favourite, preset, created_at) values (?,?,?,?,?,?,?,?,?,0,?)',
    nid, auth.tenantId, body.name, body.category, JSON.stringify(body.config), body.image, body.price, body.description, body.favourite ? 1 : 0, now(),
  );
  return getDesign(db, auth.tenantId, nid);
}
export function deleteDesign(db: Db, auth: AuthContext, id: string) {
  if (!db.get('select 1 from design where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Design not found.');
  db.run('delete from design where id = ? and tenant_id = ?', id, auth.tenantId);
}

// ---------------------------------------------------------------- public order tracking page

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** What the customer sees when they scan the order QR: status and dates only (no prices or measurements). */
export function trackingPage(db: Db, token: string): string | null {
  if (!/^[a-z0-9]{8,32}$/i.test(token)) return null;
  const r = db.get(`${ORDER_SELECT} where o.token = ?`, token);
  if (!r) return null;
  const shop = db.get('select trading_name, legal_name, phone from business where id = ?', r.business_id);
  const o = mapOrder(db, r, true);
  const steps = STITCH_STATUSES.filter((s) => s !== 'cancelled');
  const at = steps.indexOf(o.status as (typeof steps)[number]);
  const items = o.items.map((i) => `${i.qty} × ${esc(garmentOf(i.garment).name)}`).join(', ');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Order ${esc(o.number)}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f5f3ee;color:#1d1d1d}main{max-width:460px;margin:0 auto;padding:24px}h1{font-size:20px;margin:0 0 4px}.m{color:#666;font-size:14px}
.card{background:#fff;border-radius:14px;padding:18px;margin-top:16px;box-shadow:0 1px 3px #0001}ol{list-style:none;padding:0;margin:0}li{display:flex;gap:10px;align-items:center;padding:7px 0;color:#999}
li.done{color:#1d1d1d}li.now{color:#0f6e56;font-weight:600}.d{width:12px;height:12px;border-radius:6px;background:#ddd;flex:none}li.done .d{background:#0f6e56}li.now .d{background:#0f6e56;box-shadow:0 0 0 4px #0f6e5633}</style></head>
<body><main><div class="m">${esc(shop?.trading_name || shop?.legal_name || '')}</div><h1>Order ${esc(o.number)}</h1><div class="m">${esc(o.clientName)} · ${items}</div>
<div class="card"><b>${o.status === 'cancelled' ? 'Cancelled' : esc(STITCH_STATUS_LABELS[o.status])}</b><div class="m">Delivery date: ${esc(o.deliveryDate)}${o.urgent ? ' · urgent' : ''}</div></div>
${o.status === 'cancelled' ? '' : `<div class="card"><ol>${steps.map((s, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><span class="d"></span>${esc(STITCH_STATUS_LABELS[s])}</li>`).join('')}</ol></div>`}
${shop?.phone ? `<p class="m">Questions? Call ${esc(shop.phone)}</p>` : ''}</main></body></html>`;
}
