/**
 * Tailoring (silai): garments and their measurements, the body diagram used by the Measurement
 * Studio, order stages, design options, voice entry and checks. Shared by the server and the app.
 * Measurements are stored as entered, in the profile's unit (inches or cm).
 */

export type MeasureUnit = 'in' | 'cm';
export type BodyView = 'front' | 'back' | 'side';
export const BODY_VIEWS: BodyView[] = ['front', 'back', 'side'];

/** A line on the body diagram (viewBox -90 0 500 640) and which side its label sits. */
export interface DiagramLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** where the label goes: right or left of the line's end, or beside a vertical line */
  label: 'r' | 'l';
}

export interface MeasureField {
  key: string;
  label: string;
  ur: string;
  /** typical adult range in inches; outside it the app warns (never changes the value) */
  range: [number, number];
  /** words a tailor may say for it (English, Roman Urdu, Urdu) */
  say: string[];
  lines: Partial<Record<BodyView, DiagramLine>>;
}

const L = (x1: number, y1: number, x2: number, y2: number, label: 'r' | 'l' = 'r'): DiagramLine => ({ x1, y1, x2, y2, label });

export const MEASURE_FIELDS: MeasureField[] = [
  { key: 'neck', label: 'Neck', ur: 'گلا', range: [11, 22], say: ['neck', 'collar', 'gala', 'galla', 'گلا'], lines: { front: L(140, 102, 180, 102), back: L(140, 98, 180, 98), side: L(150, 100, 176, 100) } },
  { key: 'chest', label: 'Chest', ur: 'چھاتی', range: [24, 60], say: ['chest', 'bust', 'chhati', 'chati', 'seena', 'چھاتی', 'سینہ'], lines: { front: L(98, 172, 222, 172), side: L(132, 172, 196, 172) } },
  { key: 'waist', label: 'Waist', ur: 'کمر', range: [20, 60], say: ['waist', 'kamar', 'کمر'], lines: { front: L(108, 248, 212, 248), back: L(108, 248, 212, 248), side: L(134, 248, 190, 248) } },
  { key: 'hip', label: 'Hip', ur: 'کولہا', range: [26, 64], say: ['hip', 'hips', 'seat', 'kulha', 'کولہا'], lines: { front: L(100, 300, 220, 300), back: L(100, 300, 220, 300), side: L(130, 300, 198, 300) } },
  { key: 'shoulder', label: 'Shoulder', ur: 'تیرا', range: [12, 24], say: ['shoulder', 'teera', 'tera', 'kandha', 'تیرا', 'کندھا'], lines: { front: L(88, 120, 232, 120, 'l'), back: L(88, 120, 232, 120, 'l') } },
  { key: 'back_width', label: 'Back width', ur: 'کمر چوڑائی', range: [12, 22], say: ['back width', 'back', 'pusht'], lines: { back: L(104, 160, 216, 160) } },
  { key: 'shirt_length', label: 'Shirt length', ur: 'قمیض لمبائی', range: [14, 64], say: ['length', 'shirt length', 'kameez length', 'kameez', 'lambai', 'لمبائی'], lines: { front: L(296, 120, 296, 410), back: L(160, 96, 160, 410), side: L(222, 120, 222, 410) } },
  { key: 'sleeve_length', label: 'Sleeve length', ur: 'آستین', range: [14, 30], say: ['sleeve', 'sleeves', 'aasteen', 'asteen', 'bazu', 'آستین', 'بازو'], lines: { front: L(86, 122, 56, 330, 'l'), side: L(172, 124, 186, 330) } },
  { key: 'armhole', label: 'Armhole', ur: 'موڈھا', range: [12, 28], say: ['armhole', 'arm hole', 'mohda', 'moda', 'bagal', 'موڈھا', 'بغل'], lines: { front: L(234, 122, 222, 178), side: L(156, 128, 188, 176) } },
  { key: 'cuff', label: 'Cuff', ur: 'کف', range: [6, 14], say: ['cuff', 'kaf', 'کف'], lines: { front: L(44, 332, 70, 332, 'l') } },
  { key: 'wrist', label: 'Wrist', ur: 'کلائی', range: [5, 10], say: ['wrist', 'kalai', 'کلائی'], lines: { front: L(252, 322, 274, 322) } },
  { key: 'daman', label: 'Daman (hem)', ur: 'دامن / گھیرا', range: [30, 90], say: ['daman', 'ghera', 'gheera', 'hem', 'دامن', 'گھیرا'], lines: { front: L(94, 410, 226, 410) } },
  { key: 'neck_depth', label: 'Neck depth', ur: 'گلے کی گہرائی', range: [3, 14], say: ['neck depth', 'gala depth', 'gehrai'], lines: { front: L(160, 104, 160, 146) } },
  { key: 'trouser_waist', label: 'Trouser waist', ur: 'پاجامہ کمر', range: [20, 60], say: ['trouser waist', 'pant waist', 'shalwar waist', 'nala'], lines: { back: L(110, 268, 210, 268) } },
  { key: 'trouser_hip', label: 'Trouser hip', ur: 'پاجامہ کولہا', range: [26, 64], say: ['trouser hip', 'pant hip', 'seat'], lines: { back: L(102, 318, 218, 318) } },
  { key: 'thigh', label: 'Thigh', ur: 'ران', range: [14, 36], say: ['thigh', 'ran', 'raan', 'ران'], lines: { front: L(104, 352, 158, 352, 'l'), side: L(136, 352, 190, 352) } },
  { key: 'knee', label: 'Knee', ur: 'گھٹنا', range: [10, 26], say: ['knee', 'goda', 'ghutna', 'گھٹنا', 'گوڈا'], lines: { front: L(164, 462, 212, 462), side: L(140, 462, 184, 462) } },
  { key: 'trouser_length', label: 'Trouser length', ur: 'شلوار لمبائی', range: [20, 46], say: ['trouser length', 'pant length', 'shalwar length', 'pajama length'], lines: { front: L(24, 300, 24, 604, 'l'), side: L(222, 300, 222, 604) } },
  { key: 'bottom', label: 'Bottom opening', ur: 'پائنچہ', range: [5, 24], say: ['bottom', 'bottom opening', 'pancha', 'paincha', 'mohri', 'پائنچہ', 'موری'], lines: { front: L(168, 600, 208, 600), back: L(112, 600, 152, 600, 'l') } },
];
export const FIELD_BY_KEY: Record<string, MeasureField> = Object.fromEntries(MEASURE_FIELDS.map((f) => [f.key, f]));

