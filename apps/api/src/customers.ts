import { z } from 'zod';
import {
  DEFAULT_REPORT_SCHEDULE,
  DEFAULT_STAMPS,
  daysToBirthday,
  formatMoney,
  type BranchStock,
  type Campaign,
  type FeedbackSummary,
  type Heatmap,
  type ReportSchedule,
  type Segment,
  type SegmentMember,
  type StampCard,
  type StampSettings,
  type StockTransfer,
} from '../../../packages/shared/src/index';
import { now, today, uid, type Db, type Row } from './core';
import { getSetting, setSetting } from './growth';
import { HttpError, type AuthContext } from './perm';
import { addMove } from './stock';
import { typeScope } from './workspace';

// Customers and growth (portable: also runs on the phone, except sending email).

const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

// ---------------------------------------------------------------- stamp cards

export const getStamps = (db: Db, tenantId: string): StampSettings => ({ ...DEFAULT_STAMPS, ...getSetting<Partial<StampSettings>>(db, tenantId, 'stamps', {}) });
export const stampsSchema = z.object({
  enabled: z.boolean(),
  need: z.number().int().min(2).max(100),
  reward: z.string().trim().min(2, 'Name the reward').max(80),
  itemIds: z.array(z.string().min(1).max(64)).max(50).default([]),
});
export function saveStamps(db: Db, auth: AuthContext, body: z.infer<typeof stampsSchema>): StampSettings {
  setSetting(db, auth.tenantId, 'stamps', body);
  db.audit(auth.tenantId, auth.userId, 'stamps.settings', 'tenant', auth.tenantId, body);
  return getStamps(db, auth.tenantId);
}
export function stampCard(db: Db, tenantId: string, clientId: string): StampCard {
  const s = getStamps(db, tenantId);
  const n = db.get('select coalesce(sum(qty), 0) as n from stamp_move where tenant_id = ? and client_id = ?', tenantId, clientId)?.n ?? 0;
  return { clientId, stamps: n, need: s.need, reward: s.reward, ready: Math.floor(n / s.need) };
}
function addStamps(db: Db, auth: AuthContext, clientId: string, qty: number, reason: string, invoiceId: string | null) {
  db.run('insert into stamp_move (id, tenant_id, client_id, qty, reason, invoice_id, at) values (?,?,?,?,?,?,?)', uid(), auth.tenantId, clientId, qty, reason, invoiceId, now());
}
/** After a sale to a known customer: one stamp per visit, or one per unit of the chosen items. */
export function earnStamps(db: Db, auth: AuthContext, clientId: string, lines: { serviceId?: string | null; qty: number }[], invoiceId: string, number: string): number {
  const s = getStamps(db, auth.tenantId);
  if (!s.enabled) return 0;
  const n = s.itemIds.length ? Math.floor(lines.filter((l) => l.serviceId && s.itemIds.includes(l.serviceId)).reduce((a, l) => a + l.qty, 0) / 1000) : 1;
  if (n > 0) addStamps(db, auth, clientId, n, `Earned on ${number}`, invoiceId);
  return n;
}
/** Give the reward: takes one card's worth of stamps. */
export function redeemStamps(db: Db, auth: AuthContext, clientId: string): StampCard {
  const card = stampCard(db, auth.tenantId, clientId);
  if (card.ready < 1) throw new HttpError(422, `${card.need - (card.stamps % card.need)} more stamps needed.`);
  addStamps(db, auth, clientId, -card.need, `Reward: ${card.reward}`, null);
  db.audit(auth.tenantId, auth.userId, 'stamps.redeem', 'client', clientId, { reward: card.reward });
  return stampCard(db, auth.tenantId, clientId);
}

// ---------------------------------------------------------------- segments and campaigns

