import { API_URL } from '@/lib/api';
import { localize } from '@/lib/pdf';
import { qrSvg } from '@/lib/qr';
import {
  CHALLAN_STATUS_LABELS,
  DELIVERY_METHOD_LABELS,
  JOB_STATUS_LABELS,
  PRESS_MESSAGES,
  SUPPLIED_LABELS,
  areaMilli,
  basisTotal,
  blankSpec,
  fillPress,
  formatMoney,
  moneyToInput,
  parseMoney,
  processName,
  specText,
  type BusinessProfile,
  type CostLine,
  type Permission,
  type JobSpec,
  type JobStatus,
  type PressChallan,
  type PressJob,
  type PressMessage,
  type PressOrder,
  type PressQuote,
  type PriceBasis,
  type QuoteItem,
  type VendorJobOrder,
} from '@/lib/shared';

/** A press login that sees no prices: it uses the press pages only, and the server refuses the rest. */
export const floorLogin = (can: (p: Permission) => boolean) => (can('press.operate') || can('press.vendors')) && !can('invoices.view') && !can('pos.sell');

export const num = (v: number) => v.toLocaleString('en-US');
/** whole pieces typed by hand; commas allowed; null when it is not a number */
export function parseCount(s: string): number | null {
  const v = s.replace(/[,\s]/g, '');
  return /^\d{1,10}$/.test(v) ? Number(v) : null;
}
export function parseDec(s: string): number | null {
  const v = s.replace(/[,\s]/g, '');
  return /^\d*\.?\d+$|^\d+\.$/.test(v) ? Number(v) : null;
}
/** Unit rates keep four decimals: "2.5" → 25000. */
export function parseRate(s: string): number | null {
  const v = parseDec(s);
  return v === null ? null : Math.round(v * 10_000);
}
export const rateText = (r: number) => (r ? String(r / 10_000) : '');
export const showRate = (r: number) => (r / 10_000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** Badge colour for each stage. */
export const jobBadge = (s: JobStatus) =>
  s === 'closed' || s === 'delivered' ? 'paid' : s === 'ready' ? 'active' : s === 'cancelled' ? 'cancelled' : s === 'hold' || s === 'rework' ? 'overdue' : s === 'confirmed' || s === 'design' || s === 'proof' ? 'pending' : 'partially_paid';

// ---------------------------------------------------------------- the item being typed in, for orders and quotations

export interface DraftItem {
  key: string;
  productId: string | null;
  title: string;
  variant: string;
  qty: string;
  spec: Omit<JobSpec, 'width' | 'height'>;
  width: string;
  height: string;
  basis: PriceBasis;
  /** the price as typed: a rate, or the whole amount for "whole job" */
  rate: string;
  /** typed by hand, so the product price no longer replaces it */
  touched: boolean;
  extras: { label: string; amount: string }[];
  cost: string;
  costLines: CostLine[];
  /** other quantities offered in a quotation */
  more: { qty: string; amount: string; cost: number }[];
  steps?: string[];
}
let seq = 0;
export const newItem = (p: Partial<DraftItem> = {}): DraftItem => {
  const { width: _w, height: _h, ...spec } = blankSpec();
  return { key: `i${++seq}`, productId: null, title: '', variant: '', qty: '', spec, width: '', height: '', basis: 'lump', rate: '', touched: false, extras: [], cost: '', costLines: [], more: [], ...p };
};
const specOf = (i: DraftItem): JobSpec => {
  const qty = parseCount(i.qty) ?? 0;
  const s = { ...i.spec, width: parseDec(i.width) ?? 0, height: parseDec(i.height) ?? 0 };
  // serial numbers run on from the first one
  if (s.serialFrom > 0 && s.setsPerBook > 0 && qty > 0) s.serialTo = s.serialFrom + qty * s.setsPerBook - 1;
  return s;
};
const rateOf = (i: DraftItem): number | null => (i.basis === 'lump' ? parseMoney(i.rate) : parseRate(i.rate));
/** Amount of an item in minor units, without its extras; null while something is missing. */
export function itemAmount(i: DraftItem, qty = parseCount(i.qty)): number | null {
  const rate = rateOf(i);
  if (rate === null || !qty) return null;
  const s = specOf(i);
  return basisTotal(i.basis, rate, qty, areaMilli(s.width, s.height, s.sizeUnit, qty));
}
export const extrasOf = (i: DraftItem) => i.extras.filter((e) => e.label.trim() && (parseMoney(e.amount) ?? 0) > 0).map((e) => ({ label: e.label.trim(), amount: parseMoney(e.amount)! }));
export const itemTotal = (i: DraftItem) => (itemAmount(i) ?? 0) + extrasOf(i).reduce((a, e) => a + e.amount, 0);
/** What is wrong with an item, or '' when it can be saved. */
export function itemProblem(i: DraftItem, priceOpen = false): string {
  if (!i.title.trim()) return 'Say what is being printed';
  if (!parseCount(i.qty)) return 'Enter the quantity';
  if (!priceOpen && itemAmount(i) === null) return 'Enter the price';
  if (i.basis === 'sqft' && !(parseDec(i.width) && parseDec(i.height))) return 'Enter the width and height';
  return '';
}
export const orderItem = (i: DraftItem) => ({ productId: i.productId, title: i.title.trim(), variant: i.variant, qty: parseCount(i.qty)!, spec: specOf(i), basis: i.basis, rate: rateOf(i) ?? 0, extras: extrasOf(i), cost: parseMoney(i.cost) ?? 0, costLines: i.costLines, steps: i.steps });
export const quoteItem = (i: DraftItem) => ({
  productId: i.productId, title: i.title.trim(), variant: i.variant, spec: specOf(i), basis: i.basis, chosen: 0, extras: extrasOf(i), costLines: i.costLines,
  options: [{ qty: parseCount(i.qty)!, amount: itemAmount(i)!, cost: parseMoney(i.cost) ?? 0 }, ...i.more.filter((m) => parseCount(m.qty) && parseMoney(m.amount) !== null).map((m) => ({ qty: parseCount(m.qty)!, amount: parseMoney(m.amount)!, cost: m.cost }))],
});
export function fromQuoteItem(q: QuoteItem): DraftItem {
  const { width, height, ...spec } = q.spec;
  const [first, ...rest] = [q.options[q.chosen], ...q.options.filter((_o, i) => i !== q.chosen)];
  return newItem({
    productId: q.productId, title: q.title, variant: q.variant, qty: String(first.qty), spec, width: width ? String(width) : '', height: height ? String(height) : '', basis: 'lump', rate: moneyToInput(first.amount), touched: true, extras: q.extras.map((e) => ({ label: e.label, amount: moneyToInput(e.amount) })),
    cost: first.cost ? moneyToInput(first.cost) : '', costLines: q.costLines, more: rest.map((o) => ({ qty: String(o.qty), amount: moneyToInput(o.amount), cost: o.cost })),
  });
}
/** Hand an item or customer from one screen to the next (estimate → quotation, inquiry → quotation). */
export const handOver: { items: DraftItem[] | null; clientId: string; inquiryId: string } = { items: null, clientId: '', inquiryId: '' };
export function takeOver() {
  const h = { ...handOver };
  handOver.items = null;
  handOver.clientId = '';
  handOver.inquiryId = '';
  return h;
}

// ---------------------------------------------------------------- messages

export const proofUrl = (token: string) => `${API_URL}/proof/${token}`;
const shop = (b: BusinessProfile | null | undefined) => b?.tradingName || b?.legalName || '';
export const pressMessage = (kind: PressMessage, lang: 'en' | 'ur', v: Record<string, string>, b: BusinessProfile | null | undefined) => fillPress(PRESS_MESSAGES[kind][lang], { shop: shop(b), ...v });
export const orderVars = (o: PressOrder) => {
  const m = (v: number) => formatMoney(v, o.currency, o.currencyPrecision);
  return { name: o.clientName, number: o.number, total: m(o.total), paid: m(o.paid), balance: m(o.balance), date: o.dueAt };
};

// ---------------------------------------------------------------- documents

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const CSS = `*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#1c1c1e;margin:0;padding:22px;font-size:12px}
h1{font-size:19px;margin:0}h2{font-size:12px;margin:16px 0 4px;text-transform:uppercase;letter-spacing:.6px;color:#555}.m{color:#666}table{width:100%;border-collapse:collapse;margin-top:10px}
td,th{padding:7px 8px;border-bottom:1px solid #e3e3e6;text-align:left;vertical-align:top}th{font-size:10.5px;color:#555;text-transform:uppercase}.r{text-align:right;white-space:nowrap}.top{display:flex;justify-content:space-between;gap:14px}.b{font-weight:800}
.box{border:1.5px solid #1c1c1e;border-radius:8px;padding:8px 10px;margin-top:12px}.sign{display:flex;justify-content:space-between;margin-top:46px}.sign div{border-top:1px solid #888;padding-top:4px;width:200px;text-align:center}.logo{max-height:54px;max-width:150px}`;
function page(title: string, b: BusinessProfile | null | undefined, meta: string[], body: string, right = ''): string {
  const contact = [b?.address, b?.phone, b?.email].filter(Boolean).map((x) => esc(x!)).join(' · ');
  return `<!doctype html><html><head><meta charset="utf-8"/><title>${esc(title)}</title><style>${CSS}</style></head><body>
  <div class="top"><div>${b?.logo ? `<img class="logo" src="${esc(b.logo)}"/>` : ''}<div class="b" style="font-size:15px">${esc(shop(b))}</div><div class="m">${contact}</div></div><div style="text-align:right"><h1>${esc(title)}</h1>${meta.map((x) => `<div class="m">${x}</div>`).join('')}${right}</div></div>${body}</body></html>`;
}
const sign = (a: string, b: string) => `<div class="sign"><div>${a}</div><div>${b}</div></div>`;

/** What the customer gets: specifications and prices, never a cost, margin or vendor. */
export function quoteHtml(q: PressQuote, b: BusinessProfile | null | undefined, lang: 'en' | 'ur' = 'en'): string {
  const m = (v: number) => formatMoney(v, q.currency, q.currencyPrecision);
  const rows = q.items
    .map((i) => `<tr><td><b>${esc(i.title)}</b>${i.variant ? ` · ${esc(i.variant)}` : ''}<br/><span class="m">${esc(specText(i.spec))}</span>${i.spec.notes ? `<br/><span class="m">${esc(i.spec.notes)}</span>` : ''}</td>
      <td class="r">${i.options.map((o) => `<div${i.options.length > 1 && o === i.options[i.chosen] ? ' class="b"' : ''}>${num(o.qty)}</div>`).join('')}</td>
      <td class="r">${i.options.map((o) => `<div${i.options.length > 1 && o === i.options[i.chosen] ? ' class="b"' : ''}>${m(o.amount)}</div>`).join('')}</td></tr>${i.extras.map((e) => `<tr><td class="m">${esc(e.label)}</td><td></td><td class="r">${m(e.amount)}</td></tr>`).join('')}`)
    .join('');
  return localize(
    page('Quotation', b, [`<b>${esc(q.number)}</b> · revision ${q.revision}`, `Date ${esc(q.date)}`, `Valid until ${esc(q.validUntil)}`],
      `<h2>To</h2><div class="b">${esc(q.clientName)}</div><table><tr><th>Description</th><th class="r">Quantity</th><th class="r">Amount</th></tr>${rows}
      ${q.discount ? `<tr><td class="r" colspan="2">Discount</td><td class="r">−${m(q.discount)}</td></tr>` : ''}<tr><td class="r b" colspan="2">Total${q.taxBp ? ` (tax ${q.taxBp / 100}% included)` : ''}</td><td class="r b" style="font-size:15px">${m(q.total)}</td></tr></table>
      ${q.notes ? `<h2>Notes</h2><div>${esc(q.notes).replace(/\n/g, '<br/>')}</div>` : ''}${q.terms ? `<h2>Terms</h2><div>${esc(q.terms).replace(/\n/g, '<br/>')}</div>` : ''}${sign('Prepared by', 'Customer signature')}`),
    lang,
  );
}
export function orderSlip(o: PressOrder, b: BusinessProfile | null | undefined, lang: 'en' | 'ur' = 'en'): string {
  const m = (v: number) => formatMoney(v, o.currency, o.currencyPrecision);
  const rows = o.jobs.filter((j) => j.status !== 'cancelled' && !j.parentId).map((j) => `<tr><td><b>${esc(j.title)}</b> <span class="m">${esc(j.number)}</span><br/><span class="m">${esc(specText(j.spec))}</span></td><td class="r">${num(j.qty)}</td><td class="r">${j.priceOpen ? 'To be agreed' : m(j.amount)}</td></tr>${j.extras.map((e) => `<tr><td class="m">${esc(e.label)}</td><td></td><td class="r">${m(e.amount)}</td></tr>`).join('')}`).join('');
  const line = (k: string, v: string, bold = false) => `<tr><td class="r${bold ? ' b' : ''}" colspan="2">${k}</td><td class="r${bold ? ' b' : ''}">${v}</td></tr>`;
  return localize(
    page('Order slip', b, [`<b>${esc(o.number)}</b>`, `Date ${esc(o.createdAt.slice(0, 10))}`, `<b>Due ${esc(o.dueAt)}</b>`, ...(o.poNo ? [`PO ${esc(o.poNo)}`] : [])],
      `<h2>To</h2><div class="b">${esc(o.clientName)}</div><table><tr><th>Description</th><th class="r">Quantity</th><th class="r">Amount</th></tr>${rows}${o.charges.map((c) => line(esc(c.label), m(c.amount))).join('')}${o.discount ? line('Discount', `−${m(o.discount)}`) : ''}${o.tax ? line('Tax', m(o.tax)) : ''}
      ${o.priceOpen ? '' : line('Total', m(o.total), true) + line('Paid', m(o.paid)) + line('Balance', m(o.balance), true)}</table><div class="box">This is an order slip, not a tax invoice.</div>${o.notes ? `<p>${esc(o.notes)}</p>` : ''}`),
    lang,
  );
}
/** The card that travels with the job: everything the floor needs and no price. */
export function jobCardHtml(j: PressJob, b: BusinessProfile | null | undefined, image = ''): string {
  const art = j.art?.find((a) => a.final);
  const steps = j.steps.map((s, i) => `<tr><td>${i + 1}</td><td><b>${esc(processName(s.process))}</b>${s.note ? `<br/><span class="m">${esc(s.note)}</span>` : ''}</td><td>${esc(s.doneBy === 'vendor' ? s.supplierName || 'Vendor' : s.machineName || 'Our shop')}</td><td>${esc(s.workerName)}</td><td>${esc(s.plannedDate)}</td><td>${s.status === 'done' ? num(s.good) : ''}</td><td>${s.status === 'done' ? num(s.waste) : ''}</td></tr>`).join('');
  return page('Job card', b, [`<b style="font-size:15px;color:#000">${esc(j.number)}</b>`, `<b>Due ${esc(j.dueAt)}</b>${j.priority === 'urgent' ? ' · <b>URGENT</b>' : ''}`],
    `<div class="top" style="margin-top:12px"><div><div class="b" style="font-size:16px">${esc(j.title)}</div><div style="font-size:14px" class="b">${num(j.qty)} pcs</div><div>${esc(specText(j.spec))}</div>${j.spec.ups > 1 ? `<div>${j.spec.ups} per sheet</div>` : ''}<div class="m">Paper from: ${esc(SUPPLIED_LABELS[j.spec.paperBy])}</div><div class="m">Customer: ${esc(j.clientName)}</div></div>${image ? `<img src="${esc(image)}" style="max-width:210px;max-height:180px;border:1px solid #ddd"/>` : ''}</div>
    ${j.spec.notes ? `<div class="box"><b>Notes:</b> ${esc(j.spec.notes)}</div>` : ''}<div class="m" style="margin-top:8px">Artwork: ${art ? `version ${art.version} · ${esc(art.name)}${art.decision === 'approved' ? ` · approved by ${esc(art.decidedBy)}` : ' · NOT APPROVED'}` : 'NOT APPROVED'}</div>
    <table><tr><th>#</th><th>Step</th><th>Machine / vendor</th><th>Worker</th><th>Date</th><th>Good</th><th>Waste</th></tr>${steps}</table>${sign('Quality checked by', 'Packed by')}`,
    `<div style="margin-top:6px">${qrSvg(j.number, 74)}</div>`);
}
/** What a vendor gets: the work and the vendor's own rate; no customer and no customer price. */
export function vendorOrderHtml(v: VendorJobOrder, b: BusinessProfile | null | undefined): string {
  return page('Job order', b, [`<b>${esc(v.number)}</b>`, `Date ${esc(v.createdAt.slice(0, 10))}`, `<b>Return by ${esc(v.returnDue)}</b>`],
    `<h2>To</h2><div class="b">${esc(v.supplierName)}</div><table><tr><th>Work</th><th class="r">Quantity</th><th class="r">Amount</th></tr><tr><td><b>${esc(v.work)}</b><br/>${esc(v.title)} <span class="m">${esc(v.jobNumber)}</span><br/><span class="m">${esc(v.specLine)}</span></td><td class="r">${num(v.qty)}</td><td class="r b">${formatMoney(v.agreed)}</td></tr></table>
    <p>Paper from: ${esc(v.paperBy === 'vendor' ? 'You' : v.paperBy === 'shop' ? 'Us' : 'Supplied')}${v.includes.length ? ` · Rate includes: ${esc(v.includes.join(', '))}` : ''}${v.allowedWaste ? ` · Allowed waste: ${num(v.allowedWaste)}` : ''}</p>${v.instructions ? `<div class="box">${esc(v.instructions)}</div>` : ''}${sign('Ordered by', 'Accepted by')}`);
}
export function challanHtml(c: PressChallan, b: BusinessProfile | null | undefined): string {
  return page(c.kind === 'delivery' ? 'Delivery challan' : 'Outward challan', b, [`<b>${esc(c.number)}</b>`, `Date ${esc(c.createdAt.slice(0, 10))}`, ...(c.orderNumber ? [`Order ${esc(c.orderNumber)}`] : [])],
    `<h2>To</h2><div class="b">${esc(c.party)}</div><div>${esc([c.address, c.phone].filter(Boolean).join(' · '))}</div><table><tr><th>Goods</th><th class="r">Packs</th><th class="r">Quantity</th></tr>${c.lines.map((l) => `<tr><td>${esc(l.title)}</td><td class="r">${l.packs || ''}</td><td class="r b">${num(l.qty)}</td></tr>`).join('')}</table>
    <p>${esc(DELIVERY_METHOD_LABELS[c.method])}${c.vehicle ? ` · ${esc(c.vehicle)}` : ''}${c.tracking ? ` · ${esc(c.tracking)}` : ''} · ${esc(CHALLAN_STATUS_LABELS[c.status])}</p>${c.note ? `<p>${esc(c.note)}</p>` : ''}${sign('Sent by', c.receiver ? `Received by ${esc(c.receiver)}` : 'Received by (name, phone, signature)')}`);
}
export const stageLabel = (j: PressJob) => (j.waiting ? 'Waiting for approval' : JOB_STATUS_LABELS[j.status]);