export type GarmentGroup = 'men' | 'women' | 'kids';
export interface GarmentTemplate {
  key: string;
  name: string;
  ur: string;
  group: GarmentGroup;
  fields: string[];
  /** a shop's own template (custom measurement names allowed) */
  custom?: boolean;
  /** labels of the shop's own extra fields (not on the diagram) */
  extra?: string[];
}

const TOP = ['neck', 'chest', 'waist', 'hip', 'shoulder', 'shirt_length', 'sleeve_length', 'armhole', 'cuff'];
const BOTTOM = ['trouser_waist', 'trouser_hip', 'thigh', 'knee', 'trouser_length', 'bottom'];
const G = (key: string, name: string, ur: string, group: GarmentGroup, fields: string[]): GarmentTemplate => ({ key, name, ur, group, fields });

export const GARMENTS: GarmentTemplate[] = [
  G('shalwar_kameez', 'Shalwar Kameez', 'شلوار قمیض', 'men', [...TOP, 'daman', 'trouser_waist', 'trouser_length', 'bottom']),
  G('kurta', 'Kurta', 'کرتا', 'men', [...TOP, 'daman']),
  G('shirt', 'Shirt', 'شرٹ', 'men', [...TOP, 'wrist']),
  G('suit', 'Suit', 'سوٹ', 'men', [...TOP, 'back_width', 'wrist', ...BOTTOM]),
  G('waistcoat', 'Waistcoat', 'واسکٹ', 'men', ['neck', 'chest', 'waist', 'hip', 'shoulder', 'back_width', 'shirt_length']),
  G('sherwani', 'Sherwani', 'شیروانی', 'men', [...TOP, 'back_width', 'daman']),
  G('trouser', 'Trouser', 'پتلون', 'men', BOTTOM),
  G('pajama', 'Pajama', 'پاجامہ', 'men', ['trouser_waist', 'trouser_hip', 'thigh', 'trouser_length', 'bottom']),
  G('shalwar', 'Shalwar', 'شلوار', 'men', ['trouser_waist', 'trouser_hip', 'trouser_length', 'bottom']),
  G('blazer', 'Blazer', 'بلیزر', 'men', ['neck', 'chest', 'waist', 'hip', 'shoulder', 'back_width', 'shirt_length', 'sleeve_length', 'armhole', 'wrist']),
  G('blouse', 'Blouse', 'بلاؤز', 'women', ['neck', 'neck_depth', 'chest', 'waist', 'shoulder', 'shirt_length', 'sleeve_length', 'armhole', 'cuff']),
  G('dress', 'Dress', 'ڈریس', 'women', [...TOP, 'neck_depth', 'daman']),
  G('ladies_suit', 'Ladies shalwar kameez', 'زنانہ سوٹ', 'women', [...TOP, 'neck_depth', 'daman', 'trouser_waist', 'trouser_length', 'bottom']),
  G('abaya', 'Abaya', 'عبایا', 'women', ['neck', 'chest', 'waist', 'hip', 'shoulder', 'shirt_length', 'sleeve_length', 'armhole', 'cuff', 'daman']),
  G('skirt', 'Skirt', 'اسکرٹ', 'women', ['waist', 'hip', 'trouser_length', 'daman']),
  G('bridal', 'Bridal dress', 'دلہن کا جوڑا', 'women', [...TOP, 'neck_depth', 'back_width', 'daman', 'trouser_waist', 'trouser_length', 'bottom']),
  G('custom_outfit', 'Custom outfit', 'اپنی مرضی کا لباس', 'women', [...TOP, ...BOTTOM]),
  G('kids_shirt', "Kids' shirt", 'بچوں کی شرٹ', 'kids', ['neck', 'chest', 'waist', 'shoulder', 'shirt_length', 'sleeve_length', 'armhole']),
  G('kids_trouser', "Kids' trouser", 'بچوں کی پتلون', 'kids', ['trouser_waist', 'trouser_hip', 'trouser_length', 'bottom']),
  G('uniform', 'School uniform', 'اسکول یونیفارم', 'kids', ['neck', 'chest', 'waist', 'shoulder', 'shirt_length', 'sleeve_length', 'trouser_waist', 'trouser_length', 'bottom']),
  G('kids_dress', "Children's dress", 'بچوں کا ڈریس', 'kids', ['neck', 'chest', 'waist', 'shoulder', 'shirt_length', 'sleeve_length', 'daman']),
];
export const GROUP_LABELS: Record<GarmentGroup, string> = { men: "Men's", women: "Women's", kids: "Children's" };

