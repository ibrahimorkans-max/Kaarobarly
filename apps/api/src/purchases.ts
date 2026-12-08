import { z } from 'zod';
import { PAYMENT_METHODS, PURCHASE_PAY_STATUSES, type Purchase, type PurchasePayStatus, type PurchaseSummary } from '../../../packages/shared/src/index';
import { HttpError, type AuthContext } from './perm';
import { now, today, uid, type Db, type Row } from './core';
import { ownedRow } from './domain';
import { accountTypeFor, defaultAccount, ensureAccounts, ownedAccount } from './accounts';
import { clearMoves, postIncoming } from './stock';
import { assertDayOpen } from './daylock';
import { cleanCustom, customSchema, parseCustom } from './workspace';

/**
 * Purchase bills: what the business bought, from whom, and for how much.
 * Every purchase owns one Money out entry (finance_entry.purchase_id), so balances, the cashbook,
 * Finance and Profit & Loss all include it without knowing purchases exist.
 */
export const purchaseSchema = z.object({
  businessId: z.string().min(1, 'Choose a business'),
  supplier: z.string().trim().min(1, 'Enter who you bought from').max(200),
  /** a saved supplier; when left out the supplier is found or added by name */
  supplierId: z.string().nullable().optional(),
  /** set when the bill is made from a goods receipt (stock was counted there) */
  receiptId: z.string().nullable().optional(),
  billNo: z.string().trim().max(60).default(''),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  lines: z
    .array(
      z.object({
        itemId: z.string().nullable().optional(),
        name: z.string().trim().min(1, 'Every item needs a name').max(200),
        qty: z.number().int().min(1, 'Quantity must be above zero').max(1e12),
        unit: z.string().trim().max(20).default(''),
        unitPrice: z.number().int().min(0).max(1e13),
        batch: z.string().trim().max(60).default(''),
        expiry: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry must be YYYY-MM-DD'), z.literal('')]).default(''),
      }),
    )
    .min(1, 'Add at least one item')
    .max(200),
  category: z.string().trim().min(1).max(60).default('Purchases'),
  method: z.enum(PAYMENT_METHODS).default('cash'),
  accountId: z.string().nullable().optional(),
  notes: z.string().trim().max(2000).default(''),
  reference: z.string().trim().max(100).default(''),
  /** sales tax included in the bill (input tax), minor units */
  taxAmount: z.number().int().min(0).max(1e13).default(0),
  /** freight, duty, loading: shared over the stock lines as part of their cost (not added to the bill) */
  landedCost: z.number().int().min(0).max(1e13).default(0),
  installments: z
    .array(
      z.object({
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
        amount: z.number().int().min(1, 'Each installment needs an amount'),
        paid: z.boolean().default(false),
        paidDate: z.string().optional(),
      }),
    )
    .max(120)
    .default([]),
  attachment: z.string().max(1_500_000).default(''),
  clientRequestId: z.string().min(8).max(64).optional(),
  custom: customSchema,
});
export type PurchaseBody = z.infer<typeof purchaseSchema>;

const lineAmount = (qty: number, unitPrice: number) => Math.round((qty * unitPrice) / 1000);

const SELECT = `select p.*, coalesce(a.name, '') as account_name, b.currency, b.currency_precision, e.id as entry_id
  from purchase p join business b on b.id = p.business_id
  left join money_account a on a.id = p.account_id
  left join finance_entry e on e.purchase_id = p.id`;

type Plan = { dueDate: string; amount: number; paid: boolean; paidDate?: string }[];
const planOf = (r: Row): Plan => {
  try {
    return JSON.parse(r.installments || '[]');
  } catch {
    return [];
  }
};
/**
 * Where a bill stands. Nothing owed is "paid"; two or more payments still scheduled is "installments";
 * otherwise "partially paid" once something was paid, else "unpaid".
 */
export function payStatusOf(total: number, plan: Plan): PurchasePayStatus {
  const open = plan.filter((x) => !x.paid);
  if (!plan.length || !open.length) return 'paid';
  if (open.length >= 2) return 'installments';
  return plan.some((x) => x.paid) ? 'partially_paid' : 'unpaid';
}

/** What has actually left the account: everything, or only the installments marked paid. */
const paidOf = (total: number, plan: Plan) => (plan.length ? plan.filter((x) => x.paid).reduce((a, x) => a + x.amount, 0) : total);

