import { z } from 'zod';
import { BACKGROUNDS, BODY_TYPES, DEFAULT_MODEL, MODEL_AGES, MODEL_GENDERS, POSES, SKIN_TONES, fashionPrompt, type AiPreview, type DesignConfig, type ModelOptions } from '../../../packages/shared/src/index';
import { now, uid, type Db, type Row } from './core';
import { HttpError, type AuthContext } from './perm';
import { getDesign, getStitchOrder, tailorSettings } from './tailor';

/**
 * AI fashion previews (server only): a design shown on a model, or on a customer's own photo
 * (only with their recorded consent). Images come from a real image model through this server;
 * the key never reaches phones. With no key set up, the request fails with a clear message:
 * nothing is ever faked.
 */

const KEY = 'ai_images';
interface ImageConfig {
  apiKey: string;
  model: string;
  updatedBy: string;
  updatedAt: string;
}
const DEFAULT_IMAGE_MODEL = 'gpt-image-1';
/** tests point this at a local stand-in for the image service */
const baseUrl = () => (process.env.FASHION_AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');

function row(db: Db): ImageConfig | null {
  const r = db.get('select value from platform_setting where key = ?', KEY);
  try {
    return r ? JSON.parse(r.value) : null;
  } catch {
    return null;
  }
}
function config(db: Db): { apiKey: string; model: string } | null {
  const r = row(db);
  if (r?.apiKey) return { apiKey: r.apiKey, model: r.model || DEFAULT_IMAGE_MODEL };
  if (process.env.OPENAI_API_KEY) return { apiKey: process.env.OPENAI_API_KEY, model: process.env.FASHION_AI_MODEL || DEFAULT_IMAGE_MODEL };
  // the main AI setup can be reused when it is OpenAI
  const main = db.get("select value from platform_setting where key = 'ai'")?.value;
  try {
    const m = main ? JSON.parse(main) : null;
    if (m?.provider === 'openai' && m.apiKey) return { apiKey: m.apiKey, model: DEFAULT_IMAGE_MODEL };
  } catch {}
  return null;
}
export const imagesAvailable = (db: Db) => !!config(db);

export const imageConfigSchema = z.object({ apiKey: z.string().trim().max(400).default(''), model: z.string().trim().max(80).default('') });
export function publicImageConfig(db: Db) {
  const r = row(db);
  const c = config(db);
  return { ready: !!c, model: c?.model ?? r?.model ?? DEFAULT_IMAGE_MODEL, hasKey: !!r?.apiKey, keyHint: r?.apiKey ? `…${r.apiKey.slice(-4)}` : '', serverKey: !r?.apiKey && !!c, updatedBy: r?.updatedBy ?? '', updatedAt: r?.updatedAt ?? '' };
}
export function saveImageConfig(db: Db, email: string, body: z.infer<typeof imageConfigSchema>) {
  const old = row(db);
  const value = { apiKey: body.apiKey || old?.apiKey || '', model: body.model || DEFAULT_IMAGE_MODEL, updatedBy: email, updatedAt: now() };
  db.run('insert into platform_setting (key, value, updated_at) values (?,?,?) on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at', KEY, JSON.stringify(value), now());
  return publicImageConfig(db);
}

export const NOT_SET_UP = 'AI fashion previews are not set up yet. The service owner needs to add an image AI key (Admin → AI → Fashion images). Your designs and orders still work without it.';

// ---------------------------------------------------------------- calling the image model

function dataUriToBlob(uri: string): Blob {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(uri);
  if (!m) throw new HttpError(422, 'Send the photo as a JPEG, PNG or WebP image.');
  return new Blob([Buffer.from(m[2], 'base64')], { type: m[1] });
}

async function generate(db: Db, prompt: string, images: string[]): Promise<string> {
  const cfg = config(db);
  if (!cfg) throw new HttpError(503, NOT_SET_UP);
  const headers = { Authorization: `Bearer ${cfg.apiKey}` };
  let res: Response;
  try {
    if (images.length) {
      const form = new FormData();
      form.append('model', cfg.model);
      form.append('prompt', prompt);
      form.append('size', '1024x1536');
      images.forEach((img, i) => form.append('image[]', dataUriToBlob(img), `ref-${i}.${img.includes('image/png') ? 'png' : 'jpg'}`));
      res = await fetch(`${baseUrl()}/images/edits`, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(180_000) });
    } else {
      res = await fetch(`${baseUrl()}/images/generations`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, prompt, size: '1024x1536', n: 1 }),
        signal: AbortSignal.timeout(180_000),
      });
    }
  } catch (e: any) {
    throw new HttpError(502, `The image service could not be reached (${e?.name === 'TimeoutError' ? 'timed out' : 'network'}). Try again.`);
  }
  const body: any = await res.json().catch(() => ({}));
  if (res.status === 401) throw new HttpError(422, 'The image AI key was refused. Check it in Admin → AI → Fashion images.');
  if (res.status === 429) throw new HttpError(429, 'The image AI is busy (rate limit). Try again in a minute.');
  if (res.status === 400 && /safety|moderation/i.test(JSON.stringify(body))) throw new HttpError(422, 'The image AI declined this picture. Try a different photo or design.');
  if (!res.ok) throw new HttpError(502, `The image service failed (${res.status}): ${String(body?.error?.message ?? '').slice(0, 200)}`);
  const b64 = body?.data?.[0]?.b64_json;
  if (b64) return `data:image/png;base64,${b64}`;
  const url = body?.data?.[0]?.url;
  if (url) {
    const img = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!img.ok) throw new HttpError(502, 'The image service returned a picture that could not be downloaded.');
    return `data:${img.headers.get('content-type') || 'image/png'};base64,${Buffer.from(await img.arrayBuffer()).toString('base64')}`;
  }
  throw new HttpError(502, 'The image service returned no picture. Try again.');
}