/** Built-in and the shop's own templates. */
export function garmentList(custom: GarmentTemplate[] = []): GarmentTemplate[] {
  return [...GARMENTS, ...custom.map((c) => ({ ...c, custom: true }))];
}
export function garmentOf(key: string, custom: GarmentTemplate[] = []): GarmentTemplate {
  return garmentList(custom).find((g) => g.key === key) ?? { key, name: key, ur: key, group: 'men', fields: [...TOP, ...BOTTOM] };
}

export type FitPreference = 'slim' | 'regular' | 'loose' | 'custom';
export const FIT_LABELS: Record<FitPreference, string> = { slim: 'Slim fit', regular: 'Regular fit', loose: 'Loose fit', custom: 'Custom fit' };
export const BODY_SHAPES = ['Average', 'Slim', 'Athletic', 'Broad shoulders', 'Round belly', 'Heavy chest', 'Sloping shoulders', 'Upright', 'Stooped'] as const;

/** A customer's measurements for one garment. Values are in `unit`; extra fields keyed by their label. */
export interface MeasurementProfile {
  id: string;
  clientId: string;
  clientName?: string;
  garment: string;
  name: string;
  unit: MeasureUnit;
  values: Record<string, number>;
  notes: string;
  bodyShape: string[];
  fit: FitPreference;
  takenOn: string;
  createdAt: string;
  updatedAt: string;
}
export interface MeasurementVersion {
  id: string;
  profileId: string;
  values: Record<string, number>;
  unit: MeasureUnit;
  note: string;
  by: string;
  at: string;
}

