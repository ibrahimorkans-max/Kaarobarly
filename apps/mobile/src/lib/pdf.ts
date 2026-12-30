import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { API_URL } from './api';
import { qrSvg } from './qr';
import {
  PAYMENT_METHOD_LABELS,
  customValueText,
  formatMoney,
  percentToString,
  qtyToString,
  type BusinessProfile,
  type Client,
  type ClientLedger,
  type CreditNote,
  type CustomField,
  type DocLanguage,
  type CustomValues,
  type Invoice,
  type InvoiceTemplate,
  type Payment,
  type PayrollRun,
  type ZReport,
  POS_TENDER_LABELS,
  type Payslip,
  type Proposal,
  milestoneAmounts,
  type Purchase,
  type Quotation,
  type ReportData,
  PAY_CARD_CSS,
  payCardHtml,
  payLines,
} from './shared';

export type Paper = 'A4' | 'A5' | 'thermal' | 'thermal58' | RollPaper;
/** One label per page, for label printers. */
export type RollPaper = 'roll38x25' | 'roll50x25' | 'roll50x30' | 'roll60x40' | 'shelf80x40';
const roll = (w: number, h: number) => ({ width: Math.round((w * 72) / 25.4), height: Math.round((h * 72) / 25.4), css: `${w}mm ${h}mm`, px: Math.round((w * 96) / 25.4), pxHeight: Math.round((h * 96) / 25.4), mm: h });
export const PAPERS: { value: Paper; label: string }[] = [
  { value: 'A4', label: 'A4' },
  { value: 'A5', label: 'A5' },
  { value: 'thermal', label: 'Thermal 80mm' },
  { value: 'thermal58', label: 'Thermal 58mm' },
];
/** Page size in PostScript points (for PDF) and CSS pixels (for on-screen preview and images). */
export const PAPER_SIZE: Record<Paper, { width: number; height: number; css: string; px: number; pxHeight: number; mm: number }> = {
  A4: { width: 595, height: 842, css: 'A4', px: 794, pxHeight: 1123, mm: 296 },
  A5: { width: 420, height: 595, css: 'A5', px: 559, pxHeight: 794, mm: 209 },
  thermal: { width: 226, height: 800, css: '80mm auto', px: 302, pxHeight: 0, mm: 0 },
  thermal58: { width: 164, height: 800, css: '58mm auto', px: 219, pxHeight: 0, mm: 0 },
  roll38x25: roll(38, 25),
  roll50x25: roll(50, 25),
  roll50x30: roll(50, 30),
  roll60x40: roll(60, 40),
  shelf80x40: roll(80, 40),
};

/** Default accent and dark colour of each design. */
export const TEMPLATE_COLORS: Record<InvoiceTemplate, { accent: string; dark: string }> = {
  tijar: { accent: '#14A383', dark: '#0F2A3B' },
  royal: { accent: '#B8893B', dark: '#1B2A4A' },
  amber: { accent: '#E9A23B', dark: '#4A4A4D' },
  ocean: { accent: '#1F3A8A', dark: '#14275F' },
  violet: { accent: '#4B3F9E', dark: '#2A2360' },
  crimson: { accent: '#E0483E', dark: '#2B2B2E' },
  classic: { accent: '#111111', dark: '#111111' },
};

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const nl = (s: string) => esc(s).replace(/\n/g, '<br/>');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fd = (d: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? '');
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
};
const STATUS: Record<string, string> = {
  draft: 'DRAFT', unpaid: 'UNPAID', partially_paid: 'PARTIALLY PAID', paid: 'PAID', overdue: 'OVERDUE', cancelled: 'CANCELLED',
  sent: 'SENT', accepted: 'ACCEPTED', rejected: 'REJECTED', expired: 'EXPIRED', converted: 'ACCEPTED',
};

const LABELS = {
  invoice: { title: 'INVOICE', to: 'Invoice to', short: 'Invoice', due: 'Due date', dueLower: 'due' },
  quotation: { title: 'QUOTATION', to: 'Quotation for', short: 'Quote', due: 'Valid until', dueLower: 'valid until' },
  purchase: { title: 'PURCHASE', to: 'Bought from', short: 'Purchase', due: 'Recorded', dueLower: 'recorded' },
  order: { title: 'PURCHASE ORDER', to: 'Supplier', short: 'PO', due: 'Deliver by', dueLower: 'deliver by' },
  debitNote: { title: 'DEBIT NOTE', to: 'Debit to', short: 'Debit note', due: 'Due date', dueLower: 'due' },
  creditNote: { title: 'CREDIT NOTE', to: 'Credit to', short: 'Credit note', due: 'Against', dueLower: 'against' },
  receipt: { title: 'GOODS RECEIVED', to: 'Received from', short: 'GRN', due: 'Received', dueLower: 'received' },
};

export const DEFAULT_DISCLAIMER =
  'This is a computer-generated document. Please check all details on receipt; errors and omissions excepted (E&OE). Goods once sold are subject to the terms agreed between both parties.';

/** "Cash" for cash; otherwise the bank / wallet transaction ID, or a dash when none was entered. */
export const txnId = (method: string, reference: string) => (method === 'cash' ? 'Cash' : reference || '—');

/** Notes and Disclaimer, printed at the end of every invoice, quotation and purchase slip. */
function tailHtml(notes: string, b: BusinessProfile) {
  const disc = nl(b.invoiceDisclaimer || DEFAULT_DISCLAIMER);
  return `<div class="tail"><div><div class="label">Notes</div><div class="muted">${notes ? nl(notes) : '—'}</div></div>
    <div><div class="label">Disclaimer</div><div class="muted" style="font-size:.9em">${disc}</div></div></div>`;
}

/** Mix a hex colour with white: tint('#1F3A8A', 0.9) is a very light blue. */
function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) + (255 - ((n >> shift) & 255)) * amount);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

const BASE_CSS = `
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
html, body { margin: 0; padding: 0; background: #fff; }
body { font-family: -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1c1c1e; line-height: 1.45; }
h1, h2, h3, p { margin: 0; }
.muted { color: #666; overflow-wrap: anywhere; }
.r { text-align: right; white-space: nowrap; }
.page { position: relative; display: flex; flex-direction: column; overflow: hidden; }
.grow { flex: 1; }
table { width: 100%; border-collapse: collapse; }
.label { font-size: .78em; text-transform: uppercase; letter-spacing: .8px; font-weight: 700; margin-bottom: 3px; }
.items td, .items th { padding: 9px 10px; vertical-align: top; }
.items th { text-align: left; font-size: .82em; text-transform: uppercase; letter-spacing: .5px; }
.items th.r { text-align: right; }
.items small { display: block; color: #666; font-size: .86em; margin-top: 1px; }
.tot td { padding: 4px 10px; }
.tot .grand td { font-weight: 800; font-size: 1.12em; }
.tot .due td { font-weight: 700; }
.badge { display: inline-block; padding: 2px 9px; border-radius: 20px; font-weight: 700; font-size: .72em; letter-spacing: .7px; border: 1.5px solid currentColor; }
.logo { max-height: 62px; max-width: 170px; object-fit: contain; display: block; }
.sig img { max-height: 58px; max-width: 170px; object-fit: contain; display: block; }
.sig .stamp { max-height: 74px; }
.sig .name { font-weight: 700; }
.extra { margin-top: 14px; }
.extra table td, .extra table th { padding: 5px 8px; border-bottom: 1px solid #e3e3e6; text-align: left; font-size: .93em; }
.extra table th { font-size: .78em; text-transform: uppercase; letter-spacing: .5px; color: #555; }
.extra .r { text-align: right; }
.two { display: flex; gap: 22px; align-items: flex-start; }
.two > * { flex: 1; min-width: 0; }
.tail { display: flex; gap: 22px; margin-top: 16px; padding-top: 10px; border-top: 1px dashed #c9c9cf; }
.tail > * { flex: 1; min-width: 0; }
`;

function shell(title: string, paper: Paper, css: string, body: string, vars = ''): string {
  const s = PAPER_SIZE[paper];
  const thermal = paper === 'thermal' || paper === 'thermal58';
  return `<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=${s.px}"/><title>${esc(title)}</title>
<style>
@page { size: ${s.css}; margin: ${thermal ? '3mm' : '0'}; }
:root { ${vars} }
body { font-size: ${thermal ? 10 : paper === 'A5' ? 9 : 12}px; }
.page { ${thermal ? 'padding: 6px;' : `min-height: ${s.mm}mm;`} }
${BASE_CSS}${css}
</style></head><body>${body}</body></html>`;
}

// ---------------------------------------------------------------- Urdu documents

/** Urdu for the fixed words printed on documents. Business names, items and notes are left as typed. */
const UR: Record<string, string> = {
  INVOICE: 'انوائس', QUOTATION: 'کوٹیشن', PURCHASE: 'خریداری', 'PURCHASE ORDER': 'خریداری آرڈر', 'GOODS RECEIVED': 'وصول شدہ مال',
  'DEBIT NOTE': 'ڈیبٹ نوٹ', 'CREDIT NOTE': 'کریڈٹ نوٹ', RECEIPT: 'رسید', 'PAYMENT RECEIPT': 'ادائیگی کی رسید',
  'Invoice to': 'بنام', 'Quotation for': 'برائے', 'Bought from': 'خریدا از', Supplier: 'سپلائر', 'Received from': 'وصول از', 'Debit to': 'بنام', 'Credit to': 'بنام',
  Invoice: 'انوائس', Quote: 'کوٹیشن', Purchase: 'خریداری', PO: 'آرڈر', GRN: 'وصولی', 'Debit note': 'ڈیبٹ نوٹ', 'Credit note': 'کریڈٹ نوٹ',
  No: 'نمبر', 'No.': 'نمبر', 'Item description': 'تفصیل', Items: 'اشیاء', Price: 'قیمت', Qty: 'مقدار', 'Disc.': 'رعایت', Tax: 'ٹیکس', 'Tax (included)': 'ٹیکس (شامل)',
  Total: 'کل', 'Sub total': 'ذیلی کل', 'Grand total': 'کل رقم', 'Item discounts': 'اشیاء پر رعایت', Discount: 'رعایت', Rounding: 'راؤنڈنگ',
  Paid: 'ادا شدہ', 'Balance due': 'بقایا رقم', Date: 'تاریخ', 'Due date': 'آخری تاریخ', 'Valid until': 'کارآمد تا', 'Deliver by': 'ترسیل تا', Received: 'وصول', Recorded: 'درج', Against: 'بمقابلہ',
  Notes: 'نوٹس', Disclaimer: 'اعلان', 'Payment details': 'ادائیگی کی تفصیل', 'Installment schedule': 'اقساط کا شیڈول', 'Payments received': 'وصول شدہ ادائیگیاں',
  'Authorized signature': 'مجاز دستخط', Reference: 'حوالہ', Ref: 'حوالہ', Method: 'طریقہ', 'Transaction ID': 'ٹرانزیکشن آئی ڈی', Amount: 'رقم', Receipt: 'رسید', Due: 'واجب',
  Status: 'حالت', Details: 'تفصیلات', 'Payment method': 'ادائیگی کا طریقہ', 'Received by': 'وصول کنندہ', 'This payment': 'یہ ادائیگی', 'Bank details': 'بینک کی تفصیل',
  'Thank you for your business!': 'آپ کے کاروبار کا شکریہ!', 'Scan to pay': 'ادائیگی کے لیے اسکین کریں', 'Scan to view online': 'آن لائن دیکھنے کے لیے اسکین کریں',
  'Bank information': 'بینک کی معلومات', 'Account name': 'اکاؤنٹ کا نام', 'Account number': 'اکاؤنٹ نمبر', 'Bank name': 'بینک کا نام', 'Payment information': 'ادائیگی کی معلومات', 'Terms and conditions': 'شرائط و ضوابط', 'Payment terms': 'ادائیگی کی شرائط', 'Office address': 'دفتر کا پتہ',
  'Amount received': 'وصول شدہ رقم', 'Applied to': 'برائے', 'Bill to': 'بنام', Client: 'کلائنٹ', 'Payment info': 'ادائیگی کی معلومات',
  PAID: 'ادا شدہ', UNPAID: 'غیر ادا شدہ', OVERDUE: 'واجب الادا', 'PARTIALLY PAID': 'جزوی ادا', DRAFT: 'مسودہ', To: 'بنام',
};
const UR_CSS = `.ur { font-family: 'Noto Nastaliq Urdu', 'Jameel Noori Nastaleeq', 'Noto Naskh Arabic', serif; direction: rtl; unicode-bidi: isolate; }`;

