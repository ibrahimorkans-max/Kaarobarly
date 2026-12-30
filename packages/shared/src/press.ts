import { formatMoney } from './money';

/**
 * Printing press: pricing by quantity, sheet layout and costing, job stages and the wording used by
 * the app, the server and the documents. Money is in minor units (paisa); unit rates are in
 * ten-thousandths of a rupee-like unit ("rate4"), so 2.5 = 25000; quantities priced by area use
 * thousandths, like the rest of the app.
 */

// ---------------------------------------------------------------- stages

export const JOB_STATUSES = ['confirmed', 'design', 'proof', 'approved', 'planned', 'printing', 'finishing', 'qc', 'rework', 'ready', 'part_delivered', 'delivered', 'closed', 'hold', 'cancelled'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  confirmed: 'Confirmed', design: 'In design', proof: 'Proof sent', approved: 'Approved', planned: 'Planned', printing: 'Printing', finishing: 'Finishing', qc: 'Quality check',
  rework: 'In rework', ready: 'Ready', part_delivered: 'Partly delivered', delivered: 'Delivered', closed: 'Closed', hold: 'On hold', cancelled: 'Cancelled',
};
/** The only moves a job can make (hold, resume and cancel are handled apart). */
export const JOB_MOVES: Record<JobStatus, JobStatus[]> = {
  confirmed: ['design', 'approved'],
  design: ['proof', 'approved'],
  proof: ['design', 'approved'],
  approved: ['planned', 'design'],
  planned: ['printing', 'finishing', 'design'],
  printing: ['finishing', 'qc', 'design'],
  finishing: ['printing', 'qc', 'design'],
  qc: ['rework', 'ready'],
  rework: ['printing', 'finishing'],
  ready: ['part_delivered', 'delivered', 'qc'],
  part_delivered: ['delivered', 'ready'],
  delivered: ['closed', 'part_delivered', 'ready'],
  closed: [],
  hold: [],
  cancelled: [],
};
export const OPEN_JOB: JobStatus[] = ['confirmed', 'design', 'proof', 'approved', 'planned', 'printing', 'finishing', 'qc', 'rework', 'ready', 'part_delivered', 'hold'];
export const JOB_STAGE_ORDER: JobStatus[] = ['confirmed', 'design', 'proof', 'approved', 'planned', 'printing', 'finishing', 'qc', 'ready', 'delivered', 'closed'];

export const PRESS_CUSTOMER_TYPES = ['walk-in', 'regular', 'corporate', 'agent', 'reseller'] as const;
export type PressCustomerType = (typeof PRESS_CUSTOMER_TYPES)[number];
export const PRESS_CUSTOMER_LABELS: Record<PressCustomerType, string> = { 'walk-in': 'Walk-in', regular: 'Regular', corporate: 'Corporate', agent: 'Agent', reseller: 'Reseller' };
/** The customer's category doubles as the press customer type; anything else counts as walk-in. */
export const customerTypeOf = (category: string | undefined): PressCustomerType => {
  const c = (category ?? '').trim().toLowerCase();
  return (PRESS_CUSTOMER_TYPES as readonly string[]).includes(c) ? (c as PressCustomerType) : 'walk-in';
};

export const INQUIRY_SOURCES = ['counter', 'phone', 'whatsapp', 'email', 'website', 'salesperson', 'agent'] as const;
export type InquirySource = (typeof INQUIRY_SOURCES)[number];
export const INQUIRY_SOURCE_LABELS: Record<InquirySource, string> = { counter: 'Counter', phone: 'Phone', whatsapp: 'WhatsApp', email: 'Email', website: 'Website', salesperson: 'Salesperson', agent: 'Agent' };

// ---------------------------------------------------------------- production steps

export type StepKind = 'print' | 'finish';
export const PRESS_PROCESSES: { key: string; name: string; kind: StepKind }[] = [
  { key: 'offset', name: 'Offset printing', kind: 'print' },
  { key: 'digital', name: 'Digital printing', kind: 'print' },
  { key: 'large', name: 'Panaflex printing', kind: 'print' },
  { key: 'screen', name: 'Screen printing', kind: 'print' },
  { key: 'cut', name: 'Cutting', kind: 'finish' },
  { key: 'fold', name: 'Folding', kind: 'finish' },
  { key: 'crease', name: 'Creasing', kind: 'finish' },
  { key: 'perforate', name: 'Perforation', kind: 'finish' },
  { key: 'number', name: 'Numbering', kind: 'finish' },
  { key: 'laminate', name: 'Lamination', kind: 'finish' },
  { key: 'uv', name: 'UV coating', kind: 'finish' },
  { key: 'foil', name: 'Foil stamping', kind: 'finish' },
  { key: 'emboss', name: 'Embossing', kind: 'finish' },
  { key: 'diecut', name: 'Die cutting', kind: 'finish' },
  { key: 'paste', name: 'Pasting', kind: 'finish' },
  { key: 'stitch', name: 'Stapling / stitching', kind: 'finish' },
  { key: 'perfect', name: 'Perfect binding', kind: 'finish' },
  { key: 'hardbind', name: 'Hard binding', kind: 'finish' },
  { key: 'spiral', name: 'Spiral binding', kind: 'finish' },
  { key: 'eyelet', name: 'Eyelets and frame', kind: 'finish' },
];
export const processName = (key: string) => PRESS_PROCESSES.find((p) => p.key === key)?.name ?? key;
export const processKind = (key: string): StepKind => PRESS_PROCESSES.find((p) => p.key === key)?.kind ?? 'finish';

export type SuppliedBy = 'shop' | 'vendor' | 'customer';
export const SUPPLIED_LABELS: Record<SuppliedBy, string> = { shop: 'Our shop', vendor: 'Vendor', customer: 'Customer' };

export const PAUSE_REASONS = ['Power cut', 'Paper shortage', 'Machine breakdown', 'Colour problem', 'Break', 'Other'] as const;

// ---------------------------------------------------------------- products

