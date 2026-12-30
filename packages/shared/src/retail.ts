/**
 * Retail counter rules: price lists, pack units, quantity tiers, scheduled prices, discount
 * reasons, per-role limits, custom roles and the counter's event log.
 */
import { PERMISSIONS, ROLES, type Permission, type Role } from './types';

// ---------------------------------------------------------------- prices

export const PRICE_LISTS = ['retail', 'wholesale', 'member'] as const;
export type PriceList = (typeof PRICE_LISTS)[number];
export const PRICE_LIST_LABELS: Record<PriceList, string> = { retail: 'Retail', wholesale: 'Wholesale', member: 'Member' };

/** A bigger unit sold as one: a carton of 12, a dozen, a 5 kg bag. qty in thousandths of the base unit. */
export interface PackUnit {
  unit: string;
  qty: number;
  /** price of the whole pack, minor units (0 = qty × the single price) */
  price: number;
}
/** Buy at least minQty (thousandths) and each unit costs price. */
export interface PriceTier {
  minQty: number;
  price: number;
}

export interface PricedItem {
  defaultPrice: number;
  listPrices?: Partial<Record<PriceList, number>>;
  branchPrices?: Record<string, number>;
  tiers?: PriceTier[];
  salePrice?: number;
  saleFrom?: string;
  saleTo?: string;
}

/** The price of one unit for this customer's list, this quantity and this day; the lowest that applies wins. */
export function unitPriceFor(item: PricedItem, opts: { list?: PriceList | ''; qty?: number; date?: string; branch?: string } = {}): number {
  const list = opts.list && opts.list !== 'retail' ? opts.list : null;
  // a branch may sell at its own shelf price; customer lists, sales and tiers still apply on top
  const shelf = (opts.branch && item.branchPrices?.[opts.branch]) || item.defaultPrice;
  let price = list && item.listPrices?.[list] ? item.listPrices[list]! : shelf;
  const day = opts.date ?? new Date().toISOString().slice(0, 10);
  if (item.salePrice && (!item.saleFrom || item.saleFrom <= day) && (!item.saleTo || day <= item.saleTo)) price = Math.min(price, item.salePrice);
  const qty = opts.qty ?? 1000;
  const tier = (item.tiers ?? []).filter((t) => t.minQty <= qty && t.price > 0).sort((a, b) => b.minQty - a.minQty)[0];
  if (tier) price = Math.min(price, tier.price);
  return price;
}

/** Price per base unit when a pack is sold. */
export const packUnitPrice = (pack: PackUnit, single: number) => (pack.price ? Math.round((pack.price * 1000) / Math.max(pack.qty, 1)) : single);

// ---------------------------------------------------------------- counter rules

export const DISCOUNT_REASONS = ['Regular customer', 'Bulk purchase', 'Damaged item', 'Price match', 'Staff purchase', 'Manager special', 'Other'] as const;

export interface PosLimits {
  /** most discount each role may give without a manager, basis points of the bill */
  discountBp: Record<Role, number>;
  /** most a role may refund without a manager, minor units (0 = no limit) */
  refundMax: Record<Role, number>;
  /** ask for a reason on every discount the cashier gives */
  requireReason: boolean;
  /** stop sales below the cost price unless a manager approves */
  blockBelowCost: boolean;
}
export const DEFAULT_POS_LIMITS: PosLimits = {
  discountBp: { owner: 10_000, manager: 10_000, accountant: 2_000, staff: 1_000, viewer: 0 },
  refundMax: { owner: 0, manager: 0, accountant: 0, staff: 500_000, viewer: 1 },
  requireReason: false,
  blockBelowCost: false,
};
export function resolvePosLimits(raw: unknown): PosLimits {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PosLimits>;
  const pick = (src: unknown, base: Record<Role, number>) =>
    Object.fromEntries(ROLES.map((x) => [x, Number.isFinite((src as any)?.[x]) ? Math.max(0, Math.round((src as any)[x])) : base[x]])) as Record<Role, number>;
  return {
    discountBp: pick(r.discountBp, DEFAULT_POS_LIMITS.discountBp),
    refundMax: pick(r.refundMax, DEFAULT_POS_LIMITS.refundMax),
    requireReason: r.requireReason ?? DEFAULT_POS_LIMITS.requireReason,
    blockBelowCost: r.blockBelowCost ?? DEFAULT_POS_LIMITS.blockBelowCost,
  };
}

/** A role the owner makes: a name, the permissions it has, and its own counter limits. */
export interface CustomRole {
  id: string;
  name: string;
  /** shown as this built-in role where only built-in roles fit */
  baseRole: Role;
  permissions: Permission[];
  /** null = the base role's limit */
  discountLimitBp: number | null;
  refundMax: number | null;
  users?: number;
}
export const PERMISSION_LABELS: Record<Permission, string> = {
  'invoices.view': 'See invoices',
  'invoices.create': 'Create invoices and items',
  'invoices.edit_draft': 'Edit drafts',
  'invoices.finalize': 'Issue invoices',
  'invoices.approve': 'Approve invoices',
  'invoices.cancel': 'Cancel invoices',
  'invoices.revise': 'Edit issued invoices (new version)',
  'payments.record': 'Record payments',
  'payments.verify': 'Verify payments',
  'payments.refund': 'Refund customers',
  'reports.view': 'See reports',
  'finance.manage': 'Manage accounts and cash',
  'clients.manage': 'Manage customers',
  'businesses.manage': 'Business setup',
  'users.manage': 'Manage team',
  'purchases.request': 'Ask for purchases',
  'purchases.approve': 'Approve purchases',
  'purchases.manage': 'Manage purchases',
  'stock.manage': 'Manage stock',
  'payroll.manage': 'Payroll',
  'approvals.decide': 'Decide approvals',
  'expenses.claim': 'Claim expenses',
  'pos.sell': 'Sell at the counter',
  'pos.manage': 'Manage the counter (approve, close shifts)',
  'press.operate': 'Press: work on jobs, quality and delivery',
  'press.costs': 'Press: see costs and profit',
  'press.vendors': 'Press: vendor rates and vendor orders',
};
export const cleanPermissions = (list: string[]): Permission[] => PERMISSIONS.filter((p) => list.includes(p));

/** Things at the counter that are logged without moving money. */
export const POS_EVENT_KINDS = ['no_sale', 'reprint', 'void', 'approval'] as const;
export type PosEventKind = (typeof POS_EVENT_KINDS)[number];
export const POS_EVENT_LABELS: Record<PosEventKind, string> = { no_sale: 'Drawer opened (no sale)', reprint: 'Receipt reprinted', void: 'Bill voided', approval: 'Manager approved' };
export interface PosEvent {
  id: string;
  shiftId: string;
  kind: PosEventKind;
  reason: string;
  ref: string;
  amount: number;
  byName: string;
  approvedBy: string;
  at: string;
}

/** Notes and coins for counting the drawer, Pakistani rupees. */
export const PKR_DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1] as const;

// ---------------------------------------------------------------- customer display

/** What the customer-facing screen shows for one counter. Amounts in minor units, qty in thousandths. */
export interface CustomerDisplay {
  /** the cashier's user id; one display per counter login */
  counterId: string;
  cashier: string;
  shop: string;
  state: 'idle' | 'cart' | 'paid';
  lines: { name: string; qty: number; unit: string; total: number }[];
  discount: number;
  total: number;
  paid: number;
  change: number;
  currency: string;
  precision: number;
  at: string;
}
