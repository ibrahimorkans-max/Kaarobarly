import { z } from 'zod';
import {
  PERMISSIONS,
  POS_EVENT_KINDS,
  ROLES,
  ROLE_PERMISSIONS,
  cleanPermissions,
  resolvePosLimits,
  type CustomRole,
  type CustomerDisplay,
  type Permission,
  type PosEvent,
  type PosLimits,
  type Role,
} from '../../../packages/shared/src/index';
import { now, pinHash, uid, type Db, type Row } from './core';
import { getSetting, setSetting } from './growth';
import { HttpError, can, type AuthContext } from './perm';

/**
 * Counter rules for retail (works offline on the phone too): limits per role, custom roles,
 * manager approval by PIN, and the log of drawer openings, reprints and voids.
 */

// ---------------------------------------------------------------- limits

export const posLimits = (db: Db, tenantId: string): PosLimits => resolvePosLimits(getSetting(db, tenantId, 'pos.limits', {}));
export const limitsSchema = z.object({
  discountBp: z.partialRecord(z.enum(ROLES), z.number().int().min(0).max(10_000)).default({}),
  refundMax: z.partialRecord(z.enum(ROLES), z.number().int().min(0).max(1e13)).default({}),
  requireReason: z.boolean().default(false),
  blockBelowCost: z.boolean().default(false),
});
export function savePosLimits(db: Db, auth: AuthContext, body: z.infer<typeof limitsSchema>): PosLimits {
  const cur = posLimits(db, auth.tenantId);
  const next = resolvePosLimits({ ...body, discountBp: { ...cur.discountBp, ...body.discountBp }, refundMax: { ...cur.refundMax, ...body.refundMax } });
  setSetting(db, auth.tenantId, 'pos.limits', next);
  db.audit(auth.tenantId, auth.userId, 'pos.limits', 'tenant', auth.tenantId, next);
  return next;
}

/** This user's own counter limits: their custom role's, else their role's. */
export function limitsFor(db: Db, auth: AuthContext): { discountBp: number; refundMax: number } {
  const l = posLimits(db, auth.tenantId);
  const custom = customRoleOf(db, auth.userId);
  return {
    discountBp: custom?.discountLimitBp ?? l.discountBp[auth.role] ?? 0,
    refundMax: custom?.refundMax ?? l.refundMax[auth.role] ?? 0,
  };
}

// ---------------------------------------------------------------- manager approval by PIN

type Approvers = Record<string, { name: string; hash: string }>;
const approvers = (db: Db, tenantId: string): Approvers => getSetting<Approvers>(db, tenantId, 'pos.approvers', {});

export const pinSchema = z.object({ pin: z.string().regex(/^\d{4,8}$/, 'Use 4 to 8 digits') });
export function setApprovalPin(db: Db, auth: AuthContext, pin: string) {
  if (!can({ auth }, 'pos.manage')) throw new HttpError(403, 'Only managers can approve at the counter.');
  const list = approvers(db, auth.tenantId);
  for (const [id, a] of Object.entries(list)) if (id !== auth.userId && a.hash === pinHash(id, pin)) throw new HttpError(409, 'Choose a different PIN.');
  setSetting(db, auth.tenantId, 'pos.approvers', { ...list, [auth.userId]: { name: auth.name, hash: pinHash(auth.userId, pin) } });
  db.audit(auth.tenantId, auth.userId, 'pos.pin_set', 'user', auth.userId);
  return { ok: true };
}
export function clearApprovalPin(db: Db, auth: AuthContext) {
  const list = approvers(db, auth.tenantId);
  delete list[auth.userId];
  setSetting(db, auth.tenantId, 'pos.approvers', list);
  return { ok: true };
}
export const hasApprovalPin = (db: Db, auth: AuthContext) => !!approvers(db, auth.tenantId)[auth.userId];

/** The manager whose PIN this is, or a refusal. */
export function approve(db: Db, tenantId: string, pin: string | undefined, what: string): { userId: string; name: string } {
  if (!pin) throw new HttpError(403, `${what} needs a manager. Ask them to enter their PIN.`, { needsApproval: true });
  const hit = Object.entries(approvers(db, tenantId)).find(([id, a]) => a.hash === pinHash(id, pin));
  if (!hit) throw new HttpError(403, 'Wrong manager PIN.', { needsApproval: true });
  return { userId: hit[0], name: hit[1].name };
}