// ---------------------------------------------------------------- previews

const modelSchema = z.object({
  gender: z.enum(MODEL_GENDERS).default(DEFAULT_MODEL.gender),
  age: z.enum(MODEL_AGES).default(DEFAULT_MODEL.age),
  skin: z.enum(SKIN_TONES).default('Wheatish'),
  body: z.enum(BODY_TYPES).default('Regular'),
  pose: z.enum(POSES).default('Front view, standing'),
  background: z.enum(BACKGROUNDS).default('Fashion studio'),
});
const configSchema = z.object({
  garment: z.string().trim().min(1).max(40),
  color: z.string().trim().min(1).max(40),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  options: z.record(z.string(), z.string().trim().max(60)).default({}),
  notes: z.string().trim().max(500).default(''),
});
export const previewSchema = z.object({
  designId: z.string().nullable().default(null),
  config: configSchema.optional(),
  model: modelSchema.default(DEFAULT_MODEL as any),
  orderId: z.string().nullable().default(null),
  clientId: z.string().nullable().default(null),
  /** a fabric or design photo to follow */
  reference: z.string().max(1_500_000).default(''),
});
export const tryOnSchema = previewSchema.extend({ photoId: z.string().min(1, 'Choose the customer photo'), clientId: z.string().min(1) });

const mapPreview = (r: Row): AiPreview => ({
  id: r.id,
  kind: r.kind,
  designId: r.design_id,
  orderId: r.order_id,
  clientId: r.client_id,
  clientName: r.client_name ?? '',
  prompt: r.prompt,
  model: r.model ? JSON.parse(r.model) : null,
  hasImage: !!r.has_image,
  status: r.status,
  error: r.error,
  approval: r.approval,
  approvalNote: r.approval_note,
  token: r.token,
  createdAt: r.created_at,
});
const SELECT = `select p.id, p.kind, p.design_id, p.order_id, p.client_id, p.prompt, p.model, p.status, p.error, p.approval, p.approval_note, p.token, p.created_at,
  length(p.image) > 0 as has_image, c.name as client_name from ai_preview p left join client c on c.id = p.client_id`;

