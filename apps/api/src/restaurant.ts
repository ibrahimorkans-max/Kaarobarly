import { z } from 'zod';
import { formatMoney, type Kot, type OrderLine, type RestaurantSettings, type TableOrder } from '../../../packages/shared/src/index';
import { now, today, uid, type Db } from './core';
import { getKot, getOrder, getRestaurant, getShop, getTables, openOrder, setSetting } from './growth';
import { HttpError, can, type AuthContext } from './perm';
import { approve } from './retail';

// Restaurant floor work that sits on top of orders and kitchen tickets (portable: also runs on the phone).

// ---------------------------------------------------------------- settings and riders

export const restaurantSchema = z.object({
  riders: z.array(z.object({ name: z.string().trim().min(1).max(60), phone: z.string().trim().max(30).default('') })).max(50).default([]),
  deliveryFee: z.number().int().min(0).max(1e12).default(0),
  qrOrdering: z.boolean().default(false),
});
export function saveRestaurant(db: Db, auth: AuthContext, body: z.infer<typeof restaurantSchema>): RestaurantSettings {
  const cur = getRestaurant(db, auth.tenantId);
  // the table QR pages share the online shop's link token
  let token = cur.token || getShop(db, auth.tenantId).token;
  if (!token && body.qrOrdering) {
    token = uid().replace(/[^a-z0-9]/gi, '').slice(-14);
    db.run('insert or replace into shop_link (token, tenant_id) values (?, ?)', token, auth.tenantId);
  }
  setSetting(db, auth.tenantId, 'restaurant', { ...body, token });
  return getRestaurant(db, auth.tenantId);
}

