import { z } from 'zod';
import type { BaseDb, Row } from './core';
import { withIdSeed } from './core';
import type { MiniApp } from './mini';
import { HttpError, type AuthContext } from './perm';

/** Tables copied to phones, in an order that respects foreign keys. */
export const SYNC_TABLES = [
  'tenant',
  'business',
  'client',
  'service',
  'supplier',
  'money_account',
  'purchase',
  'invoice',
  'installment',
  'quotation',
  'proposal',
  'invoice_version',
  'recurring_invoice',
  'payment',
  'payment_allocation',
  'transfer',
  'client_refund',
  'exchange_rate',
  'finance_entry',
  'stock_move',
  'purchase_request',
  'purchase_order',
  'goods_receipt',
  'cheque',
  'loan',
  'loan_txn',
  'budget',
  'day_close',
  'reminder',
  'credit_note',
  'employee',
  'payroll_run',
  'payslip',
  'expense_claim',
  'automation_rule',
  'alert_dismissal',
  'pos_shift',
  'pos_cash_move',
  'pos_held',
  'label_template',
  'stock_alert_config',
  'tenant_setting',
  'recon_match',
  'attendance',
  'promotion',
  'loyalty_txn',
  'gift_card',
  'table_order',
  'kot',
  'appointment',
  'stamp_move',
  'campaign',
  'feedback',
  'stock_transfer',
  'counter',
  'measurement_profile',
  'measurement_version',
  'stitch_order',
  'stitch_status',
  'design',
  'press_product',
  'press_product_price',
  'press_inquiry',
  'press_quote',
  'press_offer',
  'press_order',
  'press_job',
  'press_step',
  'press_file',
  'press_art',
  'press_plate',
  'press_vendor',
  'press_vendor_rate',
  'press_ask',
  'press_vendor_order',
  'press_qc',
  'press_cost',
  'press_challan',
  'press_approval',
  'press_log',
  'press_invoice',
] as const;
type SyncTable = (typeof SYNC_TABLES)[number];

/** Large columns left out of the snapshot; phones fetch them when online. */
const HEAVY: Partial<Record<SyncTable, string[]>> = { payment: ['proof'], finance_entry: ['attachment'], purchase: ['attachment'], expense_claim: ['receipt'], attendance: ['photo_in', 'photo_out'], stitch_order: ['photos'], design: ['image'], press_file: ['image'] };

export interface Snapshot {
  seq: number;
  tenantId: string;
  at: string;
  tables: Record<string, Row[]>;
}

export function syncSeq(db: BaseDb, tenantId: string): number {
  return db.get('select sync_seq from tenant where id = ?', tenantId)?.sync_seq ?? 0;
}

/** Record that the tenant's data changed, so phones know to pull again. */
export function bumpSeq(db: BaseDb, tenantId: string) {
  db.run('update tenant set sync_seq = sync_seq + 1 where id = ?', tenantId);
}

/** `view` trims rows for people who may not see prices or costs; null leaves the row out. */
export function snapshot(db: BaseDb, tenantId: string, view?: (table: string, r: Row) => Row | null): Snapshot {
  const tables: Record<string, Row[]> = {};
  for (const t of SYNC_TABLES) {
    const all = t === 'tenant' ? db.all('select * from tenant where id = ?', tenantId) : db.all(`select * from ${t} where tenant_id = ?`, tenantId);
    const rows = view ? all.map((r) => view(t, r)).filter((r): r is Row => !!r) : all;
    const heavy = HEAVY[t] ?? [];
    tables[t] = heavy.length ? rows.map((r) => ({ ...r, ...Object.fromEntries(heavy.map((c) => [c, ''])) })) : rows;
  }
  return { seq: syncSeq(db, tenantId), tenantId, at: new Date().toISOString(), tables };
}

/** Replace the phone's copy of the tenant's data with a snapshot from the server. */
export function applySnapshot(db: BaseDb, snap: Snapshot) {
  db.tx(() => {
    // children first; the tenant row stays (local tables point at it) and is updated in place
    for (const t of [...SYNC_TABLES].reverse()) if (t !== 'tenant') db.run(`delete from ${t}`);
    db.run('delete from tenant where id <> ?', snap.tenantId);
    for (const t of SYNC_TABLES) {
      const rows = snap.tables[t] ?? [];
      if (t === 'tenant' && rows[0]) {
        const r = rows[0];
        const known = new Set(db.all('pragma table_info(tenant)').map((c) => c.name as string));
        const cols = Object.keys(r).filter((c) => known.has(c));
        if (db.get('select 1 from tenant where id = ?', r.id)) db.run(`update tenant set ${cols.map((c) => `${c} = ?`).join(', ')} where id = ?`, ...cols.map((c) => r[c]), r.id);
        else db.run(`insert into tenant (${cols.join(', ')}) values (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => r[c]));
        continue;
      }
      if (!rows.length) continue;
      const known = new Set(db.all(`pragma table_info(${t})`).map((c) => c.name as string));
      for (const r of rows) {
        const cols = Object.keys(r).filter((c) => known.has(c));
        db.run(`insert into ${t} (${cols.join(', ')}) values (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => r[c]));
      }
    }
  });
}

export const pushSchema = z.object({
  ops: z
    .array(
      z.object({
        id: z.string().min(8).max(80),
        method: z.enum(['POST', 'PUT', 'DELETE']),
        path: z.string().min(1).max(300),
        body: z.any().optional(),
      }),
    )
    .max(200),
});

export interface OpResult {
  id: string;
  status: number;
  body: unknown;
  /** true when this op had already been applied by an earlier push */
  replayed: boolean;
}

/**
 * Apply operations queued on a phone, in order. Each op runs with ids derived from its own id
 * (so the server creates exactly the rows the phone created) and its result is stored, so a
 * repeated push — after a dropped connection, say — returns the same answer instead of
 * applying the change twice.
 */
export function applyOps(db: BaseDb, engine: MiniApp, auth: AuthContext, ops: z.infer<typeof pushSchema>['ops']): OpResult[] {
  const results: OpResult[] = [];
  for (const op of ops) {
    const done = db.get('select * from sync_op where id = ?', op.id);
    if (done) {
      if (done.tenant_id !== auth.tenantId) throw new HttpError(409, 'Operation id already used.');
      results.push({ id: op.id, status: done.status, body: JSON.parse(done.response), replayed: true });
      continue;
    }
    if (!engine.has(op.method, op.path)) {
      results.push({ id: op.id, status: 404, body: { error: 'This change cannot be synced.' }, replayed: false });
      continue;
    }
    const res = withIdSeed(op.id, () => engine.handle(op.method, op.path, op.body, auth));
    db.run(
      'insert into sync_op (id, tenant_id, method, path, status, response, created_at) values (?,?,?,?,?,?,?)',
      op.id, auth.tenantId, op.method, op.path, res.status, JSON.stringify(res.body ?? null), new Date().toISOString(),
    );
    results.push({ id: op.id, status: res.status, body: res.body, replayed: false });
  }
  if (results.some((r) => r.status < 400 && !r.replayed)) bumpSeq(db, auth.tenantId);
  return results;
}