// ---------------------------------------------------------------- numbers and units

export const toUnit = (v: number, from: MeasureUnit, to: MeasureUnit) => (from === to ? v : to === 'cm' ? v * 2.54 : v / 2.54);
/** Round the way tailors write it: quarters of an inch, half centimetres. */
export const roundMeasure = (v: number, unit: MeasureUnit) => (unit === 'in' ? Math.round(v * 4) / 4 : Math.round(v * 2) / 2);
/** 40.5 → 40½, 40.25 → 40¼ (inches); cm with one decimal. */
export function showMeasure(v: number | undefined, unit: MeasureUnit): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '–';
  if (unit === 'cm') return `${Math.round(v * 10) / 10} cm`;
  const whole = Math.floor(v + 1e-9);
  const frac = Math.round((v - whole) * 4);
  const f = ['', '¼', '½', '¾', ''][frac];
  return `${frac === 4 ? whole + 1 : whole}${f}"`;
}
/** "40", "40.5", "40 1/2", "40½", "40 and a half" → 40.5 */
export function parseMeasure(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/,/g, '.');
  if (!t) return null;
  const frac: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '1/2': 0.5, '1/4': 0.25, '3/4': 0.75, half: 0.5, quarter: 0.25, 'and a half': 0.5, 'and half': 0.5, adha: 0.5, 'سوا': 0.25 };
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(½|¼|¾|1\/2|1\/4|3\/4|and a half|and half|half|quarter|adha)?/);
  if (!m) return null;
  const n = Number(m[1]) + (m[2] ? frac[m[2]] ?? 0 : 0);
  return Number.isFinite(n) && n > 0 && n < 500 ? n : null;
}

// ---------------------------------------------------------------- voice entry and checks

/**
 * Turn "Chest 40, waist 36, shoulder 18, sleeve 24" (or Roman Urdu: "chhati 40 kamar 36") into
 * field values. Only fields the garment uses are filled; the rest are listed as not understood.
 */
export function parseSpokenMeasurements(text: string, fields: string[]): { values: Record<string, number>; unknown: string[] } {
  const words = MEASURE_FIELDS.filter((f) => fields.includes(f.key))
    .flatMap((f) => f.say.map((w) => ({ w: w.toLowerCase(), key: f.key })))
    .sort((a, b) => b.w.length - a.w.length);
  const values: Record<string, number> = {};
  const unknown: string[] = [];
  const parts = text
    .toLowerCase()
    .replace(/[،;]/g, ',')
    .split(/,|\band\b(?!\s+(a\s+)?half)|\n|\.(?!\d)/)
    .map((p) => (p ?? '').trim())
    .filter(Boolean);
  for (const part of parts) {
    const hit = words.find((x) => part.includes(x.w));
    const num = part.match(/(\d+(?:\.\d+)?)\s*(½|¼|¾|1\/2|1\/4|3\/4|and a half|half|quarter|adha)?/);
    if (hit && num) {
      const v = parseMeasure(num[0]);
      if (v !== null) values[hit.key] = v;
      else unknown.push(part);
    } else if (num || hit) unknown.push(part);
  }
  return { values, unknown };
}

export interface MeasureWarning {
  key: string;
  kind: 'missing' | 'unusual';
  text: string;
}
/** Missing fields and values far outside the usual range (the tailor decides; nothing is changed). */
export function checkMeasurements(g: GarmentTemplate, values: Record<string, number>, unit: MeasureUnit): MeasureWarning[] {
  const out: MeasureWarning[] = [];
  const kids = g.group === 'kids';
  for (const key of g.fields) {
    const f = FIELD_BY_KEY[key];
    const v = values[key];
    if (v === undefined || v === null || !(v > 0)) {
      out.push({ key, kind: 'missing', text: `${f?.label ?? key} is missing` });
      continue;
    }
    if (!f) continue;
    const inches = toUnit(v, unit, 'in');
    const [lo, hi] = f.range;
    if (inches < lo * (kids ? 0.45 : 0.85) || inches > hi * 1.1) out.push({ key, kind: 'unusual', text: `${f.label} ${showMeasure(v, unit)} looks unusual; please check it` });
  }
  const iv = (k: string) => (values[k] ? toUnit(values[k], unit, 'in') : 0);
  if (iv('waist') && iv('chest') && iv('waist') > iv('chest') * 1.4) out.push({ key: 'waist', kind: 'unusual', text: 'Waist is much bigger than chest; please check both' });
  if (iv('cuff') && iv('wrist') && iv('cuff') < iv('wrist')) out.push({ key: 'cuff', kind: 'unusual', text: 'Cuff is smaller than the wrist' });
  return out;
}

