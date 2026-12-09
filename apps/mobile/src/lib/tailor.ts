import { Linking, Platform } from 'react-native';
import { API_URL } from '@/lib/api';
import { qrSvg } from '@/lib/qr';
import {
  FIELD_BY_KEY,
  STITCH_STATUS_LABELS,
  TAILOR_MESSAGES,
  describeDesign,
  fillTailorMessage,
  formatMoney,
  garmentOf,
  showMeasure,
  waLink,
  type BusinessProfile,
  type Design,
  type GarmentTemplate,
  type MeasurementProfile,
  type StitchOrder,
  type TailorMessage,
} from '@/lib/shared';

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const shopName = (b: BusinessProfile | null | undefined) => b?.tradingName || b?.legalName || '';
export const trackUrl = (o: StitchOrder) => `${API_URL}/o/${o.token}`;
export const lookUrl = (token: string) => `${API_URL}/look/${token}`;

const CSS = `*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:-apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#1c1c1e;margin:0;padding:18px;font-size:12px}
h1{font-size:18px;margin:0}h2{font-size:13px;margin:14px 0 6px;text-transform:uppercase;letter-spacing:.6px;color:#555}.m{color:#666}
table{width:100%;border-collapse:collapse}td,th{padding:6px 8px;border-bottom:1px solid #e3e3e6;text-align:left}th{font-size:11px;color:#555;text-transform:uppercase}
.r{text-align:right}.top{display:flex;justify-content:space-between;gap:14px;align-items:flex-start}.big{font-size:15px;font-weight:800}.ur{font-family:'Noto Nastaliq Urdu','Noto Naskh Arabic',serif;direction:rtl}
.box{border:1.5px solid #1c1c1e;border-radius:8px;padding:8px 10px;margin-top:10px}`;
const page = (title: string, body: string) => `<!doctype html><html><head><meta charset="utf-8"/><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;

/** A measurement card the tailor can print, pin to the fabric, or send to the customer. */
export function measurementHtml(p: MeasurementProfile, b: BusinessProfile | null, custom: GarmentTemplate[] = []): string {
  const g = garmentOf(p.garment, custom);
  const known = g.fields.filter((k) => p.values[k] !== undefined);
  const extra = Object.keys(p.values).filter((k) => !g.fields.includes(k));
  const rows = [...known, ...extra]
    .map((k) => `<tr><td>${esc(FIELD_BY_KEY[k]?.label ?? k)}</td><td class="ur">${esc(FIELD_BY_KEY[k]?.ur ?? '')}</td><td class="r big">${esc(showMeasure(p.values[k], p.unit))}</td></tr>`)
    .join('');
  return page(
    `Measurements ${p.clientName ?? ''}`,
    `<div class="top"><div><div class="m">${esc(shopName(b))}</div><h1>${esc(p.clientName ?? '')}</h1><div class="m">${esc(g.name)}${p.name ? ` · ${esc(p.name)}` : ''} · ${esc(p.takenOn)} · ${p.unit === 'in' ? 'inches' : 'cm'}</div></div></div>
     <table style="margin-top:10px"><tr><th>Measurement</th><th></th><th class="r">Size</th></tr>${rows}</table>
     <div class="box"><b>Fit:</b> ${esc(p.fit)}${p.bodyShape.length ? ` · <b>Body:</b> ${esc(p.bodyShape.join(', '))}` : ''}${p.notes ? `<br/><b>Notes:</b> ${esc(p.notes)}` : ''}</div>`,
  );
}

/** The order slip: customer copy with the tracking QR, and the work details for the cutting master. */
export function orderSlipHtml(o: StitchOrder, b: BusinessProfile | null, profiles: MeasurementProfile[], designs: Design[], custom: GarmentTemplate[] = []): string {
  const m = (v: number) => formatMoney(v, o.currency, o.currencyPrecision);
  const items = o.items
    .map((i) => {
      const g = garmentOf(i.garment, custom);
      const d = designs.find((x) => x.id === i.designId);
      const p = profiles.find((x) => x.id === i.profileId);
      const meas = p ? Object.entries(p.values).map(([k, v]) => `${esc(FIELD_BY_KEY[k]?.label ?? k)} ${esc(showMeasure(v, p.unit))}`).join(' · ') : '';
      return `<tr><td><b>${i.qty} × ${esc(g.name)}</b>${d ? `<br/><span class="m">${esc(d.name)} — ${esc(describeDesign(d.config, custom))}</span>` : ''}${i.fabric ? `<br/><span class="m">Fabric: ${esc(i.fabric)}</span>` : ''}${meas ? `<br/><span class="m">${meas}</span>` : ''}${i.notes ? `<br/><span class="m">${esc(i.notes)}</span>` : ''}</td><td class="r">${m(i.qty * i.price)}</td></tr>`;
    })
    .join('');
  return page(
    `Order ${o.number}`,
    `<div class="top"><div><div class="m">${esc(shopName(b))}${b?.phone ? ` · ${esc(b.phone)}` : ''}</div><h1>Stitching order ${esc(o.number)}</h1>
       <div class="m">${esc(o.clientName)}${o.clientPhone ? ` · ${esc(o.clientPhone)}` : ''}</div>
       <div class="m">Booked ${esc(o.orderDate)} · <b>Delivery ${esc(o.deliveryDate)}</b>${o.urgent ? ' · <b>URGENT</b>' : ''}</div></div>
       <div style="text-align:center">${qrSvg(trackUrl(o), 92)}<div class="m" style="font-size:9px">Scan to track</div></div></div>
     <table style="margin-top:10px"><tr><th>Garments</th><th class="r">Amount</th></tr>${items}
       <tr><td class="r">Total</td><td class="r big">${m(o.total)}</td></tr><tr><td class="r">Paid</td><td class="r">${m(o.paid)}</td></tr><tr><td class="r"><b>Balance</b></td><td class="r big">${m(o.balance)}</td></tr></table>
     ${o.instructions ? `<div class="box"><b>Instructions:</b> ${esc(o.instructions)}</div>` : ''}
     <div class="m" style="margin-top:10px">Status: ${esc(STITCH_STATUS_LABELS[o.status])}${o.workerName ? ` · Worker: ${esc(o.workerName)}` : ''}</div>`,
  );
}

/** WhatsApp text for an order (opens WhatsApp with the message ready; the tailor presses send). */
export function orderMessage(kind: TailorMessage, o: StitchOrder, b: BusinessProfile | null, extra: Record<string, string> = {}): string {
  const m = (v: number) => formatMoney(v, o.currency, o.currencyPrecision);
  return fillTailorMessage(TAILOR_MESSAGES[kind], {
    name: o.clientName,
    number: o.number,
    date: o.deliveryDate,
    total: m(o.total),
    paid: m(o.paid),
    balance: m(o.balance),
    status: STITCH_STATUS_LABELS[o.status],
    shop: shopName(b),
    garment: o.items.map((i) => garmentOf(i.garment).name).join(', '),
    ...extra,
  });
}
export async function sendWhatsApp(phone: string, text: string) {
  const url = phone ? waLink(phone, text) : `https://wa.me/?text=${encodeURIComponent(text)}`;
  if (Platform.OS === 'web') window.open(url, '_blank');
  else await Linking.openURL(url);
}