export const PRESS_UNITS = ['pc', 'sqft', 'book', 'set'] as const;
export type PressUnit = (typeof PRESS_UNITS)[number];
export const PRESS_UNIT_LABELS: Record<PressUnit, string> = { pc: 'Piece', sqft: 'Square foot', book: 'Book', set: 'Set' };
export type SlabType = 'unit' | 'thousand' | 'fixed';
export const SLAB_TYPE_LABELS: Record<SlabType, string> = { unit: 'Rate each', thousand: 'Rate per 1,000', fixed: 'One total' };
export interface PriceSlab {
  /** first quantity (thousandths) this price applies to */
  from: number;
  type: SlabType;
  /** rate4 for unit and thousand; minor units for a fixed total */
  price: number;
}
export type BelowRule = 'charge' | 'approve' | 'refuse';
export const BELOW_RULE_LABELS: Record<BelowRule, string> = { charge: 'Charge the minimum price', approve: 'Ask for approval', refuse: 'Refuse the order' };

/** One dated price of a product: the general one, or one for a variant, customer type or named customer. */
export interface PriceBook {
  id?: string;
  validFrom: string;
  variant: string;
  customerType: PressCustomerType | '';
  clientId: string | null;
  clientName?: string;
  minQty: number;
  minPrice: number;
  slabs: PriceSlab[];
}
export interface PressProductConfig {
  unit: PressUnit;
  /** thousandths */
  qtyStep: number;
  belowRule: BelowRule;
  includes: string;
  width: number;
  height: number;
  sizeUnit: SizeUnit;
  sized: boolean;
  usesPaper: boolean;
  paper: string;
  gsm: number;
  printed: boolean;
  frontColours: number;
  backColours: number;
  /** extra price per piece (rate4) */
  finishing: { name: string; price: number }[];
  variants: string[];
  steps: string[];
  doneBy: 'shop' | 'vendor';
  vendorId: string | null;
  /** expected cost for one unit, rate4 (0 = not known) */
  expectedCost: number;
  designCharge: number;
  days: number;
  taxBp: number;
  description: string;
}
export interface PressProduct extends PressProductConfig {
  id: string;
  name: string;
  category: string;
  status: 'draft' | 'active' | 'archived';
  ver: number;
  prices: PriceBook[];
  /** what still has to be filled before it can be sold */
  missing: string[];
}
export const blankProduct = (): PressProductConfig => ({
  unit: 'pc', qtyStep: 1000, belowRule: 'charge', includes: '', width: 0, height: 0, sizeUnit: 'in', sized: true, usesPaper: true, paper: '', gsm: 0, printed: true, frontColours: 4, backColours: 0,
  finishing: [], variants: [], steps: [], doneBy: 'shop', vendorId: null, expectedCost: 0, designCharge: 0, days: 0, taxBp: 0, description: '',
});

/** Fields a product needs before it can be made active. */
export function productMissing(p: Pick<PressProduct, 'name' | 'category'> & PressProductConfig, general: PriceBook | undefined): string[] {
  const out: string[] = [];
  if (!p.name.trim()) out.push('Name');
  if (!p.category.trim()) out.push('Category');
  if (!general || general.minQty <= 0) out.push('Minimum quantity');
  if (!general || general.minPrice <= 0) out.push('Minimum order price');
  if (p.qtyStep <= 0) out.push('Quantity step');
  if (!p.includes.trim()) out.push('What the price includes');
  if (p.sized && p.unit !== 'sqft' && !(p.width > 0 && p.height > 0)) out.push('Finished size');
  if (p.usesPaper && !p.paper.trim()) out.push('Paper');
  if (p.printed && p.frontColours + p.backColours <= 0) out.push('Colours');
  if (!p.steps.length) out.push('Process steps');
  if (p.days <= 0) out.push('Normal delivery time');
  return out;
}

/** The newest price in force on a date: named customer first, then customer type, then everyone; a variant's own price before the general one. */
export function pickBook(books: PriceBook[], q: { date: string; variant?: string; customerType?: PressCustomerType; clientId?: string | null }): PriceBook | undefined {
  const live = books.filter((b) => b.validFrom <= q.date && (!b.variant || b.variant === (q.variant ?? '')) && (!b.clientId || b.clientId === q.clientId) && (!b.customerType || b.customerType === q.customerType));
  const rank = (b: PriceBook) => (b.clientId ? 4 : b.customerType ? 2 : 0) + (b.variant ? 1 : 0);
  // later rows win a tie on the date, so a correction made the same day counts
  return live.map((b, i) => ({ b, i })).sort((x, y) => rank(y.b) - rank(x.b) || y.b.validFrom.localeCompare(x.b.validFrom) || y.i - x.i)[0]?.b;
}

/** rate4 × quantity in thousandths → minor units, for a currency with two decimals. */
export const rateAmount = (rate4: number, milli: number) => Number((BigInt(Math.round(rate4)) * BigInt(Math.round(milli)) + 50_000n) / 100_000n);

export interface QtyPrice {
  total: number;
  /** price each, rate4 */
  each: number;
  /** the minimum order price was charged */
  minimum: boolean;
  belowMinQty: boolean;
  /** a larger quantity that costs the same or less */
  better: { qty: number; total: number } | null;
}
/** Price of a quantity: the minimum price, then slabs, never more than the next slab's starting price. */
export function priceForQty(book: PriceBook, milli: number): QtyPrice {
  const slabs = [...book.slabs].sort((a, b) => a.from - b.from);
  const raw = (q: number) => {
    if (q <= book.minQty) return book.minPrice;
    const s = slabs.filter((x) => x.from <= q).pop() ?? slabs[0];
    const v = !s ? Math.round((book.minPrice * q) / Math.max(1, book.minQty)) : s.type === 'fixed' ? s.price : rateAmount(s.type === 'unit' ? s.price : s.price / 1000, q);
    return Math.max(v, book.minPrice);
  };
  const own = raw(milli);
  let total = own;
  let better: QtyPrice['better'] = null;
  for (const s of slabs) {
    if (s.from <= milli) continue;
    const t = raw(s.from);
    if (t <= own && (!better || t < better.total || (t === better.total && s.from > better.qty))) better = { qty: s.from, total: t };
    total = Math.min(total, t);
  }
  return { total, each: milli > 0 ? Math.round((total * 100_000) / milli) : 0, minimum: total === book.minPrice, belowMinQty: milli < book.minQty, better };
}