// ---------------------------------------------------------------- custom roles

const mapRole = (r: Row): CustomRole => ({
  id: r.id,
  name: r.name,
  baseRole: r.base_role,
  permissions: cleanPermissions(JSON.parse(r.permissions || '[]')),
  discountLimitBp: r.discount_limit_bp ?? null,
  refundMax: r.refund_max ?? null,
  ...(r.users !== undefined ? { users: r.users } : {}),
});
export function listRoles(db: Db, tenantId: string): CustomRole[] {
  return db.all('select r.*, (select count(*) from app_user u where u.custom_role_id = r.id) as users from custom_role r where r.tenant_id = ? order by r.name collate nocase', tenantId).map(mapRole);
}
export function customRoleOf(db: Db, userId: string): CustomRole | null {
  const r = db.get('select r.* from custom_role r join app_user u on u.custom_role_id = r.id where u.id = ?', userId);
  return r ? mapRole(r) : null;
}
/** What a user may do: their custom role's permissions, else their built-in role's. */
export function permsForUser(db: Db, u: { id: string; role: Role }): Permission[] {
  return customRoleOf(db, u.id)?.permissions ?? [...(ROLE_PERMISSIONS[u.role] ?? [])];
}

export const roleSchema = z.object({
  name: z.string().trim().min(2, 'Name the role').max(40),
  baseRole: z.enum(['manager', 'accountant', 'staff', 'viewer']),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
  discountLimitBp: z.number().int().min(0).max(10_000).nullable().default(null),
  refundMax: z.number().int().min(0).max(1e13).nullable().default(null),
});
export function saveRole(db: Db, auth: AuthContext, body: z.infer<typeof roleSchema>, id?: string): CustomRole {
  // a custom role can never manage the team or the business setup: those stay with the owner
  const perms = cleanPermissions(body.permissions).filter((p) => p !== 'users.manage' && p !== 'businesses.manage');
  if (db.get('select 1 from custom_role where tenant_id = ? and name = ? collate nocase and id <> ?', auth.tenantId, body.name, id ?? '')) throw new HttpError(409, 'A role with this name exists.');
  if (id) {
    if (!db.get('select 1 from custom_role where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Role not found.');
    db.run('update custom_role set name = ?, base_role = ?, permissions = ?, discount_limit_bp = ?, refund_max = ? where id = ?', body.name, body.baseRole, JSON.stringify(perms), body.discountLimitBp, body.refundMax, id);
    db.run('update app_user set role = ? where custom_role_id = ?', body.baseRole, id);
  } else {
    id = uid();
    db.run('insert into custom_role (id, tenant_id, name, base_role, permissions, discount_limit_bp, refund_max, created_at) values (?,?,?,?,?,?,?,?)', id, auth.tenantId, body.name, body.baseRole, JSON.stringify(perms), body.discountLimitBp, body.refundMax, now());
  }
  db.audit(auth.tenantId, auth.userId, 'role.save', 'custom_role', id, { name: body.name, permissions: perms });
  return listRoles(db, auth.tenantId).find((r) => r.id === id)!;
}
export function deleteRole(db: Db, auth: AuthContext, id: string) {
  if (!db.get('select 1 from custom_role where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Role not found.');
  db.run('update app_user set custom_role_id = null where custom_role_id = ?', id);
  db.run('delete from custom_role where id = ?', id);
  db.audit(auth.tenantId, auth.userId, 'role.delete', 'custom_role', id);
}
/** Give a team member a custom role (null = back to their built-in role). */
export function assignRole(db: Db, auth: AuthContext, userId: string, roleId: string | null) {
  const u = db.get('select id, role from app_user where id = ? and tenant_id = ?', userId, auth.tenantId);
  if (!u) throw new HttpError(404, 'Team member not found.');
  if (u.role === 'owner') throw new HttpError(422, 'The owner always has every permission.');
  if (roleId) {
    const r = db.get('select base_role from custom_role where id = ? and tenant_id = ?', roleId, auth.tenantId);
    if (!r) throw new HttpError(404, 'Role not found.');
    db.run('update app_user set custom_role_id = ?, role = ? where id = ?', roleId, r.base_role, userId);
  } else db.run('update app_user set custom_role_id = null where id = ?', userId);
  db.audit(auth.tenantId, auth.userId, 'role.assign', 'user', userId, { roleId });
}

// ---------------------------------------------------------------- counter events

const mapEvent = (r: Row): PosEvent => ({ id: r.id, shiftId: r.shift_id, kind: r.kind, reason: r.reason, ref: r.ref, amount: r.amount, byName: r.by_name, approvedBy: r.approved_by, at: r.at });
export const eventSchema = z.object({
  kind: z.enum(POS_EVENT_KINDS),
  reason: z.string().trim().max(200).default(''),
  ref: z.string().trim().max(60).default(''),
  amount: z.number().int().min(0).max(1e13).default(0),
  approvalPin: z.string().max(8).optional(),
});
export function logEvent(db: Db, auth: AuthContext, shiftId: string, body: z.infer<typeof eventSchema>, approvedBy = ''): PosEvent {
  const s = db.get('select id from pos_shift where id = ? and tenant_id = ?', shiftId, auth.tenantId);
  if (!s) throw new HttpError(404, 'Shift not found.');
  if (body.kind === 'no_sale' && body.reason.length < 2) throw new HttpError(422, 'Say why the drawer was opened.');
  if (body.kind === 'void' && !can({ auth }, 'pos.manage')) approvedBy = approve(db, auth.tenantId, body.approvalPin, 'Voiding a bill').name;
  const id = uid();
  db.run('insert into pos_event (id, tenant_id, shift_id, kind, reason, ref, amount, by_name, approved_by, at) values (?,?,?,?,?,?,?,?,?,?)', id, auth.tenantId, shiftId, body.kind, body.reason, body.ref, body.amount, auth.name, approvedBy, now());
  db.audit(auth.tenantId, auth.userId, `pos.${body.kind}`, 'pos_shift', shiftId, { reason: body.reason, ref: body.ref, approvedBy });
  return mapEvent(db.get('select * from pos_event where id = ?', id)!);
}
export const listEvents = (db: Db, tenantId: string, shiftId: string): PosEvent[] => db.all('select * from pos_event where tenant_id = ? and shift_id = ? order by at', tenantId, shiftId).map(mapEvent);
/** How many times this receipt was printed before (0 = first print). */
export const reprints = (db: Db, tenantId: string, ref: string) => db.get("select count(*) as n from pos_event where tenant_id = ? and kind = 'reprint' and ref = ?", tenantId, ref)!.n as number;

// ---------------------------------------------------------------- customer display

export const displaySchema = z.object({
  shop: z.string().max(120).default(''),
  state: z.enum(['idle', 'cart', 'paid']),
  lines: z.array(z.object({ name: z.string().max(200), qty: z.number().int().min(-1e12).max(1e12), unit: z.string().max(30).default(''), total: z.number().int().min(-1e13).max(1e13) })).max(100).default([]),
  discount: z.number().int().min(0).max(1e13).default(0),
  total: z.number().int().min(-1e13).max(1e13).default(0),
  paid: z.number().int().min(0).max(1e13).default(0),
  change: z.number().int().min(0).max(1e13).default(0),
  currency: z.string().max(10).default(''),
  precision: z.number().int().min(0).max(4).default(2),
});

/** The counter sends what is in the cart; a screen facing the customer (this or another device) shows it. */
export function setDisplay(db: Db, auth: AuthContext, body: z.infer<typeof displaySchema>): CustomerDisplay {
  const d: CustomerDisplay = { ...body, counterId: auth.userId, cashier: auth.name, at: now() };
  setSetting(db, auth.tenantId, `display:${auth.userId}`, d);
  return d;
}

/** Every counter that updated its display in the last 12 hours, latest first. */
export function listDisplays(db: Db, tenantId: string): CustomerDisplay[] {
  const since = new Date(Date.now() - 12 * 3_600_000).toISOString();
  return db
    .all("select value from tenant_setting where tenant_id = ? and key like 'display:%'", tenantId)
    .map((r) => {
      try {
        return JSON.parse(r.value) as CustomerDisplay;
      } catch {
        return null;
      }
    })
    .filter((d): d is CustomerDisplay => !!d && d.at >= since)
    .sort((a, b) => b.at.localeCompare(a.at));
}
