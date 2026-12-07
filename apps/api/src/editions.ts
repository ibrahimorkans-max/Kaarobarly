import { z } from 'zod';
import { BUSINESS_TYPES, PRESETS, TYPE_REQUEST_KINDS, type BusinessType, type TypeRequest } from '../../../packages/shared/src/index';
import { now, uid, type Db } from './core';
import { HttpError, type AuthContext } from './perm';
import { getWorkspace, grantType } from './workspace';

/**
 * Business editions (server only). A business type is fixed once chosen; changing it or adding a
 * second type is a request the SaaS owner approves, with a monthly add-on price per type.
 */

const PRICES_KEY = 'edition_prices';
/** monthly add-on price in whole rupees for each extra business type */
export type EditionPrices = Record<BusinessType, number>;

export function editionPrices(db: Db): EditionPrices {
  const raw = db.get('select value from platform_setting where key = ?', PRICES_KEY)?.value;
  let saved: Partial<EditionPrices> = {};
  try {
    saved = raw ? JSON.parse(raw) : {};
  } catch {}
  return Object.fromEntries(BUSINESS_TYPES.map((t) => [t, Math.max(0, Math.round(Number(saved[t]) || 0))])) as EditionPrices;
}

export const pricesSchema = z.object({ prices: z.partialRecord(z.enum(BUSINESS_TYPES), z.number().int().min(0).max(10_000_000)) });
export function saveEditionPrices(db: Db, body: z.infer<typeof pricesSchema>): EditionPrices {
  const next = { ...editionPrices(db), ...body.prices };
  db.run('insert into platform_setting (key, value, updated_at) values (?,?,?) on conflict(key) do update set value = excluded.value, updated_at = excluded.updated_at', PRICES_KEY, JSON.stringify(next), now());
  return next;
}

const map = (r: any): TypeRequest => ({
  id: r.id,
  tenantId: r.tenant_id,
  ...(r.tenant_name !== undefined ? { tenantName: r.tenant_name } : {}),
  kind: r.kind,
  businessType: r.business_type,
  fromType: r.from_type,
  note: r.note,
  phone: r.phone,
  byName: r.by_name,
  status: r.status,
  price: r.price,
  reply: r.reply,
  createdAt: r.created_at,
  decidedAt: r.decided_at ?? null,
});

/** What the account sees: its types, prices, and its requests. */
export function myEditions(db: Db, tenantId: string) {
  const ws = getWorkspace(db, tenantId);
  return {
    businessType: ws.businessType,
    types: ws.types,
    prices: editionPrices(db),
    requests: db.all('select * from type_request where tenant_id = ? order by created_at desc limit 50', tenantId).map(map),
  };
}

export const requestSchema = z.object({
  kind: z.enum(TYPE_REQUEST_KINDS),
  businessType: z.enum(BUSINESS_TYPES),
  note: z.string().trim().max(1000).default(''),
  phone: z.string().trim().max(50).default(''),
});
export function requestType(db: Db, auth: AuthContext, body: z.infer<typeof requestSchema>): TypeRequest {
  const ws = getWorkspace(db, auth.tenantId);
  if (body.businessType === 'other') throw new HttpError(400, 'Choose the kind of business you need.');
  if (body.kind === 'change' && body.businessType === ws.businessType) throw new HttpError(400, `You already use ${PRESETS[ws.businessType].name}.`);
  if (body.kind === 'add' && ws.types.includes(body.businessType)) throw new HttpError(400, `${PRESETS[body.businessType].name} is already on your account. Switch to it from the top of the menu.`);
  if (db.get("select 1 from type_request where tenant_id = ? and business_type = ? and status = 'open'", auth.tenantId, body.businessType))
    throw new HttpError(409, 'You already asked for this. Tijar will reply soon.');
  const id = uid();
  db.run(
    "insert into type_request (id, tenant_id, kind, business_type, from_type, note, phone, by_name, status, created_at) values (?,?,?,?,?,?,?,?,'open',?)",
    id, auth.tenantId, body.kind, body.businessType, ws.businessType, body.note, body.phone, auth.name, now(),
  );
  db.audit(auth.tenantId, auth.userId, 'edition.request', 'tenant', auth.tenantId, { kind: body.kind, businessType: body.businessType });
  return map(db.get('select * from type_request where id = ?', id));
}

export function cancelRequest(db: Db, auth: AuthContext, id: string) {
  const r = db.get("select * from type_request where id = ? and tenant_id = ? and status = 'open'", id, auth.tenantId);
  if (!r) throw new HttpError(404, 'Request not found.');
  db.run('delete from type_request where id = ?', id);
}

/** SaaS owner: every request, open ones first. */
export function allRequests(db: Db, status?: string): TypeRequest[] {
  return db
    .all(
      `select r.*, t.name as tenant_name from type_request r join tenant t on t.id = r.tenant_id ${status ? 'where r.status = ?' : ''}
       order by case r.status when 'open' then 0 else 1 end, r.created_at desc limit 300`,
      ...(status ? [status] : []),
    )
    .map(map);
}

export const decideSchema = z.object({ approve: z.boolean(), price: z.number().int().min(0).max(10_000_000).optional(), reply: z.string().trim().max(1000).default('') });
export function decideRequest(db: Db, id: string, body: z.infer<typeof decideSchema>): TypeRequest {
  const r = db.get('select * from type_request where id = ?', id);
  if (!r) throw new HttpError(404, 'Request not found.');
  if (r.status !== 'open') throw new HttpError(409, 'This request was already decided.');
  const price = body.approve ? (body.price ?? editionPrices(db)[r.business_type as BusinessType]) : 0;
  db.tx(() => {
    if (body.approve) grantType(db, r.tenant_id, r.kind, r.business_type);
    db.run('update type_request set status = ?, price = ?, reply = ?, decided_at = ? where id = ?', body.approve ? 'approved' : 'rejected', price, body.reply, now(), id);
  });
  return map(db.get('select r.*, t.name as tenant_name from type_request r join tenant t on t.id = r.tenant_id where r.id = ?', id));
}