export function listPreviews(db: Db, tenantId: string, f: { designId?: string; orderId?: string; clientId?: string } = {}): AiPreview[] {
  return db
    .all(`${SELECT} where p.tenant_id = ? and (? = '' or p.design_id = ?) and (? = '' or p.order_id = ?) and (? = '' or p.client_id = ?) order by p.created_at desc limit 100`,
      tenantId, f.designId ?? '', f.designId ?? '', f.orderId ?? '', f.orderId ?? '', f.clientId ?? '', f.clientId ?? '')
    .map(mapPreview);
}
export function getPreview(db: Db, tenantId: string, id: string): AiPreview {
  const r = db.get(`${SELECT} where p.id = ? and p.tenant_id = ?`, id, tenantId);
  if (!r) throw new HttpError(404, 'Preview not found.');
  return mapPreview(r);
}
export function previewImage(db: Db, tenantId: string, id: string): string {
  const r = db.get('select image from ai_preview where id = ? and tenant_id = ?', id, tenantId);
  if (!r?.image) throw new HttpError(404, 'Picture not found.');
  return r.image;
}
export function deletePreview(db: Db, auth: AuthContext, id: string) {
  if (!db.get('select 1 from ai_preview where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Preview not found.');
  db.run('delete from ai_preview where id = ? and tenant_id = ?', id, auth.tenantId);
  db.audit(auth.tenantId, auth.userId, 'ai_preview.delete', 'ai_preview', id);
}

function designFor(db: Db, tenantId: string, body: z.infer<typeof previewSchema>): { config: DesignConfig; reference: string } {
  if (body.orderId) getStitchOrder(db, tenantId, body.orderId); // must belong to this account
  if (body.clientId && !db.get('select 1 from client where id = ? and tenant_id = ?', body.clientId, tenantId)) throw new HttpError(404, 'Customer not found.');
  if (body.config) return { config: body.config as DesignConfig, reference: body.reference };
  if (!body.designId) throw new HttpError(422, 'Choose a design or set the garment options first.');
  const d = getDesign(db, tenantId, body.designId);
  return { config: d.config, reference: body.reference || d.image };
}

async function make(db: Db, auth: AuthContext, kind: 'model' | 'tryon', body: z.infer<typeof previewSchema>, prompt: string, images: string[]): Promise<AiPreview> {
  const image = await generate(db, prompt, images);
  const id = uid();
  db.run(
    'insert into ai_preview (id, tenant_id, kind, design_id, order_id, client_id, prompt, model, image, status, token, created_by, created_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, auth.tenantId, kind, body.designId, body.orderId, body.clientId, prompt, JSON.stringify(body.model), image, 'ready', uid().replace(/[^a-z0-9]/gi, '').slice(-16), auth.userId, now(),
  );
  db.audit(auth.tenantId, auth.userId, `ai_preview.${kind}`, 'ai_preview', id);
  return getPreview(db, auth.tenantId, id);
}

/** The design on a generated model. */
export async function modelPreview(db: Db, auth: AuthContext, body: z.infer<typeof previewSchema>): Promise<AiPreview> {
  if (!imagesAvailable(db)) throw new HttpError(503, NOT_SET_UP);
  const { config: c, reference } = designFor(db, auth.tenantId, body);
  const custom = tailorSettings(db, auth.tenantId).garments;
  const prompt = fashionPrompt(c, body.model as ModelOptions, { custom, hasReference: !!reference });
  return make(db, auth, 'model', body, prompt, reference ? [reference] : []);
}

/** The design on the customer's own photo, only when they agreed to it. */
export async function tryOnPreview(db: Db, auth: AuthContext, body: z.infer<typeof tryOnSchema>): Promise<AiPreview> {
  if (!imagesAvailable(db)) throw new HttpError(503, NOT_SET_UP);
  const photo = db.get('select * from customer_photo where id = ? and tenant_id = ? and client_id = ?', body.photoId, auth.tenantId, body.clientId);
  if (!photo) throw new HttpError(404, 'That customer photo is not on file (it may have been deleted).');
  if (!photo.consent_at) throw new HttpError(403, 'The customer has not agreed to AI try-on with their photo.');
  const { config: c, reference } = designFor(db, auth.tenantId, body);
  const prompt = fashionPrompt(c, body.model as ModelOptions, { custom: tailorSettings(db, auth.tenantId).garments, hasReference: !!reference, tryOn: true });
  return make(db, auth, 'tryon', body, prompt, reference ? [photo.image, reference] : [photo.image]);
}

// ---------------------------------------------------------------- customer photos (with consent)

export const photoSchema = z.object({
  clientId: z.string().min(1),
  image: z.string().min(20).max(1_500_000),
  /** the customer agreed that their photo may be used for an AI try-on preview */
  consent: z.literal(true, { message: "Ask the customer and tick the consent box before saving their photo." }),
});
export function listCustomerPhotos(db: Db, tenantId: string, clientId: string) {
  return db
    .all('select id, client_id, image, consent_at, consent_by, created_at from customer_photo where tenant_id = ? and client_id = ? order by created_at desc', tenantId, clientId)
    .map((r) => ({ id: r.id as string, clientId: r.client_id as string, image: r.image as string, consentAt: r.consent_at as string, consentBy: r.consent_by as string, createdAt: r.created_at as string }));
}
export function addCustomerPhoto(db: Db, auth: AuthContext, body: z.infer<typeof photoSchema>) {
  if (!db.get('select 1 from client where id = ? and tenant_id = ?', body.clientId, auth.tenantId)) throw new HttpError(404, 'Customer not found.');
  if (db.get('select count(*) as n from customer_photo where tenant_id = ? and client_id = ?', auth.tenantId, body.clientId)!.n >= 5) throw new HttpError(409, 'Keep at most 5 photos per customer. Delete an old one first.');
  const id = uid();
  db.run('insert into customer_photo (id, tenant_id, client_id, image, consent_at, consent_by, created_at) values (?,?,?,?,?,?,?)', id, auth.tenantId, body.clientId, body.image, now(), auth.name ?? '', now());
  db.audit(auth.tenantId, auth.userId, 'customer_photo.add', 'customer_photo', id, { clientId: body.clientId, consent: true });
  return listCustomerPhotos(db, auth.tenantId, body.clientId).find((p) => p.id === id)!;
}
/** Removes the photo and every try-on made from it for that customer. */
export function deleteCustomerPhoto(db: Db, auth: AuthContext, id: string) {
  const p = db.get('select client_id from customer_photo where id = ? and tenant_id = ?', id, auth.tenantId);
  if (!p) throw new HttpError(404, 'Photo not found.');
  db.run('delete from customer_photo where id = ? and tenant_id = ?', id, auth.tenantId);
  if (!db.get('select 1 from customer_photo where tenant_id = ? and client_id = ?', auth.tenantId, p.client_id))
    db.run("delete from ai_preview where tenant_id = ? and client_id = ? and kind = 'tryon'", auth.tenantId, p.client_id);
  db.audit(auth.tenantId, auth.userId, 'customer_photo.delete', 'customer_photo', id);
}

// ---------------------------------------------------------------- customer approval link

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const okToken = (t: string) => /^[a-z0-9]{8,32}$/i.test(t);

export function lookPage(db: Db, token: string): string | null {
  if (!okToken(token)) return null;
  const r = db.get("select p.*, b.trading_name, b.legal_name from ai_preview p left join business b on b.tenant_id = p.tenant_id and b.status = 'active' where p.token = ? order by b.created_at limit 1", token);
  if (!r || !r.image) return null;
  const shop = esc(r.trading_name || r.legal_name || '');
  const decided = r.approval !== 'pending';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Design preview</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#f5f3ee;color:#1d1d1d}main{max-width:520px;margin:0 auto;padding:20px}img{width:100%;border-radius:14px;display:block;background:#ddd}
.m{color:#666;font-size:13px;margin:10px 0}button{font:inherit;padding:12px 16px;border-radius:10px;border:0;margin:6px 6px 0 0;cursor:pointer}.ok{background:#0f6e56;color:#fff}.no{background:#fff;border:1px solid #ccc}
textarea{width:100%;box-sizing:border-box;border-radius:10px;border:1px solid #ccc;padding:10px;font:inherit;margin-top:10px}</style></head>
<body><main><div class="m">${shop}</div><h2 style="margin:0 0 10px">Your design preview</h2><img src="/look/${esc(token)}/image" alt="Design preview">
<p class="m">This picture is an AI preview to show the style. The real garment follows your measurements, fabric and the tailor's work.</p>
<div id="act">${decided ? `<p><b>${r.approval === 'approved' ? 'You approved this design. Thank you.' : 'You asked for changes. The tailor will contact you.'}</b></p>` : `<textarea id="n" rows="2" placeholder="Anything to change? (optional)"></textarea>
<button class="ok" onclick="send('approved')">Approve design</button><button class="no" onclick="send('changes')">Ask for changes</button>`}</div>
<script>function send(d){fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({decision:d,note:(document.getElementById('n')||{}).value||''})}).then(r=>r.ok?document.getElementById('act').innerHTML='<p><b>'+(d==='approved'?'Thank you, the design is approved.':'Thank you, the tailor will contact you.')+'</b></p>':alert('Could not send. Try again.'))}</script>
</main></body></html>`;
}
export function lookImage(db: Db, token: string): { type: string; data: Buffer } | null {
  if (!okToken(token)) return null;
  const r = db.get('select image from ai_preview where token = ?', token);
  const m = r?.image ? /^data:(image\/[a-z]+);base64,(.+)$/s.exec(r.image) : null;
  return m ? { type: m[1], data: Buffer.from(m[2], 'base64') } : null;
}
export const decisionSchema = z.object({ decision: z.enum(['approved', 'changes']), note: z.string().trim().max(500).default('') });
export function decideLook(db: Db, token: string, body: z.infer<typeof decisionSchema>) {
  if (!okToken(token)) throw new HttpError(404, 'Not found.');
  const r = db.get('select id, tenant_id, approval, order_id from ai_preview where token = ?', token);
  if (!r) throw new HttpError(404, 'Not found.');
  if (r.approval !== 'pending') throw new HttpError(409, 'This design was already answered.');
  db.run('update ai_preview set approval = ?, approval_note = ? where id = ?', body.decision, body.note, r.id);
  // an approved look moves its order on to "design approved"
  if (body.decision === 'approved' && r.order_id) {
    const o = db.get('select status from stitch_order where id = ? and tenant_id = ?', r.order_id, r.tenant_id);
    if (o && (o.status === 'received' || o.status === 'measured')) {
      db.run("update stitch_order set status = 'design_approved', updated_at = ? where id = ?", now(), r.order_id);
      db.run("insert into stitch_status (id, tenant_id, order_id, status, note, by_name, created_at) values (?,?,?,'design_approved',?,'Customer',?)", uid(), r.tenant_id, r.order_id, body.note, now());
    }
  }
  db.audit(r.tenant_id, null, `ai_preview.${body.decision}`, 'ai_preview', r.id, { note: body.note });
  return { ok: true };
}
