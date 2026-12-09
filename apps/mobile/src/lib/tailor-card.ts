import { qrSvg } from '@/lib/qr';
import { trackUrl } from '@/lib/tailor';
import { CARD_THEMES, formatMoney, garmentOf, type BusinessProfile, type CardTheme, type GarmentTemplate, type StitchOrder } from '@/lib/shared';

/*
 * The tailor's slip as a fold-over business card (90 × 54 mm each side, printed side by side on
 * plain A4 so no double-sided printing is needed): the front is the shop's card (name, owner,
 * WhatsApp, address) on a measuring-tape band with stitched edges; the back is the customer's
 * receipt with the receiving and delivery dates as calendar tiles, the price and a tracking QR.
 * Below it, a shop copy to keep with the cloth.
 */

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function day(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return { d: '–', m: '', w: '', y: '' };
  return { d: String(d.getDate()), m: MONTHS[d.getMonth()], w: DAYS[d.getDay()], y: String(d.getFullYear()) };
}

// small line icons (24 × 24)
const ICON = {
  user: '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c0-3.3 3.1-6 7-6s7 2.7 7 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  whatsapp:
    '<path d="M12 3a9 9 0 0 0-7.8 13.5L3 21l4.6-1.2A9 9 0 1 0 12 3Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M8.8 8.2c.2-.5.5-.5.8-.5h.5c.2 0 .4 0 .6.5l.7 1.6c.1.2.1.4 0 .6l-.5.7c-.1.2-.1.4 0 .6.6 1 1.4 1.8 2.4 2.4.2.1.4.1.6 0l.7-.6c.2-.1.4-.2.6-.1l1.6.8c.3.1.4.3.4.6 0 .8-.6 1.6-1.4 1.8-.9.2-2.4 0-4.2-1.4-1.7-1.3-2.8-3-3-4.1-.2-.9 0-1.6.2-1.9Z" fill="currentColor"/>',
  pin: '<path d="M12 21s7-6.1 7-11.5A7 7 0 0 0 5 9.5C5 14.9 12 21 12 21Z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="9.5" r="2.5" fill="currentColor"/>',
  phone: '<path d="M6.6 3h2.6l1.4 4.2-2 1.4a11 11 0 0 0 5.8 5.8l1.4-2 4.2 1.4v2.6A2 2 0 0 1 18 18.4 15.4 15.4 0 0 1 4.6 5 2 2 0 0 1 6.6 3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
};
const icon = (k: keyof typeof ICON, color: string) => `<svg viewBox="0 0 24 24" class="ic" style="color:${color}">${ICON[k]}</svg>`;

/** Scissors crossing a needle, drawn in the theme's accent. */
const emblem = (c: string) => `<svg viewBox="0 0 64 64" class="emblem">
  <circle cx="32" cy="32" r="30" fill="none" stroke="${c}" stroke-width="1.4" stroke-dasharray="3 2.4"/>
  <g fill="none" stroke="${c}" stroke-width="2.6" stroke-linecap="round">
    <circle cx="21" cy="44" r="6"/><circle cx="43" cy="44" r="6"/>
    <path d="M25 39.5 44 14M39 39.5 20 14"/>
  </g>
  <path d="M15 22 49 22" stroke="${c}" stroke-width="1.6" stroke-linecap="round" opacity=".85"/>
  <ellipse cx="49.5" cy="22" rx="2.2" ry="1.1" fill="none" stroke="${c}" stroke-width="1.1"/>
  <path d="M51.6 22c4 0 5 4 1.5 6s-3 6 2 6" fill="none" stroke="${c}" stroke-width="1" stroke-linecap="round" opacity=".7"/>
</svg>`;