// ---------------------------------------------------------------- how a price was agreed

export const PRICE_BASES = ['pc', 'thousand', 'sqft', 'book', 'lump'] as const;
export type PriceBasis = (typeof PRICE_BASES)[number];
export const PRICE_BASIS_LABELS: Record<PriceBasis, string> = { pc: 'Per piece', thousand: 'Per 1,000', sqft: 'Per square foot', book: 'Per book', lump: 'Whole job' };
/** Total (minor units) for a price given in one of the usual ways. `rate` is rate4, except a lump sum in minor units. */
export function basisTotal(basis: PriceBasis, rate: number, qty: number, areaMilli = 0): number {
  if (basis === 'lump') return Math.round(rate);
  if (basis === 'thousand') return rateAmount(rate / 1000, qty * 1000);
  if (basis === 'sqft') return rateAmount(rate, areaMilli);
  return rateAmount(rate, qty * 1000);
}

// ---------------------------------------------------------------- sizes, sheets and costing

export type SizeUnit = 'in' | 'mm' | 'cm' | 'ft';
export const SIZE_UNITS: SizeUnit[] = ['in', 'mm', 'cm', 'ft'];
const PER_INCH: Record<SizeUnit, number> = { in: 1, mm: 25.4, cm: 2.54, ft: 1 / 12 };
export const toInch = (v: number, u: SizeUnit) => v / PER_INCH[u];
/** Total square feet, in thousandths. */
export const areaMilli = (width: number, height: number, unit: SizeUnit, qty: number) => Math.round((toInch(width, unit) / 12) * (toInch(height, unit) / 12) * qty * 1000);

export interface Layout {
  ups: number;
  across: number;
  down: number;
  rotated: boolean;
}
const fits = (space: number, piece: number, gutter: number) => (piece <= 0 || space < piece ? 0 : Math.floor((space + gutter + 1e-6) / (piece + gutter)));
/** Pieces per press sheet, trying both directions. The gripper edge is lost from one side. */
export function sheetUps(sheetW: number, sheetH: number, pieceW: number, pieceH: number, opt: { bleed?: number; gripper?: number; gutter?: number } = {}): Layout {
  const b = (opt.bleed ?? 0) * 2;
  const g = opt.gutter ?? 0;
  const w = pieceW + b;
  const h = pieceH + b;
  let best: Layout = { ups: 0, across: 0, down: 0, rotated: false };
  for (const [sw, sh] of [[sheetW, sheetH - (opt.gripper ?? 0)], [sheetW - (opt.gripper ?? 0), sheetH]])
    for (const rotated of [false, true]) {
      const across = fits(sw, rotated ? h : w, g);
      const down = fits(sh, rotated ? w : h, g);
      if (across * down > best.ups) best = { ups: across * down, across, down, rotated };
    }
  return best;
}

export type PrintStyle = 'sheetwise' | 'turn' | 'tumble';
export const PRINT_STYLE_LABELS: Record<PrintStyle, string> = { sheetwise: 'Sheetwise', turn: 'Work and turn', tumble: 'Work and tumble' };
export type MachineType = 'offset' | 'digital' | 'large';
export const MACHINE_TYPE_LABELS: Record<MachineType, string> = { offset: 'Offset', digital: 'Digital', large: 'Large format' };
export interface PressMachine {
  id: string;
  name: string;
  type: MachineType;
  /** inches */
  maxW: number;
  maxH: number;
  minW: number;
  minH: number;
  gripper: number;
  colours: number;
  /** sheets (or sq ft) an hour, and minutes to set up */
  speed: number;
  setupMinutes: number;
  /** minor units an hour, charged to a job for the time it ran */
  hourly: number;
  setupSheets: number;
  wastePct: number;
  /** minor units */
  platePrice: number;
  /** minor units per 1,000 impressions per colour (offset), per sheet side (digital), per sq ft (large) */
  runPrice: number;
  minImpressions: number;
}
export type FinishUnit = 'pc' | 'sheet' | 'sqin' | 'thousand' | 'job';
export const FINISH_UNIT_LABELS: Record<FinishUnit, string> = { pc: 'Per piece', sheet: 'Per sheet', sqin: 'Per square inch', thousand: 'Per 1,000', job: 'Per job' };
export interface FinishRate {
  name: string;
  unit: FinishUnit;
  rate: number;
  min: number;
}

export interface EstimateInput {
  qty: number;
  /** finished size in inches */
  width: number;
  height: number;
  bleed: number;
  gutter: number;
  pages: number;
  front: number;
  back: number;
  style: PrintStyle;
  machine: PressMachine | null;
  sheetW: number;
  sheetH: number;
  /** press sheets cut from one parent sheet */
  cuts: number;
  parentW: number;
  parentH: number;
  gsm: number;
  /** paper is priced per kg or per parent sheet (minor units); 0 when the customer supplies it */
  paperBy: 'kg' | 'sheet';
  paperRate: number;
  /** 0 = work it out */
  upsOverride: number;
  finishing: FinishRate[];
  /** design, cutting, packing, delivery, outside work… (minor units) */
  extras: { label: string; amount: number }[];
  overheadPct: number;
  marginPct: number;
  /** margin on the selling price, or on the cost */
  marginOn: 'price' | 'cost';
}
export interface CostLine {
  label: string;
  calc: string;
  amount: number;
}
export interface EstimateResult {
  ups: number;
  goodSheets: number;
  pressSheets: number;
  parentSheets: number;
  paperKg: number;
  plates: number;
  areaSqft: number;
  minutes: number;
  lines: CostLine[];
  direct: number;
  overhead: number;
  cost: number;
  price: number;
  each: number;
  problems: string[];
}
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const n = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 2 });
/** Paper weight in kg for a number of parent sheets (inches and GSM). */
export const paperWeight = (w: number, h: number, gsm: number, sheets: number) => (w * h * gsm * sheets) / 1_550_003;