/** What changed between two versions (for "compare with last time"). */
export function compareMeasurements(prev: Record<string, number>, next: Record<string, number>): { key: string; before?: number; after?: number; diff: number }[] {
  const keys = [...new Set([...Object.keys(prev), ...Object.keys(next)])];
  return keys
    .map((key) => ({ key, before: prev[key], after: next[key], diff: (next[key] ?? 0) - (prev[key] ?? 0) }))
    .filter((r) => r.before !== r.after);
}

// ---------------------------------------------------------------- stitching orders

export const STITCH_STATUSES = ['received', 'measured', 'design_approved', 'cutting', 'stitching', 'finishing', 'ready', 'delivered', 'cancelled'] as const;
export type StitchStatus = (typeof STITCH_STATUSES)[number];
export const STITCH_STATUS_LABELS: Record<StitchStatus, string> = {
  received: 'Order received',
  measured: 'Measurements completed',
  design_approved: 'Design approved',
  cutting: 'Fabric cutting',
  stitching: 'Stitching',
  finishing: 'Finishing',
  ready: 'Ready for delivery',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};
export const STITCH_STATUS_UR: Record<StitchStatus, string> = {
  received: 'آرڈر موصول', measured: 'ناپ مکمل', design_approved: 'ڈیزائن منظور', cutting: 'کٹائی', stitching: 'سلائی', finishing: 'فنشنگ', ready: 'تیار', delivered: 'ڈیلیور', cancelled: 'منسوخ',
};
/** Work still to do (counts toward a worker's load). */
export const OPEN_STATUSES: StitchStatus[] = ['received', 'measured', 'design_approved', 'cutting', 'stitching', 'finishing'];

export const WORKER_ROLES = ['Master tailor', 'Cutting master', 'Stitching worker', 'Finishing worker', 'Manager'] as const;

export interface StitchItem {
  garment: string;
  profileId: string | null;
  designId: string | null;
  qty: number;
  /** stitching price per piece, minor units */
  price: number;
  fabric: string;
  /** fabric taken from stock (optional) */
  fabricItemId: string | null;
  /** thousandths of the stock unit (e.g. metres) */
  fabricQty: number;
  /** price per stock unit charged for the shop's fabric, minor units (0 = included) */
  fabricPrice: number;
  notes: string;
}
export interface TailorSettings {
  /** the shop's own garment templates */
  garments: GarmentTemplate[];
  /** default unit for new measurements */
  unit: MeasureUnit;
  /** days from order to delivery when none is chosen */
  deliveryDays: number;
  /** colours of the printed business-card slip */
  cardTheme: CardTheme;
  /** a short line under the shop name on the card, e.g. "Perfect fit, every time" */
  cardTagline: string;
}
export const DEFAULT_TAILOR: TailorSettings = { garments: [], unit: 'in', deliveryDays: 7, cardTheme: 'noir', cardTagline: 'Perfect fit, every time' };