/** A measuring tape band, 90 mm long: a tick every mm, longer every 5 and a number every 10. */
function tape(color: string, ink: string) {
  let ticks = '';
  for (let i = 1; i < 90; i++) {
    const h = i % 10 === 0 ? 2.6 : i % 5 === 0 ? 1.8 : 1.1;
    ticks += `<line x1="${i}" y1="0" x2="${i}" y2="${h}" stroke="${ink}" stroke-width="${i % 10 === 0 ? 0.28 : 0.18}"/>`;
    if (i % 10 === 0) ticks += `<text x="${i}" y="4.5" font-size="1.9" text-anchor="middle" fill="${ink}" font-family="Arial" font-weight="700">${i / 10}</text>`;
  }
  return `<svg class="tape" viewBox="0 0 90 5" preserveAspectRatio="none"><rect width="90" height="5" fill="${color}"/>${ticks}</svg>`;
}

/** A spool of thread for the corner of the front. */
const spool = (c: string) => `<svg viewBox="0 0 40 40" class="spool"><rect x="9" y="4" width="22" height="4" rx="1.5" fill="${c}"/><rect x="9" y="32" width="22" height="4" rx="1.5" fill="${c}"/>
  <rect x="12" y="8" width="16" height="24" fill="${c}" opacity=".55"/>${[11, 14, 17, 20, 23, 26, 29].map((y) => `<path d="M12 ${y} 28 ${y + 2}" stroke="${c}" stroke-width=".8"/>`).join('')}
  <path d="M28 20c6 0 8 6 4 9s-2 9 6 9" fill="none" stroke="${c}" stroke-width=".9"/></svg>`;

export interface CardOptions {
  theme: CardTheme;
  tagline: string;
  custom?: GarmentTemplate[];
  /** print the shop copy under the card (default yes) */
  shopCopy?: boolean;
}

