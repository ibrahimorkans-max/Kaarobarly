/** Collections and documents: reminders, the client portal, credit notes, document language and QR. */

export const REMINDER_CHANNELS = ['whatsapp', 'sms', 'email', 'call', 'visit'] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];
export const REMINDER_CHANNEL_LABELS: Record<ReminderChannel, string> = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', call: 'Phone call', visit: 'Visit' };

export interface Reminder {
  id: string;
  clientId: string;
  invoiceId: string | null;
  channel: ReminderChannel;
  note: string;
  /** the client promised to pay by this date */
  promiseDate: string;
  byName: string;
  createdAt: string;
}

export interface CollectionRow {
  clientId: string;
  clientName: string;
  phone: string;
  whatsapp: string;
  email: string;
  /** everything unpaid, business currency */
  outstanding: number;
  /** the part already past its due date */
  overdue: number;
  /** days since the oldest unpaid due date (0 when nothing is overdue) */
  daysOverdue: number;
  invoices: { id: string; number: string; dueDate: string; balance: number }[];
  lastReminder: Reminder | null;
  portalToken: string | null;
}

/** Document language: English, Urdu, or both side by side. */
export const DOC_LANGUAGES = ['en', 'ur', 'both'] as const;
export type DocLanguage = (typeof DOC_LANGUAGES)[number];
export const DOC_LANGUAGE_LABELS: Record<DocLanguage, string> = { en: 'English', ur: 'اردو (Urdu)', both: 'English + اردو' };

/** What the QR code printed on invoices opens. */
export const QR_MODES = ['none', 'portal', 'bank'] as const;
export type QrMode = (typeof QR_MODES)[number];
export const QR_MODE_LABELS: Record<QrMode, string> = { none: 'No QR code', portal: 'Client portal link', bank: 'Bank / IBAN details' };

export interface CreditNote {
  id: string;
  number: string;
  businessId: string;
  clientId: string;
  clientName: string;
  invoiceId: string;
  invoiceNumber: string;
  date: string;
  lines: { serviceId: string | null; name: string; qty: number; unit: string; unitPrice: number; amount: number }[];
  reason: string;
  total: number;
  /** returned goods went back into stock */
  restock: boolean;
  status: 'final' | 'cancelled';
  currency: string;
  currencyPrecision: number;
  createdAt: string;
}

/** Fill a reminder template: {client} {amount} {invoices} {business} {due} {link}. */
export function fillTemplate(template: string, v: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m)).replace(/\n{3,}/g, '\n\n').trim();
}

export const DEFAULT_REMINDER = 'Assalam o Alaikum {client},\n\nThis is a reminder from {business} that {amount} is due on {invoices}{due}.\n{link}\nPlease let us know when you can pay. Thank you!';


/** How to pay this business, as label and value, in the order it is printed. */
export function payLines(b: { accountName?: string; accountNumber?: string; bankName?: string; iban?: string }): [string, string][] {
  return ([['Account name', b.accountName], ['Account number', b.accountNumber], ['Bank name', b.bankName], ['IBAN', b.iban]] as [string, string | undefined][]).filter((x): x is [string, string] => !!x[1]);
}

/** Look of the payment card. Needs --d (dark) and --a (accent) from the page around it. */
export const PAY_CARD_CSS = `
.pc { max-width: 340px; border-radius: 1em; padding: .8em 1.1em; color: #fff; background: #0F2A3B; background: linear-gradient(125deg, var(--d, #0F2A3B) 35%, var(--a, #14A383) 190%); position: relative; overflow: hidden; break-inside: avoid; page-break-inside: avoid; overflow-wrap: anywhere; text-align: left; line-height: 1.3; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pc::after { content: ''; position: absolute; right: -4em; top: -6em; width: 12em; height: 12em; border-radius: 50%; background: rgba(255,255,255,.08); }
.pc .chip { float: right; width: 2.3em; height: 1.7em; margin-left: .6em; border-radius: .4em; background: linear-gradient(135deg, #F3DFA2, #C99B3F); }
.pc .f { display: inline-block; vertical-align: top; margin: 0 1.2em .35em 0; } .pc .f.w { display: block; margin-right: 0; }
.pc .l { font-size: .74em; letter-spacing: .3px; color: rgba(255,255,255,.8); }
.pc .v { font-weight: 600; } .pc .num { font-size: 1.25em; font-weight: 700; letter-spacing: .05em; font-variant-numeric: tabular-nums; }
.pc .more { padding-top: .4em; border-top: 1px solid rgba(255,255,255,.25); font-size: .88em; }
`;

/** PK00MEZN0000… in groups of four, the way banks print it */
export const groupIban = (s: string) => s.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');

/** The payment details drawn as a bank card, or '' when the business has not entered any. */
export function payCardHtml(b: Parameters<typeof payLines>[0] & { bankDetails?: string; paymentInstructions?: string }): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  const lines = payLines(b);
  const more = [b.bankDetails, b.paymentInstructions].filter((x): x is string => !!x).map((x) => esc(x).replace(/\n/g, '<br/>'));
  if (!lines.length && !more.length) return '';
  const fields = lines.map(([k, v]) => `<div class="${k.startsWith('Account') ? 'f w' : 'f'}"><div class="l">${k}</div><div class="${k === 'Account number' ? 'v num' : 'v'}">${esc(k === 'IBAN' ? groupIban(v) : v)}</div></div>`).join('');
  return `<div class="pc"><div class="chip"></div>${fields}${more.length ? `<div class="${lines.length ? 'more' : ''}">${more.join('<br/>')}</div>` : ''}</div>`;
}