function map(r: Row): Purchase {
  const plan = planOf(r);
  const paid = paidOf(r.total, plan);
  return {
    reference: r.reference ?? '',
    installments: plan,
    paid,
    balance: r.total - paid,
    payStatus: payStatusOf(r.total, plan),
    payments: plan.length
      ? plan.filter((x) => x.paid).map((x) => ({ date: x.paidDate || r.date, amount: x.amount })).sort((a, b) => a.date.localeCompare(b.date))
      : [{ date: r.date, amount: r.total }],
    id: r.id,
    number: r.number,
    businessId: r.business_id,
    supplier: r.supplier,
    billNo: r.bill_no,
    date: r.date,
    lines: JSON.parse(r.lines),
    total: r.total,
    taxAmount: r.tax_amount ?? 0,
    landedCost: r.landed_cost ?? 0,
    category: r.category,
    method: r.method,
    accountId: r.account_id,
    accountName: r.account_name,
    notes: r.notes,
    hasAttachment: !!r.attachment,
    financeEntryId: r.entry_id ?? null,
    supplierId: r.supplier_id ?? null,
    receiptId: r.receipt_id ?? null,
    custom: parseCustom(r.custom),
    currency: r.currency,
    currencyPrecision: r.currency_precision,
    createdAt: r.created_at,
  };
}

export interface PurchaseFilter {
  businessId?: string;
  /** paid, unpaid, partially_paid or installments */
  status?: string;
  from?: string;
  to?: string;
  q?: string;
}

function where(tenantId: string, f: PurchaseFilter): [string, any[]] {
  const parts = ['p.tenant_id = ?'];
  const args: any[] = [tenantId];
  if (f.businessId) parts.push('p.business_id = ?'), args.push(f.businessId);
  if (f.from) parts.push('p.date >= ?'), args.push(f.from);
  if (f.to) parts.push('p.date <= ?'), args.push(f.to);
  if (f.q) {
    parts.push("(p.supplier like ? or p.number like ? or p.bill_no like ? or p.lines like ? or p.reference like ?)");
    const like = `%${f.q}%`;
    args.push(like, like, like, like, like);
  }
  return [parts.join(' and '), args];
}

export function listPurchases(db: Db, tenantId: string, f: PurchaseFilter, limit: number, offset: number): Purchase[] {
  const [w, args] = where(tenantId, f);
  if (f.status && (PURCHASE_PAY_STATUSES as readonly string[]).includes(f.status)) {
    // status comes from the payment plan, so filter after reading
    return db.all(`${SELECT} where ${w} order by p.date desc, p.created_at desc`, ...args).map(map).filter((p) => p.payStatus === f.status).slice(offset, offset + limit);
  }
  return db.all(`${SELECT} where ${w} order by p.date desc, p.created_at desc limit ? offset ?`, ...args, limit, offset).map(map);
}

export function getPurchase(db: Db, tenantId: string, id: string): Purchase & { attachment: string } {
  const r = db.get(`${SELECT} where p.id = ? and p.tenant_id = ?`, id, tenantId);
  if (!r) throw new HttpError(404, 'Purchase not found.');
  return { ...map(r), attachment: r.attachment };
}