/** Looks for the business-card slip: the dark front (bg1 → bg2), its ink and accent, the tape colour and the back's accent. */
export const CARD_THEMES = {
  noir: { name: 'Black & gold', bg1: '#141414', bg2: '#2E2A24', ink: '#F6F0E1', accent: '#D4AF37', tape: '#E9C46A', deep: '#8A6D1D' },
  emerald: { name: 'Emerald', bg1: '#053B30', bg2: '#0F766E', ink: '#ECFDF5', accent: '#F4D58D', tape: '#F4D58D', deep: '#0F766E' },
  rose: { name: 'Rose boutique', bg1: '#6B1238', bg2: '#BE185D', ink: '#FFF1F2', accent: '#FBCFE8', tape: '#F9A8D4', deep: '#BE185D' },
  royal: { name: 'Royal blue', bg1: '#1E1B4B', bg2: '#3730A3', ink: '#EEF2FF', accent: '#FCD34D', tape: '#FCD34D', deep: '#3730A3' },
  maroon: { name: 'Wedding maroon', bg1: '#3B0A0A', bg2: '#7F1D1D', ink: '#FEF3C7', accent: '#F59E0B', tape: '#FBBF24', deep: '#7F1D1D' },
} as const;
export type CardTheme = keyof typeof CARD_THEMES;
export const CARD_THEME_KEYS = Object.keys(CARD_THEMES) as CardTheme[];

export interface StitchOrder {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  businessId: string;
  orderDate: string;
  deliveryDate: string;
  urgent: boolean;
  status: StitchStatus;
  workerId: string | null;
  workerName: string;
  items: StitchItem[];
  instructions: string;
  notes: string;
  photos: string[];
  total: number;
  paid: number;
  balance: number;
  invoiceId: string | null;
  invoiceNumber: string;
  token: string;
  currency: string;
  currencyPrecision: number;
  createdAt: string;
  updatedAt: string;
  history?: { status: StitchStatus; at: string; by: string; note: string }[];
}

// ---------------------------------------------------------------- designs

export const DESIGN_CATEGORIES = ['Shalwar Kameez', 'Kurta', 'Suit', 'Waistcoat', 'Sherwani', 'Shirt', 'Trouser', 'Blouse', 'Bridal dress', 'Abaya', "Kids' clothing"] as const;

export const DESIGN_OPTIONS = {
  fabric: ['Cotton', 'Wash & wear', 'Lawn', 'Khaddar', 'Linen', 'Silk', 'Chiffon', 'Velvet', 'Karandi', 'Jamawar', 'Wool', 'Denim'],
  collar: ['Ban collar', 'Shirt collar', 'Sherwani collar', 'Round neck', 'V-neck', 'Boat neck', 'Mandarin collar', 'No collar'],
  neck: ['Round', 'V', 'Square', 'Sweetheart', 'Keyhole', 'High neck', 'Boat'],
  sleeve: ['Full sleeves', 'Half sleeves', 'Three-quarter sleeves', 'Sleeveless', 'Bell sleeves', 'Puff sleeves', 'Cap sleeves'],
  cuff: ['Plain cuff', 'Round cuff', 'Square cuff', 'French cuff', 'Kurta cuff (open)', 'No cuff'],
  buttons: ['Hidden placket', 'Visible buttons', 'Fancy buttons', 'Studs', 'Single button', 'Zip'],
  pocket: ['No pocket', 'Side pockets', 'Chest pocket', 'Both'],
  embroidery: ['None', 'Light embroidery', 'Neck embroidery', 'Full embroidery', 'Machine embroidery', 'Hand work (tilla / zari)', 'Mirror work'],
  stitching: ['Single stitch', 'Double stitch', 'Decorative stitch', 'Piping'],
  trouser: ['Straight trouser', 'Shalwar', 'Pajama', 'Churidar', 'Patiala shalwar', 'Pant style', 'Tulip shalwar'],
  lining: ['No lining', 'Half lining', 'Full lining'],
  decor: ['None', 'Lace', 'Tassels', 'Piping', 'Patch work', 'Sequins'],
} as const;
export type DesignOptionKey = keyof typeof DESIGN_OPTIONS;
export const DESIGN_OPTION_LABELS: Record<DesignOptionKey, string> = {
  fabric: 'Fabric', collar: 'Collar', neck: 'Neck', sleeve: 'Sleeves', cuff: 'Cuff', buttons: 'Buttons', pocket: 'Pockets', embroidery: 'Embroidery', stitching: 'Stitching', trouser: 'Trouser / shalwar', lining: 'Lining', decor: 'Decoration',
};
export const DESIGN_COLORS: { name: string; hex: string }[] = [
  { name: 'White', hex: '#F7F7F2' }, { name: 'Off-white', hex: '#EDE6D6' }, { name: 'Black', hex: '#1C1C1C' }, { name: 'Navy', hex: '#1F2D4D' },
  { name: 'Charcoal', hex: '#3A3F45' }, { name: 'Grey', hex: '#8A9099' }, { name: 'Beige', hex: '#D8C3A0' }, { name: 'Brown', hex: '#6B4A33' },
  { name: 'Maroon', hex: '#6E1F2E' }, { name: 'Red', hex: '#B3261E' }, { name: 'Bottle green', hex: '#1E4D3A' }, { name: 'Sky blue', hex: '#8EC1E8' },
  { name: 'Royal blue', hex: '#2747A8' }, { name: 'Mustard', hex: '#C9A227' }, { name: 'Peach', hex: '#F2B79A' }, { name: 'Pink', hex: '#E58FB0' },
  { name: 'Gold', hex: '#C8A24A' }, { name: 'Mint', hex: '#A8DCC5' },
];

