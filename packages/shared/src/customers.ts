// Customers and growth: birthdays and tags, stamp cards, segments and campaigns, feedback,
// sales heatmap, scheduled reports, and stock across branches.

// ---------------------------------------------------------------- birthdays

/** Days until the next birthday ("YYYY-MM-DD" or "MM-DD"); null when unknown. */
export function daysToBirthday(birthday: string, today: string): number | null {
  const m = /^(?:\d{4}-)?(\d{2})-(\d{2})$/.exec(birthday || '');
  if (!m) return null;
  const t = new Date(`${today}T00:00:00Z`);
  const y = t.getUTCFullYear();
  // 29 February counts as 28 February in other years
  const at = (year: number) => {
    const mm = Number(m[1]);
    let dd = Number(m[2]);
    if (mm === 2 && dd === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) dd = 28;
    return Date.UTC(year, mm - 1, dd);
  };
  let next = at(y);
  if (next < t.getTime()) next = at(y + 1);
  return Math.round((next - t.getTime()) / 86_400_000);
}

/** Tags typed as "vip, wholesale" become a clean, de-duplicated list. */
export function cleanTags(raw: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(',');
  return [...new Set(list.map((t) => t.trim().toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 20);
}

// ---------------------------------------------------------------- stamp cards

export interface StampSettings {
  enabled: boolean;
  /** stamps needed for the reward */
  need: number;
  /** what the customer gets, e.g. "Free coffee" */
  reward: string;
  /** only these items earn stamps, one per unit; empty = one stamp per visit */
  itemIds: string[];
}
export const DEFAULT_STAMPS: StampSettings = { enabled: false, need: 10, reward: 'Free item', itemIds: [] };
export interface StampCard {
  clientId: string;
  stamps: number;
  need: number;
  reward: string;
  /** rewards ready to give */
  ready: number;
}

// ---------------------------------------------------------------- segments and campaigns

export interface Segment {
  tag?: string;
  category?: string;
  /** spent at least this much (minor units) in all time */
  minSpend?: number;
  /** no purchase for this many days (win-back) */
  inactiveDays?: number;
  /** bought within this many days */
  activeDays?: number;
  /** birthday within this many days */
  birthdayDays?: number;
  /** owes money */
  owes?: boolean;
}
export interface SegmentMember {
  id: string;
  name: string;
  phone: string;
  whatsapp: string;
  spent: number;
  lastVisit: string;
}
export interface Campaign {
  id: string;
  name: string;
  segment: Segment;
  message: string;
  recipients: number;
  createdBy: string;
  createdAt: string;
}
/** Fill a campaign message for one customer: {name} and {business}. */
export const fillMessage = (msg: string, v: { name: string; business: string }) => msg.replace(/\{name\}/g, v.name.split(' ')[0] || v.name).replace(/\{business\}/g, v.business);

/** A WhatsApp click-to-chat link (Pakistani 03xx numbers become 923xx). */
export function waLink(phone: string, text: string): string {
  let p = (phone || '').replace(/[^\d]/g, '');
  if (p.startsWith('00')) p = p.slice(2);
  else if (p.startsWith('0')) p = `92${p.slice(1)}`;
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}

// ---------------------------------------------------------------- feedback

export interface Feedback {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
  rating: number;
  comment: string;
  at: string;
}
export interface FeedbackSummary {
  count: number;
  /** average × 100 (e.g. 437 = 4.37) */
  avg100: number;
  byRating: number[];
  recent: Feedback[];
}

// ---------------------------------------------------------------- heatmap

export interface Heatmap {
  /** [weekday 0 = Sunday][hour 0–23] */
  count: number[][];
  total: number[][];
  max: number;
}
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

// ---------------------------------------------------------------- scheduled reports

export interface ReportSchedule {
  daily: boolean;
  weekly: boolean;
  /** "HH:MM", server time */
  at: string;
  emails: string[];
  lastDaily: string;
  lastWeekly: string;
}
export const DEFAULT_REPORT_SCHEDULE: ReportSchedule = { daily: false, weekly: false, at: '21:00', emails: [], lastDaily: '', lastWeekly: '' };

// ---------------------------------------------------------------- branches

export interface StockTransfer {
  id: string;
  number: string;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  date: string;
  lines: { itemId: string; name: string; qty: number }[];
  note: string;
  byName: string;
  createdAt: string;
}
export interface BranchStock {
  itemId: string;
  name: string;
  unit: string;
  /** branch id → quantity (thousandths) */
  byBranch: Record<string, number>;
  total: number;
}
