import { z } from 'zod';
import {
  BUSINESS_TYPES,
  TYPE_CODES,
  FIELD_ENTITIES,
  FIELD_TYPES,
  MODULES,
  TERM_KEYS,
  checkCustomValues,
  editionOf,
  typeLocked,
  resolveWorkspace,
  workspaceFromPreset,
  type CustomValues,
  type FieldEntity,
  type ModuleKey,
  type Workspace,
} from '../../../packages/shared/src/index';
import { now, type Db } from './core';
import { HttpError, type AuthContext } from './perm';

const fieldSchema = z
  .object({
    id: z.string().trim().regex(/^[a-z0-9_]{1,40}$/, 'Field ids use lowercase letters, numbers and _'),
    entity: z.enum(FIELD_ENTITIES),
    label: z.string().trim().min(1, 'Every field needs a name').max(60),
    type: z.enum(FIELD_TYPES),
    options: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
    required: z.boolean().default(false),
    showOnPdf: z.boolean().default(false),
  })
  .refine((f) => f.type !== 'select' || f.options.length > 0, { message: 'A choice list needs at least one choice' });

export const workspaceSchema = z.object({
  businessType: z.enum(BUSINESS_TYPES),
  modules: z.object(Object.fromEntries(MODULES.map((m) => [m, z.boolean()])) as Record<ModuleKey, z.ZodBoolean>).partial(),
  terms: z.object(Object.fromEntries(TERM_KEYS.map((k) => [k, z.string().trim().max(40)])) as Record<string, z.ZodString>).partial().default({}),
  customFields: z
    .array(fieldSchema)
    .max(60)
    .default([])
    .refine((fs) => new Set(fs.map((f) => `${f.entity}:${f.id}`)).size === fs.length, { message: 'Two fields have the same id' }),
  itemTypes: z.array(z.string().trim().min(1).max(40)).min(1, 'Keep at least one item type').max(20),
});

/** Values sent with a record: plain strings, numbers and yes/no only. */
export const customValuesSchema = z.record(z.string().max(40), z.union([z.string().max(1000), z.number(), z.boolean()]));
export const customSchema = customValuesSchema.default({});

export function getWorkspace(db: Db, tenantId: string): Workspace {
  const raw = db.get('select settings from tenant where id = ?', tenantId)?.settings;
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {}
  return resolveWorkspace(parsed);
}

const LOCKED = 'Your business type is set. To change it or add another, send a request from Business setup.';

/** May this account move to a type: the first real choice, or a type the SaaS owner unlocked. */
function mayUse(cur: Workspace, type: Workspace['businessType']) {
  return !typeLocked(cur) || cur.types.includes(type);
}

/** Keep the old type's settings and the unlocked list when the type in use changes. */
function carry(cur: Workspace, next: Workspace): Workspace {
  const types = typeLocked(cur) ? cur.types : [next.businessType];
  const editions = { ...cur.editions };
  if (typeLocked(cur) && cur.businessType !== next.businessType) editions[cur.businessType] = editionOf(cur);
  delete editions[next.businessType];
  return { ...next, types: [...new Set([next.businessType, ...types])], editions };
}

function store(db: Db, tenantId: string, ws: Workspace) {
  db.run('update tenant set settings = ? where id = ?', JSON.stringify(ws), tenantId);
}

export function saveWorkspace(db: Db, auth: AuthContext, body: z.infer<typeof workspaceSchema>): Workspace {
  const cur = getWorkspace(db, auth.tenantId);
  if (cur.businessType !== body.businessType && !mayUse(cur, body.businessType)) throw new HttpError(403, LOCKED);
  const ws = carry(cur, resolveWorkspace({ ...body, configured: true }));
  store(db, auth.tenantId, ws);
  db.audit(auth.tenantId, auth.userId, 'workspace.update', 'tenant', auth.tenantId, { businessType: ws.businessType });
  return ws;
}

/** Set up from a business-type preset (replaces modules, wording, fields and item types). */
export function applyPreset(db: Db, auth: AuthContext, type: Workspace['businessType']): Workspace {
  const cur = getWorkspace(db, auth.tenantId);
  if (!mayUse(cur, type)) throw new HttpError(403, LOCKED);
  const ws = carry(cur, workspaceFromPreset(type));
  store(db, auth.tenantId, ws);
  db.audit(auth.tenantId, auth.userId, 'workspace.preset', 'tenant', auth.tenantId, { businessType: type });
  return ws;
}