export interface DesignConfig {
  garment: string;
  color: string;
  colorHex: string;
  options: Partial<Record<DesignOptionKey, string>>;
  notes: string;
}
export interface Design {
  id: string;
  name: string;
  category: string;
  config: DesignConfig;
  /** a photo or drawing of the design (data URI); empty = the drawn preview is used */
  image: string;
  /** stitching price, minor units */
  price: number;
  description: string;
  favourite: boolean;
  preset: boolean;
  createdAt: string;
}
export const blankDesign = (garment = 'shalwar_kameez'): DesignConfig => ({
  garment,
  color: 'White',
  colorHex: '#F7F7F2',
  options: { fabric: 'Wash & wear', collar: 'Ban collar', sleeve: 'Full sleeves', cuff: 'Plain cuff', buttons: 'Hidden placket', pocket: 'Side pockets', embroidery: 'None', trouser: 'Shalwar', lining: 'No lining' },
  notes: '',
});
/** "White Shalwar Kameez · Ban collar · Full sleeves · Light embroidery" */
export function describeDesign(c: DesignConfig, custom: GarmentTemplate[] = []): string {
  const g = garmentOf(c.garment, custom).name;
  const opts = (Object.keys(DESIGN_OPTION_LABELS) as DesignOptionKey[]).map((k) => c.options[k]).filter((v) => v && !/^(None|No )/i.test(v));
  return [`${c.color} ${g}`, ...opts].join(' · ');
}

// ---------------------------------------------------------------- AI fashion previews

export const MODEL_GENDERS = ['male', 'female'] as const;
export const MODEL_AGES = ['adult', 'child'] as const;
export const SKIN_TONES = ['Fair', 'Wheatish', 'Medium brown', 'Dark brown', 'Deep'] as const;
export const BODY_TYPES = ['Slim', 'Regular', 'Athletic', 'Broad', 'Plus-size'] as const;
export const POSES = ['Front view, standing', 'Back view, standing', 'Side view, standing', 'Walking', 'Sitting'] as const;
export const BACKGROUNDS = ['Fashion studio', 'Plain white background', 'Wedding venue', 'Outdoor garden', 'Luxury showroom'] as const;

export interface ModelOptions {
  gender: (typeof MODEL_GENDERS)[number];
  age: (typeof MODEL_AGES)[number];
  skin: string;
  body: string;
  pose: string;
  background: string;
}
export const DEFAULT_MODEL: ModelOptions = { gender: 'male', age: 'adult', skin: 'Wheatish', body: 'Regular', pose: 'Front view, standing', background: 'Fashion studio' };

/**
 * The instruction sent to the image model. It asks to keep the garment, colour, collar and sleeves
 * exactly as chosen. Children are always shown fully clothed, in a plain catalogue style.
 */