export function savePurchase(db: Db, auth: AuthContext, body: PurchaseBody, id?: string): Purchase {
  return db.tx(() => {
    const biz = ownedRow(db, 'business', auth.tenantId, body.businessId);
    if (!id && body.clientRequestId) {
      const dup = db.get('select id from purchase where tenant_id = ? and client_request_id = ?', auth.tenantId, body.clientRequestId);
      if (dup) return getPurchase(db, auth.tenantId, dup.id);
    }
    const lines = body.lines.map((l) => ({ ...l, amount: lineAmount(l.qty, l.unitPrice) }));
    const total = lines.reduce((a, l) => a + l.amount, 0);
    if (total <= 0) throw new HttpError(422, 'The bill total must be above zero.');
    const plan: Plan = body.installments.map((x) => ({ dueDate: x.dueDate, amount: x.amount, paid: x.paid, ...(x.paid ? { paidDate: x.paidDate || today() } : {}) }));
    const planned = plan.reduce((a, x) => a + x.amount, 0);
    if (plan.length && planned !== total) throw new HttpError(422, `The installments add up to ${planned / 10 ** (biz.currency_precision ?? 2)} but the bill total is ${total / 10 ** (biz.currency_precision ?? 2)}. Make them equal.`);

    ensureAccounts(db, { businessId: body.businessId });
    const account = body.accountId
      ? ownedAccount(db, auth.tenantId, body.accountId)
      : ownedAccount(db, auth.tenantId, defaultAccount(db, body.businessId, accountTypeFor(body.method)));
    if (account.business_id !== body.businessId) throw new HttpError(422, 'That account belongs to another business.');

    assertDayOpen(db, auth.tenantId, body.businessId, body.date, id ? db.get('select date from purchase where id = ?', id)?.date : null);
    const supplier = supplierFor(db, auth, body.supplierId, body.supplier);
    const custom = JSON.stringify(cleanCustom(db, auth.tenantId, 'purchase', body.custom));
    for (const l of body.lines) if (l.itemId && !db.get('select 1 from service where id = ? and tenant_id = ?', l.itemId, auth.tenantId)) throw new HttpError(422, 'One of the items no longer exists.');
    const t = now();
    let number: string;
    let receiptId = body.receiptId ?? null;
    if (id) {
      const old = db.get('select * from purchase where id = ? and tenant_id = ?', id, auth.tenantId);
      if (!old) throw new HttpError(404, 'Purchase not found.');
      number = old.number;
      receiptId = old.receipt_id ?? null;
      db.run(
        'update purchase set business_id=?, supplier=?, bill_no=?, date=?, lines=?, total=?, category=?, method=?, account_id=?, notes=?, reference=?, installments=?, attachment=?, updated_at=? where id=? and tenant_id=?',
        body.businessId, body.supplier, body.billNo, body.date, JSON.stringify(lines), total, body.category, body.method, account.id, body.notes, body.reference, JSON.stringify(plan),
        // editing without a new photo keeps the saved one
        body.attachment || old.attachment, t, id, auth.tenantId,
      );
    } else {
      id = uid();
      number = `PUR-${String(db.nextCounter(auth.tenantId, 'purchase')).padStart(4, '0')}`;
      db.run(
        'insert into purchase (id, tenant_id, business_id, number, supplier, bill_no, date, lines, total, category, method, account_id, notes, reference, installments, attachment, client_request_id, created_by, created_at, updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id, auth.tenantId, body.businessId, number, body.supplier, body.billNo, body.date, JSON.stringify(lines), total, body.category, body.method, account.id, body.notes, body.reference, JSON.stringify(plan), body.attachment,
        body.clientRequestId ?? null, auth.userId, t, t,
      );
    }

    db.run('update purchase set supplier = ?, supplier_id = ?, receipt_id = ?, custom = ?, tax_amount = ?, landed_cost = ? where id = ?', supplier.name, supplier.id, receiptId, custom, Math.min(body.taxAmount, total), body.landedCost, id);
    // a bill made from goods received does not count the stock a second time
    if (receiptId) clearMoves(db, auth.tenantId, 'purchase', id);
    else postIncoming(db, auth, 'purchase', id, number, body.date, lines, body.landedCost);
    syncEntry(db, auth, id);
    db.audit(auth.tenantId, auth.userId, 'purchase.save', 'purchase', id, { number, total, currency: biz.currency });
    return getPurchase(db, auth.tenantId, id);
  });
}

/**
 * Keep the bill's Money out entry equal to what has been paid: the whole total, or the sum of
 * installments marked paid. Nothing paid yet means no entry, so balances are untouched.
 */
