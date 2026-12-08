import { z } from 'zod';
import type { StockItem, StockMove, StockMoveKind, StockSummary } from '../../../packages/shared/src/index';
import { now, today, uid, type Db, type Row } from './core';
import { HttpError, type AuthContext } from './perm';
import { takeFefo } from './stockplus';

/**
 * The stock ledger. Every change to a quantity is a row in stock_move (positive in, negative
 * out), so the count on hand is always the sum of its moves and can be explained line by line.
 * Only items with track_stock = 1 get moves.
 */

export interface MoveInput {
  itemId: string;
  qty: number;
  unitCost?: number;
  date: string;
  kind: StockMoveKind;
  refType: string;
  refId: string | null;
  /** the branch (business) whose shelf this is; found from the document when left out */
  branchId?: string | null;
  refNumber?: string;
  note?: string;
  batchNo?: string;
  /** YYYY-MM-DD */
  expiry?: string;
}

export function onHand(db: Db, tenantId: string, itemId: string): number {
  return db.get('select coalesce(sum(qty), 0) as q from stock_move where tenant_id = ? and item_id = ?', tenantId, itemId)!.q;
}

export const isTracked = (db: Db, tenantId: string, itemId: string | null | undefined) =>
  !!itemId && !!db.get('select 1 from service where id = ? and tenant_id = ? and track_stock = 1', itemId, tenantId);

// documents that belong to one branch
const BRANCH_OF: Record<string, string> = { invoice: 'invoice', credit_note: 'credit_note', purchase: 'purchase', receipt: 'goods_receipt' };
function branchOf(db: Db, tenantId: string, refType: string, refId: string | null): string | null {
  const table = BRANCH_OF[refType];
  if (!table || !refId) return null;
  return db.get(`select business_id from ${table} where id = ? and tenant_id = ?`, refId, tenantId)?.business_id ?? null;
}

// ---------------------------------------------------------------- costing

/** How sold stock is costed: the latest buying price, the average of everything bought, or first in, first out. */
export const COSTING_METHODS = ['latest', 'average', 'fifo'] as const;
export type CostingMethod = (typeof COSTING_METHODS)[number];
export function costingMethod(db: Db, tenantId: string): CostingMethod {
  const raw = db.get("select value from tenant_setting where tenant_id = ? and key = 'stock_costing'", tenantId)?.value;
  try {
    const m = JSON.parse(raw ?? '""')?.method;
    return (COSTING_METHODS as readonly string[]).includes(m) ? m : 'latest';
  } catch {
    return 'latest';
  }
}

/** Every stock arrival (opening, purchases, receipts, returns, plus corrections) in the order it came in. */
function layersIn(db: Db, tenantId: string, itemId: string) {
  return db.all('select qty, unit_cost from stock_move where tenant_id = ? and item_id = ? and qty > 0 order by date, created_at', tenantId, itemId) as { qty: number; unit_cost: number }[];
}
const outSoFar = (db: Db, tenantId: string, itemId: string) => -db.get('select coalesce(sum(qty), 0) as q from stock_move where tenant_id = ? and item_id = ? and qty < 0', tenantId, itemId)!.q;

/** Average cost of everything that came in with a price (falls back to the item's cost). */
export function averageCost(db: Db, tenantId: string, itemId: string, fallback: number): number {
  const r = db.get('select coalesce(sum(qty), 0) as q, coalesce(sum(qty * unit_cost), 0) as v from stock_move where tenant_id = ? and item_id = ? and qty > 0 and unit_cost > 0', tenantId, itemId)!;
  return r.q > 0 ? Math.round(r.v / r.q) : fallback;
}

/** The FIFO layers still on the shelf: what came in, less everything that has gone out, oldest first. */
export function fifoLayers(db: Db, tenantId: string, itemId: string, fallback: number) {
  let used = outSoFar(db, tenantId, itemId);
  const left: { qty: number; cost: number }[] = [];
  for (const l of layersIn(db, tenantId, itemId)) {
    const take = Math.min(used, l.qty);
    used -= take;
    if (l.qty - take > 0) left.push({ qty: l.qty - take, cost: l.unit_cost || fallback });
  }
  return left;
}