export function cardSlipHtml(o: StitchOrder, b: BusinessProfile | null, opt: CardOptions): string {
  const t = CARD_THEMES[opt.theme] ?? CARD_THEMES.noir;
  const m = (v: number) => formatMoney(v, o.currency, o.currencyPrecision);
  const shop = b?.tradingName || b?.legalName || 'Your shop';
  const wa = b?.whatsapp || b?.phone || '';
  const rec = day(o.orderDate);
  const del = day(o.deliveryDate);
  const garments = o.items.map((i) => `${i.qty} × ${esc(garmentOf(i.garment, opt.custom ?? []).name)}`).join(' · ');
  const paid = o.balance <= 0 && o.total > 0;
  const qr = qrSvg(trackUrl(o), 120);
  const logo = b?.logo ? `<img class="logo" src="${esc(b.logo)}" alt=""/>` : emblem(t.accent);

  const css = `
  @page{size:A4;margin:10mm}
  *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{margin:0;padding:6mm;font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#1d1b16;background:#fff}
  .hint{font-size:9pt;color:#777;margin:0 0 3mm;display:flex;align-items:center;gap:6px}
  .sheet{position:relative;width:184mm;padding:2mm;border:.3mm dashed #9a9a9a;border-radius:3mm}
  .fold{display:flex;width:180mm;height:54mm;border-radius:2.6mm;overflow:hidden;box-shadow:0 1.2mm 4mm rgba(0,0,0,.18)}
  .side{position:relative;width:90mm;height:54mm;overflow:hidden}
  .side+.side{border-left:.25mm dashed rgba(0,0,0,.25)}
  .stitch{position:absolute;inset:2.2mm;border:.35mm dashed;border-radius:1.6mm;pointer-events:none}
  .ic{width:3.2mm;height:3.2mm;flex:none}
  /* front */
  .front{background:radial-gradient(120% 140% at 0% 0%,${t.bg2} 0%,${t.bg1} 62%);color:${t.ink}}
  .front .stitch{border-color:${t.accent};opacity:.55;top:7mm}
  .tape{position:absolute;left:0;top:0;width:90mm;height:5mm}
  .front .in{position:absolute;left:5.5mm;right:5mm;top:9.5mm;bottom:4.5mm;display:flex;flex-direction:column}
  .brand{display:flex;align-items:center;gap:3mm}
  .emblem,.logo{width:13mm;height:13mm;flex:none;border-radius:50%;object-fit:cover}
  .shop{font-family:Georgia,'Times New Roman',serif;font-size:15pt;font-weight:700;letter-spacing:.3px;line-height:1.05}
  .tag{font-family:Georgia,serif;font-style:italic;font-size:7.4pt;color:${t.accent};margin-top:.8mm}
  .rule{height:.3mm;margin:2.4mm 0 1.8mm;background:linear-gradient(90deg,${t.accent},transparent)}
  .row{display:flex;align-items:center;gap:1.8mm;font-size:7.6pt;line-height:1.25;margin-top:.9mm}
  .row b{font-weight:700}.row span{opacity:.92}
  .spool{position:absolute;right:3.5mm;bottom:3mm;width:11mm;height:11mm;opacity:.22}
  /* back */
  .back{background:#FBF8F1;background-image:repeating-linear-gradient(45deg,rgba(0,0,0,.022) 0 .5mm,transparent .5mm 1.2mm),repeating-linear-gradient(-45deg,rgba(0,0,0,.022) 0 .5mm,transparent .5mm 1.2mm)}
  .back .stitch{border-color:${t.deep};opacity:.35}
  .back .in{position:absolute;inset:4.4mm 4.4mm 4mm 5mm;display:flex;gap:3mm}
  .left{flex:1;min-width:0;display:flex;flex-direction:column}
  .hang{align-self:flex-start;position:relative;background:${t.deep};color:#fff;font-weight:800;font-size:8pt;letter-spacing:.5px;padding:.9mm 2.4mm .9mm 4.6mm;clip-path:polygon(2.2mm 0,100% 0,100% 100%,2.2mm 100%,0 50%)}
  .hang:before{content:'';position:absolute;left:1.6mm;top:50%;width:1.2mm;height:1.2mm;margin-top:-.6mm;border-radius:50%;background:#FBF8F1}
  .cust{font-weight:800;font-size:9pt;margin-top:1.4mm;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .gar{font-size:6.6pt;color:#6b6457;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .dates{display:flex;align-items:center;gap:1.4mm;margin-top:1.8mm}
  .cal{width:15mm;border-radius:1.4mm;overflow:hidden;background:#fff;border:.25mm solid #e2dccd;text-align:center;box-shadow:0 .4mm 1mm rgba(0,0,0,.08)}
  .cal .mo{background:#9a9384;color:#fff;font-size:5.6pt;font-weight:800;letter-spacing:.6px;padding:.4mm 0}
  .cal .dd{font-size:13pt;font-weight:800;line-height:1.05;padding-top:.4mm}
  .cal .wd{font-size:4.8pt;color:#6b6457;padding-bottom:.6mm}
  .cal.hot{border-color:${t.deep}}.cal.hot .mo{background:${t.deep}}.cal.hot .dd{color:${t.deep}}
  .lbl{font-size:4.8pt;font-weight:800;letter-spacing:.6px;color:#8b8475;text-align:center;margin-bottom:.5mm}
  .thread{flex:1;height:5mm;min-width:5mm}
  .money{display:flex;gap:1.2mm;margin-top:auto}
  .money div{flex:1;background:#fff;border:.25mm solid #e2dccd;border-radius:1.2mm;padding:.6mm 1mm}
  .money small{display:block;font-size:4.6pt;font-weight:800;letter-spacing:.5px;color:#8b8475}
  .money b{font-size:7pt;white-space:nowrap}
  .money .due{background:${t.deep};border-color:${t.deep};color:#fff}.money .due small{color:rgba(255,255,255,.8)}
  .right{width:24mm;display:flex;flex-direction:column;align-items:center}
  .qr{width:22mm;height:22mm;background:#fff;border-radius:1.6mm;padding:.8mm;border:.25mm solid #e2dccd}
  .qr svg{width:100%;height:100%}
  .scan{font-size:5pt;font-weight:700;color:${t.deep};text-align:center;margin-top:.8mm;line-height:1.2}
  .bring{font-size:4.6pt;color:#8b8475;text-align:center;margin-top:auto;line-height:1.25}
  .urgent{position:absolute;right:-9mm;top:3.2mm;transform:rotate(38deg);background:#DC2626;color:#fff;font-size:5.4pt;font-weight:900;letter-spacing:1px;padding:.5mm 10mm}
  .stamp{position:absolute;left:36mm;top:17mm;transform:rotate(-14deg);border:.6mm solid #15803D;color:#15803D;border-radius:1.4mm;font-weight:900;font-size:11pt;letter-spacing:2px;padding:.2mm 2.2mm;opacity:.8}
  .labels{display:flex;width:180mm;margin-top:1.4mm;font-size:7pt;color:#999}.labels div{width:90mm;text-align:center}
  /* shop copy */
  .cut{display:flex;align-items:center;gap:2mm;color:#999;font-size:8pt;margin:7mm 0 3mm;width:184mm}
  .cut:before,.cut:after{content:'';flex:1;border-top:.3mm dashed #aaa}
  .copy{width:184mm;border:.35mm solid #222;border-radius:2mm;padding:3mm 4mm;display:flex;gap:4mm;font-size:8.5pt}
  .copy .grow{flex:1}.copy h3{margin:0 0 1mm;font-size:11pt}.copy .k{color:#777}
  .copy table{border-collapse:collapse;width:100%;margin-top:1.4mm}.copy td{padding:.6mm 0;border-bottom:.2mm solid #ddd}
  .copy .qr2{width:20mm;height:20mm}.copy .qr2 svg{width:100%;height:100%}
  .sign{margin-top:4mm;display:flex;gap:6mm;font-size:7.5pt;color:#777}.sign div{flex:1;border-top:.3mm solid #999;padding-top:1mm}
  `;

  const front = `<div class="side front">
    ${tape(t.tape, '#2a2418')}
    <div class="stitch"></div>
    <div class="in">
      <div class="brand">${logo}<div style="min-width:0"><div class="shop">${esc(shop)}</div>${opt.tagline ? `<div class="tag">${esc(opt.tagline)}</div>` : ''}</div></div>
      <div class="rule"></div>
      ${b?.ownerName ? `<div class="row">${icon('user', t.accent)}<span><b>${esc(b.ownerName)}</b></span></div>` : ''}
      ${wa ? `<div class="row">${icon(b?.whatsapp ? 'whatsapp' : 'phone', t.accent)}<span><b>${esc(wa)}</b></span></div>` : ''}
      ${b?.address ? `<div class="row">${icon('pin', t.accent)}<span>${esc(b.address)}</span></div>` : ''}
    </div>
    ${spool(t.accent)}
  </div>`;

  const back = `<div class="side back">
    <div class="stitch"></div>
    ${o.urgent ? '<div class="urgent">URGENT</div>' : ''}
    <div class="in">
      <div class="left">
        <div class="hang">${esc(o.number)}</div>
        <div class="cust">${esc(o.clientName)}</div>
        <div class="gar">${garments}</div>
        <div class="dates">
          <div><div class="lbl">RECEIVED</div><div class="cal"><div class="mo">${rec.m} ${rec.y.slice(2)}</div><div class="dd">${rec.d}</div><div class="wd">${rec.w}</div></div></div>
          <svg class="thread" viewBox="0 0 40 10" preserveAspectRatio="none"><path d="M1 7C10 1 18 9 27 4" fill="none" stroke="${t.deep}" stroke-width="1" stroke-dasharray="2 1.6"/><path d="M27 4l11-1.5" stroke="#777" stroke-width="1.1" stroke-linecap="round"/><ellipse cx="37" cy="2.6" rx="1.6" ry=".7" fill="none" stroke="#777" stroke-width=".6"/></svg>
          <div><div class="lbl">DELIVERY</div><div class="cal hot"><div class="mo">${del.m} ${del.y.slice(2)}</div><div class="dd">${del.d}</div><div class="wd">${del.w}</div></div></div>
        </div>
        <div class="money">
          <div><small>TOTAL</small><b>${m(o.total)}</b></div>
          <div><small>ADVANCE</small><b>${m(o.paid)}</b></div>
          <div class="${paid ? '' : 'due'}"><small>BALANCE</small><b>${m(Math.max(0, o.balance))}</b></div>
        </div>
      </div>
      <div class="right">
        <div class="qr">${qr}</div>
        <div class="scan">Scan to track<br/>your order</div>
        <div class="bring">Please bring this card<br/>to collect your clothes</div>
      </div>
    </div>
    ${paid ? '<div class="stamp">PAID</div>' : ''}
  </div>`;

  const copy =
    opt.shopCopy === false
      ? ''
      : `<div class="cut">✂ cut here — shop copy</div>
    <div class="copy">
      <div class="grow">
        <h3>${esc(o.number)} · ${esc(o.clientName)}${o.urgent ? ' · <span style="color:#DC2626">URGENT</span>' : ''}</h3>
        <div class="k">${o.clientPhone ? `${esc(o.clientPhone)} · ` : ''}Received ${esc(o.orderDate)} · <b style="color:#000">Delivery ${esc(o.deliveryDate)}</b>${o.workerName ? ` · Worker: ${esc(o.workerName)}` : ''}</div>
        <table>
          ${o.items.map((i) => `<tr><td>${i.qty} × ${esc(garmentOf(i.garment, opt.custom ?? []).name)}${i.fabric ? ` <span class="k">· ${esc(i.fabric)}</span>` : ''}${i.notes ? ` <span class="k">· ${esc(i.notes)}</span>` : ''}</td><td style="text-align:right">${m(i.qty * i.price)}</td></tr>`).join('')}
          <tr><td style="text-align:right">Total · Advance · <b>Balance</b></td><td style="text-align:right;white-space:nowrap">${m(o.total)} · ${m(o.paid)} · <b>${m(Math.max(0, o.balance))}</b></td></tr>
        </table>
        ${o.instructions ? `<div style="margin-top:1.4mm"><b>Instructions:</b> ${esc(o.instructions)}</div>` : ''}
        <div class="sign"><div>Received by</div><div>Delivered on</div><div>Customer signature</div></div>
      </div>
      <div class="qr2">${qr}</div>
    </div>`;

  return `<!doctype html><html><head><meta charset="utf-8"/><title>${esc(o.number)} card</title><style>${css}</style></head><body>
    <div class="hint">✂ Cut along the dashed line, then fold in the middle: the shop's card on one side, the order on the other.</div>
    <div class="sheet"><div class="fold">${front}${back}</div></div>
    <div class="labels"><div>front</div><div>back</div></div>
    ${copy}
  </body></html>`;
}

/** A made-up order to preview the card from the settings screen. */
export function sampleOrder(currency = 'PKR', precision = 0): StitchOrder {
  const d = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const k = 10 ** precision;
  const item = (garment: string, qty: number, price: number, fabric = '') => ({ garment, qty, price: price * k, profileId: null, designId: null, fabric, fabricItemId: null, fabricQty: 0, fabricPrice: 0, notes: '' });
  return {
    id: 'sample', number: 'ST-00042', clientId: '', clientName: 'Ahmed Raza', clientPhone: '0300 1234567', businessId: '',
    orderDate: d(0), deliveryDate: d(7), urgent: false, status: 'received', workerId: null, workerName: 'Ustad Bashir',
    items: [item('shalwar_kameez', 2, 2500, 'Wash & wear'), item('waistcoat', 1, 3500)],
    instructions: 'Ban collar, two side pockets', notes: '', photos: [], total: 8500 * k, paid: 3000 * k, balance: 5500 * k,
    invoiceId: null, invoiceNumber: '', token: 'sample', currency, currencyPrecision: precision, createdAt: '', updatedAt: '',
  };
}