function syncEntry(db: Db, auth: AuthContext, id: string) {
  const p = db.get('select * from purchase where id = ? and tenant_id = ?', id, auth.tenantId);
  if (!p) throw new HttpError(404, 'Purchase not found.');
  const plan = planOf(p);
  const paid = paidOf(p.total, plan);
  const lines = JSON.parse(p.lines) as { name: string }[];
  const planNote = plan.length ? ` · ${plan.filter((x) => x.paid).length} of ${plan.length} installments paid` : '';
  const notes = `Purchase ${p.number}${p.bill_no ? ` · bill ${p.bill_no}` : ''}${p.reference ? ` · txn ${p.reference}` : ''}${planNote} · ${lines.map((l) => l.name).join(', ')}`.slice(0, 2000);
  // the entry is dated when the money last left: the bill date, or the latest paid installment
  const date = plan.length ? plan.filter((x) => x.paid).map((x) => x.paidDate || p.date).sort().pop() || p.date : p.date;
  const entry = db.get('select id from finance_entry where purchase_id = ? and tenant_id = ?', id, auth.tenantId);
  if (paid <= 0) {
    if (entry) db.run('delete from finance_entry where id = ?', entry.id);
    return;
  }
  if (entry) {
    db.run(
      'update finance_entry set business_id=?, category=?, amount=?, date=?, method=?, party=?, notes=?, account_id=? where id=?',
      p.business_id, p.category, paid, date, p.method, p.supplier, notes, p.account_id, entry.id,
    );
  } else {
    db.run(
      "insert into finance_entry (id, tenant_id, business_id, type, category, amount, date, method, party, notes, account_id, purchase_id, created_by, created_at) values (?,?,?,'expense',?,?,?,?,?,?,?,?,?,?)",
      uid(), auth.tenantId, p.business_id, p.category, paid, date, p.method, p.supplier, notes, p.account_id, id, auth.userId, now(),
    );
  }
}

/** Mark one installment of a bill paid or unpaid; its money out follows. */
export function setInstallmentPaid(db: Db, auth: AuthContext, id: string, index: number, paid: boolean): Purchase {
  return db.tx(() => {
    const p = db.get('select * from purchase where id = ? and tenant_id = ?', id, auth.tenantId);
    if (!p) throw new HttpError(404, 'Purchase not found.');
    const plan = planOf(p);
    if (!plan[index]) throw new HttpError(404, 'Installment not found.');
    plan[index] = { dueDate: plan[index].dueDate, amount: plan[index].amount, paid, ...(paid ? { paidDate: today() } : {}) };
    db.run('update purchase set installments = ?, updated_at = ? where id = ?', JSON.stringify(plan), now(), id);
    syncEntry(db, auth, id);
    db.audit(auth.tenantId, auth.userId, paid ? 'purchase.installment_paid' : 'purchase.installment_unpaid', 'purchase', id, { number: p.number, index });
    return getPurchase(db, auth.tenantId, id);
  });
}

export function deletePurchase(db: Db, auth: AuthContext, id: string) {
  db.tx(() => {
    const p = db.get('select number, business_id, date from purchase where id = ? and tenant_id = ?', id, auth.tenantId);
    if (!p) throw new HttpError(404, 'Purchase not found.');
    assertDayOpen(db, auth.tenantId, p.business_id, p.date);
    db.run('delete from finance_entry where purchase_id = ? and tenant_id = ?', id, auth.tenantId);
    clearMoves(db, auth.tenantId, 'purchase', id);
    db.run('update goods_receipt set purchase_id = null where purchase_id = ? and tenant_id = ?', id, auth.tenantId);
    db.run('delete from purchase where id = ?', id);
    db.audit(auth.tenantId, auth.userId, 'purchase.delete', 'purchase', id, { number: p.number });
  });
}

/** Supplier for a bill: an existing one by id, or found (and added if new) by the typed name. */
export function supplierFor(db: Db, auth: AuthContext, supplierId: string | null | undefined, name: string): Row {
  if (supplierId) {
    const s = db.get('select * from supplier where id = ? and tenant_id = ?', supplierId, auth.tenantId);
    if (!s) throw new HttpError(422, 'That supplier no longer exists.');
    return s;
  }
  const found = db.get('select * from supplier where tenant_id = ? and lower(name) = lower(?)', auth.tenantId, name.trim());
  if (found) return found;
  const id = uid();
  db.run('insert into supplier (id, tenant_id, name, created_at) values (?,?,?,?)', id, auth.tenantId, name.trim(), now());
  return db.get('select * from supplier where id = ?', id)!;
}

/** Suppliers already used, most recent first, so they can be picked instead of retyped. */
export function suppliers(db: Db, tenantId: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of db.all('select supplier from purchase where tenant_id = ? order by date desc, created_at desc limit 500', tenantId)) {
    if (seen.has(r.supplier.toLowerCase())) continue;
    seen.add(r.supplier.toLowerCase());
    out.push(r.supplier);
  }
  return out.slice(0, 50);
}