export const segmentSchema = z.object({
  tag: z.string().trim().toLowerCase().max(30).optional(),
  category: z.string().trim().max(100).optional(),
  minSpend: z.number().int().min(0).max(1e13).optional(),
  inactiveDays: z.number().int().min(1).max(3650).optional(),
  activeDays: z.number().int().min(1).max(3650).optional(),
  birthdayDays: z.number().int().min(0).max(366).optional(),
  owes: z.boolean().optional(),
});
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** Customers who match a segment, with what they spent and when they last bought. */
export function segmentMembers(db: Db, tenantId: string, seg: Segment): SegmentMember[] {
  const scope = typeScope(db, tenantId);
  const rows = db.all(
    `select c.id, c.name, c.phone, c.whatsapp, c.category, c.tags, c.birthday,
       coalesce((select sum(i.total) from invoice i where i.client_id = c.id and i.status = 'final' and i.doc_type = 'invoice'), 0) as spent,
       coalesce((select max(i.issue_date) from invoice i where i.client_id = c.id and i.status = 'final' and i.doc_type = 'invoice'), '') as last_visit,
       coalesce((select sum(i.total) from invoice i where i.client_id = c.id and i.status = 'final' and i.doc_type = 'invoice'), 0)
         - coalesce((select sum(a.amount) from payment_allocation a join invoice i on i.id = a.invoice_id where i.client_id = c.id and i.status = 'final'), 0) as owes
     from client c where c.tenant_id = ? and c.status = 'active' and c.category <> 'Walk-in' and c.business_type in ('', ?) order by c.name collate nocase limit 5000`,
    tenantId, scope.multi ? scope.type : '',
  );
  const t = today();
  return rows
    .filter((r) => {
      if (seg.tag && !json<string[]>(r.tags, []).includes(seg.tag)) return false;
      if (seg.category && r.category !== seg.category) return false;
      if (seg.minSpend && r.spent < seg.minSpend) return false;
      if (seg.inactiveDays && r.last_visit && r.last_visit > daysAgo(seg.inactiveDays)) return false;
      if (seg.inactiveDays && !r.last_visit) return false;
      if (seg.activeDays && (!r.last_visit || r.last_visit < daysAgo(seg.activeDays))) return false;
      if (seg.birthdayDays !== undefined) {
        const d = daysToBirthday(r.birthday, t);
        if (d === null || d > seg.birthdayDays) return false;
      }
      if (seg.owes && r.owes <= 0) return false;
      return true;
    })
    .map((r) => ({ id: r.id, name: r.name, phone: r.phone, whatsapp: r.whatsapp, spent: r.spent, lastVisit: r.last_visit }));
}

export const campaignSchema = z.object({
  name: z.string().trim().min(2, 'Name the campaign').max(80),
  segment: segmentSchema,
  message: z.string().trim().min(5, 'Write the message').max(1000),
  recipients: z.number().int().min(0).max(100_000),
});
const mapCampaign = (r: Row): Campaign => ({ id: r.id, name: r.name, segment: json(r.segment, {}), message: r.message, recipients: r.recipients, createdBy: r.created_by_name, createdAt: r.created_at });
export function saveCampaign(db: Db, auth: AuthContext, body: z.infer<typeof campaignSchema>): Campaign {
  const id = uid();
  db.run('insert into campaign (id, tenant_id, name, segment, message, recipients, created_by_name, created_at) values (?,?,?,?,?,?,?,?)', id, auth.tenantId, body.name, JSON.stringify(body.segment), body.message, body.recipients, auth.name, now());
  return mapCampaign(db.get('select * from campaign where id = ?', id)!);
}
export const listCampaigns = (db: Db, tenantId: string): Campaign[] => db.all('select * from campaign where tenant_id = ? order by created_at desc limit 100', tenantId).map(mapCampaign);

// ---------------------------------------------------------------- feedback