export function estimateJob(i: EstimateInput): EstimateResult {
  const problems: string[] = [];
  const lines: CostLine[] = [];
  const m = i.machine;
  const large = m?.type === 'large';
  let ups = 0, goodSheets = 0, pressSheets = 0, parentSheets = 0, plates = 0, paperKg = 0, areaSqft = 0, minutes = 0;
  if (large && m) {
    areaSqft = r2((i.width / 12) * (i.height / 12) * i.qty * (1 + m.wastePct / 100));
    lines.push({ label: 'Printing', calc: `${n(areaSqft)} sq ft × ${n(m.runPrice / 100)}`, amount: Math.round(areaSqft * m.runPrice) });
    minutes = m.setupMinutes + (m.speed > 0 ? (areaSqft / m.speed) * 60 : 0);
  } else {
    if (m && (i.sheetW > Math.max(m.maxW, m.maxH) || i.sheetH > Math.max(m.maxW, m.maxH) || i.sheetW * i.sheetH > m.maxW * m.maxH + 1e-6)) problems.push('The press sheet is bigger than this machine takes.');
    if (m && m.minW > 0 && Math.max(i.sheetW, i.sheetH) < Math.max(m.minW, m.minH)) problems.push('The press sheet is smaller than this machine takes.');
    ups = i.upsOverride > 0 ? i.upsOverride : sheetUps(i.sheetW, i.sheetH, i.width, i.height, { bleed: i.bleed, gutter: i.gutter, gripper: m?.gripper ?? 0 }).ups;
    if (!ups) problems.push('The finished size does not fit on the press sheet.');
    const leaves = i.pages > 2 ? Math.ceil(i.pages / 2) : 1;
    goodSheets = ups ? Math.ceil((i.qty * leaves) / ups) : 0;
    pressSheets = goodSheets ? Math.ceil(r2(goodSheets * (1 + (m?.wastePct ?? 0) / 100))) + (m?.setupSheets ?? 0) : 0;
    parentSheets = Math.ceil(pressSheets / Math.max(1, i.cuts));
    paperKg = r2(paperWeight(i.parentW, i.parentH, i.gsm, parentSheets));
    if (i.paperRate > 0)
      lines.push(
        i.paperBy === 'kg'
          ? { label: 'Paper', calc: `${n(paperKg)} kg × ${n(i.paperRate / 100)}`, amount: Math.round(paperKg * i.paperRate) }
          : { label: 'Paper', calc: `${n(parentSheets)} sheets × ${n(i.paperRate / 100)}`, amount: Math.round(parentSheets * i.paperRate) },
      );
    if (m) {
      const sides = (i.front > 0 ? 1 : 0) + (i.back > 0 ? 1 : 0);
      if (m.type === 'digital') {
        lines.push({ label: 'Printing', calc: `${n(pressSheets * sides)} clicks × ${n(m.runPrice / 100)}`, amount: Math.round(pressSheets * sides * m.runPrice) });
      } else {
        const forms = leaves > 1 && ups ? Math.max(1, Math.ceil(leaves / ups)) : 1;
        plates = forms * (i.style === 'sheetwise' ? i.front + i.back : Math.max(i.front, i.back));
        if (plates) lines.push({ label: 'Plates', calc: `${plates} × ${n(m.platePrice / 100)}`, amount: plates * m.platePrice });
        const runs = i.front + i.back;
        // the run is shared by the forms, each at least the minimum
        const thousand = (forms * Math.max(m.minImpressions || 0, pressSheets / forms)) / 1000;
        if (runs) lines.push({ label: 'Printing', calc: `${runs} colour runs × ${n(m.runPrice / 100)} per 1,000${m.minImpressions ? `, minimum ${n(m.minImpressions)}` : ''}`, amount: Math.round(runs * m.runPrice * thousand) });
      }
      minutes = m.setupMinutes + (m.speed > 0 ? ((pressSheets * Math.max(1, sides)) / m.speed) * 60 : 0);
    }
  }
  for (const f of i.finishing) {
    const count = f.unit === 'pc' ? i.qty : f.unit === 'sheet' ? pressSheets : f.unit === 'sqin' ? i.width * i.height * i.qty : f.unit === 'thousand' ? i.qty / 1000 : 1;
    const v = Math.round(count * f.rate);
    lines.push({ label: f.name, calc: f.unit === 'job' ? 'Per job' : `${n(count)} × ${n(f.rate / 100)}${v < f.min ? `, minimum ${n(f.min / 100)}` : ''}`, amount: Math.max(v, f.min) });
  }
  for (const e of i.extras) if (e.amount) lines.push({ label: e.label, calc: 'Per job', amount: e.amount });
  const direct = lines.reduce((s, l) => s + l.amount, 0);
  const overhead = Math.round((direct * i.overheadPct) / 100);
  const cost = direct + overhead;
  if (i.marginOn === 'price' && i.marginPct >= 100) problems.push('A margin on price must be below 100%.');
  const price = i.marginOn === 'price' ? Math.round(cost / (1 - Math.min(99, i.marginPct) / 100)) : Math.round(cost * (1 + i.marginPct / 100));
  return { ups, goodSheets, pressSheets, parentSheets, paperKg, plates, areaSqft, minutes: Math.round(minutes), lines, direct, overhead, cost, price, each: i.qty ? Math.round((price * 100) / i.qty) : 0, problems };
}