export function purchaseSummary(db: Db, tenantId: string, f: PurchaseFilter): PurchaseSummary {
  const biz = f.businessId ? ownedRow(db, 'business', tenantId, f.businessId) : db.get('select * from business where tenant_id = ? order by created_at limit 1', tenantId);
  const [w, args] = where(tenantId, f);
  const rows = db.all(`select p.supplier, p.lines, p.total, p.installments from purchase p where ${w}`, ...args);
  const unpaid = rows.reduce((a, r) => a + (r.total - paidOf(r.total, planOf(r))), 0);

  const suppliersMap = new Map<string, { name: string; amount: number; count: number }>();
  const items = new Map<string, { name: string; qty: number; unit: string; amount: number }>();
  for (const r of rows) {
    const s = suppliersMap.get(r.supplier.toLowerCase()) ?? { name: r.supplier, amount: 0, count: 0 };
    s.amount += r.total;
    s.count += 1;
    suppliersMap.set(r.supplier.toLowerCase(), s);
    for (const l of JSON.parse(r.lines) as { name: string; qty: number; unit: string; amount: number }[]) {
      const key = `${l.name.toLowerCase()}|${(l.unit ?? '').toLowerCase()}`;
      const it = items.get(key) ?? { name: l.name, qty: 0, unit: l.unit ?? '', amount: 0 };
      it.qty += l.qty;
      it.amount += l.amount;
      items.set(key, it);
    }
  }

  // last six calendar months, independent of the selected range
  const t = today();
  const months: string[] = [];
  for (let i = 5; i >= 0; i--) months.push(new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1 - i, 1)).toISOString().slice(0, 7));
  const [bw, bargs] = where(tenantId, { businessId: f.businessId, from: `${months[0]}-01` });
  const monthly = months.map((month) => ({ month, amount: 0 }));
  for (const r of db.all(`select p.date, p.total from purchase p where ${bw}`, ...bargs)) {
    const slot = monthly.find((m) => m.month === r.date.slice(0, 7));
    if (slot) slot.amount += r.total;
  }

  const total = rows.reduce((a, r) => a + r.total, 0);
  return {
    unpaid,
    total,
    count: rows.length,
    average: rows.length ? Math.round(total / rows.length) : 0,
    thisMonth: monthly[5].amount,
    lastMonth: monthly[4].amount,
    monthly,
    bySupplier: [...suppliersMap.values()].sort((a, b) => b.amount - a.amount).slice(0, 6),
    byItem: [...items.values()].sort((a, b) => b.amount - a.amount).slice(0, 8),
    recent: listPurchases(db, tenantId, f, 5, 0),
    currency: biz?.currency ?? 'PKR',
    currencyPrecision: biz?.currency_precision ?? 2,
  };
}

// ---------------------------------------------------------------- unpaid purchase bills (what you owe suppliers)

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

export interface UnpaidFilter {
  businessId?: string;
  supplier?: string;
}

/**
 * Every purchase bill that still has money to pay: how much, what is overdue, what is due soon,
 * grouped by supplier and by age (days past the due date of each unpaid installment).
 */