/** Cost per unit of the next `qty` (thousandths) leaving the shelf, by the shop's costing method. */
export function costFor(db: Db, tenantId: string, item: Row, qty: number): number {
  const method = costingMethod(db, tenantId);
  if (method === 'average') return averageCost(db, tenantId, item.id, item.cost_price);
  if (method === 'latest' || qty <= 0) return item.cost_price;
  let need = qty;
  let value = 0;
  for (const l of fifoLayers(db, tenantId, item.id, item.cost_price)) {
    if (need <= 0) break;
    const n = Math.min(need, l.qty);
    value += n * l.cost;
    need -= n;
  }
  // selling more than was ever bought: the rest at the item's cost
  value += need * item.cost_price;
  return Math.round(value / qty);
}

/** What the stock on hand is worth at cost, by the costing method. */
export function stockValue(db: Db, tenantId: string, item: Row, onHandQty: number): number {
  if (onHandQty <= 0) return 0;
  const method = costingMethod(db, tenantId);
  if (method === 'fifo') return Math.round(fifoLayers(db, tenantId, item.id, item.cost_price).reduce((a, l) => a + l.qty * l.cost, 0) / 1000);
  const cost = method === 'average' ? averageCost(db, tenantId, item.id, item.cost_price) : item.cost_price;
  return Math.round((onHandQty * cost) / 1000);
}

/** Spread freight, duty and other landing costs over the lines by value; returns the extra per unit for each line. */
export function landedPerUnit(lines: { qty: number; unitPrice: number }[], landed: number): number[] {
  if (!landed) return lines.map(() => 0);
  const values = lines.map((l) => (l.qty * l.unitPrice) / 1000);
  const total = values.reduce((a, v) => a + v, 0);
  // all free lines: share by quantity instead
  const weights = total > 0 ? values : lines.map((l) => l.qty);
  const wTotal = weights.reduce((a, v) => a + v, 0) || 1;
  return lines.map((l, i) => (l.qty ? Math.round((((landed * weights[i]) / wTotal) * 1000) / l.qty) : 0));
}

export function addMove(db: Db, auth: AuthContext, m: MoveInput) {
  if (!m.qty) return;
  const branch = m.branchId !== undefined ? m.branchId : branchOf(db, auth.tenantId, m.refType, m.refId);
  db.run(
    'insert into stock_move (id, tenant_id, item_id, date, qty, unit_cost, kind, ref_type, ref_id, ref_number, note, created_by, created_at, batch_no, expiry, branch_id) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    uid(), auth.tenantId, m.itemId, m.date, m.qty, m.unitCost ?? 0, m.kind, m.refType, m.refId, m.refNumber ?? '', (m.note ?? '').slice(0, 500), auth.userId, now(), m.batchNo ?? '', m.expiry ?? '', branch,
  );
}

/** Remove every move a document made (before re-posting it, or when it is cancelled or deleted). */
export function clearMoves(db: Db, tenantId: string, refType: string, refId: string) {
  db.run('delete from stock_move where tenant_id = ? and ref_type = ? and ref_id = ?', tenantId, refType, refId);
}

/** Lines of a document that touch stock: tracked items only, quantities summed per item. */
function trackedLines(db: Db, tenantId: string, lines: { itemId?: string | null; serviceId?: string | null; qty: number; unitPrice?: number }[]) {
  const out = new Map<string, { qty: number; unitPrice: number }>();
  for (const l of lines) {
    const id = l.itemId ?? l.serviceId;
    if (!id || !isTracked(db, tenantId, id)) continue;
    const cur = out.get(id) ?? { qty: 0, unitPrice: l.unitPrice ?? 0 };
    cur.qty += l.qty;
    out.set(id, cur);
  }
  return out;
}