/** Every machine and press sheet that can do the job, cheapest first. */
export function compareMachines(base: Omit<EstimateInput, 'machine' | 'sheetW' | 'sheetH' | 'cuts' | 'parentW' | 'parentH'>, machines: PressMachine[], parents: { w: number; h: number }[]): { machine: PressMachine; parentW: number; parentH: number; sheetW: number; sheetH: number; cuts: number; result: EstimateResult }[] {
  const out: ReturnType<typeof compareMachines> = [];
  for (const machine of machines) {
    if (machine.type === 'large') continue;
    for (const p of parents) {
      const [long, short] = [Math.max(p.w, p.h), Math.min(p.w, p.h)];
      const cutsList: [number, number, number][] = [[1, short, long], [2, short, long / 2], [3, short, long / 3], [4, short / 2, long / 2], [8, short / 2, long / 4]];
      for (const [cuts, a, b] of cutsList) {
        const result = estimateJob({ ...base, upsOverride: 0, machine, sheetW: Math.min(a, b), sheetH: Math.max(a, b), cuts, parentW: p.w, parentH: p.h });
        if (!result.problems.length) out.push({ machine, parentW: p.w, parentH: p.h, sheetW: Math.min(a, b), sheetH: Math.max(a, b), cuts, result });
      }
    }
  }
  return out.sort((a, b) => a.result.cost - b.result.cost);
}

/** Profit as a percentage of the price, one decimal. */
export const marginOf = (price: number, cost: number) => (price > 0 ? Math.round(((price - cost) / price) * 1000) / 10 : 0);

// ---------------------------------------------------------------- job, order, vendor records

export interface JobSpec {
  width: number;
  height: number;
  sizeUnit: SizeUnit;
  paper: string;
  gsm: number;
  paperBy: SuppliedBy;
  frontColours: number;
  backColours: number;
  spot: string;
  pages: number;
  /** bill books */
  copies: number;
  serialFrom: number;
  serialTo: number;
  setsPerBook: number;
  finishing: string[];
  material: string;
  installation: boolean;
  ups: number;
  notes: string;
}
export const blankSpec = (): JobSpec => ({
  width: 0, height: 0, sizeUnit: 'in', paper: '', gsm: 0, paperBy: 'shop', frontColours: 0, backColours: 0, spot: '', pages: 0, copies: 0, serialFrom: 0, serialTo: 0, setsPerBook: 0, finishing: [], material: '', installation: false, ups: 0, notes: '',
});
/** One line describing a job, safe for customers and vendors (no prices or names). */
export function specText(s: Partial<JobSpec>): string {
  const size = s.width && s.height ? `${s.width} × ${s.height} ${s.sizeUnit ?? 'in'}` : '';
  const colours = s.frontColours || s.backColours ? `${s.frontColours ?? 0}/${s.backColours ?? 0} colour` : '';
  return [
    size, s.paper ? `${s.paper}${s.gsm && !s.paper.includes(String(s.gsm)) ? ` ${s.gsm} GSM` : ''}` : s.gsm ? `${s.gsm} GSM` : '', colours, s.spot ? `Spot: ${s.spot}` : '', s.pages ? `${s.pages} pages` : '',
    s.copies ? `${s.copies} copies a set` : '', s.setsPerBook ? `${s.setsPerBook} sets a book` : '', s.serialFrom || s.serialTo ? `No. ${s.serialFrom} to ${s.serialTo}` : '', s.material ?? '', (s.finishing ?? []).join(', '), s.installation ? 'With installation' : '',
  ].filter(Boolean).join(' · ');
}

export interface PressStep {
  id: string;
  seq: number;
  process: string;
  kind: StepKind;
  doneBy: 'shop' | 'vendor';
  machineId: string | null;
  machineName: string;
  supplierId: string | null;
  supplierName: string;
  workerId: string | null;
  workerName: string;
  plannedDate: string;
  shift: string;
  unit: 'pc' | 'sheet';
  status: 'pending' | 'running' | 'paused' | 'done';
  qtyIn: number;
  good: number;
  waste: number;
  minutes: number;
  startedAt: string;
  finishedAt: string;
  note: string;
}
export interface PressArt {
  id: string;
  version: number;
  name: string;
  /** picture kept on the server (GET /press/files/:id) */
  fileId: string | null;
  link: string;
  note: string;
  final: boolean;
  by: string;
  at: string;
  token: string;
  decision: '' | 'approved' | 'changes';
  decidedBy: string;
  decidedAt: string;
  evidence: string;
}
export type PlateKind = 'plate' | 'die';
export interface PressPlate {
  id: string;
  kind: PlateKind;
  label: string;
  jobId: string | null;
  jobNumber?: string;
  size: string;
  colour: string;
  side: string;
  location: string;
  condition: string;
  madeBy: 'shop' | 'vendor';
  remadeReason: string;
  cost: number;
  lastUsed: string;
}
export interface PressInspection {
  id: string;
  checked: number;
  passed: number;
  rejected: number;
  checklist: Record<string, boolean>;
  defects: string;
  step: string;
  fileId: string | null;
  by: string;
  at: string;
}
export const QC_CHECKS = ['Colour', 'Registration', 'Trimming', 'Folding', 'Page order', 'Binding strength', 'Numbering', 'Count'] as const;

export interface JobEvent {
  id: string;
  kind: string;
  from: string;
  to: string;
  note: string;
  by: string;
  at: string;
}
export interface JobCost {
  paper: number;
  plates: number;
  machine: number;
  vendor: number;
  transport: number;
  reprint: number;
  other: number;
  total: number;
  estimated: number;
  overhead: number;
  revenue: number;
  /** before overhead */
  gross: number;
  grossMargin: number;
  /** after overhead */
  profit: number;
  margin: number;
}
export interface PressJob {
  id: string;
  orderId: string;
  number: string;
  productId: string | null;
  title: string;
  qty: number;
  spec: JobSpec;
  clientId: string;
  clientName: string;
  status: JobStatus;
  /** waiting for a manager to approve the order */
  waiting: boolean;
  heldFrom: string;
  priority: 'normal' | 'urgent';
  dueAt: string;
  basis: PriceBasis;
  rate: number;
  amount: number;
  extras: { label: string; amount: number }[];
  priceOpen: boolean;
  passed: number;
  packed: number;
  packs: number;
  shelf: string;
  delivered: number;
  onChallan: number;
  /** pieces that count as a full delivery */
  target: number;
  shortChoice: '' | 'reprint' | 'short' | 'invoice';
  redo: number;
  paperReady: boolean;
  platesReady: boolean;
  parentId: string | null;
  where: string;
  steps: PressStep[];
  art?: PressArt[];
  plates?: PressPlate[];
  inspections?: PressInspection[];
  events?: JobEvent[];
  materials?: { itemId: string; name: string; unit: string; qty: number; cost: number }[];
  vendorOrders?: VendorJobOrder[];
  cost?: JobCost;
  ver: number;
  createdAt: string;
}