export function unpaidPurchases(db: Db, tenantId: string, f: UnpaidFilter) {
  const t = today();
  const soon = addDays(t, 7);
  const [w, args] = where(tenantId, { businessId: f.businessId });
  const aging = { notDue: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
  const totals = { unpaid: 0, overdue: 0, dueSoon: 0, bills: 0 };
  const bySupplier = new Map<string, { supplier: string; unpaid: number; overdue: number; bills: number; oldestDue: string }>();
  const bills = [];
  for (const r of db.all(`${SELECT} where ${w} order by p.date`, ...args)) {
    const plan = planOf(r);
    const open = plan.map((x, i) => ({ ...x, index: i })).filter((x) => !x.paid);
    if (!open.length) continue;
    if (f.supplier && r.supplier.toLowerCase() !== f.supplier.toLowerCase()) continue;
    const balance = open.reduce((a, x) => a + x.amount, 0);
    let overdue = 0, dueSoon = 0;
    for (const x of open) {
      const late = daysBetween(x.dueDate, t);
      if (late <= 0) aging.notDue += x.amount;
      else if (late <= 30) aging.d1_30 += x.amount;
      else if (late <= 60) aging.d31_60 += x.amount;
      else if (late <= 90) aging.d61_90 += x.amount;
      else aging.d90plus += x.amount;
      if (x.dueDate < t) overdue += x.amount;
      else if (x.dueDate <= soon) dueSoon += x.amount;
    }
    const next = [...open].sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
    totals.unpaid += balance;
    totals.overdue += overdue;
    totals.dueSoon += dueSoon;
    totals.bills += 1;
    const key = r.supplier.toLowerCase();
    const s = bySupplier.get(key) ?? { supplier: r.supplier, unpaid: 0, overdue: 0, bills: 0, oldestDue: next.dueDate };
    s.unpaid += balance;
    s.overdue += overdue;
    s.bills += 1;
    if (next.dueDate < s.oldestDue) s.oldestDue = next.dueDate;
    bySupplier.set(key, s);
    bills.push({
      id: r.id,
      number: r.number,
      supplier: r.supplier,
      billNo: r.bill_no,
      date: r.date,
      businessId: r.business_id,
      total: r.total,
      paid: r.total - balance,
      balance,
      overdue,
      nextDue: next.dueDate,
      nextAmount: next.amount,
      daysOverdue: Math.max(0, daysBetween(next.dueDate, t)),
      status: overdue > 0 ? 'overdue' : next.dueDate <= soon ? 'due_soon' : 'upcoming',
      openInstallments: open.length,
      currency: r.currency,
      currencyPrecision: r.currency_precision,
    });
  }
  // most urgent first: overdue (oldest first), then by next due date
  bills.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  return {
    totals,
    aging,
    suppliers: [...bySupplier.values()].sort((a, b) => b.overdue - a.overdue || b.unpaid - a.unpaid),
    bills,
  };
}

export const payPurchaseSchema = z.object({
  /** minor units; leave out (or set all) to pay everything still owed */
  amount: z.number().int().positive().optional(),
  all: z.boolean().default(false),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
});

/**
 * Pay a supplier bill, in full or in part. The payment clears unpaid installments in due-date
 * order; a part payment that does not cover an installment splits it into a paid and an unpaid part.
 * The bill's Money out entry follows, from the bill's own account.
 */
export function payPurchase(db: Db, auth: AuthContext, id: string, body: z.infer<typeof payPurchaseSchema>): Purchase {
  return db.tx(() => {
    const p = db.get('select * from purchase where id = ? and tenant_id = ?', id, auth.tenantId);
    if (!p) throw new HttpError(404, 'Purchase not found.');
    const date = body.date ?? today();
    if (date > today()) throw new HttpError(422, 'The payment date cannot be in the future.');
    assertDayOpen(db, auth.tenantId, p.business_id, date);
    const plan = planOf(p);
    const owed = plan.filter((x) => !x.paid).reduce((a, x) => a + x.amount, 0);
    if (!plan.length || owed <= 0) throw new HttpError(422, 'This bill is already paid in full.');
    let left = body.all || body.amount === undefined ? owed : body.amount;
    if (left > owed) throw new HttpError(422, 'That is more than is still owed on this bill.');
    const paidAmount = left;
    const order = plan.map((x, i) => i).filter((i) => !plan[i].paid).sort((a, b) => plan[a].dueDate.localeCompare(plan[b].dueDate));
    const out: typeof plan = [...plan];
    const splits: { at: number; rest: number }[] = [];
    for (const i of order) {
      if (left <= 0) break;
      const x = plan[i];
      if (left >= x.amount) {
        out[i] = { dueDate: x.dueDate, amount: x.amount, paid: true, paidDate: date };
        left -= x.amount;
      } else {
        out[i] = { dueDate: x.dueDate, amount: left, paid: true, paidDate: date };
        splits.push({ at: i, rest: x.amount - left });
        left = 0;
      }
    }
    // put the unpaid remainder of a split installment right after its paid part
    for (const s of splits.sort((a, b) => b.at - a.at)) out.splice(s.at + 1, 0, { dueDate: plan[s.at].dueDate, amount: s.rest, paid: false });
    db.run('update purchase set installments = ?, updated_at = ? where id = ?', JSON.stringify(out), now(), id);
    syncEntry(db, auth, id);
    db.audit(auth.tenantId, auth.userId, 'purchase.pay', 'purchase', id, { number: p.number, amount: paidAmount, supplier: p.supplier, rest: owed - paidAmount });
    return getPurchase(db, auth.tenantId, id);
  });
}