export function fashionPrompt(c: DesignConfig, m: ModelOptions, opts: { custom?: GarmentTemplate[]; hasReference?: boolean; tryOn?: boolean } = {}): string {
  const g = garmentOf(c.garment, opts.custom ?? []);
  const who = m.age === 'child' ? `a ${m.gender === 'male' ? 'boy' : 'girl'} of about 8 to 10 years` : `an adult ${m.gender === 'male' ? 'man' : 'woman'}`;
  const o = c.options;
  const parts = [
    opts.tryOn
      ? `Show the person in the provided photo wearing a ${c.color.toLowerCase()} ${g.name}. Keep their face, skin tone, body and pose as in the photo.`
      : `Full-body fashion catalogue photo of ${who} from Pakistan, ${m.skin.toLowerCase()} skin, ${m.body.toLowerCase()} build, wearing a ${c.color.toLowerCase()} ${g.name}.`,
    `Garment details that must be followed exactly: colour ${c.color} (${c.colorHex})` +
      (o.fabric ? `, ${o.fabric.toLowerCase()} fabric` : '') +
      (o.collar ? `, ${o.collar.toLowerCase()}` : '') +
      (o.neck && g.group === 'women' ? `, ${o.neck.toLowerCase()} neckline` : '') +
      (o.sleeve ? `, ${o.sleeve.toLowerCase()}` : '') +
      (o.cuff && !/no cuff/i.test(o.cuff) ? `, ${o.cuff.toLowerCase()}` : '') +
      (o.buttons ? `, ${o.buttons.toLowerCase()}` : '') +
      (o.pocket && !/no pocket/i.test(o.pocket) ? `, ${o.pocket.toLowerCase()}` : '') +
      (o.embroidery && o.embroidery !== 'None' ? `, ${o.embroidery.toLowerCase()}` : ', no embroidery') +
      (o.stitching ? `, ${o.stitching.toLowerCase()}` : '') +
      (o.trouser && /kameez|suit|kurta|sherwani|uniform/i.test(g.key + g.name) ? `, worn with ${o.trouser.toLowerCase()}` : '') +
      (o.decor && o.decor !== 'None' ? `, ${o.decor.toLowerCase()} decoration` : '') +
      '.',
    c.notes ? `Tailor's notes: ${c.notes}.` : '',
    opts.hasReference ? 'Use the attached fabric or design reference for the pattern, texture and colour of the garment.' : '',
    opts.tryOn ? '' : `${m.pose}. Background: ${m.background.toLowerCase()}.`,
    'Do not change the collar, sleeves or garment type. Realistic stitching and drape, natural light, sharp focus, modest and respectful styling.',
    m.age === 'child' ? 'Child fully clothed, simple standing catalogue pose, plain and wholesome styling.' : '',
  ];
  return parts.filter(Boolean).join(' ');
}

export interface AiPreview {
  id: string;
  kind: 'model' | 'tryon';
  designId: string | null;
  orderId: string | null;
  clientId: string | null;
  clientName: string;
  prompt: string;
  model: ModelOptions | null;
  /** served from /tailor/previews/:id/image */
  hasImage: boolean;
  status: 'ready' | 'failed';
  error: string;
  approval: 'pending' | 'approved' | 'changes';
  approvalNote: string;
  token: string;
  createdAt: string;
}

/** WhatsApp messages for a stitching order. */
export const TAILOR_MESSAGES = {
  confirmation: 'Assalam o Alaikum {name}, your order {number} is booked. Delivery: {date}. Total {total}, advance {paid}, balance {balance}. Thank you, {shop}.',
  measurement: 'Assalam o Alaikum {name}, your {garment} measurements are saved at {shop}. Next time you can order without coming in for measurements.',
  payment: 'Assalam o Alaikum {name}, we received {amount} for order {number}. Balance now {balance}. Thank you, {shop}.',
  progress: 'Assalam o Alaikum {name}, your order {number} is now at: {status}. {shop}',
  reminder: 'Assalam o Alaikum {name}, a reminder that your order {number} is due on {date}. {shop}',
  ready: 'Assalam o Alaikum {name}, your order {number} is ready for pickup. Balance {balance}. {shop}',
  approval: 'Assalam o Alaikum {name}, please see the design preview for your order and approve it here: {link}  (The picture is an AI preview; fit, fabric and stitching will follow your measurements.) {shop}',
} as const;
export type TailorMessage = keyof typeof TAILOR_MESSAGES;
export const fillTailorMessage = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