export interface PressOrder {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  businessId: string;
  quoteId: string | null;
  status: 'pending' | 'open' | 'cancelled';
  pendingWhy: string[];
  dueAt: string;
  priority: 'normal' | 'urgent';
  poNo: string;
  acceptance: string;
  charges: { label: string; amount: number }[];
  discount: number;
  taxBp: number;
  notes: string;
  itemsTotal: number;
  tax: number;
  total: number;
  paid: number;
  balance: number;
  invoiced: number;
  priceOpen: boolean;
  released: boolean;
  settled: boolean;
  jobs: PressJob[];
  invoices: { id: string; number: string; total: number; balance: number }[];
  payments: { id: string; number: string; amount: number; method: string; date: string; status: string }[];
  challans: PressChallan[];
  currency: string;
  currencyPrecision: number;
  ver: number;
  createdAt: string;
}

export const VENDOR_UNITS = ['pc', 'thousand', 'sheet', 'plate', 'colour', 'kg', 'sqft', 'sqin', 'book', 'job'] as const;
export type VendorUnit = (typeof VENDOR_UNITS)[number];
export const VENDOR_UNIT_LABELS: Record<VendorUnit, string> = { pc: 'Per piece', thousand: 'Per 1,000', sheet: 'Per sheet', plate: 'Per plate', colour: 'Per colour', kg: 'Per kg', sqft: 'Per square foot', sqin: 'Per square inch', book: 'Per book', job: 'Whole job' };
export const VENDOR_INCLUDES = ['Paper', 'Plates', 'Finishing', 'Transport'] as const;
export const VENDOR_STATUSES = ['draft', 'sent', 'accepted', 'progress', 'part_received', 'received', 'billed', 'settled', 'refused', 'cancelled'] as const;
export type VendorOrderStatus = (typeof VENDOR_STATUSES)[number];
export const VENDOR_STATUS_LABELS: Record<VendorOrderStatus, string> = {
  draft: 'Draft', sent: 'Sent', accepted: 'Accepted', progress: 'In progress', part_received: 'Partly received', received: 'Received', billed: 'Billed', settled: 'Settled', refused: 'Refused', cancelled: 'Cancelled',
};
export interface VendorTerms {
  unit: VendorUnit;
  /** rate4, except 'job' in minor units */
  rate: number;
  /** thousandths of the unit for the whole ordered quantity (sheets, plates, kg…); pieces are taken from the quantity */
  units: number;
  min: number;
}
/** What the vendor is owed for `payable` of the `ordered` pieces, before extras and deductions. */
export function vendorAmount(t: VendorTerms, ordered: number, payable: number): number {
  if (ordered <= 0 || payable <= 0) return 0;
  let v: number;
  if (t.unit === 'pc' || t.unit === 'book') v = rateAmount(t.rate, payable * 1000);
  else if (t.unit === 'thousand') v = rateAmount(t.rate / 1000, payable * 1000);
  else v = Math.round(((t.unit === 'job' ? t.rate : rateAmount(t.rate, t.units)) * payable) / ordered);
  return Math.max(v, t.min);
}
export interface NegotiationRound {
  id: string;
  round: number;
  side: 'us' | 'them';
  amount: number;
  person: string;
  channel: string;
  note: string;
  by: string;
  at: string;
}
export interface VendorJobOrder extends VendorTerms {
  id: string;
  number: string;
  jobId: string;
  jobNumber: string;
  title: string;
  specLine: string;
  stepIds: string[];
  work: string;
  supplierId: string;
  supplierName: string;
  supplierPhone: string;
  qty: number;
  includes: string[];
  paperBy: SuppliedBy;
  returnDue: string;
  allowedWaste: number;
  status: VendorOrderStatus;
  received: number;
  rejected: number;
  accepted: number;
  payable: number;
  payExtra: boolean;
  extras: number;
  deductions: number;
  deductionNote: string;
  agreed: number;
  amount: number;
  advance: number;
  purchaseId: string | null;
  owed: number;
  instructions: string;
  receipts: { qty: number; rejected: number; note: string; at: string; by: string }[];
  rounds: NegotiationRound[];
  late: boolean;
  createdAt: string;
}
export interface PressVendor {
  id: string;
  name: string;
  phone: string;
  contactPerson: string;
  area: string;
  services: string[];
  machines: string;
  turnaround: number;
  clientId: string | null;
  owed: number;
  open: number;
  /** how it has done so far, 0 to 100; null until something was delivered */
  score: number | null;
  late: number;
  done: number;
  rejectPct: number;
}
export interface VendorRate extends VendorTerms {
  id: string;
  supplierId: string;
  supplierName?: string;
  process: string;
  includes: string[];
  validFrom: string;
  note: string;
}

export type ChallanStatus = 'prepared' | 'dispatched' | 'delivered' | 'failed' | 'returned';
export const CHALLAN_STATUS_LABELS: Record<ChallanStatus, string> = { prepared: 'Prepared', dispatched: 'Dispatched', delivered: 'Delivered', failed: 'Failed', returned: 'Returned' };
export const DELIVERY_METHODS = ['pickup', 'rider', 'courier', 'transport', 'installation', 'vendor'] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];
export const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = { pickup: 'Customer pickup', rider: 'Our rider', courier: 'Courier', transport: 'Goods transport', installation: 'Installation at site', vendor: 'Straight from vendor' };
export interface PressChallan {
  id: string;
  number: string;
  kind: 'delivery' | 'outward';
  orderId: string | null;
  orderNumber: string;
  vendorOrderId: string | null;
  party: string;
  phone: string;
  lines: { jobId: string | null; title: string; qty: number; packs: number; back: number }[];
  address: string;
  method: DeliveryMethod;
  vehicle: string;
  tracking: string;
  freight: number;
  status: ChallanStatus;
  receiver: string;
  receiverPhone: string;
  receivedAt: string;
  proofId: string | null;
  cash: number;
  note: string;
  createdAt: string;
}