// ---------------------------------------------------------------- speech (where the device offers it)

type Recog = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: (e: any) => void; onerror: (e: any) => void; onend: () => void };
/** Browser speech recognition (Chrome, Edge, the Windows app). On phones the keyboard's microphone is used instead. */
export function speechAvailable(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);
}
export function listen(lang: 'en-PK' | 'ur-PK', onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void): () => void {
  const C = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const r: Recog = new C();
  r.lang = lang;
  r.interimResults = true;
  r.continuous = true;
  let text = '';
  r.onresult = (e: any) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) text += `${e.results[i][0].transcript}, `;
      else interim += e.results[i][0].transcript;
    }
    onText((text + interim).trim(), !interim);
  };
  r.onerror = (e: any) => onEnd(e?.error === 'not-allowed' ? 'Allow the microphone to use voice entry.' : e?.error === 'no-speech' ? 'Nothing was heard. Try again.' : 'Voice entry stopped.');
  r.onend = () => onEnd();
  r.start();
  return () => r.stop();
}

/** Badge colour for an order stage. */
export const statusBadge = (s: StitchOrder['status']) => (s === 'delivered' ? 'paid' : s === 'cancelled' ? 'cancelled' : s === 'ready' ? 'active' : s === 'received' ? 'pending' : 'partially_paid');