/** Put Urdu next to (or instead of) the fixed English words of a finished document. */
export function localize(html: string, lang: DocLanguage): string {
  if (lang === 'en') return html;
  const swapped = html.replace(/>([^<>]{1,40})</g, (m, raw: string) => {
    const text = raw.trim();
    const colon = text.endsWith(':') ? ':' : '';
    const ur = UR[text] ?? UR[text.replace(/[:#]\s*$/, '').trim()];
    if (!ur) return m;
    return lang === 'ur' ? `><span class="ur">${ur}${colon}</span><` : `>${raw} <span class="ur">${ur}${colon}</span><`;
  });
  return swapped.replace('</style>', `${UR_CSS}</style>`);
}

// ---------------------------------------------------------------- QR code on invoices

const QR_CSS = '.qrbox { display: flex; gap: 12px; align-items: center; } .qrbox svg { width: 92px; height: 92px; display: block; }';

function qrFor(d: InvoiceDoc): { svg: string; label: string; hint: string } | null {
  const b = d.business;
  const mode = b.qrMode ?? 'none';
  if (mode === 'none' || (d.docType && d.docType !== 'invoice' && d.docType !== 'debitNote')) return null;
  if (mode === 'portal') {
    if (!d.client.portalToken) return null;
    const url = `${API_URL}/p/${d.client.portalToken}`;
    return { svg: qrSvg(url), label: 'Scan to view online', hint: url };
  }
  const lines = [b.tradingName || b.legalName, ...payLines(b).map(([k, v]) => `${k}: ${v}`), b.bankDetails, d.invoice.number && `Ref: ${d.invoice.number}`, `Amount: ${formatMoney(d.invoice.balance || d.invoice.total, d.invoice.currency, d.invoice.currencyPrecision)}`].filter(Boolean);
  if (!payLines(b).length && !b.bankDetails) return null;
  return { svg: qrSvg(lines.join('\n')), label: 'Scan to pay', hint: b.iban ? `IBAN ${b.iban}` : [b.bankName, b.accountNumber].filter(Boolean).join(' ') || 'Bank details' };
}

/** A credit note, printed with the invoice designs. */
export function creditNoteHtml(n: CreditNote, client: Client, b: BusinessProfile, paper: Paper = 'A5', template?: InvoiceTemplate): string {
  const invoice = {
    id: n.id, number: n.number, businessId: n.businessId, clientId: n.clientId, clientName: n.clientName, businessName: b.tradingName || b.legalName,
    issueDate: n.date, dueDate: n.date, reference: `Against ${n.invoiceNumber}`, billingAddress: '',
    lines: n.lines.map((l) => ({ serviceId: null, name: l.name, description: '', qty: l.qty, unit: l.unit, unitPrice: l.unitPrice, discountType: 'percent', discountValue: 0, taxRateBp: 0, lineTotal: l.amount })),
    overallDiscountType: 'percent', overallDiscountValue: 0, charges: [], notes: n.reason, paymentTerms: '', installments: [], status: 'final', displayStatus: n.status === 'cancelled' ? 'cancelled' : '',
    currency: n.currency, currencyPrecision: n.currencyPrecision, taxInclusive: false, rounding: 'none', subtotal: n.total, itemDiscounts: 0, overallDiscount: 0, taxableAmount: n.total, taxAmount: 0,
    chargesTotal: 0, roundingAdjustment: 0, total: n.total, paid: 0, balance: 0, createdAt: n.createdAt, finalizedAt: n.createdAt,
  } as unknown as Invoice;
  return invoiceHtml({ docType: 'creditNote', invoice, business: b, client, payments: [] }, paper, template);
}

// ---------------------------------------------------------------- shared invoice pieces

/** Custom fields marked "print on invoices", kept current by the workspace store. */
let printFields: CustomField[] = [];
export function setPrintFields(fields: CustomField[]) {
  printFields = fields.filter((f) => f.showOnPdf);
}
function printedValues(entity: 'client' | 'invoice', values: CustomValues | undefined): [string, string][] {
  return printFields
    .filter((f) => f.entity === entity)
    .map((f): [string, string] => {
      const v = customValueText(f, values?.[f.id]);
      return [f.label, f.type === 'date' && /^d{4}-d{2}-d{2}$/.test(v) ? fd(v) : v];
    })
    .filter(([, v]) => !!v);
}

interface InvoiceDoc {
  /** what the document is; quotations and purchases reuse the invoice designs with their own wording */
  docType?: 'invoice' | 'quotation' | 'purchase' | 'order' | 'receipt' | 'debitNote' | 'creditNote';
  invoice: Invoice;
  business: BusinessProfile;
  client: Client;
  payments: Payment[];
  /** extra label/value rows printed as "Payment details" (purchases) */
  info?: [string, string][];
}

function parts(d: InvoiceDoc) {
  const { invoice: i, business: b, client: c } = d;
  const m = (v: number) => formatMoney(v, i.currency, i.currencyPrecision);
  const hasDisc = i.lines.some((l) => l.discountValue > 0);
  const hasTax = i.lines.some((l) => l.taxRateBp > 0);
  const head = `<tr><th>No</th><th>Item description</th><th class="r">Price</th><th class="r">Qty</th>${hasDisc ? '<th class="r">Disc.</th>' : ''}${hasTax ? '<th class="r">Tax</th>' : ''}<th class="r">Total</th></tr>`;
  const rows = i.lines
    .map((l, n) => {
      const disc = l.discountValue > 0 ? (l.discountType === 'percent' ? `${percentToString(l.discountValue)}%` : m(l.discountValue)) : '';
      return `<tr><td>${String(n + 1).padStart(2, '0')}.</td><td><b>${esc(l.name)}</b>${l.description ? `<small>${nl(l.description)}</small>` : ''}</td>
        <td class="r">${m(l.unitPrice)}</td><td class="r">${qtyToString(l.qty)} ${esc(l.unit)}</td>${hasDisc ? `<td class="r">${disc}</td>` : ''}${hasTax ? `<td class="r">${l.taxRateBp ? percentToString(l.taxRateBp) + '%' : ''}</td>` : ''}
        <td class="r">${m(l.lineTotal ?? 0)}</td></tr>`;
    })
    .join('');
  const t = (k: string, v: string, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="r">${v}</td></tr>`;
  const sub = [
    t('Sub total', m(i.subtotal)),
    i.itemDiscounts ? t('Item discounts', `− ${m(i.itemDiscounts)}`) : '',
    i.overallDiscount ? t(`Discount${i.overallDiscountType === 'percent' ? ` ${percentToString(i.overallDiscountValue)}%` : ''}`, `− ${m(i.overallDiscount)}`) : '',
    i.taxAmount ? t(i.taxInclusive ? 'Tax (included)' : 'Tax', m(i.taxAmount)) : '',
    ...i.charges.map((ch) => t(esc(ch.label), m(ch.amount))),
    i.roundingAdjustment ? t('Rounding', m(i.roundingAdjustment)) : '',
  ].join('');
  const grand = t(i.status === 'final' && i.paid > 0 ? 'Total' : 'Grand total', m(i.total), 'grand');
  const paidRows = i.status === 'final' && i.paid > 0 ? t('Paid', m(i.paid)) + t('Balance due', m(i.balance), 'due') : '';

  const paid = d.payments.filter((p) => p.verificationStatus !== 'rejected');
  const paymentRows = paid
    .map((p) => `<tr><td>${fd(p.date)}</td><td>${esc(p.number)}</td><td>${PAYMENT_METHOD_LABELS[p.method]}</td><td>${esc(txnId(p.method, p.reference))}</td><td class="r">${m(p.allocations.find((x) => x.invoiceId === i.id)?.amount ?? 0)}</td></tr>`)
    .join('');
  const info = (d.info ?? []).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`).join('');
  const details = printedValues('invoice', i.custom).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${esc(v)}</td></tr>`).join('');
  const schedule = i.installments
    .map((s, n) => `<tr><td>${n + 1}</td><td>${fd(s.dueDate)}</td><td>${s.status === 'paid' ? 'Paid' : s.status === 'partial' ? `Part paid ${m(s.paid ?? 0)}` : s.status === 'overdue' ? 'Overdue (unpaid)' : 'Unpaid'}</td><td class="r">${m(s.amount)}</td></tr>`)
    .join('');
  const qr = qrFor(d);
  const extras = `${qr ? `<div class="extra qrbox"><div>${qr.svg}</div><div><div class="label">${qr.label}</div><div class="muted">${esc(qr.hint)}</div></div></div>` : ''}${details ? `<div class="extra"><div class="label">Details</div><table>${details}</table></div>` : ''}${info ? `<div class="extra"><div class="label">Payment details</div><table>${info}</table></div>` : ''}${schedule ?`<div class="extra"><div class="label">Installment schedule</div><table><tr><th>#</th><th>Due</th><th>Status</th><th class="r">Amount</th></tr>${schedule}</table></div>` : ''}
    ${paymentRows ? `<div class="extra"><div class="label">Payments received</div><table><tr><th>Date</th><th>Receipt</th><th>Method</th><th>Transaction ID</th><th class="r">Amount</th></tr>${paymentRows}</table></div>` : ''}
    ${tailHtml(i.notes, b)}`;

  const purchase = d.docType === 'purchase' || d.docType === 'order' || d.docType === 'receipt';
  const bank = purchase ? '' : payCardHtml(b);
  const name = esc(b.tradingName || b.legalName);
  const clientLines = [esc(c.contactPerson), nl(i.billingAddress || [c.address, c.city, c.province, c.country].filter(Boolean).join(', ')), esc(c.phone), esc(c.email), c.ntn && `NTN: ${esc(c.ntn)}`, ...printedValues('client', c.custom).map(([k, v]) => `${esc(k)}: ${esc(v)}`)].filter(Boolean).join('<br/>');
  const issuerLines = [nl(b.address), b.ntn && `NTN: ${esc(b.ntn)}`, b.registrationNo && `Reg: ${esc(b.registrationNo)}`].filter(Boolean).join('<br/>');
  const logo = b.logo ? `<img class="logo" src="${esc(b.logo)}" alt=""/>` : '';
  const sig = `<div class="sig">${b.stamp ? `<img class="stamp" src="${esc(b.stamp)}" alt=""/>` : ''}${b.signature ? `<img src="${esc(b.signature)}" alt=""/>` : '<div style="height:44px"></div>'}
    <div class="name">${esc(b.ownerName || b.tradingName || b.legalName)}</div><div class="muted">Authorized signature</div></div>`;
  const contacts = [b.phone, b.email, b.website].filter(Boolean).map(esc);
  return {
    L: LABELS[d.docType ?? (i.docType === 'debit_note' ? 'debitNote' : 'invoice')],
    i, b, c, m, head, rows, sub, grand, paidRows, extras, bank, name, clientLines, issuerLines, logo, sig, contacts,
    number: esc(i.number ?? 'DRAFT') + ((i.version ?? 1) > 1 ? ` · Revised v${i.version}` : ''),
    status: STATUS[i.displayStatus] ?? '',
    terms: i.paymentTerms ? nl(i.paymentTerms) : '',
    // notes are printed once, in the Notes / Disclaimer section at the end
    notes: '',
    payFallback: purchase ? (d.info ?? []).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br/>') : 'Cash or bank transfer',
    footer: b.invoiceFooter ? nl(b.invoiceFooter) : 'Thank you for your business!',
    initial: esc((b.tradingName || b.legalName || '?').trim().charAt(0).toUpperCase()),
  };
}
type Parts = ReturnType<typeof parts>;

const block = (label: string, html: string) => (html ? `<div style="margin-bottom:12px"><div class="label">${label}</div><div class="muted">${html}</div></div>` : '');

// ---------------------------------------------------------------- the four designs

function amber(p: Parts): [string, string] {
  const css = `
.page { padding: 0 44px 0 34px; }
.stripe { position: absolute; top: 0; right: 0; bottom: 0; width: 16px; background: var(--d); }
.band { margin-left: -34px; width: 66%; background: var(--a); color: #fff; padding: 20px 34px; font-size: 1.5em; font-weight: 300; letter-spacing: 3px; text-transform: uppercase; clip-path: polygon(0 0, 100% 0, 90% 100%, 0 100%); display: flex; align-items: center; gap: 12px; }
.band .logo { max-height: 44px; }
.top { display: flex; justify-content: space-between; align-items: flex-end; margin: 26px 0 18px; }
.top h1 { font-size: 2.6em; letter-spacing: 3px; color: var(--d); font-weight: 800; line-height: 1; }
.label { color: var(--a); }
.items th { background: var(--a); color: #fff; }
.items th:first-child, .items th:nth-child(2) { background: var(--d); }
.items tr:nth-child(even) td { background: #f1f1f2; }
.tot { width: 100%; }
.tot td { background: #f1f1f2; border-bottom: 2px solid #fff; }
.tot td:first-child { background: var(--a); color: #fff; font-weight: 700; width: 46%; }
.tot .grand td { background: var(--a); color: #fff; }
.tot .due td:last-child { background: var(--d); color: #fff; }
.foot { margin: 22px -44px 0 -34px; background: var(--d); color: #fff; padding: 12px 34px; display: flex; gap: 22px; flex-wrap: wrap; font-size: .88em; }
.thanks { color: var(--a); font-style: italic; margin-top: 14px; }`;
  const body = `<div class="page"><div class="stripe"></div>
    <div class="band">${p.logo}<span>${p.name}</span></div>
    <div class="top"><div><div class="label">${p.L.to}</div><b style="font-size:1.15em">${esc(p.c.name)}</b><div class="muted">${p.clientLines}</div></div>
      <div class="r"><h1>${p.L.title}</h1><div style="margin-top:8px"><span class="muted">${p.L.short} #</span> <b>${p.number}</b><br/><span class="muted">Date</span> ${fd(p.i.issueDate)}<br/><span class="muted">${p.L.due}</span> ${fd(p.i.dueDate)}${p.i.reference ? `<br/><span class="muted">Ref</span> ${esc(p.i.reference)}` : ''}</div><div class="badge" style="color:var(--a);margin-top:5px">${p.status}</div></div></div>
    <table class="items">${p.head}${p.rows}</table>
    <div class="two" style="margin-top:18px"><div>${block('Terms and conditions', p.terms)}${block('Bank information', p.bank)}${block('Notes', p.notes)}</div>
      <div><table class="tot">${p.sub}${p.grand}${p.paidRows}</table><div style="margin-top:22px">${p.sig}</div></div></div>
    ${p.extras}
    <div class="grow"></div><div class="thanks">${p.footer}</div>
    <div class="foot">${p.issuerLines ? `<span>${p.issuerLines.replace(/<br\/>/g, ' · ')}</span>` : ''}${p.contacts.map((c) => `<span>${c}</span>`).join('')}</div></div>`;
  return [css, body];
}

function ocean(p: Parts): [string, string] {
  const shapes = `<i class="s s1"></i><i class="s s2"></i><i class="s s3"></i><i class="s s4"></i>`;
  const css = `
.hd { display: flex; align-items: stretch; height: 120px; }
.hd .brand { width: 30%; padding: 0 0 0 36px; display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 1.15em; color: var(--d); }
.hd .title { flex: 1; background: var(--a); border-bottom-left-radius: 34px; color: #fff; display: flex; align-items: center; padding-left: 40px; position: relative; overflow: hidden; }
.hd h1 { font-size: 2.7em; font-weight: 800; letter-spacing: 2px; }
.s { position: absolute; display: block; }
.s1 { right: -30px; top: -30px; width: 120px; height: 120px; border-radius: 50%; background: var(--l2); }
.s2 { right: 96px; top: 0; width: 60px; height: 60px; border-bottom-left-radius: 60px; background: var(--l1); }
.s3 { right: 60px; bottom: 0; width: 70px; height: 70px; border-top-right-radius: 70px; background: var(--l2); opacity: .85; }
.s4 { right: 150px; bottom: 16px; width: 20px; height: 20px; border-radius: 50%; background: var(--l1); }
.meta { display: flex; justify-content: space-between; padding: 26px 36px 18px; }
.label { color: var(--a); }
.cols { display: flex; padding: 0 36px 0 0; gap: 22px; border-top: 2px solid var(--a); border-bottom: 2px solid var(--a); margin-left: 0; }
.side { width: 27%; background: #e9ebef; border-radius: 0 26px 26px 0; padding: 22px 16px 22px 36px; }
.side .label { color: #1c1c1e; }
.side .pc { padding: .8em; }
.side .pc .num { font-size: 1.05em; letter-spacing: 0; }
.main { flex: 1; padding: 10px 0 16px; min-width: 0; }
.items th { border-bottom: 2px solid var(--a); padding-top: 12px; padding-bottom: 12px; }
.tot { width: 62%; margin-left: auto; margin-top: 8px; }
.tot td:first-child { font-weight: 700; text-transform: uppercase; font-size: .9em; }
.tot .grand td { border-top: 2px solid var(--a); color: var(--a); }
.under { padding: 6px 36px; }
.sigwrap { display: flex; justify-content: flex-end; padding: 18px 60px 10px; }
.ft { background: var(--a); color: #fff; height: 96px; margin-top: 16px; display: flex; flex-direction: column; justify-content: center; padding-left: 36%; position: relative; overflow: hidden; font-size: 1.02em; }
.ft b { font-size: 1.1em; }
.ft .s1 { right: -40px; top: 16px; width: 150px; height: 150px; }
.ft .s2 { left: 0; right: auto; top: 0; width: 130px; height: 96px; border-radius: 0 0 96px 0; }
.ft .s3 { left: 140px; right: auto; bottom: auto; top: 30px; width: 26px; height: 26px; border-radius: 50%; }`;
  const body = `<div class="page">
    <div class="hd"><div class="brand">${p.logo || ''}<span>${p.name}</span></div><div class="title"><h1>${p.L.title}</h1>${shapes}</div></div>
    <div class="meta"><div><span class="label">${p.L.to}:</span> <b style="font-size:1.25em">${esc(p.c.name)}</b><div class="muted" style="margin-top:4px">${p.clientLines}</div></div>
      <div><b>${p.L.short} No:</b> ${p.number}<br/><b>Date:</b> ${fd(p.i.issueDate)}<br/><b>${p.L.due}:</b> ${fd(p.i.dueDate)}${p.i.reference ? `<br/><b>Reference:</b> ${esc(p.i.reference)}` : ''}<br/><span class="badge" style="color:var(--a);margin-top:4px">${p.status}</span></div></div>
    <div class="cols"><div class="side">${block('Payment method', p.bank || p.payFallback)}${block('Terms &amp; conditions', p.terms)}${block('Notes', p.notes)}</div>
      <div class="main"><table class="items">${p.head}${p.rows}</table><table class="tot">${p.sub}${p.grand}${p.paidRows}</table></div></div>
    <div class="under">${p.extras}</div>
    <div class="sigwrap">${p.sig}</div>
    <div class="grow"></div>
    <div class="ft"><i class="s s1" style="background:var(--l2)"></i><i class="s s2"></i><i class="s s3"></i>${p.contacts.map((c, n) => (n === 0 ? `<b>${c}</b>` : `<span>${c}</span>`)).join('') || `<b>${p.footer}</b>`}</div></div>`;
  return [css, body];
}

function violet(p: Parts): [string, string] {
  const css = `
.page { padding: 46px 48px 34px; }
.hd { display: flex; justify-content: space-between; align-items: flex-start; }
.hd .brand { font-size: 1.7em; font-weight: 800; line-height: 1.1; }
.hd .brand .logo { margin-bottom: 8px; }
.hd h1 { font-size: 2.6em; color: var(--a); letter-spacing: 3px; font-weight: 800; line-height: 1; }
.addr { display: flex; justify-content: space-between; margin: 30px 0 26px; }
.items th { background: var(--a); color: #fff; padding: 12px 14px; text-transform: none; font-size: .95em; letter-spacing: 0; }
.items td { padding: 13px 14px; border-bottom: 1.5px solid #222; }
.tot { width: 52%; margin-left: auto; margin-top: 12px; }
.tot td:first-child { color: var(--a); font-weight: 700; text-transform: uppercase; text-align: right; }
.tot .grand td { background: var(--a); color: #fff !important; padding: 12px 14px; font-size: 1.2em; }
.tot .due td { color: var(--a); }
.thanks { color: var(--a); font-weight: 800; font-size: 1.15em; margin-top: 26px; }
.ft { border-top: 1.5px solid var(--a); margin-top: 18px; padding-top: 14px; display: flex; gap: 22px; }
.ft > div { flex: 1; font-size: .9em; }
.label { color: var(--a); text-transform: none; font-size: 1em; letter-spacing: 0; }`;
  const body = `<div class="page">
    <div class="hd"><div class="brand">${p.logo}${p.name}<span style="color:var(--a)">.</span></div>
      <div class="r"><h1>${p.L.title}</h1><div style="font-weight:700;margin-top:6px">${fd(p.i.issueDate)}</div><div class="muted">${p.number} · ${p.L.dueLower} ${fd(p.i.dueDate)}</div><span class="badge" style="color:var(--a);margin-top:4px">${p.status}</span></div></div>
    <div class="addr"><div><b>Office address</b><div class="muted">${p.issuerLines || '&#160;'}</div>${p.b.phone ? `<div style="margin-top:8px;font-weight:700">${esc(p.b.phone)}</div>` : ''}</div>
      <div style="min-width:36%"><b>To:</b><br/><b>${esc(p.c.name)}</b><div class="muted">${p.clientLines}</div>${p.i.reference ? `<div class="muted">Ref: ${esc(p.i.reference)}</div>` : ''}</div></div>
    <table class="items">${p.head}${p.rows}</table>
    <div class="two" style="margin-top:6px"><div style="padding-top:12px">${block('Payment info:', p.bank)}${block('Note:', p.notes)}</div><div><table class="tot" style="width:100%">${p.sub}${p.grand}${p.paidRows}</table></div></div>
    ${p.extras}
    <div class="two" style="margin-top:20px;align-items:flex-end"><div class="thanks">${p.footer}</div><div style="display:flex;justify-content:flex-end">${p.sig}</div></div>
    <div class="grow"></div>
    <div class="ft"><div><div class="label">Questions?</div><span class="muted">${p.contacts.join('<br/>') || '&#160;'}</span></div>
      <div><div class="label">Terms &amp; conditions:</div><span class="muted">${p.terms || '&#160;'}</span></div></div></div>`;
  return [css, body];
}

function crimson(p: Parts): [string, string] {
  const css = `
.page { padding: 44px 42px 36px; }
.hd { display: flex; justify-content: space-between; align-items: flex-start; }
.brand { display: flex; gap: 10px; align-items: center; }
.mark { width: 40px; height: 40px; background: var(--a); color: #fff; font-weight: 800; font-size: 1.6em; display: flex; align-items: center; justify-content: center; }
.brand b { font-size: 1.15em; letter-spacing: .5px; text-transform: uppercase; display: block; }
.hd h1 { font-size: 2.7em; font-weight: 800; color: var(--d); letter-spacing: 1px; line-height: 1; }
.info { display: flex; justify-content: space-between; gap: 24px; margin: 30px 0 24px; align-items: flex-start; }
.box { background: #e9ebec; border-left: 8px solid var(--a); padding: 16px 22px; display: flex; gap: 30px; min-width: 46%; }
.items th { background: var(--a); color: #fff; padding: 11px 14px; font-size: .95em; }
.items td { padding: 13px 14px; background: #e3e6e7; }
.items tr:nth-child(odd) td { background: #d4d8d9; }
.tot { width: 100%; }
.tot td:first-child { text-align: right; font-weight: 700; }
.tot .grand td { background: var(--a); color: #fff; padding: 10px 14px; }
.thanks { color: var(--a); font-weight: 800; font-size: 1.25em; }
.label { color: var(--d); text-transform: none; font-size: 1em; letter-spacing: 0; }`;
  const body = `<div class="page">
    <div class="hd"><div><div class="brand">${p.logo || `<div class="mark">${p.initial}</div>`}<div><b>${p.name}</b></div></div><div class="muted" style="margin-top:8px">${p.issuerLines}</div></div>
      <div><h1>${p.L.title}</h1><div class="muted" style="margin-top:4px">#${p.number} <span class="badge" style="color:var(--a);margin-left:6px">${p.status}</span></div></div></div>
    <div class="info"><div><div class="label" style="text-transform:uppercase">${p.L.to}:</div><b>${esc(p.c.name)}</b><div class="muted">${p.clientLines}</div></div>
      <div class="box"><div><b>${p.L.short} number</b><div class="muted">${p.number}</div></div><div><b>Date</b><div class="muted">${fd(p.i.issueDate)}</div></div><div><b>${p.L.due}</b><div class="muted">${fd(p.i.dueDate)}</div></div></div></div>
    <table class="items">${p.head}${p.rows}</table>
    <div class="two" style="margin-top:20px"><div><div class="two" style="gap:14px"><div style="flex:1.9">${block('Payment method', p.bank || p.payFallback)}</div><div>${block('Terms &amp; condition', p.terms)}</div></div>${p.notes ? `<div class="muted">${p.notes}</div>` : ''}</div>
      <div><table class="tot">${p.sub}${p.grand}${p.paidRows}</table></div></div>
    ${p.extras}
    <div class="two" style="margin-top:26px;align-items:flex-end"><div>${p.sig}</div><div class="r" style="white-space:normal"><div class="thanks">${p.footer}</div><div class="muted" style="margin-top:6px">${p.contacts.join(' &#160;·&#160; ')}</div></div></div>
    <div class="grow"></div></div>`;
  return [css, body];
}

function classic(p: Parts): [string, string] {
  const css = `
.page { padding: 40px 44px; }
.hd { display: flex; justify-content: space-between; gap: 16px; }
.hd h1 { font-size: 2em; letter-spacing: 1px; }
.rule { border: 0; border-top: 1.5px solid #111; margin: 12px 0; }
.items th { border-bottom: 1.5px solid #111; }
.items td { border-bottom: 1px solid #ddd; }
.tot { width: 55%; margin-left: auto; margin-top: 10px; }
.tot .grand td { border-top: 1.5px solid #111; }
.label { color: #555; }`;
  const body = `<div class="page"><div class="hd"><div>${p.logo}<h2>${p.name}</h2><div class="muted">${p.issuerLines}${p.contacts.length ? `<br/>${p.contacts.join(' · ')}` : ''}</div></div>
      <div class="r"><h1>${p.L.title}</h1><b>${p.number}</b><br/><span class="badge">${p.status}</span></div></div><hr class="rule"/>
    <div class="two"><div><div class="label">Bill to</div><b>${esc(p.c.name)}</b><div class="muted">${p.clientLines}</div></div>
      <div class="r"><span class="muted">Date:</span> ${fd(p.i.issueDate)}<br/><span class="muted">${p.L.due}:</span> ${fd(p.i.dueDate)}${p.i.reference ? `<br/><span class="muted">Reference:</span> ${esc(p.i.reference)}` : ''}</div></div>
    <table class="items" style="margin-top:12px">${p.head}${p.rows}</table><table class="tot">${p.sub}${p.grand}${p.paidRows}</table>
    ${p.extras}<div style="margin-top:14px">${block('Payment terms', p.terms)}${block('Payment details', p.bank)}${block('Notes', p.notes)}</div>
    <div style="display:flex;justify-content:flex-end;margin-top:18px">${p.sig}</div><div class="grow"></div><div class="muted" style="text-align:center;margin-top:16px">${p.footer}</div></div>`;
  return [css, body];
}

const oneLine = (html: string) => html.replace(/<br\/>/g, ' · ');

/** Tijar Emerald: a deep gradient header, three floating info cards and a gradient grand total. */
function tijar(p: Parts): [string, string] {
  const due = p.i.status === 'final' && p.i.paid > 0;
  const css = `
.hero { position: relative; background: linear-gradient(118deg, var(--d) 0%, var(--d) 48%, var(--a) 135%); color: #fff; padding: 30px 40px 66px; overflow: hidden; }
.hero i { position: absolute; display: block; }
.c1 { right: -60px; top: -90px; width: 270px; height: 270px; border-radius: 50%; background: rgba(255,255,255,.07); }
.c2 { right: 140px; bottom: -100px; width: 190px; height: 190px; border-radius: 50%; border: 18px solid rgba(255,255,255,.06); }
.c3 { left: -50px; bottom: -70px; width: 150px; height: 150px; transform: rotate(45deg); background: rgba(255,255,255,.05); }
.hrow { position: relative; display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
.tile { width: 58px; height: 58px; flex: none; border-radius: 16px; background: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; color: var(--d); font-weight: 900; font-size: 1.8em; box-shadow: 0 6px 18px rgba(0,0,0,.25); }
.tile .logo { max-width: 50px; max-height: 50px; }
.bn { font-size: 1.45em; font-weight: 800; letter-spacing: .3px; }
.bc { opacity: .8; font-size: .88em; margin-top: 3px; max-width: 330px; }
.ttl { text-align: right; }
.ttl h1 { font-size: 2.7em; font-weight: 900; letter-spacing: 6px; line-height: 1; }
.pill { display: inline-block; margin-top: 9px; padding: 4px 13px; border-radius: 20px; background: rgba(255,255,255,.14); border: 1px solid rgba(255,255,255,.28); font-weight: 700; }
.cards { display: flex; gap: 12px; margin: -44px 30px 0; position: relative; }
.cd { flex: 1; background: #fff; border-radius: 14px; padding: 13px 16px; box-shadow: 0 8px 24px rgba(15,42,59,.13); border: 1px solid #edf0f2; min-width: 0; }
.cd.to { border-top: 4px solid var(--a); flex: 1.25; }
.cd.amt { background: linear-gradient(135deg, var(--a), var(--d)); color: #fff; border: 0; }
.cd.amt .label { color: rgba(255,255,255,.85); }
.cd.amt .big { font-size: 1.7em; font-weight: 900; margin-top: 2px; white-space: nowrap; }
.kvs { display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; font-size: .95em; }
.kvs span { color: #777; }
.kvs b { text-align: right; }
.label { color: var(--a); }
.body { padding: 22px 30px 0; }
.items { border-radius: 12px; overflow: hidden; }
.items th { background: var(--l3); color: var(--d); border-bottom: 2px solid var(--a); }
.items tr:nth-child(odd) td { background: #f7faf9; }
.items td:first-child { color: var(--a); font-weight: 800; }
.lower { display: flex; gap: 18px; margin-top: 16px; align-items: flex-start; }
.lower > div { flex: 1; min-width: 0; }
.box { background: var(--l3); border-radius: 12px; padding: 11px 14px; margin-bottom: 10px; }
.box .label { margin-bottom: 4px; }
.tcard { border-radius: 14px; border: 1px solid #e6ecea; overflow: hidden; }
.tot td { padding: 7px 14px; }
.tot .grand td { background: linear-gradient(90deg, var(--d), var(--a)); color: #fff; font-size: 1.2em; padding: 12px 14px; }
.tot .due td { color: var(--a); }
.wm { position: absolute; top: 46%; left: 50%; transform: translate(-50%, -50%) rotate(-22deg); font-size: 8em; font-weight: 900; color: var(--a); opacity: .07; letter-spacing: 12px; pointer-events: none; z-index: 0; }
.ftr { margin-top: 18px; position: relative; background: var(--d); color: #fff; padding: 16px 30px; display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; font-size: .9em; overflow: hidden; }
.ftr::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 4px; background: linear-gradient(90deg, var(--a), transparent); }
.thanks { font-weight: 800; color: var(--l1); font-size: 1.12em; }`;
  const box = (label: string, html: string) => (html ? `<div class="box"><div class="label">${label}</div><div class="muted">${html}</div></div>` : '');
  const body = `<div class="page">${p.status === 'PAID' ? '<div class="wm">PAID</div>' : ''}
    <div class="hero"><i class="c1"></i><i class="c2"></i><i class="c3"></i>
      <div class="hrow"><div style="display:flex;gap:14px;align-items:center"><div class="tile">${p.logo || p.initial}</div><div><div class="bn">${p.name}</div><div class="bc">${[oneLine(p.issuerLines), ...p.contacts].filter(Boolean).join(' · ')}</div></div></div>
        <div class="ttl"><h1>${p.L.title}</h1><div class="pill">#${p.number}</div></div></div></div>
    <div class="cards">
      <div class="cd to"><div class="label">${p.L.to}</div><b style="font-size:1.12em">${esc(p.c.name)}</b><div class="muted" style="font-size:.92em">${p.clientLines}</div></div>
      <div class="cd"><div class="label">Details</div><div class="kvs"><span>Date</span><b>${fd(p.i.issueDate)}</b><span>${p.L.due}</span><b>${fd(p.i.dueDate)}</b>${p.i.reference ? `<span>Ref</span><b>${esc(p.i.reference)}</b>` : ''}</div></div>
      <div class="cd amt"><div class="label">${due ? 'Balance due' : 'Total amount'}</div><div class="big">${p.m(due ? p.i.balance : p.i.total)}</div><div style="opacity:.9;font-size:.85em;font-weight:700;letter-spacing:1px">${p.status}</div></div>
    </div>
    <div class="body"><table class="items">${p.head}${p.rows}</table>
      <div class="lower"><div>${box('Payment information', p.bank || p.payFallback)}${p.bank ? '' : box('Terms and conditions', p.terms)}</div>
        <div><div class="tcard"><table class="tot">${p.sub}${p.grand}${p.paidRows}</table></div><div style="display:flex;justify-content:flex-end;gap:12px;margin-top:${p.bank ? 10 : 16}px">${p.bank && p.terms ? `<div style="flex:1;min-width:0">${box('Terms and conditions', p.terms)}</div>` : ''}<div>${p.sig}</div></div></div></div>
      ${p.extras}</div>
    <div class="grow"></div>
    <div class="ftr"><span class="thanks">${p.footer}</span><span>${p.contacts.join(' &#160;·&#160; ')}</span></div></div>`;
  return [css, body];
}

/** Royal Gold: a framed letterhead with serif titles, gold rules and a "paid" seal. */
function royal(p: Parts): [string, string] {
  const css = `
.page { padding: 38px 44px 30px; }
.frame { position: absolute; inset: 14px; border: 1.5px solid var(--a); pointer-events: none; }
.frame::after { content: ''; position: absolute; inset: 5px; border: .5px solid var(--a); }
.hd { text-align: center; position: relative; }
.hd .logo { margin: 0 auto 6px; }
.hd .bn { font-family: Georgia, 'Times New Roman', serif; font-size: 2em; color: var(--d); letter-spacing: 1px; }
.hd .sub { color: #777; font-size: .9em; margin-top: 3px; }
.orn { display: flex; align-items: center; gap: 14px; margin: 16px 0 18px; }
.orn::before, .orn::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, transparent, var(--a)); }
.orn::after { background: linear-gradient(90deg, var(--a), transparent); }
.orn h1 { font-family: Georgia, serif; font-size: 1.7em; letter-spacing: 8px; color: var(--d); font-weight: 400; }
.orn .dia { width: 8px; height: 8px; background: var(--a); transform: rotate(45deg); }
.meta { display: flex; justify-content: space-between; gap: 20px; margin-bottom: 18px; }
.label { color: var(--a); font-family: Georgia, serif; text-transform: none; letter-spacing: .5px; font-size: .98em; }
.items th { border-top: 1.5px solid var(--a); border-bottom: 1.5px solid var(--a); color: var(--d); font-family: Georgia, serif; text-transform: none; font-size: .95em; letter-spacing: .3px; }
.items td { border-bottom: 1px solid #ece6da; }
.tot .grand td { border-top: 1.5px solid var(--a); border-bottom: 3px double var(--a); color: var(--d); font-family: Georgia, serif; font-size: 1.22em; }
.seal { width: 82px; height: 82px; border-radius: 50%; border: 2px solid var(--a); outline: 1px solid var(--a); outline-offset: 3px; color: var(--a); display: flex; align-items: center; justify-content: center; text-align: center; font-family: Georgia, serif; font-size: .8em; letter-spacing: 1px; transform: rotate(-12deg); margin-left: 8px; }
.ft { text-align: center; margin-top: 18px; color: #777; font-size: .9em; }
.ft .thanks { font-family: Georgia, serif; font-style: italic; color: var(--d); font-size: 1.2em; margin-bottom: 4px; }`;
  const body = `<div class="page"><div class="frame"></div>
    <div class="hd">${p.logo}<div class="bn">${p.name}</div><div class="sub">${[oneLine(p.issuerLines), ...p.contacts].filter(Boolean).join(' · ')}</div></div>
    <div class="orn"><span class="dia"></span><h1>${p.L.title}</h1><span class="dia"></span></div>
    <div class="meta"><div><div class="label">${p.L.to}</div><b style="font-size:1.1em">${esc(p.c.name)}</b><div class="muted">${p.clientLines}</div></div>
      <div class="r" style="white-space:normal;line-height:1.7"><div><span class="muted">${p.L.short} No.</span> <b>${p.number}</b></div><div><span class="muted">Date</span> ${fd(p.i.issueDate)}</div><div><span class="muted">${p.L.due}</span> ${fd(p.i.dueDate)}</div>${p.i.reference ? `<div><span class="muted">Reference</span> ${esc(p.i.reference)}</div>` : ''}${p.status ? `<span class="badge" style="color:var(--a)">${p.status}</span>` : ''}</div></div>
    <table class="items">${p.head}${p.rows}</table>
    <div class="two" style="margin-top:14px"><div>${block('Payment information', p.bank || p.payFallback)}${block('Terms and conditions', p.terms)}</div><div><table class="tot">${p.sub}${p.grand}${p.paidRows}</table></div></div>
    ${p.extras}
    <div class="two" style="margin-top:22px;align-items:flex-end"><div>${p.status === 'PAID' ? '<div class="seal">PAID<br/>IN FULL</div>' : ''}</div><div style="display:flex;justify-content:flex-end">${p.sig}</div></div>
    <div class="grow"></div><div class="ft"><div class="thanks">${p.footer}</div></div></div>`;
  return [css, body];
}

// ---------------------------------------------------------------- thermal rolls: always plain

const isThermal = (paper: Paper) => paper === 'thermal' || paper === 'thermal58';
const thermalCss = (paper: Paper) => `.page{font-family:'Courier New',monospace;font-size:${paper === 'thermal58' ? 10 : 11.5}px;color:#000}.c{text-align:center}.shop{font-size:1.35em;font-weight:800}
  .ttl{font-weight:800;letter-spacing:2px;margin-top:3px}.rule{border-top:1px dashed #000;margin:6px 0}table{width:100%;border-collapse:collapse}td{padding:1px 0;vertical-align:top}
  .r{text-align:right;white-space:nowrap}.big td{font-weight:800;font-size:1.15em}.muted{color:#000;font-size:.92em}.logo{max-height:40px;display:block;margin:0 auto 4px;filter:grayscale(1)}svg{display:block;margin:4px auto}`;
const trow = (k: string, v: string, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="r">${v}</td></tr>`;
function thermalTop(b: BusinessProfile, title: string) {
  return `<div class="c">${b.logo ? `<img class="logo" src="${esc(b.logo)}" alt=""/>` : ''}<div class="shop">${esc(b.tradingName || b.legalName)}</div>
    <div class="muted">${[b.address, b.phone].filter(Boolean).map(nl).join('<br/>')}</div>${b.ntn ? `<div class="muted">NTN ${esc(b.ntn)}</div>` : ''}<div class="ttl">${title}</div></div><div class="rule"></div>`;
}

/** Any invoice-style document (invoice, quotation, purchase, PO, GRN, notes) on a receipt roll. */
function thermalInvoice(d: InvoiceDoc, paper: Paper): string {
  const { invoice: i, business: b, client: c } = d;
  const L = LABELS[d.docType ?? (i.docType === 'debit_note' ? 'debitNote' : 'invoice')];
  const m = (v: number) => formatMoney(v, i.currency, i.currencyPrecision);
  const rows = i.lines
    .map((l) => `<tr><td colspan="2"><b>${esc(l.name)}</b>${l.description ? `<div class="muted">${esc(l.description)}</div>` : ''}</td></tr><tr><td class="muted">${qtyToString(l.qty)}${l.unit ? ` ${esc(l.unit)}` : ''} × ${m(l.unitPrice)}${l.discountValue ? ' (disc.)' : ''}${l.taxRateBp ? ` +${percentToString(l.taxRateBp)}%` : ''}</td><td class="r">${m(l.lineTotal ?? 0)}</td></tr>`)
    .join('');
  const final = i.status === 'final';
  const paid = d.payments.filter((p) => p.verificationStatus !== 'rejected');
  const qr = qrFor(d);
  const body = `<div class="page">${thermalTop(b, L.title)}
    <table>${trow(`${L.short} No`, esc(i.number ?? 'DRAFT'))}${trow('Date', fd(i.issueDate))}${i.dueDate && i.dueDate !== i.issueDate ? trow(L.due, fd(i.dueDate)) : ''}${i.reference ? trow('Ref', esc(i.reference)) : ''}${STATUS[i.displayStatus] ? trow('Status', STATUS[i.displayStatus]) : ''}</table>
    <div class="rule"></div><div><b>${L.to}:</b> ${esc(c.name)}${c.phone ? `<br/>${esc(c.phone)}` : ''}</div>
    <div class="rule"></div><table>${rows}</table><div class="rule"></div>
    <table>${trow('Sub total', m(i.subtotal))}${i.itemDiscounts + i.overallDiscount ? trow('Discount', `− ${m(i.itemDiscounts + i.overallDiscount)}`) : ''}${i.taxAmount ? trow(i.taxInclusive ? 'Tax (incl.)' : 'Tax', m(i.taxAmount)) : ''}
      ${i.charges.map((ch) => trow(esc(ch.label), m(ch.amount))).join('')}${i.roundingAdjustment ? trow('Rounding', m(i.roundingAdjustment)) : ''}${trow('TOTAL', m(i.total), 'big')}
      ${paid.map((p) => trow(`${PAYMENT_METHOD_LABELS[p.method]} ${esc(p.number)}`, m(p.allocations.find((a) => a.invoiceId === i.id)?.amount ?? p.amount))).join('')}
      ${final && i.paid > 0 ? trow('Paid', m(i.paid)) : ''}${final && i.balance > 0 && i.paid > 0 ? trow('Balance due', m(i.balance), 'big') : ''}</table>
    ${(d.info ?? []).length ? `<div class="rule"></div><table>${(d.info ?? []).map(([k, v]) => trow(esc(k), esc(v))).join('')}</table>` : ''}
    ${i.installments.length ? `<div class="rule"></div><div><b>Installments</b></div><table>${i.installments.map((s, n) => trow(`${n + 1}. ${fd(s.dueDate)}${s.status === 'paid' ? ' ✓' : ''}`, m(s.amount))).join('')}</table>` : ''}
    ${i.notes ? `<div class="rule"></div><div class="muted">${nl(i.notes)}</div>` : ''}
    ${qr ? `<div class="rule"></div><div class="c">${qr.svg}<div class="muted">${qr.label}</div></div>` : ''}
    <div class="rule"></div><div class="c">${b.invoiceFooter ? nl(b.invoiceFooter) : 'Thank you for your business!'}</div></div>`;
  return localize(shell(`${L.short} ${i.number ?? ''}`, paper, thermalCss(paper), body, ''), b.docLanguage ?? 'en');
}

// ---------------------------------------------------------------- amount in words (printed on slips)

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function under1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  const rest = r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? '-' + ONES[r % 10] : ''}`;
  return [h ? `${ONES[h]} hundred` : '', rest].filter(Boolean).join(' ');
}
/** 1250000 → "twelve lakh fifty thousand" (Pakistani grouping: thousand, lakh, crore). */
function inWords(n: number): string {
  if (n === 0) return 'zero';
  const crore = Math.floor(n / 10_000_000), lakh = Math.floor((n % 10_000_000) / 100_000), thousand = Math.floor((n % 100_000) / 1000), rest = n % 1000;
  return [crore ? `${inWords(crore)} crore` : '', lakh ? `${under1000(lakh)} lakh` : '', thousand ? `${under1000(thousand)} thousand` : '', rest ? under1000(rest) : ''].filter(Boolean).join(' ');
}
export function amountInWords(minor: number, precision: number, currency: string): string {
  const unit = 10 ** precision;
  const major = Math.floor(Math.abs(minor) / unit), frac = Math.abs(minor) % unit;
  const name = currency === 'PKR' ? ['rupees', 'paisa'] : [currency, 'cents'];
  const s = `${inWords(major)} ${name[0]}${frac ? ` and ${inWords(frac)} ${name[1]}` : ''} only`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ---------------------------------------------------------------- designed slips (receipt, payslip)

const SLIP_CSS = `
.hero { position: relative; background: linear-gradient(118deg, var(--d) 0%, var(--d) 45%, var(--a) 140%); color: #fff; padding: 26px 34px 60px; overflow: hidden; }
.hero i { position: absolute; display: block; border-radius: 50%; }
.c1 { right: -50px; top: -80px; width: 230px; height: 230px; background: rgba(255,255,255,.07); }
.c2 { right: 130px; bottom: -90px; width: 160px; height: 160px; border: 16px solid rgba(255,255,255,.06); }
.hrow { position: relative; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.tile { width: 50px; height: 50px; flex: none; border-radius: 14px; background: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; color: var(--d); font-weight: 900; font-size: 1.6em; }
.tile .logo { max-width: 44px; max-height: 44px; }
.hero h1 { font-size: 1.75em; letter-spacing: 3px; font-weight: 900; text-align: right; }
.pill { display: inline-block; margin-top: 6px; padding: 3px 12px; border-radius: 20px; background: rgba(255,255,255,.15); border: 1px solid rgba(255,255,255,.28); font-weight: 700; font-size: .9em; }
.float { position: relative; margin: -36px 26px 0; background: #fff; border-radius: 16px; box-shadow: 0 10px 28px rgba(15,42,59,.14); padding: 18px 22px; display: flex; align-items: center; gap: 18px; }
.float .big { font-size: 2.2em; font-weight: 900; color: var(--d); line-height: 1.1; }
.words { color: #555; font-style: italic; font-size: .92em; margin-top: 3px; }
.stamp { margin-left: auto; flex: none; width: 92px; height: 92px; border-radius: 50%; border: 3px solid var(--a); outline: 1px dashed var(--a); outline-offset: 3px; color: var(--a); display: flex; align-items: center; justify-content: center; flex-direction: column; font-weight: 900; letter-spacing: 1px; transform: rotate(-14deg); font-size: .92em; text-align: center; }
.stamp small { font-size: .62em; font-weight: 700; letter-spacing: .5px; }
.label { color: var(--a); }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 16px 26px 0; }
.tl { background: var(--l3); border-radius: 12px; padding: 10px 14px; min-width: 0; }
.tl b { display: block; overflow-wrap: anywhere; }
.in { padding: 0 26px; }
.items { border-radius: 12px; overflow: hidden; }
.items th { background: var(--l3); color: var(--d); border-bottom: 2px solid var(--a); }
.items td { border-bottom: 1px solid #eef1f0; }
.ftr { margin-top: 18px; position: relative; background: var(--d); color: #fff; padding: 14px 26px; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: .88em; }
.ftr::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 4px; background: linear-gradient(90deg, var(--a), transparent); }`;

function slipHero(b: BusinessProfile, title: string, pill: string) {
  const name = esc(b.tradingName || b.legalName);
  const initial = esc((b.tradingName || b.legalName || '?').trim().charAt(0).toUpperCase());
  return `<div class="hero"><i class="c1"></i><i class="c2"></i><div class="hrow"><div style="display:flex;gap:12px;align-items:center"><div class="tile">${b.logo ? `<img class="logo" src="${esc(b.logo)}" alt=""/>` : initial}</div>
    <div><b style="font-size:1.25em">${name}</b><div style="opacity:.8;font-size:.86em">${[b.phone, b.email].filter(Boolean).map(esc).join(' · ')}</div></div></div>
    <div><h1>${title}</h1><div style="text-align:right"><span class="pill">${pill}</span></div></div></div></div>`;
}
function slipFooter(b: BusinessProfile) {
  return `<div class="ftr"><span>${b.invoiceFooter ? nl(b.invoiceFooter) : 'Thank you for your business!'}</span><span>${[b.address && oneLine(nl(b.address)), b.ntn && `NTN ${esc(b.ntn)}`].filter(Boolean).join(' · ')}</span></div>`;
}

const DESIGNS: Record<InvoiceTemplate, (p: Parts) => [string, string]> = { tijar, royal, amber, ocean, violet, crimson, classic };

function colorVars(template: InvoiceTemplate, accentOverride: string): string {
  const base = TEMPLATE_COLORS[template];
  const a = accentOverride || base.accent;
  return `--a: ${a}; --d: ${base.dark}; --l1: ${tint(a, 0.55)}; --l2: ${tint(a, 0.3)}; --l3: ${tint(a, 0.9)};`;
}

export function invoiceHtml(d: InvoiceDoc, paper: Paper = 'A4', template?: InvoiceTemplate): string {
  // narrow receipt rolls always print plain: black text, one column
  if (isThermal(paper)) return thermalInvoice(d, paper);
  const chosen: InvoiceTemplate = template ?? d.business.invoiceTemplate ?? 'amber';
  const [css, body] = DESIGNS[chosen](parts(d));
  const html = shell(`${d.docType === 'quotation' ? 'Quotation' : d.docType === 'purchase' ? 'Purchase' : 'Invoice'} ${d.invoice.number ?? 'Draft'}`, paper, css + QR_CSS + PAY_CARD_CSS, body, colorVars(chosen, chosen === (d.business.invoiceTemplate ?? 'amber') ? d.business.accentColor : ''));
  return localize(html, d.business.docLanguage ?? 'en');
}

// ---------------------------------------------------------------- receipt and statement

const SIMPLE_CSS = `
.page { padding: 0 0 30px; }
.bar { background: var(--a); color: #fff; padding: 26px 40px; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
.bar h1 { font-size: 1.7em; letter-spacing: 1.5px; }
.bar .logo { max-height: 46px; background: #fff; border-radius: 6px; padding: 3px; }
.in { padding: 22px 40px 0; }
.label { color: var(--a); }
.amount { font-size: 2.1em; font-weight: 800; color: var(--a); }
.kv td { padding: 7px 4px; border-bottom: 1px solid #e3e3e6; }
.items th { background: var(--a); color: #fff; }
.items td { border-bottom: 1px solid #e3e3e6; }`;

function simpleHead(b: BusinessProfile, title: string, right: string) {
  return `<div class="bar"><div style="display:flex;gap:12px;align-items:center">${b.logo ? `<img class="logo" src="${esc(b.logo)}" alt=""/>` : ''}<div><b style="font-size:1.25em">${esc(b.tradingName || b.legalName)}</b><div style="opacity:.85;font-size:.9em">${[b.phone, b.email].filter(Boolean).map(esc).join(' · ')}</div></div></div>
    <div class="r"><h1>${title}</h1>${right}</div></div>`;
}
function simpleSig(b: BusinessProfile) {
  return `<div style="display:flex;justify-content:flex-end;margin-top:26px"><div class="sig">${b.stamp ? `<img class="stamp" src="${esc(b.stamp)}" alt=""/>` : ''}${b.signature ? `<img src="${esc(b.signature)}" alt=""/>` : '<div style="height:44px"></div>'}<div class="name">${esc(b.ownerName || b.tradingName || b.legalName)}</div><div class="muted">Authorized signature</div></div></div>`;
}
const simpleVars = (b: BusinessProfile) => colorVars(b.invoiceTemplate === 'classic' ? 'classic' : (b.invoiceTemplate ?? 'amber'), b.accentColor);

export function receiptHtml(d: { payment: Payment; business: BusinessProfile; client: Client; invoices: Invoice[] }, paper: Paper = 'A5'): string {
  const { payment: p, business: b, client: c, invoices } = d;
  const m = (v: number) => formatMoney(v, p.currency, p.currencyPrecision);
  const installment = invoices.some((i) => i.installments.length > 0);
  const title = installment ? 'INSTALLMENT RECEIPT' : 'PAYMENT RECEIPT';
  const state = p.verificationStatus === 'rejected' ? 'REJECTED' : p.verificationStatus === 'pending' ? 'PENDING' : 'RECEIVED';
  if (isThermal(paper)) {
    const body = `<div class="page">${thermalTop(b, title)}
      <table>${trow('Receipt', esc(p.number))}${trow('Date', fd(p.date))}${state !== 'RECEIVED' ? trow('Status', state) : ''}</table><div class="rule"></div>
      <div><b>Received from:</b> ${esc(c.name)}${c.phone ? `<br/>${esc(c.phone)}` : ''}</div><div class="rule"></div>
      <table>${trow('AMOUNT', m(p.amount), 'big')}${trow('Method', PAYMENT_METHOD_LABELS[p.method])}${trow('Txn ID', esc(txnId(p.method, p.reference)))}${p.receivedBy ? trow('Received by', esc(p.receivedBy)) : ''}</table>
      ${p.allocations.length ? `<div class="rule"></div><table>${p.allocations.map((a) => trow(esc(a.invoiceNumber ?? ''), m(a.amount))).join('')}</table>` : ''}
      ${p.unallocated > 0 ? `<div class="muted">${m(p.unallocated)} kept as advance</div>` : ''}
      ${p.notes ? `<div class="rule"></div><div class="muted">${nl(p.notes)}</div>` : ''}
      <div class="rule"></div><div class="c">${b.invoiceFooter ? nl(b.invoiceFooter) : 'Thank you!'}</div></div>`;
    return localize(shell(`Receipt ${p.number}`, paper, thermalCss(paper), body, ''), b.docLanguage ?? 'en');
  }
  const applied = p.allocations
    .map((a) => {
      const inv = invoices.find((i) => i.id === a.invoiceId);
      return `<tr><td><b>${esc(a.invoiceNumber ?? '')}</b></td><td class="r">${inv ? m(inv.total) : ''}</td><td class="r"><b>${m(a.amount)}</b></td><td class="r">${inv ? m(inv.balance) : ''}</td></tr>`;
    })
    .join('');
  const body = `<div class="page">${slipHero(b, title, `${esc(p.number)} · ${fd(p.date)}`)}
    <div class="float"><div style="min-width:0"><div class="label">Amount received</div><div class="big">${m(p.amount)}</div><div class="words">${amountInWords(p.amount, p.currencyPrecision, p.currency)}</div></div>
      <div class="stamp">${state}<small>${fd(p.date)}</small></div></div>
    <div class="grid">
      <div class="tl"><div class="label">Received from</div><b>${esc(c.name)}</b><span class="muted">${[esc(c.contactPerson), esc(c.phone)].filter(Boolean).join(' · ')}</span></div>
      <div class="tl"><div class="label">Payment method</div><b>${PAYMENT_METHOD_LABELS[p.method]}</b><span class="muted">Txn ID: ${esc(txnId(p.method, p.reference))}</span></div>
      <div class="tl"><div class="label">Received by</div><b>${esc(p.receivedBy) || '—'}</b></div>
      <div class="tl"><div class="label">Date</div><b>${fd(p.date)}</b></div>
    </div>
    <div class="in">
      ${applied ? `<div class="extra"><div class="label">Applied to</div><table class="items"><tr><th>Invoice</th><th class="r">Invoice total</th><th class="r">This payment</th><th class="r">Balance now</th></tr>${applied}</table></div>` : ''}
      ${p.unallocated > 0 ? `<div class="extra"><b>${m(p.unallocated)}</b> is held as an advance on the client's account.</div>` : ''}
      ${tailHtml(p.notes, b)}
      ${simpleSig(b)}</div>
    <div class="grow"></div>${slipFooter(b)}</div>`;
  return localize(shell(`Receipt ${p.number}`, paper, SLIP_CSS, body, simpleVars(b)), b.docLanguage ?? 'en');
}

/** Slip for one purchase bill: what was bought, from whom, and what was paid. */
export function purchaseSlipHtml(p: Purchase, b: BusinessProfile, paper: Paper = 'A5', template?: InvoiceTemplate): string {
  const plan = p.installments ?? [];
  const paid = p.paid ?? p.total;
  const balance = p.balance ?? 0;
  // a purchase printed with the same five invoice designs: the supplier stands where the client would
  const invoice = {
    id: p.id,
    number: p.number,
    businessId: p.businessId,
    clientId: '',
    clientName: p.supplier,
    businessName: b.tradingName || b.legalName,
    issueDate: p.date,
    dueDate: p.createdAt?.slice(0, 10) || p.date,
    reference: p.billNo ? `Supplier bill ${p.billNo}` : '',
    billingAddress: '',
    lines: p.lines.map((l) => ({ serviceId: null, name: l.name, description: '', qty: l.qty, unit: l.unit, unitPrice: l.unitPrice, discountType: 'percent', discountValue: 0, taxRateBp: 0, lineTotal: l.amount })),
    overallDiscountType: 'percent',
    overallDiscountValue: 0,
    charges: [],
    notes: p.notes,
    paymentTerms: '',
    installments: plan.map((x) => ({ dueDate: x.dueDate, amount: x.amount, paid: x.paid ? x.amount : 0, status: x.paid ? 'paid' : 'pending' })),
    status: 'final',
    displayStatus: balance <= 0 ? 'paid' : paid > 0 ? 'partially_paid' : 'unpaid',
    currency: p.currency,
    currencyPrecision: p.currencyPrecision,
    taxInclusive: false,
    rounding: 'none',
    subtotal: p.total,
    itemDiscounts: 0,
    overallDiscount: 0,
    taxableAmount: p.total,
    taxAmount: 0,
    chargesTotal: 0,
    roundingAdjustment: 0,
    total: p.total,
    paid,
    balance,
    createdAt: p.createdAt,
    finalizedAt: p.createdAt,
  } as unknown as Invoice;
  const supplier = { name: p.supplier } as Client;
  const info: [string, string][] = [
    ['Paid with', PAYMENT_METHOD_LABELS[p.method]],
    ['Transaction ID', txnId(p.method, p.reference ?? '')],
    ...(p.accountName ? [['Paid from', p.accountName] as [string, string]] : []),
    ['Category', p.category],
  ];
  return invoiceHtml({ docType: 'purchase', invoice, business: b, client: supplier, payments: [], info }, paper, template);
}

/** A purchase order or goods received note, printed with the invoice designs (supplier in the client's place). */
export function buyingDocHtml(
  kind: 'order' | 'receipt',
  doc: { id: string; number: string; businessId: string; date: string; dueDate: string; lines: { name: string; qty: number; unit: string; unitPrice: number; amount: number; note?: string }[]; total: number; notes: string; terms?: string; currency: string; currencyPrecision: number; createdAt: string; reference?: string },
  supplier: { name: string; contactPerson?: string; phone?: string; email?: string; address?: string; ntn?: string },
  b: BusinessProfile,
  paper: Paper = 'A4',
  template?: InvoiceTemplate,
): string {
  const invoice = {
    id: doc.id,
    number: doc.number,
    businessId: doc.businessId,
    clientId: '',
    clientName: supplier.name,
    businessName: b.tradingName || b.legalName,
    issueDate: doc.date,
    dueDate: doc.dueDate || doc.date,
    reference: doc.reference ?? '',
    billingAddress: '',
    lines: doc.lines.map((l) => ({ serviceId: null, name: l.name, description: l.note ?? '', qty: l.qty, unit: l.unit, unitPrice: l.unitPrice, discountType: 'percent', discountValue: 0, taxRateBp: 0, lineTotal: l.amount })),
    overallDiscountType: 'percent',
    overallDiscountValue: 0,
    charges: [],
    notes: doc.notes,
    paymentTerms: doc.terms ?? '',
    installments: [],
    status: 'final',
    displayStatus: '',
    currency: doc.currency,
    currencyPrecision: doc.currencyPrecision,
    taxInclusive: false,
    rounding: 'none',
    subtotal: doc.total,
    itemDiscounts: 0,
    overallDiscount: 0,
    taxableAmount: doc.total,
    taxAmount: 0,
    chargesTotal: 0,
    roundingAdjustment: 0,
    total: doc.total,
    paid: 0,
    balance: doc.total,
    createdAt: doc.createdAt,
    finalizedAt: doc.createdAt,
  } as unknown as Invoice;
  const client = { name: supplier.name, contactPerson: supplier.contactPerson ?? '', phone: supplier.phone ?? '', email: supplier.email ?? '', address: supplier.address ?? '', ntn: supplier.ntn ?? '', city: '', province: '', country: '', custom: {} } as unknown as Client;
  return invoiceHtml({ docType: kind, invoice, business: b, client, payments: [] }, paper, template);
}

/** One employee's payslip for a month. */
export function payslipHtml(s: Payslip, run: PayrollRun, b: BusinessProfile, paper: Paper = 'A5'): string {
  const m = (v: number) => formatMoney(v, run.currency, run.currencyPrecision);
  const row = (k: string, v: string, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="r">${v}</td></tr>`;
  const month = new Date(`${run.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const earnings = [row('Pay for days worked', m(s.earned)), s.overtime ? row('Overtime', m(s.overtime)) : '', s.allowances ? row('Allowances', m(s.allowances)) : '', s.bonus ? row('Bonus', m(s.bonus)) : ''].join('');
  const gross = s.earned + (s.overtime ?? 0) + (s.allowances ?? 0) + (s.bonus ?? 0);
  const deductions = [s.deductions ? row('Deductions', `− ${m(s.deductions)}`) : '', s.tax ? row('Income tax', `− ${m(s.tax)}`) : '', s.advanceRecovery ? row('Advance recovered', `− ${m(s.advanceRecovery)}`) : ''].join('');
  const less = (s.deductions ?? 0) + (s.tax ?? 0) + (s.advanceRecovery ?? 0);
  const paidOn = run.status === 'paid' && run.paidDate ? `Paid on ${fd(run.paidDate)}` : '';
  if (isThermal(paper)) {
    const body = `<div class="page">${thermalTop(b, 'PAYSLIP')}
      <table>${trow('Month', month)}${trow('Employee', `<b>${esc(s.employeeName)}</b>`)}${s.designation ? trow('Designation', esc(s.designation)) : ''}${trow(s.payType === 'monthly' ? 'Days worked' : 'Days', s.payType === 'monthly' ? `${s.days}/${s.daysInMonth}` : String(s.days))}</table>
      <div class="rule"></div><table>${earnings}${row('Gross', m(gross))}</table>
      ${deductions ? `<div class="rule"></div><table>${deductions}</table>` : ''}
      <div class="rule"></div><table>${trow('NET PAY', m(s.net), 'big')}</table>${paidOn ? `<div class="muted">${paidOn}</div>` : ''}
      <div class="rule"></div><br/><div>Signature: ____________</div></div>`;
    return localize(shell(`Payslip ${s.employeeName} ${run.month}`, paper, thermalCss(paper), body, ''), b.docLanguage ?? 'en');
  }
  const css = `${SLIP_CSS}
.emp { display: flex; align-items: center; gap: 14px; }
.av { width: 54px; height: 54px; flex: none; border-radius: 50%; background: linear-gradient(135deg, var(--a), var(--d)); color: #fff; font-weight: 900; font-size: 1.5em; display: flex; align-items: center; justify-content: center; }
.cols { display: flex; gap: 14px; margin: 16px 26px 0; align-items: flex-start; }
.col { flex: 1; border: 1px solid #e6ecea; border-radius: 14px; overflow: hidden; min-width: 0; }
.col h3 { margin: 0; padding: 9px 14px; font-size: .9em; letter-spacing: 1px; text-transform: uppercase; background: var(--l3); color: var(--d); border-bottom: 2px solid var(--a); }
.col.minus h3 { border-bottom-color: #B42318; }
.col table td { padding: 7px 14px; border-bottom: 1px solid #f0f2f1; }
.col .sum td { font-weight: 800; background: #fafbfb; }
.col.minus td.r { color: #B42318; }
.net { margin: 16px 26px 0; border-radius: 16px; padding: 16px 20px; background: linear-gradient(118deg, var(--d), var(--a)); color: #fff; display: flex; justify-content: space-between; align-items: center; gap: 14px; }
.net .big { font-size: 2em; font-weight: 900; color: #fff; }
.net .words { color: rgba(255,255,255,.85); }
.signs { display: flex; gap: 30px; margin: 34px 26px 0; }
.signs div { flex: 1; color: #666; font-size: .9em; border-top: 1px solid #999; padding-top: 6px; }`;
  const body = `<div class="page">${slipHero(b, 'PAYSLIP', month)}
    <div class="float"><div class="emp"><div class="av">${esc((s.employeeName || '?').trim().charAt(0).toUpperCase())}</div><div><div class="big" style="font-size:1.4em">${esc(s.employeeName)}</div><div class="muted">${[s.designation && esc(s.designation), s.payType === 'monthly' ? `Monthly salary ${m(s.rate)}` : `Daily wage ${m(s.rate)}`].filter(Boolean).join(' · ')}</div></div></div>
      <div class="stamp" style="width:84px;height:84px">${s.payType === 'monthly' ? `${s.days}/${s.daysInMonth}` : s.days}<small>DAYS WORKED</small></div></div>
    <div class="cols">
      <div class="col"><h3>Earnings</h3><table>${earnings}${row('Gross pay', m(gross), 'sum')}</table></div>
      ${deductions ? `<div class="col minus"><h3>Deductions</h3><table>${deductions}${row('Total deductions', `− ${m(less)}`, 'sum')}</table></div>` : ''}
    </div>
    <div class="net"><div style="min-width:0"><div style="opacity:.85;font-weight:700;letter-spacing:1px;font-size:.85em">NET PAY</div><div class="big">${m(s.net)}</div><div class="words">${amountInWords(s.net, run.currencyPrecision, run.currency)}</div></div>${paidOn ? `<span class="pill">${paidOn}</span>` : ''}</div>
    ${s.notes ? `<div class="in"><div class="extra muted">${nl(s.notes)}</div></div>` : ''}
    <div class="signs"><div>Employee signature</div><div>Authorized signature</div></div>
    <div class="grow"></div>${slipFooter(b)}</div>`;
  return localize(shell(`Payslip ${s.employeeName} ${run.month}`, paper, css, body, simpleVars(b)), b.docLanguage ?? 'en');
}

/** A compact counter receipt for thermal printers (80 or 58 mm), with a QR of the receipt number. */
export function posReceiptHtml(d: { invoice: Invoice; payments: Payment[]; business: BusinessProfile; change?: number; cashier?: string; duplicate?: boolean; feedbackUrl?: string }, paper: Paper = 'thermal'): string {
  const { invoice: i, business: b } = d;
  const m = (v: number) => formatMoney(v, i.currency, i.currencyPrecision);
  const narrow = paper === 'thermal58';
  const rows = i.lines
    .map((l) => `<tr><td colspan="2"><b>${esc(l.name)}</b></td></tr><tr><td class="muted">${qtyToString(l.qty)} × ${m(l.unitPrice)}${l.discountValue ? ' (disc.)' : ''}</td><td class="r">${m(l.lineTotal ?? 0)}</td></tr>`)
    .join('');
  const t = (k: string, v: string, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="r">${v}</td></tr>`;
  const paid = d.payments.filter((p) => p.verificationStatus !== 'rejected');
  const body = `<div class="page">
    <div class="c">${b.logo ? `<img class="logo" src="${esc(b.logo)}" alt="" style="margin:0 auto 4px"/>` : ''}<div class="shop">${esc(b.tradingName || b.legalName)}</div>
      <div class="muted">${[b.address, b.phone].filter(Boolean).map(esc).join('<br/>')}</div>${b.ntn ? `<div class="muted">NTN ${esc(b.ntn)}</div>` : ''}</div>
    ${d.duplicate ? '<div class="c" style="font-size:1.4em;font-weight:900;letter-spacing:3px;border:2px solid #000;margin:6px 0;padding:2px">DUPLICATE</div>' : ''}
    <div class="rule"></div>
    <table>${t('Receipt', esc(i.number ?? ''))}${t('Date', `${fd(i.issueDate)} ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`)}${i.clientName && i.clientName !== 'Walk-in customer' ? t('Customer', esc(i.clientName)) : ''}${d.cashier ? t('Cashier', esc(d.cashier)) : ''}</table>
    <div class="rule"></div><table>${rows}</table><div class="rule"></div>
    <table>${t('Sub total', m(i.subtotal))}${i.itemDiscounts + i.overallDiscount ? t('Discount', `− ${m(i.itemDiscounts + i.overallDiscount)}`) : ''}${i.taxAmount ? t('Tax', m(i.taxAmount)) : ''}${t('TOTAL', m(i.total), 'big')}
    ${paid.map((p) => t(PAYMENT_METHOD_LABELS[p.method], m(p.allocations.find((a) => a.invoiceId === i.id)?.amount ?? p.amount))).join('')}
    ${d.change ? t('Change', m(d.change)) : ''}${i.balance > 0 ? t('Udhaar (due)', m(i.balance), 'big') : ''}</table>
    <div class="rule"></div>
    <div class="c">${qrSvg(i.number ?? i.id, narrow ? 90 : 110)}<div class="muted">Show this code for returns</div>
    ${d.feedbackUrl ? `<div class="rule"></div>${qrSvg(d.feedbackUrl, narrow ? 80 : 96)}<div class="muted">How was it? Scan to rate us</div>` : ''}
    <div style="margin-top:6px">${b.invoiceFooter ? nl(b.invoiceFooter) : 'Thank you for shopping with us!'}</div></div></div>`;
  const css = `.page{font-family:'Courier New',monospace;font-size:${narrow ? 10 : 11.5}px}.c{text-align:center}.shop{font-size:1.35em;font-weight:800}
    .rule{border-top:1px dashed #000;margin:6px 0}table{width:100%;border-collapse:collapse}td{padding:1px 0;vertical-align:top}.r{text-align:right;white-space:nowrap}
    .big td{font-weight:800;font-size:1.15em}.muted{color:#333;font-size:.92em}.logo{max-height:46px;display:block}svg{display:block;margin:4px auto}`;
  return localize(shell(`Receipt ${i.number ?? ''}`, paper, css, body, ''), b.docLanguage ?? 'en');
}

const localDt = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return isNaN(d.getTime()) ? iso : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** Shift summary (Z-report) for a thermal printer. */
export function zReportHtml(z: ZReport, b: BusinessProfile, paper: Paper = 'thermal'): string {
  const m = (v: number) => formatMoney(v, z.currency, z.currencyPrecision);
  const t = (k: string, v: string, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="r">${v}</td></tr>`;
  const s = z.shift;
  const body = `<div class="page"><div class="c"><b>${esc(b.tradingName || b.legalName)}</b><div>${s.status === 'open' ? 'X-REPORT (SHIFT STILL OPEN)' : 'Z-REPORT'}</div></div><div class="rule"></div>
    <table>${t('Cashier', esc(s.openedByName))}${t('Opened', esc(localDt(s.openedAt)))}${s.closedAt ? t('Closed', esc(localDt(s.closedAt))) : ''}</table><div class="rule"></div>
    <table>${t('Sales', String(z.sales))}${t('Sales total', m(z.salesTotal), 'big')}${z.byTender.map((x) => t(POS_TENDER_LABELS[x.tender], m(x.amount))).join('')}
    ${t('Discounts', m(z.discounts))}${t('Tax', m(z.tax))}${t(`Returns (${z.returns})`, m(z.returnsTotal))}</table><div class="rule"></div>
    <table>${t('Opening float', m(s.openingFloat))}${t('Cash in', m(z.cashIn))}${t('Cash out', m(z.cashOut))}${t('Cash refunds', m(z.cashRefunds))}${t('Expected in drawer', m(z.expectedCash), 'big')}
    ${s.counted !== null ? t('Counted', m(s.counted)) + t('Difference', m(s.difference ?? 0), 'big') : ''}</table></div>`;
  const css = '.page{font-family:"Courier New",monospace;font-size:11px}.c{text-align:center}.rule{border-top:1px dashed #000;margin:6px 0}table{width:100%;border-collapse:collapse}.r{text-align:right}.big td{font-weight:800}';
  return shell(`Z-report ${s.openedAt.slice(0, 10)}`, paper, css, body, '');
}

/** Every purchase bill in a period on one sheet, with a grand total. */
export function purchasesListHtml(list: Purchase[], b: BusinessProfile, period: string, paper: Paper = 'A4'): string {
  const cur = list[0] ?? { currency: b.currency, currencyPrecision: b.currencyPrecision };
  const m = (v: number) => formatMoney(v, cur.currency, cur.currencyPrecision);
  const total = list.reduce((a, p) => a + p.total, 0);
  const rows = list
    .map((p) => `<tr><td>${fd(p.date)}</td><td>${esc(p.number)}</td><td>${esc(p.supplier)}</td><td style="white-space:normal">${p.lines.map((l) => `${esc(l.name)} × ${qtyToString(l.qty)}${l.unit ? ' ' + esc(l.unit) : ''}`).join(', ')}</td><td class="r">${m(p.total)}</td></tr>`)
    .join('');
  return shell(
    'Purchases',
    paper,
    SIMPLE_CSS,
    `<div class="page">${simpleHead(b, 'PURCHASES', `${esc(period)}<br/>${list.length} bill${list.length === 1 ? '' : 's'}`)}
    <div class="in"><div class="two"><div></div><div class="r"><div class="label">Total purchases</div><div class="amount">${m(total)}</div></div></div>
    <div class="extra"><table class="items"><tr><th>Date</th><th>No.</th><th>Supplier</th><th>Items</th><th class="r">Amount</th></tr>${rows || '<tr><td colspan="5">No purchases in this period.</td></tr>'}
      <tr><td colspan="4"><b>Total</b></td><td class="r"><b>${m(total)}</b></td></tr></table></div>
    ${simpleSig(b)}</div><div class="grow"></div></div>`,
    simpleVars(b),
  );
}

export function statementHtml(l: ClientLedger, b: BusinessProfile, paper: Paper = 'A4'): string {
  const m = (v: number) => formatMoney(v, b.currency, b.currencyPrecision);
  const rows = l.entries
    .map((e) => `<tr><td>${e.date ? fd(e.date) : ''}</td><td>${esc(e.label)}</td><td class="r">${e.debit ? m(e.debit) : ''}</td><td class="r">${e.credit ? m(e.credit) : ''}</td><td class="r">${m(e.balance)}</td></tr>`)
    .join('');
  const c = l.client;
  return shell(
    `Statement ${c.name}`,
    paper,
    SIMPLE_CSS,
    `<div class="page">${simpleHead(b, 'ACCOUNT STATEMENT', `As of ${fd(new Date().toISOString().slice(0, 10))}`)}
    <div class="in"><div class="two"><div><div class="label">Client</div><b style="font-size:1.15em">${esc(c.name)}</b><div class="muted">${[esc(c.contactPerson), nl([c.address, c.city].filter(Boolean).join(', ')), esc(c.phone)].filter(Boolean).join('<br/>')}</div></div>
      <div class="r"><span class="muted">Total invoiced:</span> ${m(l.totalInvoiced)}<br/><span class="muted">Total paid:</span> ${m(l.totalPaid)}<br/><span class="muted">Outstanding:</span> <b>${m(l.outstanding)}</b>${l.credit ? `<br/><span class="muted">Advance balance:</span> ${m(l.credit)}` : ''}${l.overdue ? `<br/><span class="muted">Overdue:</span> ${m(l.overdue)}` : ''}</div></div>
    <table class="items" style="margin-top:16px"><tr><th>Date</th><th>Entry</th><th class="r">Charged</th><th class="r">Received</th><th class="r">Balance</th></tr>${rows}</table>
    ${simpleSig(b)}</div><div class="grow"></div></div>`,
    simpleVars(b),
  );
}

// ---------------------------------------------------------------- quotation

/** Render a quotation with the business's invoice design. */
export function quotationHtml(d: { quotation: Quotation; business: BusinessProfile; client: Client }, paper: Paper = 'A4', template?: InvoiceTemplate): string {
  const q = d.quotation;
  const invoice: Invoice = {
    ...q,
    dueDate: q.validUntil,
    paymentTerms: q.terms,
    installments: [],
    status: 'draft',
    displayStatus: q.displayStatus as Invoice['displayStatus'],
    rounding: 'none',
    paid: 0,
    balance: q.total,
    finalizedAt: null,
  };
  return invoiceHtml({ docType: 'quotation', invoice, business: d.business, client: d.client, payments: [] }, paper, template);
}

// ---------------------------------------------------------------- report

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m: string) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

export function reportHtml(r: ReportData, b: BusinessProfile, title: string, paper: Paper = 'A4'): string {
  const m = (v: number) => formatMoney(v, r.currency, r.currencyPrecision);
  const pct = (v: number, of: number) => (of > 0 ? `${Math.round((v / of) * 100)}%` : '');
  const table = (head: string[], rows: string[][], right: number[] = []) =>
    rows.length
      ? `<table class="items" style="margin-top:6px"><tr>${head.map((h, n) => `<th class="${right.includes(n) ? 'r' : ''}">${h}</th>`).join('')}</tr>${rows
          .map((row) => `<tr>${row.map((c, n) => `<td class="${right.includes(n) ? 'r' : ''}">${c}</td>`).join('')}</tr>`)
          .join('')}</table>`
      : '<div class="muted" style="margin-top:6px">Nothing in this period.</div>';
  const section = (heading: string, html: string) => `<div class="extra" style="margin-top:20px"><div class="label">${heading}</div>${html}</div>`;
  const kpi = (label: string, value: string) => `<td style="padding:10px 12px;border:1px solid #e3e3e6;width:25%"><div class="muted" style="font-size:.85em">${label}</div><div style="font-size:1.25em;font-weight:800">${value}</div></td>`;
  const a = r.aging;
  return shell(
    title,
    paper,
    SIMPLE_CSS,
    `<div class="page">${simpleHead(b, 'FINANCIAL REPORT', `${fd(r.from)} – ${fd(r.to)}`)}
    <div class="in">
      <table style="border-collapse:collapse"><tr>${kpi('Invoiced', m(r.totals.invoiced))}${kpi('Collected', m(r.totals.collected))}${kpi('Outstanding today', m(r.totals.outstanding))}${kpi('Overdue today', m(r.totals.overdue))}</tr>
      <tr>${kpi('Invoices issued', String(r.totals.invoiceCount))}${kpi('Payments received', String(r.totals.paymentCount))}${kpi('Expenses', m(r.totals.expenses))}${kpi('Collected − expenses', m(r.totals.collected - r.totals.expenses))}</tr></table>
      ${section('Monthly collections', table(['Month', 'Payments', 'Amount'], r.collections.monthly.map((x) => [monthName(x.month), String(x.count), m(x.amount)]), [1, 2]))}
      ${section('Weekly collections', table(['Week starting', 'Payments', 'Amount'], r.collections.weekly.map((x) => [fd(x.weekStart), String(x.count), m(x.amount)]), [1, 2]))}
      ${section('Payment methods', table(['Method', 'Payments', 'Amount', 'Share'], r.methods.map((x) => [PAYMENT_METHOD_LABELS[x.method], String(x.count), m(x.amount), pct(x.amount, r.totals.collected)]), [1, 2, 3]))}
      ${section('Client-wise revenue', table(['Client', 'Invoices', 'Invoiced', 'Collected', 'Outstanding now'], r.clients.map((x) => [esc(x.clientName), String(x.invoiceCount), m(x.invoiced), m(x.collected), m(x.outstanding)]), [1, 2, 3, 4]))}
      ${section('Service-wise revenue', table(['Service / product', 'Qty', 'Invoices', 'Revenue'], r.services.map((x) => [esc(x.name), qtyToString(x.qty), String(x.invoiceCount), m(x.revenue)]), [1, 2, 3]) + '<div class="muted" style="margin-top:4px;font-size:.85em">Line totals after item discounts, before overall discount, tax and charges.</div>')}
      ${section('Outstanding by age (as of today)', table(['Not yet due', '1–30 days', '31–60 days', '61–90 days', 'Over 90 days'], [[m(a.notDue), m(a.d1to30), m(a.d31to60), m(a.d61to90), m(a.d90plus)]], [0, 1, 2, 3, 4]))}
      ${section('Overdue invoices', table(['Invoice', 'Client', 'Due date', 'Days late', 'Balance'], r.overdueInvoices.map((x) => [esc(x.number), esc(x.clientName), fd(x.dueDate), String(x.daysOverdue), m(x.balance)]), [3, 4]))}
      ${section(`Installments due in the period · scheduled ${m(r.installments.scheduled)}, collected ${m(r.installments.collected)}`, table(['Due', 'Invoice', 'Client', 'Amount', 'Collected', 'Status'], r.installments.rows.map((x) => [fd(x.dueDate), esc(x.invoiceNumber), esc(x.clientName), m(x.amount), m(x.paid), x.status]), [3, 4]))}
      <div class="muted" style="margin-top:22px;font-size:.85em">Generated by Tijar on ${fd(new Date().toISOString().slice(0, 10))}.</div>
    </div></div>`,
    simpleVars(b),
  );
}

// ---------------------------------------------------------------- print and PDF

function printInBrowser(html: string) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = html;
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

/** Send the document to a printer (AirPrint / Android print service / browser print dialog; silent on the Windows app). */
export async function printDoc(html: string, paper: Paper) {
  const { desktop, getPrinters } = await import('./printer');
  if (desktop) {
    const s = await getPrinters();
    const printer = paper.startsWith('thermal') ? s.desktopReceipt : paper.startsWith('roll') || paper.startsWith('shelf') ? s.desktopLabel : s.desktopDocument;
    const size = PAPER_SIZE[paper];
    await desktop.print(html, { printer, silent: !!printer, widthMicrons: Math.round((size.width / 72) * 25400), heightMicrons: size.pxHeight ? Math.round((size.height / 72) * 25400) : undefined });
    return;
  }
  if (Platform.OS === 'web') return printInBrowser(html);
  await Print.printAsync({ html, width: PAPER_SIZE[paper].width, height: PAPER_SIZE[paper].height });
}

/** Render a PDF and open the system share sheet (WhatsApp, email, save to files...). */
export async function sharePdf(html: string, paper: Paper, title: string) {
  if (Platform.OS === 'web') return printInBrowser(html); // the browser dialog offers "Save as PDF"
  const { uri } = await Print.printToFileAsync({ html, width: PAPER_SIZE[paper].width, height: PAPER_SIZE[paper].height });
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: title });
}

/** A project proposal: scope by section, a price per feature, optional extras, milestones and terms. */
export function proposalHtml(p: Proposal, b: BusinessProfile, c: Client | null, paper: Paper = 'A4', template?: InvoiceTemplate): string {
  const m = (v: number) => formatMoney(v, p.currency, p.currencyPrecision);
  const parts = milestoneAmounts(p.total, p.milestones);
  if (isThermal(paper)) {
    const body = `<div class="page">${thermalTop(b, 'PROPOSAL')}
      <table>${trow('No.', esc(p.number))}${trow('Date', fd(p.issueDate))}${trow('Valid until', fd(p.validUntil))}</table><div class="rule"></div>
      <div><b>${esc(p.title)}</b><br/>For: ${esc(p.clientName)}</div><div class="rule"></div>
      ${p.sections.map((s) => `<div><b>${esc(s.name)}</b></div><table>${s.features.map((f) => trow(`${esc(f.name)}${f.optional ? (f.included ? ' (extra)' : ' (optional)') : ''}`, m(f.price))).join('')}</table>`).join('')}
      <div class="rule"></div><table>${p.discount ? trow('Discount', `-${m(p.discount)}`) : ''}${trow('TOTAL', m(p.total), 'big')}${p.days ? trow('Timeline', `${p.days} days`) : ''}</table>
      ${p.milestones.length ? `<div class="rule"></div><table>${p.milestones.map((x, i) => trow(`${esc(x.name)} ${x.percent}%`, m(parts[i] ?? 0))).join('')}</table>` : ''}
      <div class="rule"></div><div class="c">${b.invoiceFooter ? nl(b.invoiceFooter) : 'Thank you!'}</div></div>`;
    return localize(shell(`Proposal ${p.number}`, paper, thermalCss(paper), body, ''), b.docLanguage ?? 'en');
  }
  const chosen: InvoiceTemplate = template ?? b.invoiceTemplate ?? 'amber';
  const sections = p.sections
    .filter((s) => s.features.length)
    .map(
      (s) => `<tr class="sec"><td colspan="3"><b>${esc(s.name)}</b></td></tr>${s.features
        .map(
          (f) => `<tr class="${f.optional && !f.included ? 'opt' : ''}"><td><b>${esc(f.name)}</b>${f.optional ? ` <span class="tag">${f.included ? 'Extra · chosen' : 'Optional'}</span>` : ''}${f.description ? `<div class="muted">${esc(f.description)}</div>` : ''}</td><td class="r">${f.days ? `${f.days} d` : ''}</td><td class="r"><b>${m(f.price)}</b></td></tr>`,
        )
        .join('')}`,
    )
    .join('');
  const ms = p.milestones.length
    ? `<div class="extra"><div class="label">Payment milestones</div><table class="items"><tr><th>#</th><th>Milestone</th><th>When</th><th class="r">Share</th><th class="r">Amount</th></tr>${p.milestones
        .map((x, i) => `<tr><td>${i + 1}</td><td><b>${esc(x.name)}</b></td><td class="muted">${esc(x.when)}</td><td class="r">${x.percent}%</td><td class="r"><b>${m(parts[i] ?? 0)}</b></td></tr>`)
        .join('')}</table></div>`
    : '';
  const css = `${SLIP_CSS}
.items tr.sec td { background: var(--l3); color: var(--d); padding-top: 9px; }
.items tr.opt td { opacity: .62; }
.tag { display: inline-block; font-size: .72em; padding: 1px 7px; border-radius: 99px; border: 1px solid var(--a); color: var(--a); vertical-align: middle; }
.req { white-space: pre-wrap; }`;
  const body = `<div class="page">${slipHero(b, 'PROJECT PROPOSAL', `${esc(p.number)} · ${fd(p.issueDate)}`)}
    <div class="float"><div style="min-width:0"><div class="label">${esc(p.title)}</div><div class="big">${m(p.total)}</div><div class="words">${amountInWords(p.total, p.currencyPrecision, p.currency)}</div></div>
      <div class="stamp">${p.days ? `${p.days} DAYS` : 'PROPOSAL'}<small>Valid until ${fd(p.validUntil)}</small></div></div>
    <div class="grid">
      <div class="tl"><div class="label">Prepared for</div><b>${esc(c?.name ?? p.clientName)}</b><span class="muted">${[esc(c?.contactPerson), esc(c?.phone), esc(c?.email)].filter(Boolean).join(' · ')}</span></div>
      <div class="tl"><div class="label">Prepared by</div><b>${esc(b.ownerName || b.tradingName || b.legalName)}</b><span class="muted">${[esc(b.phone), esc(b.email)].filter(Boolean).join(' · ')}</span></div>
    </div>
    <div class="in">
      ${p.summary ? `<div class="extra"><div class="label">Overview</div><div>${nl(p.summary)}</div></div>` : ''}
      ${p.requirements ? `<div class="extra"><div class="label">Requirements</div><div class="req">${nl(p.requirements)}</div></div>` : ''}
      <div class="extra"><div class="label">Scope and price</div><table class="items"><tr><th>Feature</th><th class="r">Time</th><th class="r">Price</th></tr>${sections}
        <tr><td colspan="2" class="r">Features included</td><td class="r">${m(p.subtotal)}</td></tr>
        ${p.discount ? `<tr><td colspan="2" class="r">Discount</td><td class="r">-${m(p.discount)}</td></tr>` : ''}
        <tr><td colspan="2" class="r"><b>Total</b></td><td class="r"><b>${m(p.total)}</b></td></tr></table>
        ${p.optionalAvailable > 0 ? `<div class="muted" style="margin-top:6px">Optional extras worth ${m(p.optionalAvailable)} can be added on request.</div>` : ''}</div>
      ${ms}
      ${tailHtml(p.terms, b)}
      ${simpleSig(b)}</div>
    <div class="grow"></div>${slipFooter(b)}</div>`;
  return localize(shell(`Proposal ${p.number}`, paper, css, body, colorVars(chosen, chosen === (b.invoiceTemplate ?? 'amber') ? b.accentColor : '')), b.docLanguage ?? 'en');
}