export interface QuoteOption {
  qty: number;
  amount: number;
  cost: number;
}
export interface QuoteItem {
  productId: string | null;
  title: string;
  variant: string;
  spec: JobSpec;
  basis: PriceBasis;
  options: QuoteOption[];
  chosen: number;
  extras: { label: string; amount: number }[];
  /** how the price was worked out: kept with the quotation, never shown to the customer */
  costLines: CostLine[];
}
export type QuoteStatus = 'draft' | 'sent' | 'accepted' | 'rejected' | 'expired' | 'replaced';
export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', rejected: 'Rejected', expired: 'Expired', replaced: 'Replaced' };
export interface PressQuote {
  id: string;
  number: string;
  revision: number;
  clientId: string;
  clientName: string;
  clientPhone: string;
  businessId: string;
  inquiryId: string | null;
  items: QuoteItem[];
  discount: number;
  taxBp: number;
  total: number;
  status: QuoteStatus;
  date: string;
  validUntil: string;
  terms: string;
  notes: string;
  lostReason: string;
  orderId: string | null;
  /** 'ok', 'approval' or 'below' the cost; numbers only for people who may see costs */
  verdict: PriceVerdict;
  approved: boolean;
  cost?: number;
  profit?: number;
  margin?: number;
  rounds: NegotiationRound[];
  revisions: { id: string; revision: number; total: number; status: QuoteStatus }[];
  currency: string;
  currencyPrecision: number;
  ver: number;
  createdAt: string;
}
export interface InquiryItem {
  title: string;
  productId: string | null;
  qty: number;
  notes: string;
}
export interface PressInquiry {
  id: string;
  clientId: string | null;
  name: string;
  phone: string;
  source: InquirySource;
  items: InquiryItem[];
  salesperson: string;
  followUp: string;
  status: 'open' | 'quoted' | 'won' | 'lost';
  lostReason: string;
  notes: string;
  fileId: string | null;
  createdAt: string;
}

export type PriceVerdict = 'ok' | 'approval' | 'below';
export const VERDICT_LABELS: Record<PriceVerdict, string> = { ok: 'Allowed', approval: 'Needs approval', below: 'Below cost' };
export function priceVerdict(amount: number, cost: number, minPrice: number, minMarginPct: number): PriceVerdict {
  if (cost > 0 && amount < cost) return 'below';
  if (amount < minPrice || (cost > 0 && marginOf(amount, cost) < minMarginPct)) return 'approval';
  return 'ok';
}

export const PRESS_APPROVALS = ['order', 'quote', 'dispatch', 'reprint', 'bill', 'stock', 'cancel'] as const;
export type PressApprovalKind = (typeof PRESS_APPROVALS)[number];
export const PRESS_APPROVAL_LABELS: Record<PressApprovalKind, string> = { order: 'Confirm order', quote: 'Quotation price', dispatch: 'Dispatch before payment', reprint: 'Reprint', bill: 'Vendor bill differs', stock: 'Extra paper', cancel: 'Cancel order' };
export interface PressApproval {
  id: string;
  kind: PressApprovalKind;
  refId: string;
  orderId: string | null;
  title: string;
  reason: string;
  why: string[];
  amount: number;
  status: 'open' | 'approved' | 'refused';
  ownerOnly: boolean;
  askedBy: string;
  mine: boolean;
  decidedBy: string;
  note: string;
  createdAt: string;
}
/** Why an order needs somebody's OK. */
export const PENDING_LABELS: Record<string, string> = {
  below_min: 'Below the minimum order price', below_qty: 'Below the minimum quantity', margin: 'Profit below the limit', below_cost: 'Below cost', advance: 'Advance not received', credit: 'Over the credit limit', overdue: 'Customer has overdue bills', price_open: 'Price to be agreed',
};

// ---------------------------------------------------------------- settings

export interface PressSettings {
  /** short branch codes in job numbers, by business id */
  codes: Record<string, string>;
  ownMachines: boolean;
  machines: PressMachine[];
  finishing: FinishRate[];
  /** parent sheets, inches */
  parents: { w: number; h: number }[];
  overheadPct: number;
  marginPct: number;
  marginOn: 'price' | 'cost';
  /** a manager must approve below this margin on price */
  minMarginPct: number;
  advancePct: Record<PressCustomerType, number>;
  minOrder: number;
  taxBp: number;
  bleed: number;
  quoteDays: number;
  terms: string;
  /** vendor bills may differ from the agreed amount by this much without approval */
  billTolerance: number;
  payBeforeDispatch: boolean;
  docLang: 'en' | 'ur';
}
export const DEFAULT_PRESS: PressSettings = {
  codes: {}, ownMachines: true, machines: [], finishing: [],
  parents: [{ w: 20, h: 30 }, { w: 23, h: 36 }, { w: 25, h: 36 }],
  overheadPct: 10, marginPct: 25, marginOn: 'price', minMarginPct: 15,
  advancePct: { 'walk-in': 50, regular: 0, corporate: 0, agent: 0, reseller: 0 },
  minOrder: 0, taxBp: 0, bleed: 0.125, quoteDays: 15, terms: '', billTolerance: 0, payBeforeDispatch: true, docLang: 'en',
};
/** A usual two-colour-four-colour offset machine, to start from. */
export const newMachine = (id: string, type: MachineType = 'offset'): PressMachine => ({
  id, name: '', type, maxW: type === 'large' ? 120 : 18, maxH: type === 'large' ? 0 : 25, minW: 0, minH: 0, gripper: type === 'offset' ? 0.4 : 0, colours: 4, speed: type === 'offset' ? 4000 : type === 'digital' ? 1800 : 200, setupMinutes: type === 'offset' ? 30 : 5,
  hourly: 0, setupSheets: type === 'offset' ? 100 : 5, wastePct: type === 'large' ? 5 : 3, platePrice: 0, runPrice: 0, minImpressions: type === 'offset' ? 1000 : 0,
});