/** Stock leaves when an invoice is final; cancelling it puts the stock back. */
export function postInvoice(db: Db, auth: AuthContext, invoiceId: string) {
  const inv = db.get('select * from invoice where id = ? and tenant_id = ?', invoiceId, auth.tenantId);
  if (!inv) return;
  clearMoves(db, auth.tenantId, 'invoice', invoiceId);
  if (inv.status !== 'final') return;
  // dishes and bundles: their ingredients leave stock
  for (const l of JSON.parse(inv.lines) as { serviceId?: string | null; qty: number }[]) {
    if (!l.serviceId) continue;
    const r = db.get('select recipe from service where id = ? and tenant_id = ?', l.serviceId, auth.tenantId);
    let recipe: { itemId: string; qty: number }[] = [];
    try {
      recipe = JSON.parse(r?.recipe ?? '[]');
    } catch {}
    for (const ing of recipe) {
      if (!isTracked(db, auth.tenantId, ing.itemId)) continue;
      const ingQty = Math.round((ing.qty * l.qty) / 1000);
      const cost = costFor(db, auth.tenantId, db.get('select * from service where id = ?', ing.itemId)!, ingQty);
      addMove(db, auth, { itemId: ing.itemId, qty: -ingQty, unitCost: cost, date: inv.issue_date, kind: 'sale', refType: 'invoice', refId: invoiceId, refNumber: inv.number ?? '', note: 'Recipe' });
    }
  }
  for (const [itemId, l] of trackedLines(db, auth.tenantId, JSON.parse(inv.lines))) {
    const item = db.get('select * from service where id = ?', itemId)!;
    const cost = costFor(db, auth.tenantId, item, l.qty);
    // batch-tracked items leave first-expiry-first-out, and expired batches are refused
    if (item.track_batches) {
      takeFefo(db, auth, item, l.qty, { date: inv.issue_date, unitCost: cost, refType: 'invoice', refId: invoiceId, refNumber: inv.number ?? '' });
      continue;
    }
    addMove(db, auth, { itemId, qty: -l.qty, unitCost: cost, date: inv.issue_date, kind: 'sale', refType: 'invoice', refId: invoiceId, refNumber: inv.number ?? '' });
  }
}

/** Stock arrives with goods received, or with a purchase bill that was not made from a receipt. */
export function postIncoming(db: Db, auth: AuthContext, refType: 'receipt' | 'purchase', refId: string, refNumber: string, date: string, rawLines: { itemId?: string | null; qty: number; unitPrice: number; batch?: string; expiry?: string }[], landed = 0) {
  clearMoves(db, auth.tenantId, refType, refId);
  // freight, duty and the like are shared over the tracked lines and become part of their cost
  const trackedRaw = rawLines.filter((l) => isTracked(db, auth.tenantId, l.itemId));
  const extra = landedPerUnit(trackedRaw, landed);
  const lines = rawLines.map((l) => {
    const i = trackedRaw.indexOf(l);
    return i >= 0 && extra[i] ? { ...l, unitPrice: l.unitPrice + extra[i] } : l;
  });
  const touched = new Set<string>();
  // one move per batch line, so each batch keeps its own expiry
  const batched = lines.filter((l) => (l.batch || l.expiry) && isTracked(db, auth.tenantId, l.itemId));
  for (const l of batched) {
    addMove(db, auth, { itemId: l.itemId!, qty: l.qty, unitCost: l.unitPrice, date, kind: refType === 'receipt' ? 'receipt' : 'purchase', refType, refId, refNumber, batchNo: l.batch ?? '', expiry: l.expiry ?? '' });
    if (l.unitPrice > 0) db.run('update service set cost_price = ? where id = ?', l.unitPrice, l.itemId);
    touched.add(l.itemId!);
  }
  for (const [itemId, l] of trackedLines(db, auth.tenantId, lines.filter((x) => !batched.includes(x)))) {
    addMove(db, auth, { itemId, qty: l.qty, unitCost: l.unitPrice, date, kind: refType === 'receipt' ? 'receipt' : 'purchase', refType, refId, refNumber });
    // the latest buying price becomes the item's cost
    if (l.unitPrice > 0) db.run('update service set cost_price = ? where id = ?', l.unitPrice, itemId);
    touched.add(itemId);
  }
  // on average costing the item's cost is the running average, so margins and below-cost checks use it
  if (costingMethod(db, auth.tenantId) === 'average') for (const id of touched) db.run('update service set cost_price = ? where id = ?', averageCost(db, auth.tenantId, id, 0) || db.get('select cost_price from service where id = ?', id)!.cost_price, id);
}

export const adjustSchema = z.object({
  itemId: z.string().min(1),
  /** thousandths; signed for 'adjust', the counted quantity for 'count' */
  qty: z.number().int().min(-1e12).max(1e12),
  mode: z.enum(['adjust', 'count', 'opening']).default('adjust'),
  unitCost: z.number().int().min(0).max(1e13).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  note: z.string().trim().max(500).default(''),
});