export function feedbackSummary(db: Db, tenantId: string): FeedbackSummary {
  const rows = db.all('select f.*, i.number, c.name as client_name from feedback f join invoice i on i.id = f.invoice_id left join client c on c.id = i.client_id where f.tenant_id = ? order by f.at desc', tenantId);
  const byRating = [0, 0, 0, 0, 0];
  for (const r of rows) byRating[r.rating - 1]++;
  return {
    count: rows.length,
    avg100: rows.length ? Math.round((rows.reduce((s, r) => s + r.rating, 0) * 100) / rows.length) : 0,
    byRating,
    recent: rows.slice(0, 50).map((r) => ({ id: r.id, invoiceId: r.invoice_id, invoiceNumber: r.number ?? '', clientName: r.client_name === 'Walk-in customer' ? '' : r.client_name ?? '', rating: r.rating, comment: r.comment, at: r.at })),
  };
}
const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The public "how was it?" page a receipt's QR code opens. The receipt's id is the key. */
export function feedbackPage(db: Db, invoiceId: string): string | null {
  const inv = db.get("select i.id, i.number, i.tenant_id, b.trading_name, b.legal_name from invoice i join business b on b.id = i.business_id where i.id = ? and i.status = 'final'", invoiceId);
  if (!inv) return null;
  const done = db.get('select rating from feedback where invoice_id = ?', invoiceId);
  const name = inv.trading_name || inv.legal_name;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${esc(name)} · your feedback</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#EEF4F3;color:#1A1D2E;display:flex;min-height:100vh;align-items:center;justify-content:center}
.c{background:#fff;border-radius:20px;padding:24px;max-width:380px;width:92%;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}h1{font-size:20px;margin:0 0 4px}p{color:#7A7F96;margin:0 0 16px}
.s{display:flex;justify-content:center;gap:6px;margin-bottom:14px}.s button{font-size:34px;background:none;border:0;cursor:pointer;color:#D0D4E2}.s button.on{color:#F5A623}
textarea{width:100%;box-sizing:border-box;border:1px solid #E6E9F4;border-radius:12px;padding:10px;font:inherit;background:#F5F6FB}
.go{width:100%;margin-top:10px;padding:13px;border:0;border-radius:12px;background:#0F8A6F;color:#fff;font-weight:700;font-size:16px;cursor:pointer}.ok{color:#1E9E55;font-weight:700}</style></head><body><div class="c">
<h1>${esc(name)}</h1><p>How was your visit? (${esc(inv.number)})</p>
${done ? '<div class="ok">Thank you, we got your feedback.</div>' : `<div class="s" id="s">${[1, 2, 3, 4, 5].map((n) => `<button aria-label="${n} stars" onclick="pick(${n})">★</button>`).join('')}</div>
<textarea id="t" rows="3" placeholder="Anything we should know? (optional)"></textarea><button class="go" id="go" onclick="go()">Send</button><div id="m"></div>`}
</div><script>let r=0;function pick(n){r=n;[...document.querySelectorAll('#s button')].forEach((b,i)=>b.classList.toggle('on',i<n))}
async function go(){if(!r)return alert('Tap the stars first');const b=document.getElementById('go');b.disabled=true;
try{const x=await fetch(location.pathname.replace(/\\/$/,''),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({rating:r,comment:document.getElementById('t').value.trim()})});if(!x.ok)throw new Error((await x.json()).error||'Could not send');
document.querySelector('.c').innerHTML='<h1>Thank you!</h1><p>Your feedback helps us get better.</p>'}catch(e){alert(e.message);b.disabled=false}}</script></body></html>`;
}
export const feedbackSchema = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(500).default('') });
export function submitFeedback(db: Db, invoiceId: string, body: z.infer<typeof feedbackSchema>) {
  const inv = db.get("select id, tenant_id from invoice where id = ? and status = 'final'", invoiceId);
  if (!inv) throw new HttpError(404, 'Receipt not found.');
  if (db.get('select 1 from feedback where invoice_id = ?', invoiceId)) throw new HttpError(409, 'Feedback for this receipt was already sent.');
  db.run('insert into feedback (id, tenant_id, invoice_id, rating, comment, at) values (?,?,?,?,?,?)', uid(), inv.tenant_id, invoiceId, body.rating, body.comment, now());
  return { ok: true };
}

export const getFeedbackSettings = (db: Db, tenantId: string) => ({ qrOnReceipt: false, ...getSetting<{ qrOnReceipt?: boolean }>(db, tenantId, 'feedback', {}) });
export function saveFeedbackSettings(db: Db, auth: AuthContext, body: { qrOnReceipt: boolean }) {
  setSetting(db, auth.tenantId, 'feedback', { qrOnReceipt: body.qrOnReceipt });
  return getFeedbackSettings(db, auth.tenantId);
}

// ---------------------------------------------------------------- heatmap

/** Sales by weekday and hour, in the viewer's time zone (offset in minutes, as Date.getTimezoneOffset gives). */
export function heatmap(db: Db, tenantId: string, from: string, to: string, tzOffset: number, businessId = ''): Heatmap {
  const count = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const total = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const rows = db.all(
    `select created_at, total from invoice where tenant_id = ? and status = 'final' and doc_type = 'invoice' and issue_date between ? and ? ${businessId ? 'and business_id = ?' : ''}`,
    tenantId, from, to, ...(businessId ? [businessId] : []),
  );
  let max = 0;
  for (const r of rows) {
    const d = new Date(Date.parse(r.created_at) - tzOffset * 60_000);
    const w = d.getUTCDay();
    const h = d.getUTCHours();
    count[w][h]++;
    total[w][h] += r.total;
    max = Math.max(max, count[w][h]);
  }
  return { count, total, max };
}

// ---------------------------------------------------------------- scheduled reports

export const getReportSchedule = (db: Db, tenantId: string): ReportSchedule => ({ ...DEFAULT_REPORT_SCHEDULE, ...getSetting<Partial<ReportSchedule>>(db, tenantId, 'report_schedule', {}) });
export const scheduleSchema = z.object({
  daily: z.boolean(),
  weekly: z.boolean(),
  at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 21:00'),
  emails: z.array(z.string().trim().email('Check the email address')).max(5),
});
export function saveReportSchedule(db: Db, auth: AuthContext, body: z.infer<typeof scheduleSchema>): ReportSchedule {
  const cur = getReportSchedule(db, auth.tenantId);
  if ((body.daily || body.weekly) && !body.emails.length) throw new HttpError(422, 'Add an email address to send the report to.');
  setSetting(db, auth.tenantId, 'report_schedule', { ...cur, ...body });
  return getReportSchedule(db, auth.tenantId);
}
export function markSent(db: Db, tenantId: string, kind: 'daily' | 'weekly', day: string) {
  const cur = getReportSchedule(db, tenantId);
  setSetting(db, tenantId, 'report_schedule', { ...cur, ...(kind === 'daily' ? { lastDaily: day } : { lastWeekly: day }) });
}
/** A plain-text sales summary for a date range: totals, payment methods, top items, per branch. */
export function salesSummary(db: Db, tenantId: string, from: string, to: string): { subject: string; text: string } {
  const biz = db.all('select id, trading_name, legal_name, currency, currency_precision from business where tenant_id = ? order by created_at', tenantId);
  const b0 = biz[0];
  const m = (v: number) => formatMoney(v, b0?.currency ?? 'PKR', b0?.currency_precision ?? 2);
  const inv = db.get("select count(*) as n, coalesce(sum(total), 0) as t from invoice where tenant_id = ? and status = 'final' and doc_type = 'invoice' and issue_date between ? and ?", tenantId, from, to)!;
  const paid = db.all('select method, coalesce(sum(amount), 0) as t from payment where tenant_id = ? and date between ? and ? group by method order by t desc', tenantId, from, to);
  const top = db.all(
    "select l.value ->> '$.name' as name, sum(l.value ->> '$.qty') as q, sum(l.value ->> '$.lineTotal') as t from invoice i, json_each(i.lines) l where i.tenant_id = ? and i.status = 'final' and i.doc_type = 'invoice' and i.issue_date between ? and ? group by name order by t desc limit 5",
    tenantId, from, to,
  );
  const per = biz.length > 1 ? db.all("select business_id, count(*) as n, coalesce(sum(total), 0) as t from invoice where tenant_id = ? and status = 'final' and doc_type = 'invoice' and issue_date between ? and ? group by business_id", tenantId, from, to) : [];
  const name = b0?.trading_name || b0?.legal_name || 'Your business';
  const when = from === to ? from : `${from} to ${to}`;
  const lines = [
    `${name} · sales ${when}`,
    '',
    `Sales: ${inv.n}`,
    `Total: ${m(inv.t)}`,
    inv.n ? `Average bill: ${m(Math.round(inv.t / inv.n))}` : '',
    '',
    paid.length ? 'Money received' : '',
    ...paid.map((p) => `  ${p.method}: ${m(p.t)}`),
    '',
    top.length ? 'Top items' : '',
    ...top.map((t) => `  ${t.name}: ${m(t.t ?? 0)}`),
    ...(per.length ? ['', 'By branch', ...per.map((p) => `  ${biz.find((b) => b.id === p.business_id)?.trading_name || 'Branch'}: ${p.n} sales, ${m(p.t)}`)] : []),
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '');
  return { subject: `${name}: sales ${when} · ${m(inv.t)}`, text: lines.join('\n') };
}

// ---------------------------------------------------------------- branches: stock and transfers

const mainBranch = (db: Db, tenantId: string): string => db.get('select id from business where tenant_id = ? order by created_at limit 1', tenantId)?.id ?? '';

/** Stock of every tracked item, per branch. Moves without a branch belong to the first (main) branch. */
export function branchStock(db: Db, tenantId: string): { branches: { id: string; name: string }[]; items: BranchStock[] } {
  const branches = db.all('select id, trading_name, legal_name from business where tenant_id = ? order by created_at', tenantId).map((b) => ({ id: b.id as string, name: (b.trading_name || b.legal_name) as string }));
  const main = branches[0]?.id ?? '';
  const rows = db.all(
    "select s.id, s.name, s.unit, coalesce(m.branch_id, ?) as branch, coalesce(sum(m.qty), 0) as q from service s left join stock_move m on m.item_id = s.id where s.tenant_id = ? and s.track_stock = 1 and s.status = 'active' group by s.id, branch order by s.name collate nocase",
    main, tenantId,
  );
  const map = new Map<string, BranchStock>();
  for (const r of rows) {
    const it: BranchStock = map.get(r.id) ?? { itemId: r.id, name: r.name, unit: r.unit, byBranch: {}, total: 0 };
    if (r.branch) it.byBranch[r.branch] = (it.byBranch[r.branch] ?? 0) + r.q;
    it.total += r.q;
    map.set(r.id, it);
  }
  return { branches, items: [...map.values()] };
}

export const transferSchema = z.object({
  fromId: z.string().min(1),
  toId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  lines: z.array(z.object({ itemId: z.string().min(1), qty: z.number().int().min(1).max(1e12) })).min(1, 'Add at least one item').max(200),
  note: z.string().trim().max(300).default(''),
});
const mapTransfer = (db: Db, r: Row): StockTransfer => {
  const name = (id: string) => {
    const b = db.get('select trading_name, legal_name from business where id = ?', id);
    return b?.trading_name || b?.legal_name || '';
  };
  return { id: r.id, number: r.number, fromId: r.from_id, fromName: name(r.from_id), toId: r.to_id, toName: name(r.to_id), date: r.date, lines: json(r.lines, []), note: r.note, byName: r.by_name, createdAt: r.created_at };
};
/** Send stock from one branch to another: out of one shelf, into the other; the business total does not change. */
export function createTransfer(db: Db, auth: AuthContext, body: z.infer<typeof transferSchema>): StockTransfer {
  if (body.fromId === body.toId) throw new HttpError(422, 'Choose two different branches.');
  for (const id of [body.fromId, body.toId]) if (!db.get('select 1 from business where id = ? and tenant_id = ?', id, auth.tenantId)) throw new HttpError(404, 'Branch not found.');
  return db.tx(() => {
    const stock = branchStock(db, auth.tenantId).items;
    const main = mainBranch(db, auth.tenantId);
    const lines = body.lines.map((l) => {
      const item = db.get("select id, name, cost_price from service where id = ? and tenant_id = ? and track_stock = 1", l.itemId, auth.tenantId);
      if (!item) throw new HttpError(422, 'Only items with stock tracking can be transferred.');
      const have = stock.find((s) => s.itemId === l.itemId)?.byBranch[body.fromId] ?? 0;
      if (have < l.qty) throw new HttpError(422, `${item.name}: only ${have / 1000} at the sending branch.`);
      return { itemId: item.id as string, name: item.name as string, qty: l.qty, cost: item.cost_price as number };
    });
    const id = uid();
    const number = `TR-${String(db.nextCounter(auth.tenantId, 'stock_transfer')).padStart(4, '0')}`;
    const date = body.date ?? today();
    db.run(
      'insert into stock_transfer (id, tenant_id, number, from_id, to_id, date, lines, note, by_name, created_at) values (?,?,?,?,?,?,?,?,?,?)',
      id, auth.tenantId, number, body.fromId, body.toId, date, JSON.stringify(lines.map(({ cost: _c, ...l }) => l)), body.note, auth.name, now(),
    );
    for (const l of lines) {
      // the main branch keeps branch_id empty, like moves made before branches existed
      addMove(db, auth, { itemId: l.itemId, qty: -l.qty, unitCost: l.cost, date, kind: 'adjust', refType: 'transfer', refId: id, refNumber: number, note: 'Transfer out', branchId: body.fromId === main ? null : body.fromId });
      addMove(db, auth, { itemId: l.itemId, qty: l.qty, unitCost: l.cost, date, kind: 'adjust', refType: 'transfer', refId: id, refNumber: number, note: 'Transfer in', branchId: body.toId === main ? null : body.toId });
    }
    db.audit(auth.tenantId, auth.userId, 'stock.transfer', 'stock_transfer', id, { number, items: lines.length });
    return mapTransfer(db, db.get('select * from stock_transfer where id = ?', id)!);
  });
}
export const listTransfers = (db: Db, tenantId: string): StockTransfer[] => db.all('select * from stock_transfer where tenant_id = ? order by created_at desc limit 200', tenantId).map((r) => mapTransfer(db, r));