/** Products a new shop starts with, as drafts: the shop fills in its own prices. */
export const STARTER_PRODUCTS: { name: string; category: string; config: Partial<PressProductConfig> }[] = [
  { name: 'Visiting card', category: 'Business stationery', config: { width: 3.5, height: 2, paper: '300 GSM art card', gsm: 300, frontColours: 4, backColours: 4, includes: 'Printing, paper and cutting', qtyStep: 100_000, days: 3, steps: ['offset', 'laminate', 'cut'], finishing: [{ name: 'Matt lamination', price: 0 }, { name: 'Spot UV', price: 0 }, { name: 'Round corners', price: 0 }] } },
  { name: 'Brochure', category: 'Marketing', config: { width: 8.27, height: 11.69, paper: '128 GSM art paper', gsm: 128, frontColours: 4, backColours: 4, includes: 'Printing, paper and folding', qtyStep: 100_000, days: 4, steps: ['offset', 'cut', 'fold'] } },
  { name: 'Bill book', category: 'Business stationery', config: { unit: 'book', width: 5.8, height: 8.3, paper: 'Carbonless paper', frontColours: 1, includes: 'Printing, paper, numbering and binding', qtyStep: 1000, days: 5, steps: ['offset', 'number', 'perforate', 'stitch', 'cut'] } },
  { name: 'Book', category: 'Books', config: { unit: 'book', width: 5.5, height: 8.5, paper: '70 GSM offset paper', gsm: 70, frontColours: 1, backColours: 1, includes: 'Printing, paper and binding', qtyStep: 1000, days: 10, steps: ['offset', 'fold', 'perfect', 'cut'] } },
  { name: 'Packaging box', category: 'Packaging', config: { width: 6, height: 9, paper: '300 GSM box board', gsm: 300, frontColours: 4, includes: 'Printing, board, die cutting and pasting', qtyStep: 100_000, days: 7, steps: ['offset', 'laminate', 'diecut', 'paste'] } },
  { name: 'Sticker / label', category: 'Labels', config: { width: 3, height: 3, paper: 'Sticker sheet', frontColours: 4, includes: 'Printing, sticker sheet and cutting', qtyStep: 100_000, days: 3, steps: ['digital', 'diecut'] } },
  { name: 'Panaflex banner', category: 'Large format', config: { unit: 'sqft', sized: false, usesPaper: false, frontColours: 4, includes: 'Printing and material', qtyStep: 1000, days: 1, steps: ['large', 'eyelet'] } },
  { name: 'Wedding card', category: 'Cards', config: { width: 7, height: 7, paper: 'Fancy card', frontColours: 4, includes: 'Printing, card and envelope', qtyStep: 50_000, days: 7, steps: ['offset', 'foil', 'cut'] } },
];

// ---------------------------------------------------------------- messages

export const PRESS_MESSAGES = {
  quote: { en: 'Assalam o Alaikum {name}, your quotation {number} from {shop} is ready: {total}. Valid until {date}.', ur: 'السلام علیکم {name}، {shop} کی طرف سے آپ کی کوٹیشن {number} تیار ہے: {total}۔ {date} تک قابلِ قبول ہے۔' },
  confirmed: { en: 'Assalam o Alaikum {name}, your order {number} is confirmed at {shop}. Total {total}, paid {paid}, balance {balance}. Due {date}.', ur: 'السلام علیکم {name}، {shop} پر آپ کا آرڈر {number} کنفرم ہو گیا ہے۔ کل {total}، ادا شدہ {paid}، بقایا {balance}۔ تاریخ {date}۔' },
  proof: { en: 'Assalam o Alaikum {name}, please check the design of {number} and approve it here: {link}', ur: 'السلام علیکم {name}، براہِ کرم {number} کا ڈیزائن دیکھ کر یہاں منظور کریں: {link}' },
  ready: { en: 'Assalam o Alaikum {name}, your order {number} is ready at {shop}. Balance {balance}.', ur: 'السلام علیکم {name}، {shop} پر آپ کا آرڈر {number} تیار ہے۔ بقایا {balance}۔' },
  delivered: { en: 'Assalam o Alaikum {name}, your order {number} has been delivered. Thank you, {shop}.', ur: 'السلام علیکم {name}، آپ کا آرڈر {number} پہنچا دیا گیا ہے۔ شکریہ، {shop}۔' },
  payment: { en: 'Assalam o Alaikum {name}, balance on order {number} is {balance}. {shop}', ur: 'السلام علیکم {name}، آرڈر {number} کا بقایا {balance} ہے۔ {shop}' },
} as const;
export type PressMessage = keyof typeof PRESS_MESSAGES;
export const fillPress = (text: string, v: Record<string, string>) => text.replace(/\{(\w+)\}/g, (_m, k) => v[k] ?? '');

/** The request sent to a vendor: the specification only, never the customer or our price. */
export function vendorRequestText(j: { title: string; qty: number; spec: Partial<JobSpec> }, work: string, needBy: string, shop: string): string {
  return ['Assalam o Alaikum,', `Please send your rate for: ${work}`, `${j.title} · ${j.qty.toLocaleString('en-US')} pcs`, specText(j.spec), needBy ? `Needed by ${needBy}` : '', shop].filter(Boolean).join('\n');
}
export function vendorOrderText(v: VendorJobOrder, shop: string, currency = 'PKR', precision = 2): string {
  return [`Job order ${v.number}`, `${v.title} · ${v.qty.toLocaleString('en-US')} pcs`, v.specLine, `Work: ${v.work}`, `Rate agreed: ${formatMoney(v.agreed, currency, precision)}`, v.includes.length ? `Includes: ${v.includes.join(', ')}` : '', `Paper from: ${SUPPLIED_LABELS[v.paperBy]}`, `Return by ${v.returnDue}`, v.instructions, shop].filter(Boolean).join('\n');
}