/** Opening stock, a +/- correction, or a physical count (the difference is recorded). */
export function adjust(db: Db, auth: AuthContext, body: z.infer<typeof adjustSchema>): StockItem {
  return db.tx(() => {
    const item = db.get('select * from service where id = ? and tenant_id = ?', body.itemId, auth.tenantId);
    if (!item) throw new HttpError(404, 'Item not found.');
    if (!item.track_stock) db.run('update service set track_stock = 1 where id = ?', item.id);
    const current = onHand(db, auth.tenantId, item.id);
    const delta = body.mode === 'count' ? body.qty - current : body.qty;
    if (!delta) throw new HttpError(422, body.mode === 'count' ? 'The count matches the stock already recorded.' : 'Enter a quantity other than zero.');
    if (body.mode === 'opening' && body.qty <= 0) throw new HttpError(422, 'Opening stock must be above zero.');
    const note = body.note || (body.mode === 'count' ? `Stock count: ${body.qty / 1000}` : '');
    addMove(db, auth, { itemId: item.id, qty: delta, unitCost: body.unitCost ?? item.cost_price, date: body.date ?? today(), kind: body.mode === 'opening' ? 'opening' : 'adjust', refType: 'adjust', refId: null, note });
    if (body.mode === 'opening' && body.unitCost) db.run('update service set cost_price = ? where id = ?', body.unitCost, item.id);
    db.audit(auth.tenantId, auth.userId, 'stock.adjust', 'service', item.id, { delta, mode: body.mode });
    return stockItem(db, auth.tenantId, item.id);
  });
}

function mapStock(r: Row, value?: number): StockItem {
  const onHand = r.on_hand ?? 0;
  return {
    id: r.id,
    name: r.name,
    sku: r.sku ?? '',
    barcode: r.barcode ?? '',
    unit: r.unit,
    itemType: r.item_type ?? '',
    category: r.category,
    onHand,
    reorderLevel: r.reorder_level ?? 0,
    costPrice: r.cost_price ?? 0,
    salePrice: r.default_price,
    value: value ?? Math.round((Math.max(onHand, 0) * (r.cost_price ?? 0)) / 1000),
    low: onHand <= (r.reorder_level ?? 0),
  };
}

const STOCK_SELECT = `select s.*, coalesce((select sum(m.qty) from stock_move m where m.tenant_id = s.tenant_id and m.item_id = s.id), 0) as on_hand from service s`;

export function stockItem(db: Db, tenantId: string, id: string): StockItem {
  const r = db.get(`${STOCK_SELECT} where s.tenant_id = ? and s.id = ?`, tenantId, id);
  if (!r) throw new HttpError(404, 'Item not found.');
  return mapStock(r, stockValue(db, tenantId, r, r.on_hand ?? 0));
}

export function stockSummary(db: Db, tenantId: string, q = ''): StockSummary {
  const like = `%${q}%`;
  const items = db
    .all(`${STOCK_SELECT} where s.tenant_id = ? and s.track_stock = 1 and s.status = 'active' and (s.name like ? or s.sku like ? or s.barcode like ? or s.category like ?) order by s.name collate nocase`, tenantId, like, like, like, like)
    .map((r) => mapStock(r, stockValue(db, tenantId, r, r.on_hand ?? 0)));
  return {
    items,
    totalValue: items.reduce((a, i) => a + i.value, 0),
    lowCount: items.filter((i) => i.low && i.onHand > 0).length,
    outCount: items.filter((i) => i.onHand <= 0).length,
  };
}

export function moves(db: Db, tenantId: string, itemId: string, limit = 100): StockMove[] {
  return db
    .all('select * from stock_move where tenant_id = ? and item_id = ? order by date desc, created_at desc limit ?', tenantId, itemId, limit)
    .map((r) => ({ id: r.id, itemId: r.item_id, date: r.date, qty: r.qty, unitCost: r.unit_cost, kind: r.kind, refType: r.ref_type, refId: r.ref_id, refNumber: r.ref_number, note: r.note, createdAt: r.created_at }));
}

/** Find a catalogue item by its barcode or SKU (exact match). */
export function findByCode(db: Db, tenantId: string, code: string): Row | undefined {
  const c = code.trim();
  if (!c) return undefined;
  return db.get("select * from service where tenant_id = ? and (barcode = ? or sku = ?) and status = 'active' limit 1", tenantId, c, c);
}