/** Switch to another unlocked type: its own modules, wording and fields come back as they were left. */
export function switchType(db: Db, auth: AuthContext, type: Workspace['businessType']): Workspace {
  const cur = getWorkspace(db, auth.tenantId);
  if (!cur.types.includes(type)) throw new HttpError(403, 'This business type is not on your account yet. Send a request to add it.');
  if (cur.businessType === type) return cur;
  const saved = cur.editions[type];
  const next = saved ? resolveWorkspace({ ...cur, ...saved, businessType: type }) : workspaceFromPreset(type);
  const ws = carry(cur, { ...next, configured: true });
  store(db, auth.tenantId, ws);
  db.audit(auth.tenantId, auth.userId, 'workspace.switch', 'tenant', auth.tenantId, { from: cur.businessType, to: type });
  return ws;
}

/**
 * The SaaS owner approved a request: "add" unlocks one more type; "change" replaces the type in
 * use (keeping custom fields and item types already in use, as the setup wizard does).
 */
// ---------------------------------------------------------------- keeping business types apart

const PRIMARY_KEY = 'type_primary';
function setPrimary(db: Db, tenantId: string, type: Workspace['businessType']) {
  db.run('insert into tenant_setting (tenant_id, key, value, updated_at) values (?,?,?,?) on conflict (tenant_id, key) do update set value = excluded.value, updated_at = excluded.updated_at', tenantId, PRIMARY_KEY, JSON.stringify(type), now());
}
/** The type the account started with: its numbering never changes. */
export function primaryType(db: Db, tenantId: string): Workspace['businessType'] {
  const r = db.get('select value from tenant_setting where tenant_id = ? and key = ?', tenantId, PRIMARY_KEY);
  if (r) return JSON.parse(r.value);
  const t = getWorkspace(db, tenantId).businessType;
  setPrimary(db, tenantId, t);
  return t;
}
/** The type in use now, and whether the account has more than one (then customers and numbering are kept apart). */
export function typeScope(db: Db, tenantId: string): { type: Workspace['businessType']; multi: boolean; primary: Workspace['businessType']; code: string } {
  const ws = getWorkspace(db, tenantId);
  const multi = ws.types.length > 1;
  const primary = multi ? primaryType(db, tenantId) : ws.businessType;
  return { type: ws.businessType, multi, primary, code: multi && ws.businessType !== primary ? TYPE_CODES[ws.businessType] : '' };
}

export function grantType(db: Db, tenantId: string, kind: 'change' | 'add', type: Workspace['businessType']): Workspace {
  const cur = getWorkspace(db, tenantId);
  let ws: Workspace;
  if (kind === 'add') {
    // the customers so far belong to the type the business started with; the walk-in customer stays shared
    const first = db.get('select value from tenant_setting where tenant_id = ? and key = ?', tenantId, PRIMARY_KEY) ? primaryType(db, tenantId) : cur.businessType;
    setPrimary(db, tenantId, first);
    db.run("update client set business_type = ? where tenant_id = ? and business_type = '' and category <> 'Walk-in'", first, tenantId);
    ws = { ...cur, configured: true, types: [...new Set([...cur.types, type])] };
  } else {
    // a changed (not added) type takes over the numbering
    if (cur.types.length <= 1) setPrimary(db, tenantId, type);
    else {
      // the replaced type's customers and its place as the first type move to the new one
      if (primaryType(db, tenantId) === cur.businessType) setPrimary(db, tenantId, type);
      db.run('update client set business_type = ? where tenant_id = ? and business_type = ?', type, tenantId, cur.businessType);
    }
    const preset = workspaceFromPreset(type);
    const ids = new Set(cur.customFields.map((f) => `${f.entity}:${f.label.toLowerCase()}`));
    preset.customFields = [...cur.customFields, ...preset.customFields.filter((f) => !ids.has(`${f.entity}:${f.label.toLowerCase()}`))];
    preset.itemTypes = [...new Set([...cur.itemTypes, ...preset.itemTypes])];
    const editions = { ...cur.editions };
    delete editions[cur.businessType];
    delete editions[type];
    ws = { ...preset, types: [...new Set([type, ...cur.types.filter((x) => x !== cur.businessType)])], editions };
  }
  store(db, tenantId, ws);
  return ws;
}

export function moduleOn(db: Db, tenantId: string, m: ModuleKey): boolean {
  return getWorkspace(db, tenantId).modules[m];
}

/**
 * Check a record's custom values against the workspace's field definitions and keep only known
 * fields. Values for fields that were deleted later are dropped on the next save.
 */
export function cleanCustom(db: Db, tenantId: string, entity: FieldEntity, values: CustomValues | undefined, enforceRequired = true): CustomValues {
  const fields = getWorkspace(db, tenantId).customFields.filter((f) => f.entity === entity);
  const problems = checkCustomValues(enforceRequired ? fields : fields.map((f) => ({ ...f, required: false })), entity, values);
  if (problems.length) throw new HttpError(422, problems[0]);
  const out: CustomValues = {};
  for (const f of fields) {
    const v = values?.[f.id];
    if (v !== undefined && v !== '') out[f.id] = v;
  }
  return out;
}

export const parseCustom = (raw: string | null | undefined): CustomValues => {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};