/** Deliveries per rider for a day: how many, and the cash each should bring back. */
export function riderReport(db: Db, tenantId: string, date: string) {
  const rows = db.all(
    "select rider, status, lines from table_order where tenant_id = ? and kind = 'delivery' and status in ('open', 'closed') and created_at >= ? and created_at < ?",
    tenantId, `${date}T00:00:00`, `${date}T23:59:59.999`,
  );
  const by = new Map<string, { rider: string; orders: number; delivered: number; total: number }>();
  for (const r of rows) {
    const key = r.rider || '';
    const lines = JSON.parse(r.lines || '[]') as OrderLine[];
    const t = lines.reduce((s, l) => s + Math.round((l.qty * l.unitPrice) / 1000), 0);
    const x = by.get(key) ?? { rider: key, orders: 0, delivered: 0, total: 0 };
    x.orders++;
    if (r.status === 'closed') x.delivered++;
    x.total += t;
    by.set(key, x);
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}

// ---------------------------------------------------------------- floor: merge tables, bill asked

/** Put another table's order onto this one (guests sit together); the other table is free again. */
export function mergeOrders(db: Db, auth: AuthContext, targetId: string, sourceId: string): TableOrder {
  if (targetId === sourceId) throw new HttpError(422, 'Choose another table.');
  return db.tx(() => {
    const t = getOrder(db, auth.tenantId, targetId);
    const s = getOrder(db, auth.tenantId, sourceId);
    if (t.status !== 'open' || s.status !== 'open') throw new HttpError(409, 'Both orders must be open.');
    db.run('update table_order set lines = ?, guests = ?, updated_at = ? where id = ?', JSON.stringify([...t.lines, ...s.lines]), t.guests + s.guests, now(), targetId);
    db.run("update table_order set status = 'merged', merged_into = ?, updated_at = ? where id = ?", targetId, now(), sourceId);
    // the kitchen's tickets follow the food
    db.run('update kot set order_id = ? where order_id = ?', targetId, sourceId);
    db.audit(auth.tenantId, auth.userId, 'order.merge', 'table_order', targetId, { from: s.number, table: s.table });
    return getOrder(db, auth.tenantId, targetId);
  });
}

// ---------------------------------------------------------------- cancel a dish (cancel ticket to the kitchen)

export const voidSchema = z.object({
  index: z.number().int().min(0).max(1000),
  /** thousandths, like line quantities */
  qty: z.number().int().min(1).max(1e9),
  reason: z.string().trim().min(2, 'Give a reason').max(200),
  approvalPin: z.string().max(8).optional(),
});
/**
 * Take a dish off an order. What the kitchen has not got yet just goes; what it already has
 * needs a manager (or their PIN) and sends a CANCEL ticket so the cooks stop.
 */
export function voidLine(db: Db, auth: AuthContext, id: string, body: z.infer<typeof voidSchema>): { order: TableOrder; kot: Kot | null } {
  return db.tx(() => {
    const o = getOrder(db, auth.tenantId, id);
    if (o.status !== 'open') throw new HttpError(409, 'This order is closed.');
    const l = o.lines[body.index];
    if (!l) throw new HttpError(404, 'That item is not on the order.');
    const qty = Math.min(body.qty, l.qty);
    const fromKitchen = Math.max(0, qty - (l.qty - l.sent));
    let approvedBy = '';
    if (fromKitchen > 0 && !can({ auth }, 'pos.manage')) approvedBy = approve(db, auth.tenantId, body.approvalPin, 'Cancelling a dish the kitchen already has').name;
    const left = l.qty - qty;
    const lines = left > 0 ? o.lines.map((x, i) => (i === body.index ? { ...x, qty: left, sent: Math.max(0, x.sent - fromKitchen) } : x)) : o.lines.filter((_, i) => i !== body.index);
    db.run('update table_order set lines = ?, updated_at = ? where id = ?', JSON.stringify(lines), now(), id);
    let kot: Kot | null = null;
    if (fromKitchen > 0) {
      const kid = uid();
      db.run(
        "insert into kot (id, tenant_id, number, order_id, section, items, status, cancel, created_at) values (?,?,?,?,?,?,'new',1,?)",
        kid, auth.tenantId, db.nextCounter(auth.tenantId, 'kot'), id, l.section || 'Kitchen', JSON.stringify([{ name: l.name, qty: fromKitchen, modifiers: l.modifiers, note: body.reason }]), now(),
      );
      kot = getKot(db, auth.tenantId, kid);
    }
    db.audit(auth.tenantId, auth.userId, 'order.void_line', 'table_order', id, { item: l.name, qty, fromKitchen, reason: body.reason, approvedBy });
    return { order: getOrder(db, auth.tenantId, id), kot };
  });
}

// ---------------------------------------------------------------- kitchen

/** Bring back the ticket bumped last (served by mistake). */
export function recallKot(db: Db, auth: AuthContext): Kot {
  const r = db.get("select id from kot where tenant_id = ? and status <> 'new' and ready_at <> '' order by ready_at desc limit 1", auth.tenantId);
  if (!r) throw new HttpError(404, 'Nothing to bring back.');
  db.run("update kot set status = 'new', ready_at = '' where id = ?", r.id);
  return getKot(db, auth.tenantId, r.id);
}

/** Mark a dish sold out ("86") for today, or back on. Every till and the QR menu follow. */
export const soldOutSchema = z.object({ on: z.boolean(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export function setSoldOut(db: Db, auth: AuthContext, serviceId: string, body: z.infer<typeof soldOutSchema>) {
  if (!db.get('select 1 from service where id = ? and tenant_id = ?', serviceId, auth.tenantId)) throw new HttpError(404, 'Item not found.');
  db.run('update service set sold_out_on = ? where id = ?', body.on ? (body.date ?? today()) : '', serviceId);
  db.audit(auth.tenantId, auth.userId, body.on ? 'item.sold_out' : 'item.back_on', 'service', serviceId);
  return { ok: true };
}

// ---------------------------------------------------------------- table QR ordering (public)

function qrTenant(db: Db, token: string) {
  const r = db.get('select tenant_id from shop_link where token = ?', token);
  if (!r) return null;
  const s = getRestaurant(db, r.tenant_id);
  return s.qrOrdering ? { tenantId: r.tenant_id as string, settings: s } : null;
}
function menuItems(db: Db, tenantId: string) {
  return db.all(
    `select id, name, name_ur, category, default_price, unit, avail_from, avail_to, sold_out_on, kitchen_section, tax_rate_bp, modifiers
     from service where tenant_id = ? and status = 'active' and default_price > 0 and parent_id is null order by category, name collate nocase limit 500`,
    tenantId,
  );
}
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The menu a guest opens from the QR code on their table. Orders wait for the staff to send them to the kitchen. */
export function tableMenuPage(db: Db, token: string, table: string): string | null {
  const t = qrTenant(db, token);
  if (!t || !getTables(db, t.tenantId).some((x) => x.name === table)) return null;
  const b = db.get('select * from business where tenant_id = ? order by created_at limit 1', t.tenantId);
  const cur = b?.currency ?? 'PKR';
  const prec = b?.currency_precision ?? 2;
  const m = (v: number) => formatMoney(v, cur, prec);
  const title = b?.trading_name || b?.legal_name || 'Menu';
  const items = menuItems(db, t.tenantId).map((i) => ({ id: i.id, n: i.name, u: i.name_ur, p: i.default_price, c: i.category || 'Menu', f: i.avail_from, t: i.avail_to, out: i.sold_out_on }));
  const cats = [...new Set(items.map((i) => i.c))];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${esc(title)} · Table ${esc(table)}</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#F6F3EE;color:#1A1D2E}
header{background:#1A1D2E;color:#fff;padding:20px 16px 26px}header h1{margin:0;font-size:22px}header p{margin:6px 0 0;opacity:.85;font-size:14px}
main{max-width:720px;margin:-14px auto 140px;padding:0 12px}h2{font-size:15px;margin:18px 4px 8px;color:#7A7F96}
.it{background:#fff;border-radius:16px;padding:12px 14px;margin-bottom:8px;display:flex;align-items:center;gap:10px;box-shadow:0 4px 14px rgba(41,52,110,.06)}
.it .n{flex:1;font-weight:600}.it .p{color:#C2410C;font-weight:800;font-size:14px}.ur{direction:rtl;color:#7A7F96;font-size:13px}.q{display:flex;align-items:center;gap:6px}
button{border:0;border-radius:12px;font-weight:700;cursor:pointer}.q button{width:34px;height:34px;background:#FDE7D9;color:#C2410C;font-size:18px}.q b{min-width:20px;text-align:center}
.off{opacity:.45}.bar{position:fixed;left:0;right:0;bottom:0;background:#fff;padding:12px 16px;box-shadow:0 -6px 20px rgba(0,0,0,.08)}
.bar .in{max-width:720px;margin:0 auto}input{width:100%;padding:11px 12px;border:1px solid #E6E9F4;border-radius:12px;font:inherit;margin-top:6px;background:#F5F6FB}
.go{width:100%;padding:14px;background:#C2410C;color:#fff;font-size:16px;margin-top:8px}.tot{display:flex;justify-content:space-between;font-weight:800}
.done{background:#E2F6EA;color:#1E9E55;padding:14px;border-radius:14px;margin-top:12px;font-weight:700}
</style></head><body>
<header><h1>${esc(title)}</h1><p>Table ${esc(table)} · choose your food and tap Order. A waiter will confirm it.</p></header>
<main>${cats.map((c) => `<h2>${esc(c)}</h2>${items.filter((i) => i.c === c).map((i) => `<div class="it" id="r-${i.id}"><div class="n">${esc(i.n)}${i.u ? `<div class="ur">${esc(i.u)}</div>` : ''}<div class="p">${m(i.p)}</div></div><div class="q" id="c-${i.id}"><button aria-label="Less" onclick="add('${i.id}',-1)">−</button><b id="q-${i.id}">0</b><button aria-label="More" onclick="add('${i.id}',1)">+</button></div></div>`).join('')}`).join('')}</main>
<div class="bar"><div class="in"><div class="tot"><span id="cnt">Nothing chosen yet</span><span id="sum"></span></div>
<input id="nt" placeholder="Anything for the kitchen? (less spicy, no onion)"/>
<button class="go" id="go" onclick="go()">Order</button><div id="msg"></div></div></div>
<script>
const items=${JSON.stringify(items).replace(/</g, '\\u003c')};const cart={};
const money=v=>${JSON.stringify(cur)}+' '+(v/${10 ** prec}).toLocaleString();
const d=new Date();const now=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');
const day=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function on(i){if(i.out===day)return false;if(!i.f&&!i.t)return true;const f=i.f||'00:00',t=i.t||'23:59';return f<=t?now>=f&&now<=t:now>=f||now<=t}
for(const i of items)if(!on(i)){document.getElementById('r-'+i.id).classList.add('off');document.getElementById('c-'+i.id).innerHTML='<small>'+(i.out===day?'Sold out':'Not now')+'</small>'}
function add(id,dd){cart[id]=Math.max(0,(cart[id]||0)+dd);document.getElementById('q-'+id).textContent=cart[id];draw()}
function draw(){const n=Object.values(cart).reduce((a,b)=>a+b,0);const s=items.reduce((a,i)=>a+(cart[i.id]||0)*i.p,0);document.getElementById('cnt').textContent=n?n+' item'+(n>1?'s':''):'Nothing chosen yet';document.getElementById('sum').textContent=n?money(s):''}
async function go(){const lines=items.filter(i=>cart[i.id]).map(i=>({serviceId:i.id,qty:cart[i.id]}));if(!lines.length)return alert('Choose something first');
const b=document.getElementById('go');b.disabled=true;b.textContent='Sending…';
try{const r=await fetch(location.pathname.replace(/\\/$/,'')+'/order',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lines,note:document.getElementById('nt').value.trim(),time:now,date:day})});const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not send');
document.getElementById('msg').innerHTML='<div class="done">Sent. A waiter will confirm your order shortly.</div>';for(const k in cart){cart[k]=0;document.getElementById('q-'+k).textContent='0'}draw();b.disabled=false;b.textContent='Order more'}
catch(e){alert(e.message);b.disabled=false;b.textContent='Order'}}
</script></body></html>`;
}

export const tableOrderSchema = z.object({
  lines: z.array(z.object({ serviceId: z.string().min(1).max(64), qty: z.number().int().min(1).max(50) })).min(1).max(60),
  note: z.string().trim().max(200).default(''),
  /** the guest's local time and date, for menu hours and sold-out items */
  time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
/** A guest's order from the table QR: added to the table's open order (or a new one), not yet sent to the kitchen. */
export function tableOrder(db: Db, token: string, table: string, body: z.infer<typeof tableOrderSchema>) {
  const t = qrTenant(db, token);
  if (!t || !getTables(db, t.tenantId).some((x) => x.name === table)) throw new HttpError(404, 'Ordering from the table is off. Please ask a waiter.');
  const recent = db.get("select count(*) as n from audit_log where tenant_id = ? and action = 'order.qr' and at > ?", t.tenantId, new Date(Date.now() - 600_000).toISOString());
  if ((recent?.n ?? 0) > 60) throw new HttpError(429, 'Too many orders right now. Please ask a waiter.');
  const menu = new Map(menuItems(db, t.tenantId).map((i) => [i.id as string, i]));
  const at = body.time ?? '';
  const lines: OrderLine[] = body.lines.map((l, k) => {
    const i = menu.get(l.serviceId);
    if (!i) throw new HttpError(422, 'One of the dishes is no longer on the menu.');
    if (body.date && i.sold_out_on === body.date) throw new HttpError(422, `${i.name} is sold out today.`);
    if (at && (i.avail_from || i.avail_to)) {
      const f = i.avail_from || '00:00';
      const to = i.avail_to || '23:59';
      if (!(f <= to ? at >= f && at <= to : at >= f || at <= to)) throw new HttpError(422, `${i.name} is not served right now.`);
    }
    return { serviceId: i.id, name: i.name, qty: l.qty * 1000, unit: i.unit, unitPrice: i.default_price, modifiers: [], note: k === 0 ? body.note : '', section: i.kitchen_section ?? '', sent: 0, taxRateBp: i.tax_rate_bp ?? 0 };
  });
  const auth = { tenantId: t.tenantId, userId: 'qr', name: `Table ${table} (QR)`, role: 'staff' } as unknown as AuthContext;
  const open = db.get("select id from table_order where tenant_id = ? and status = 'open' and kind = 'dine_in' and table_name = ?", t.tenantId, table);
  let id: string;
  if (open) {
    const o = getOrder(db, t.tenantId, open.id);
    db.run('update table_order set lines = ?, updated_at = ? where id = ?', JSON.stringify([...o.lines, ...lines]), now(), o.id);
    id = o.id;
  } else id = openOrder(db, auth, { kind: 'dine_in', table, guests: 0, customer: '', phone: '', address: '', lines }, 'qr').id;
  db.audit(t.tenantId, null, 'order.qr', 'table_order', id, { table, items: lines.length });
  return { ok: true };
}

