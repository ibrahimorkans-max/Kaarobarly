import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Switch, View, useWindowDimensions } from 'react-native';
import { DocumentViewer } from '@/components/doc-viewer';
import { BarcodeScanner } from '@/components/scanner';
import { Badge, Btn, Card, Chips, Empty, Field, IconBtn, KV, Loader, Notice, Row, Screen, SearchBar, Select, Sheet, Txt, dt, fm, todayStr } from '@/components/ui';
import { API_URL, ApiError, api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { newKey } from '@/lib/invoice-draft';
import { posReceiptHtml, printDoc, type Paper } from '@/lib/pdf';
import { local } from '@/lib/storage';
import type { StampCard } from '@/lib/shared';
import { DISCOUNT_REASONS, PRICE_LIST_LABELS, hhmm, onMenuNow, soldOut, packUnitPrice, unitPriceFor, type PackUnit, type PosLimits, POS_TENDERS, POS_TENDER_LABELS, computeInvoice, moneyToInput, parseMoney, qtyToString, type AppliedPromo, type BusinessProfile, type Client, type HeldBill, type Invoice, type LoyaltyAccount, type Payment, type PosLine, type PosShift, type PosTender, type Service, type TableOrder, type ZReport } from '@/lib/shared';
import { useWorkspace } from '@/lib/workspace';
import { drawerEscPos, receiptEscPos } from '@/lib/escpos';
import { getPrinters, sendBytes, type PrinterSettings } from '@/lib/printer';
import { openCustomerDisplay, publishDisplay } from '@/lib/customer-display';
import { connectScale, disconnectScale, readWeight, scaleConnected, scaleSupported } from '@/lib/scale';

interface CartLine extends PosLine {
  key: string;
  /** priced from the catalogue (list, tiers, sale price): re-priced when the qty or customer changes */
  auto?: boolean;
  /** a line of a table order: its index there, and whether it is left for a later bill (split) */
  orderIdx?: number;
  later?: boolean;
}
interface Preview {
  lineDiscounts: number[];
  billDiscount: number;
  applied: AppliedPromo[];
  memberDiscount: number;
  member: LoyaltyAccount | null;
  pointValue: number;
  minRedeem: number;
}
interface Tender {
  key: string;
  tender: PosTender;
  amount: string;
}

/** How this counter finishes a sale. Kept on the device: each till can differ. */
interface CounterSettings {
  /** print the slip as soon as the sale is paid (Bluetooth printer, Windows printer, or the print dialog) */
  autoPrint: boolean;
  copies: 1 | 2;
  /** open the cash drawer for cash sales (Bluetooth receipt printers) */
  drawer: boolean;
  /** seconds the "change due" screen stays before going back to the products; 0 = no screen */
  changeSecs: 0 | 3 | 5;
  /** send the cart to a customer-facing screen */
  display: boolean;
  /** a USB scale is used at this till */
  scale: boolean;
}
const COUNTER_KEY = 'tijar.posCounter';
const COUNTER_DEFAULTS: CounterSettings = { autoPrint: true, copies: 1, drawer: true, changeSecs: 3, display: false, scale: false };
const ORDER_TYPES = ['Walk-in', 'Takeaway', 'Pickup', 'Drive-thru', 'Delivery'] as const;
type Sale = { invoice: Invoice; payments: Payment[]; change: number };

/** Shop-scale labels: 2 + item code, then 5 digits of weight in grams (EAN-13, prefixes 20–29). */
function scaleLabel(code: string): { itemCode: string; grams: number } | null {
  if (!/^2\d{12}$/.test(code)) return null;
  return { itemCode: code.slice(0, 7), grams: Number(code.slice(7, 12)) };
}

/** The counter: pick or scan items, take payment in any mix, print the receipt. Works offline. */
export function PosTerminal({ orderId }: { orderId?: string } = {}) {
  const th = useTheme();
  const toast = useToast();
  const { user, can } = useAuth();
  const { width } = useWindowDimensions();
  const shiftQ = useApi<{ shift: PosShift | null; report: ZReport | null }>('/pos/shift');
  const items = useApi<Service[]>('/services?limit=100');
  const clients = useApi<Client[]>('/clients?limit=100');
  const businesses = useApi<BusinessProfile[]>('/businesses');
  const held = useApi<HeldBill[]>('/pos/held');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [clientId, setClientId] = useState<string | null>(null);
  const [discount, setDiscount] = useState('');
  const [heldId, setHeldId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'' | 'cart' | 'pay' | 'held' | 'counter'>('');
  const [scan, setScan] = useState(false);
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [cashGiven, setCashGiven] = useState('');
  const [busy, setBusy] = useState('');
  const [float, setFloat] = useState('');
  const [unknown, setUnknown] = useState('');
  const [done, setDone] = useState<{ invoice: Invoice; payments: Payment[]; change: number } | null>(null);
  const requestId = useRef(`pos-${newKey()}`);
  const { on } = useWorkspace();
  const [coupon, setCoupon] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [phone, setPhone] = useState('');
  const [redeem, setRedeem] = useState('');
  const [gifts, setGifts] = useState<{ code: string; amount: number }[]>([]);
  const [giftCode, setGiftCode] = useState('');
  const [serviceBp, setServiceBp] = useState(0);
  const [tip, setTip] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [order, setOrder] = useState<TableOrder | null>(null);
  const [printers, setPrinters] = useState<PrinterSettings>({});
  const [counter, setCounter] = useState<CounterSettings>(COUNTER_DEFAULTS);
  const [paid, setPaid] = useState<{ number: string; total: number; change: number } | null>(null);
  const feedbackQ = useApi<{ qrOnReceipt: boolean }>('/feedback/settings');
  const fbUrl = (id: string) => (feedbackQ.data?.qrOnReceipt ? `${API_URL}/f/${id}` : undefined);
  const limitsQ = useApi<PosLimits & { mine: { discountBp: number; refundMax: number }; hasPin: boolean }>('/pos/limits');
  // variants and packs: which product's choices are open
  const [pick, setPick] = useState<Service | null>(null);
  // a line's note or serial number being typed
  const [noteFor, setNoteFor] = useState<{ key: string; serial: boolean; text: string } | null>(null);
  const [reason, setReason] = useState('');
  const [orderType, setOrderType] = useState('');
  const [delivery, setDelivery] = useState('');
  // a manager's PIN for what the cashier may not do alone; the sale is retried with it
  const [approval, setApproval] = useState<{ why: string; pin: string; retry: (pin: string) => void } | null>(null);
  const [drawerReason, setDrawerReason] = useState<string | null>(null);
  const [last, setLast] = useState<Sale | null>(null);
  // the last sale, for the customer display's thank-you screen
  const [thanks, setThanks] = useState<{ total: number; change: number } | null>(null);
  const [weighing, setWeighing] = useState('');
  useEffect(() => {
    void getPrinters().then(setPrinters);
    void local.get<Partial<CounterSettings>>(COUNTER_KEY).then((c) => c && setCounter({ ...COUNTER_DEFAULTS, ...c }));
  }, []);
  const saveCounter = (patch: Partial<CounterSettings>) =>
    setCounter((c) => {
      const next = { ...c, ...patch };
      void local.set(COUNTER_KEY, next);
      return next;
    });
  // the "paid" screen closes by itself, then the cashier is back on the products
  useEffect(() => {
    if (!paid || !counter.changeSecs) return;
    const t = setTimeout(() => setPaid(null), counter.changeSecs * 1000);
    return () => clearTimeout(t);
  }, [paid, counter.changeSecs]);
  async function btReceipt(d: { invoice: Invoice; payments: Payment[]; change: number }, drawer: boolean) {
    const p = printers.receipt;
    if (!p || !business) return;
    try {
      await sendBytes(p.address, receiptEscPos({ ...d, business, cashier: user?.name }, p.widthMm, drawer));
    } catch (e: any) {
      toast(`Receipt printer: ${e.message}`, 'error');
    }
  }

  /** The slip, printed without asking: Bluetooth receipt printer, else the Windows receipt printer or print dialog. */
  async function printSlip(sale: { invoice: Invoice; payments: Payment[]; change: number }, cashSale: boolean) {
    for (let i = 0; i < counter.copies; i++) {
      if (printers.receipt) await btReceipt(sale, i === 0 && counter.drawer && cashSale);
      else if (business) {
        await printDoc(posReceiptHtml({ invoice: sale.invoice, payments: sale.payments, business, change: sale.change, cashier: user?.name, feedbackUrl: fbUrl(sale.invoice.id) }, 'thermal'), 'thermal').catch((e) => toast(`Printer: ${e.message}`, 'error'));
        // a browser opens one print dialog; a second copy is printed from it
        if (!(globalThis as any).kaarobarlyDesktop) break;
      }
    }
  }

  // paying a table / takeaway / online order: load its lines into the bill
  useEffect(() => {
    if (!orderId) return;
    api<TableOrder>(`/orders/${orderId}`)
      .then((o) => {
        setOrder(o);
        setCart(o.lines.map((l, i) => ({ key: newKey(), serviceId: l.serviceId, name: l.name, qty: l.qty, unit: l.unit, unitPrice: l.unitPrice, discountType: 'percent', discountValue: 0, taxRateBp: l.taxRateBp, orderIdx: i })));
        if (o.kind === 'dine_in') setServiceBp((b) => b);
        setSheet('cart');
      })
      .catch((e) => toast(e.message, 'error'));
  }, [orderId, toast]);

  const shift = shiftQ.data?.shift ?? null;
  const business = businesses.data?.find((b) => b.id === shift?.businessId) ?? businesses.data?.[0];
  const precision = business?.currencyPrecision ?? 2;
  const m = (v: number) => fm(v, business);
  // sold-out dishes and dishes outside their menu hours are not offered
  const nowAt = hhmm();
  const all = (items.data ?? []).filter((s) => s.status === 'active' && !soldOut(s, todayStr()) && onMenuNow(s, nowAt));
  // variants sit under their product on the grid; a barcode still finds the exact variant
  const active = all.filter((s) => !s.parentId);
  const variantsOf = (id: string) => all.filter((s) => s.parentId === id);
  const cats = [...new Set(active.map((s) => s.category).filter(Boolean))].slice(0, 12);
  const needle = q.trim().toLowerCase();
  const shown = active.filter((s) => (cat === '★' ? s.favourite : !cat || s.category === cat) && (!needle || `${s.name} ${s.nameUr} ${s.sku} ${s.barcode} ${variantsOf(s.id).map((v) => `${v.variantLabel} ${v.barcode}`).join(' ')}`.toLowerCase().includes(needle)));
  const cols = width >= 900 ? 4 : width >= 600 ? 3 : 2;

  // totals the same way the server will: item offers, then bill discounts, service charge and tip, then tax
  const lineTotal = (l: PosLine) => Math.round((l.qty * l.unitPrice) / 1000);
  const lineDisc = (l: PosLine) => Math.min(lineTotal(l), l.discountType === 'percent' ? Math.round((lineTotal(l) * l.discountValue) / 10_000) : l.discountValue);
  const paying = cart.filter((l) => !l.later);
  const priced = paying.map((l, i) => {
    const extra = preview?.lineDiscounts[i] ?? 0;
    return extra ? { ...l, discountType: 'fixed' as const, discountValue: Math.min(lineTotal(l), lineDisc(l) + extra) } : l;
  });
  const subtotal = paying.reduce((s, l) => s + lineTotal(l), 0);
  const itemOffers = priced.reduce((s, l, i) => s + lineDisc(l) - lineDisc(paying[i]), 0);
  const afterLines = priced.reduce((s, l) => s + lineTotal(l) - lineDisc(l), 0);
  const billDiscount = Math.min(discount.trim() ? (parseMoney(discount, precision) ?? 0) : 0, afterLines);
  const promoBill = preview?.billDiscount ?? 0;
  const memberOff = preview?.memberDiscount ?? 0;
  const member = preview?.member ?? null;
  const redeemPts = Math.max(0, Math.floor(Number(redeem) || 0));
  const pointsOff = redeemPts * (preview?.pointValue ?? 0);
  const giftOff = gifts.reduce((s, g) => s + g.amount, 0);
  const serviceCharge = Math.round((Math.max(afterLines - billDiscount - promoBill - memberOff, 0) * serviceBp) / 10_000);
  const tipAmt = tip.trim() ? (parseMoney(tip, precision) ?? 0) : 0;
  const allBillOff = Math.min(billDiscount + promoBill + memberOff + pointsOff + giftOff, afterLines + serviceCharge + tipAmt);
  const deliveryAmt = orderType === 'Delivery' && delivery.trim() ? (parseMoney(delivery, precision) ?? 0) : 0;
  const extraLines: PosLine[] = [
    ...(deliveryAmt ? [{ serviceId: null, name: 'Delivery charge', qty: 1000, unit: '', unitPrice: deliveryAmt, discountType: 'fixed' as const, discountValue: 0, taxRateBp: 0 }] : []),
    ...(serviceCharge ? [{ serviceId: null, name: 'Service charge', qty: 1000, unit: '', unitPrice: serviceCharge, discountType: 'fixed' as const, discountValue: 0, taxRateBp: 0 }] : []),
    ...(tipAmt ? [{ serviceId: null, name: 'Tip', qty: 1000, unit: '', unitPrice: tipAmt, discountType: 'fixed' as const, discountValue: 0, taxRateBp: 0 }] : []),
  ];
  const totals = computeInvoice({ lines: [...priced, ...extraLines], overallDiscountType: 'fixed', overallDiscountValue: allBillOff, charges: [], taxInclusive: !!business?.taxInclusive, rounding: business?.rounding ?? 'none', precision });
  const total = totals.total;

  // the customer display follows the cart, then thanks the customer for a while after paying
  useEffect(() => {
    if (cart.length) setThanks(null);
  }, [cart.length]);
  useEffect(() => {
    if (!thanks) return;
    const t = setTimeout(() => setThanks(null), 20_000);
    return () => clearTimeout(t);
  }, [thanks]);
  const displayKey = JSON.stringify([counter.display, paying.map((l) => [l.name, l.qty, lineTotal(l) - lineDisc(l)]), total, thanks, business?.id]);
  useEffect(() => {
    if (!counter.display) return;
    const state = paying.length ? 'cart' : thanks ? 'paid' : 'idle';
    publishDisplay({
      shop: business?.tradingName || business?.legalName || '',
      state,
      lines: state === 'cart' ? priced.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, total: lineTotal(l) - lineDisc(l) })) : [],
      discount: state === 'cart' ? Math.max(0, priced.reduce((s, l) => s + lineDisc(l), 0) + allBillOff) : 0,
      total: state === 'paid' ? thanks!.total : state === 'cart' ? total : 0,
      paid: state === 'paid' ? thanks!.total : 0,
      change: state === 'paid' ? thanks!.change : 0,
      currency: business?.currency ?? 'PKR',
      precision,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayKey]);

  // live promotions, member discount and points value from the server rules (works offline too)
  const previewKey = JSON.stringify([paying.map((l) => [l.serviceId, l.qty, l.unitPrice]), clientId, coupon]);
  useEffect(() => {
    if (!paying.length || !shift) return setPreview(null);
    const t = setTimeout(() => {
      api<Preview>('/pos/preview', { body: { lines: paying.map(({ key: _k, orderIdx: _o, later: _l, ...l }) => l), clientId, coupon } })
        .then(setPreview)
        .catch((e) => {
          if (coupon) {
            toast(e.message, 'error');
            setCoupon('');
          }
        });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, !!shift]);
  const count = cart.reduce((s, l) => s + l.qty, 0);
  const tendered = tenders.reduce((s, x) => s + (parseMoney(x.amount || '0', precision) ?? 0), 0);
  const remaining = total - tendered;
  const cashTender = tenders.find((x) => x.tender === 'cash');
  const cashAmount = cashTender ? (parseMoney(cashTender.amount || '0', precision) ?? 0) : 0;
  const given = cashGiven.trim() ? (parseMoney(cashGiven, precision) ?? 0) : 0;
  const change = given > cashAmount ? given - cashAmount : 0;

  const client = (clients.data ?? []).find((c) => c.id === clientId);
  // the customer's stamp card, when stamp cards are on
  const stampsQ = useApi<StampCard>(clientId ? `/clients/${clientId}/stamps` : null);
  const stampsOn = useApi<{ enabled: boolean }>('/stamps/settings').data?.enabled;
  async function redeemStamp() {
    if (!clientId) return;
    try {
      const c = await api<StampCard>(`/clients/${clientId}/stamps/redeem`, { method: 'POST' });
      stampsQ.setData(c);
      toast(`Reward given: ${c.reward}`);
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const list = client?.priceList || '';
  /** the catalogue price for this customer's list, quantity and today */
  const priceOf = useCallback((serviceId: string | null, qty: number, fallback: number) => {
    const s = serviceId ? all.find((x) => x.id === serviceId) : null;
    return s ? unitPriceFor(s, { list, qty, branch: shift?.businessId }) : fallback;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items.data, list]);
  // a customer on the wholesale or member list: re-price what is already in the bill
  useEffect(() => {
    setCart((c) => c.map((l) => (l.auto ? { ...l, unitPrice: priceOf(l.serviceId, l.qty, l.unitPrice) } : l)));
  }, [priceOf]);

  const add = useCallback((s: Service, qty = 1000, pack?: PackUnit, skipChoice = false) => {
    // a product with variants or packs asks which one first
    if (!skipChoice && !pack && (variantsOf(s.id).length || s.packs.length)) return setPick(s);
    const units = pack ? pack.qty : qty;
    if (s.onHand !== undefined && s.onHand - units < 0) toast(`${s.name}: only ${qtyToString(Math.max(s.onHand, 0))} in stock`, 'error');
    const name = [s.name, s.variantLabel, pack?.unit].filter(Boolean).join(' · ');
    const key = newKey();
    // serial-tracked items are one per line, each with its own number
    if (s.trackSerial) {
      setCart((c) => [...c, { key, serviceId: s.id, name, qty: units, unit: s.unit, unitPrice: pack ? packUnitPrice(pack, s.defaultPrice) : unitPriceFor(s, { list, qty: units, branch: shift?.businessId }), discountType: 'percent', discountValue: s.defaultDiscountBp, taxRateBp: s.taxRateBp, description: '', auto: !pack }]);
      return setNoteFor({ key, serial: true, text: '' });
    }
    setCart((c) => {
      const i = c.findIndex((l) => l.serviceId === s.id && l.name === name && !l.description);
      if (i >= 0) return c.map((l, k) => (k === i ? { ...l, qty: l.qty + units, unitPrice: l.auto ? priceOf(s.id, l.qty + units, l.unitPrice) : l.unitPrice } : l));
      return [...c, { key, serviceId: s.id, name, qty: units, unit: s.unit, unitPrice: pack ? packUnitPrice(pack, s.defaultPrice) : unitPriceFor(s, { list, qty: units, branch: shift?.businessId }), discountType: 'percent', discountValue: s.defaultDiscountBp, taxRateBp: s.taxRateBp, auto: !pack }];
    });
    if (s.upsell.length) {
      const extra = s.upsell.map((id) => all.find((x) => x.id === id)?.name).filter(Boolean);
      if (extra.length) toast(`Customers also buy: ${extra.join(', ')}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast, items.data, list, priceOf]);

  const onCode = (code: string) => {
    const exact = all.find((s) => s.barcode === code || s.sku === code);
    if (exact) {
      const parent = exact.parentId ? all.find((p) => p.id === exact.parentId) : null;
      return add(parent ? { ...exact, name: parent.name } : exact, 1000, undefined, true);
    }
    const scale = scaleLabel(code);
    const weighed = scale && all.find((s) => s.barcode === scale.itemCode || s.sku === scale.itemCode);
    if (weighed && scale) return add(weighed, scale.grams);
    toast(`No item has barcode ${code}`, 'error');
    setUnknown(code);
  };

  /** Put the scale's reading on a cart line. */
  async function weigh(key: string) {
    setWeighing(key);
    try {
      const g = await readWeight();
      if (g <= 0) throw new Error('The scale shows nothing. Put the item on it.');
      setQty(key, g);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setWeighing('');
    }
  }
  async function toggleScale(on: boolean) {
    try {
      if (on) await connectScale();
      else await disconnectScale();
      saveCounter({ scale: on });
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const setQty = (key: string, qty: number) => setCart((c) => (qty <= 0 ? c.filter((l) => l.key !== key) : c.map((l) => (l.key === key ? { ...l, qty, unitPrice: l.auto ? priceOf(l.serviceId, qty, l.unitPrice) : l.unitPrice } : l))));
  const reset = () => {
    setCart([]);
    setClientId(null);
    setDiscount('');
    setHeldId(null);
    setTenders([]);
    setCashGiven('');
    setCoupon('');
    setCouponInput('');
    setRedeem('');
    setGifts([]);
    setTip('');
    setServiceBp(0);
    setPreview(null);
    setOrder(null);
    setReason('');
    setOrderType('');
    setDelivery('');
    requestId.current = `pos-${newKey()}`;
    if (orderId) router.setParams({ orderId: '' });
  };

  async function findMember() {
    try {
      const a = await api<LoyaltyAccount>(`/loyalty/find?phone=${encodeURIComponent(phone)}`);
      setClientId(a.clientId);
      toast(`${a.name}: ${a.points} points${a.tier ? ` · ${a.tier.name}` : ''}`);
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  async function addGift() {
    try {
      const g = await api<{ code: string; balance: number; status: string }>(`/gift-cards/${encodeURIComponent(giftCode.trim().toUpperCase())}`);
      if (g.status !== 'active' || g.balance <= 0) return toast(`Gift card ${g.code} is ${g.status}`, 'error');
      const due = Math.max(total, 0);
      setGifts((x) => [...x.filter((y) => y.code !== g.code), { code: g.code, amount: Math.min(g.balance, due) }]);
      setGiftCode('');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }

  async function openShift() {
    if (!business) return;
    const amount = float.trim() ? parseMoney(float, precision) : 0;
    if (amount === null || amount < 0) return toast('Enter the cash in the drawer', 'error');
    setBusy('open');
    try {
      await api('/pos/shifts', { body: { businessId: business.id, openingFloat: amount } });
      setFloat('');
      shiftQ.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  useEffect(() => {
    if (sheet === 'pay' && tenders.length === 1 && tenders[0].tender === 'cash') setTenders([{ ...tenders[0], amount: moneyToInput(Math.max(total, 0), precision) }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  function startPay() {
    if (!paying.length) return toast('Add items first', 'error');
    setTenders([{ key: newKey(), tender: 'cash', amount: moneyToInput(total, precision) }]);
    setCashGiven('');
    setSheet('pay');
  }

  async function complete(direct?: { tender: PosTender; amount: number }[], approvalPin?: string) {
    if (!shift) return;
    if (billDiscount > 0 && limitsQ.data?.requireReason && !reason) {
      setSheet('cart');
      return toast('Choose a reason for the discount', 'error');
    }
    if (!direct && remaining !== 0) return toast(remaining > 0 ? `${m(remaining)} still to pay` : `Payments are ${m(-remaining)} more than the bill`, 'error');
    if (!direct && given && given < cashAmount) return toast('Cash given is less than the cash part', 'error');
    setBusy('pay');
    try {
      const r = await api<{ invoice: Invoice; change: number; pointsEarned?: number }>('/pos/sales', {
        body: {
          shiftId: shift.id,
          clientId,
          heldId,
          lines: paying.map(({ key: _k, orderIdx: _o, later: _l, auto: _a, ...l }) => l),
          billDiscountType: 'fixed',
          billDiscountValue: billDiscount,
          coupon,
          redeemPoints: redeemPts,
          giftCards: gifts,
          serviceChargeBp: serviceBp,
          tip: tipAmt,
          discountReason: billDiscount > 0 ? reason : '',
          orderType: orderType && orderType !== 'Walk-in' ? orderType : '',
          extraCharge: deliveryAmt ? { name: 'Delivery charge', amount: deliveryAmt } : null,
          approvalPin,
          tableOrderId: order?.id ?? null,
          settleLines: order ? paying.map((l) => l.orderIdx).filter((x): x is number => x !== undefined) : undefined,
          tenders: direct ?? tenders.map((x) => ({ tender: x.tender, amount: parseMoney(x.amount || '0', precision) ?? 0 })).filter((x) => x.amount > 0),
          cashGiven: direct ? undefined : given || undefined,
          clientRequestId: requestId.current,
        },
      });
      const detail = await api<{ payments: Payment[] }>(`/invoices/${r.invoice.id}`).catch(() => ({ payments: [] as Payment[] }));
      const sale = { invoice: r.invoice, payments: detail.payments, change: r.change };
      setLast(sale);
      setThanks({ total: r.invoice.total, change: r.change });
      setApproval(null);
      const cashSale = (direct ?? tenders).some((x) => x.tender === 'cash');
      if (counter.autoPrint) {
        void printSlip(sale, cashSale);
        if (counter.changeSecs) setPaid({ number: r.invoice.number ?? '', total: r.invoice.total, change: r.change });
        else toast(`Sale ${r.invoice.number ?? ''} done${r.change ? ` · change ${m(r.change)}` : ''}`);
      } else setDone(sale);
      if (r.pointsEarned) toast(`${r.pointsEarned} loyalty points earned`);
      setSheet('');
      reset();
      shiftQ.reload();
      items.reload();
      held.reload();
    } catch (e: any) {
      // a manager types their PIN on this device, and the same sale goes through
      if (e instanceof ApiError && e.needsApproval) setApproval({ why: e.message, pin: '', retry: (pin) => complete(direct, pin) });
      else toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  /** Print the last sale again, marked DUPLICATE; every reprint is logged. */
  async function reprint() {
    if (!last || !shift) return;
    await api(`/pos/shifts/${shift.id}/events`, { body: { kind: 'reprint', ref: last.invoice.number ?? '' } }).catch(() => {});
    if (printers.receipt && business) await sendBytes(printers.receipt.address, receiptEscPos({ ...last, business, cashier: user?.name, duplicate: true }, printers.receipt.widthMm, false)).catch((e) => toast(e.message, 'error'));
    else if (business) await printDoc(posReceiptHtml({ ...last, business, cashier: user?.name, duplicate: true }, 'thermal'), 'thermal').catch((e) => toast(e.message, 'error'));
  }
  /** Open the drawer without a sale (change for a big note…); the reason goes in the shift log. */
  async function noSale() {
    if (!shift || !drawerReason?.trim()) return;
    try {
      await api(`/pos/shifts/${shift.id}/events`, { body: { kind: 'no_sale', reason: drawerReason.trim() } });
      if (printers.receipt) {
        await sendBytes(printers.receipt.address, drawerEscPos(printers.receipt.widthMm));
      }
      toast('Drawer opened · logged');
      setDrawerReason(null);
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }

  // keyboard at a desktop till: F2 search, F4 cash, F8 park, F9 charge, Esc closes
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (e.key === 'F4' && cart.length && total > 0) complete([{ tender: 'cash', amount: total }]);
    else if (e.key === 'F9' && cart.length) startPay();
    else if (e.key === 'F8' && cart.length) void hold();
    else if (e.key === 'F2') (document.querySelector('input[placeholder^="Search name"]') as HTMLInputElement | null)?.focus();
    else if (e.key === 'Escape') setSheet('');
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const h = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  async function hold() {
    if (!cart.length) return;
    try {
      await api('/pos/held', { body: { clientId, billDiscount, lines: cart.map(({ key: _k, auto: _a, ...l }) => l) } });
      toast('Bill parked');
      reset();
      setSheet('');
      held.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  function recall(h: HeldBill) {
    setCart(h.lines.map((l) => ({ ...l, key: newKey() })));
    setClientId(h.clientId);
    setDiscount(h.billDiscount ? moneyToInput(h.billDiscount, precision) : '');
    setHeldId(h.id);
    setSheet('cart');
  }

  const buildReceipt = useCallback((paper: Paper) => (done && business ? posReceiptHtml({ invoice: done.invoice, payments: done.payments, business, change: done.change, cashier: user?.name, feedbackUrl: fbUrl(done.invoice.id) }, paper) : ''), [done, business, user, feedbackQ.data]);

  if (!can('pos.sell'))
    return (
      <Screen>
        <Empty icon="lock-closed-outline" title="No access to the counter" hint="Ask the owner to give you the cashier permission." />
      </Screen>
    );

  if (shiftQ.loading && !shiftQ.data)
    return (
      <Screen>
        <Loader loading error="" onRetry={shiftQ.reload}>
          <View />
        </Loader>
      </Screen>
    );

  if (!shift)
    return (
      <Screen>
        <Card style={{ gap: 12, paddingVertical: 24 }}>
          <View style={{ alignItems: 'center', gap: 8 }}>
            <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: th.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="calculator" size={30} color={th.primary} />
            </View>
            <Txt v="h">Open your shift</Txt>
            <Txt v="sub" style={{ textAlign: 'center' }}>Count the cash in the drawer to start selling. At the end of the day you count it again.</Txt>
          </View>
          <Field label="Cash in the drawer now" money value={float} onChangeText={setFloat} placeholder="0" />
          <Btn icon="lock-open-outline" title="Open shift" onPress={openShift} loading={busy === 'open'} />
        </Card>
        {can('pos.manage') && <Btn kind="ghost" title="Past shifts" onPress={() => router.push('/pos/shifts')} />}
      </Screen>
    );

  return (
    <Screen
      onRefresh={() => {
        items.reload();
        shiftQ.reload();
      }}
      footer={
        <Row gap={10}>
          <Pressable accessibilityRole="button" accessibilityLabel="Open cart" onPress={() => setSheet('cart')} style={{ flex: 1 }}>
            <Txt v="small">{cart.length ? `${cart.length} item${cart.length === 1 ? '' : 's'} · qty ${qtyToString(count)}` : 'Cart is empty'}</Txt>
            <Txt style={{ fontWeight: '800', fontSize: 22 }}>{m(total)}</Txt>
          </Pressable>
          <Btn kind="secondary" icon="cash-outline" title="Cash" onPress={() => complete([{ tender: 'cash', amount: total }])} loading={busy === 'pay'} disabled={!cart.length || total <= 0} style={{ flex: 0.8 }} />
          <Btn icon="card-outline" title="Charge" onPress={startPay} disabled={!cart.length} style={{ flex: 1 }} />
        </Row>
      }>
      <Row style={{ justifyContent: 'space-between' }}>
        <Pressable accessibilityRole="button" onPress={() => router.push('/pos/shift')} style={{ flex: 1 }}>
          <Row gap={8}>
            <Badge status="paid" label="Shift open" />
            <Txt v="small">
              {shiftQ.data?.report?.sales ?? 0} sales · {m(shiftQ.data?.report?.salesTotal ?? 0)}
            </Txt>
          </Row>
        </Pressable>
        <Row gap={8}>
          {(held.data?.length ?? 0) > 0 && <IconBtn icon="pause-circle-outline" label={`Parked bills (${held.data!.length})`} onPress={() => setSheet('held')} />}
          {!!last && <IconBtn icon="copy-outline" label={`Reprint ${last.invoice.number ?? 'last sale'} (duplicate)`} onPress={reprint} />}
          <IconBtn icon="file-tray-outline" label="Open drawer (no sale)" onPress={() => setDrawerReason('')} />
          <IconBtn icon="return-down-back-outline" label="Returns" onPress={() => router.push('/pos/returns')} />
          <IconBtn icon="settings-outline" label="Counter settings" onPress={() => setSheet('counter')} />
        </Row>
      </Row>
      <Row>
        <View style={{ flex: 1 }}>
          <SearchBar value={q} onChange={setQ} placeholder="Search name, code or barcode" />
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Scan barcodes" onPress={() => setScan(true)} style={{ width: 48, height: 48, borderRadius: 14, backgroundColor: th.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="barcode-outline" size={24} color="#fff" />
        </Pressable>
      </Row>
      {!!unknown && (
        <Notice kind="warn">
          Barcode {unknown} is not in your catalogue.{' '}
          {can('invoices.create') && (
            <Txt color={th.primary} style={{ fontWeight: '800' }} onPress={() => { setUnknown(''); router.push({ pathname: '/services', params: { barcode: unknown } }); }}>
              Add it now
            </Txt>
          )}
        </Notice>
      )}
      {(cats.length > 1 || active.some((s) => s.favourite)) && <Chips value={cat} onChange={setCat} options={[{ value: '', label: 'All' }, ...(active.some((s) => s.favourite) ? [{ value: '★', label: '★ Favourites' }] : []), ...cats.map((c) => ({ value: c, label: c }))]} />}
      <Loader loading={items.loading && !items.data} error={items.data ? '' : items.error} onRetry={items.reload}>
        {shown.length === 0 ? (
          <Empty icon="pricetags-outline" title={active.length ? 'Nothing matches' : 'No products yet'} hint={active.length ? undefined : 'Add products with prices (and barcodes) in your catalogue.'} action={!active.length ? <Btn small title="Open catalogue" onPress={() => router.push('/services')} /> : undefined} />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {shown.map((s) => {
              const kids = variantsOf(s.id);
              const inCart = cart.filter((l) => l.serviceId === s.id || kids.some((k) => k.id === l.serviceId)).reduce((a, l) => a + l.qty, 0);
              const out = s.onHand !== undefined && s.onHand <= 0;
              return (
                <Pressable
                  key={s.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${s.name}`}
                  onPress={() => add(s)}
                  style={({ pressed }) => ({ width: `${100 / cols - 2.5}%` as any, flexGrow: 1, backgroundColor: th.card, borderRadius: 18, padding: 12, gap: 6, opacity: pressed ? 0.75 : 1, borderWidth: inCart ? 2 : 0, borderColor: th.primary, boxShadow: '0 4px 14px rgba(41,52,110,0.06)' }) as any}>
                  <View style={{ height: 64, borderRadius: 14, backgroundColor: th.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Txt style={{ fontSize: 26, fontWeight: '800', color: th.primary }}>{s.name.slice(0, 1).toUpperCase()}</Txt>
                  </View>
                  <Txt numberOfLines={2} style={{ fontWeight: '700', minHeight: 40 }}>
                    {s.favourite ? '★ ' : ''}
                    {s.name}
                    {s.nameUr ? `\n${s.nameUr}` : ''}
                  </Txt>
                  {(kids.length > 0 || s.packs.length > 0) && <Txt v="small">{[kids.length ? `${kids.length} ${kids.length === 1 ? "variant" : "variants"}` : '', ...s.packs.map((p) => p.unit)].filter(Boolean).join(' · ')}</Txt>}
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt style={{ fontWeight: '800', color: th.primary }}>{m(unitPriceFor(s, { list, branch: shift?.businessId }))}</Txt>
                    {inCart > 0 ? <Badge status="unpaid" label={`×${qtyToString(inCart)}`} /> : s.onHand !== undefined ? <Txt v="small" color={out ? th.danger : undefined}>{out ? 'Out' : qtyToString(s.onHand)}</Txt> : null}
                  </Row>
                </Pressable>
              );
            })}
          </View>
        )}
      </Loader>

      <BarcodeScanner visible={scan} continuous onClose={() => setScan(false)} onCode={onCode} title="Scan items" status={cart.length ? `${cart.length} items · ${m(total)}` : 'Point at a barcode'} />

      <Sheet visible={sheet === 'cart'} title={order ? `${order.kind === 'dine_in' ? `Table ${order.table}` : order.customer || order.number} · ${order.number}` : 'Current bill'} onClose={() => setSheet('')}>
        {cart.length === 0 && <Txt v="sub">No items yet.</Txt>}
        {order && cart.length > 1 && <Txt v="small">Split the bill: tap a line's clock to leave it for a later payment.</Txt>}
        {cart.map((l) => (
          <Row key={l.key} style={{ alignItems: 'center', opacity: l.later ? 0.45 : 1 }}>
            {l.orderIdx !== undefined && <IconBtn icon={l.later ? 'time' : 'time-outline'} label={l.later ? `Pay ${l.name} now` : `Pay ${l.name} later`} onPress={() => setCart((c) => c.map((x) => (x.key === l.key ? { ...x, later: !x.later } : x)))} />}
            <Pressable accessibilityRole="button" accessibilityLabel={`Note for ${l.name}`} style={{ flex: 1 }} onPress={() => setNoteFor({ key: l.key, serial: !!all.find((s) => s.id === l.serviceId)?.trackSerial, text: l.description ?? '' })}>
              <Txt style={{ fontWeight: '700' }}>{l.name}</Txt>
              <Txt v="small">
                {m(l.unitPrice)} {l.unit ? `/ ${l.unit}` : ''}
              </Txt>
              <Txt v="small" color={l.description ? th.text : th.primary}>
                {l.description ? `📝 ${l.description}` : '+ note'}
              </Txt>
            </Pressable>
            <IconBtn icon="remove" label={`Less ${l.name}`} onPress={() => setQty(l.key, l.qty - 1000)} />
            <Txt style={{ minWidth: 34, textAlign: 'center', fontWeight: '800' }}>{qtyToString(l.qty)}</Txt>
            <IconBtn icon="add" label={`More ${l.name}`} onPress={() => setQty(l.key, l.qty + 1000)} />
            {counter.scale && scaleSupported() && <IconBtn icon={weighing === l.key ? 'hourglass-outline' : 'scale-outline'} label={`Weigh ${l.name}`} onPress={() => weigh(l.key)} />}
            <Txt style={{ minWidth: 76, textAlign: 'right', fontWeight: '700' }}>{m(lineTotal(l))}</Txt>
          </Row>
        ))}
        <Select<Client> label="Customer (optional)" value={client?.name ?? ''} placeholder="Walk-in customer" items={(clients.data ?? []).filter((c) => c.category !== 'Walk-in')} getKey={(c) => c.id} getLabel={(c) => c.name} getSub={(c) => c.phone} onSelect={(c) => setClientId(c.id)} />
        {!!clientId && <Btn small kind="ghost" title="Back to walk-in" onPress={() => setClientId(null)} />}
        {!!client && (
          <Txt v="small">
            {client.priceList && client.priceList !== 'retail' ? `${PRICE_LIST_LABELS[client.priceList]} prices · ` : ''}
            {client.outstanding ? `Owes ${m(client.outstanding)}` : 'Nothing owed'}
            {client.creditLimit ? ` · limit ${m(client.creditLimit)}` : ''}
          </Txt>
        )}
        {!!client && stampsOn && stampsQ.data && (
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt v="small">
              {'●'.repeat(Math.min(stampsQ.data.stamps % stampsQ.data.need, 20))}
              {'○'.repeat(Math.max(stampsQ.data.need - (stampsQ.data.stamps % stampsQ.data.need), 0))} {stampsQ.data.stamps % stampsQ.data.need}/{stampsQ.data.need} stamps
            </Txt>
            {stampsQ.data.ready > 0 && <Btn small kind="secondary" icon="gift-outline" title={`Give ${stampsQ.data.reward}`} onPress={redeemStamp} />}
          </Row>
        )}
        {!order && (
          <>
            <Txt v="label">Order type</Txt>
            <Chips value={orderType || 'Walk-in'} onChange={setOrderType} options={ORDER_TYPES.map((t) => ({ value: t, label: t }))} />
            {orderType === 'Delivery' && <Field label="Delivery charge" money value={delivery} onChangeText={setDelivery} placeholder="0" />}
          </>
        )}
        {on('loyalty') && (
          <>
            <Row style={{ alignItems: 'flex-end' }}>
              <Field style={{ flex: 1 }} label="Member phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="03xx xxxxxxx" />
              <Btn small kind="secondary" title="Find" onPress={findMember} disabled={phone.replace(/\D/g, '').length < 7} />
            </Row>
            {member && (
              <Card style={{ gap: 6, backgroundColor: th.primarySoft }}>
                <Txt style={{ fontWeight: '700' }}>
                  {member.name} · {member.points} points{member.tier ? ` · ${member.tier.name}` : ''}
                </Txt>
                {member.points >= (preview?.minRedeem ?? 0) && member.points > 0 && (
                  <Field label={`Spend points (1 point = ${m(preview?.pointValue ?? 0)})`} keyboardType="number-pad" value={redeem} onChangeText={setRedeem} placeholder="0" />
                )}
              </Card>
            )}
            <Row style={{ alignItems: 'flex-end' }}>
              <Field style={{ flex: 1 }} label="Coupon code" value={couponInput} onChangeText={setCouponInput} autoCapitalize="characters" />
              <Btn small kind="secondary" title={coupon ? 'Remove' : 'Apply'} onPress={() => (coupon ? (setCoupon(''), setCouponInput('')) : setCoupon(couponInput.trim()))} disabled={!coupon && !couponInput.trim()} />
            </Row>
          </>
        )}
        {(on('restaurant') || order) && (
          <>
            <Txt v="label">Service charge</Txt>
            <Chips value={String(serviceBp)} onChange={(v) => setServiceBp(Number(v))} options={[0, 500, 1000, 1500].map((b) => ({ value: String(b), label: b ? `${b / 100}%` : 'None' }))} />
            <Field label="Tip (optional)" money value={tip} onChangeText={setTip} placeholder="0" />
          </>
        )}
        <Field label="Bill discount (amount)" money value={discount} onChangeText={setDiscount} placeholder="0" hint={limitsQ.data && limitsQ.data.mine.discountBp < 10_000 ? `Up to ${limitsQ.data.mine.discountBp / 100}% without a manager` : undefined} />
        {billDiscount > 0 && (
          <>
            <Txt v="label">Reason{limitsQ.data?.requireReason ? '' : ' (optional)'}</Txt>
            <Chips value={reason} onChange={setReason} options={DISCOUNT_REASONS.map((r) => ({ value: r, label: r }))} />
          </>
        )}
        <KV k="Sub total" v={m(subtotal)} />
        {(preview?.applied ?? []).map((p) => (
          <KV key={p.promotionId} k={p.name} v={`− ${m(p.amount)}`} color={th.success} />
        ))}
        {itemOffers > 0 && !(preview?.applied ?? []).length && <KV k="Offers" v={`− ${m(itemOffers)}`} />}
        {memberOff > 0 && <KV k={`${member?.tier?.name ?? 'Member'} discount`} v={`− ${m(memberOff)}`} color={th.success} />}
        {pointsOff > 0 && <KV k={`${redeemPts} points`} v={`− ${m(pointsOff)}`} />}
        {gifts.map((g) => (
          <Row key={g.code} style={{ alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <KV k={`Gift card ${g.code}`} v={`− ${m(g.amount)}`} />
            </View>
            <IconBtn icon="close" label={`Remove gift card ${g.code}`} onPress={() => setGifts((x) => x.filter((y) => y.code !== g.code))} />
          </Row>
        ))}
        {billDiscount > 0 && <KV k="Discount" v={`− ${m(billDiscount)}`} />}
        {serviceCharge > 0 && <KV k={`Service charge ${serviceBp / 100}%`} v={m(serviceCharge)} />}
        {deliveryAmt > 0 && <KV k="Delivery charge" v={m(deliveryAmt)} />}
        {tipAmt > 0 && <KV k="Tip" v={m(tipAmt)} />}
        {totals.taxAmount > 0 && <KV k="Tax" v={m(totals.taxAmount)} />}
        <KV k="Total" v={m(total)} bold />
        <Row gap={10}>
          <Btn style={{ flex: 1 }} kind="secondary" icon="pause-outline" title="Park" onPress={hold} disabled={!cart.length} />
          <Btn style={{ flex: 1 }} kind="ghost" title="Clear" onPress={reset} disabled={!cart.length} />
        </Row>
        <Btn icon="card-outline" title={`Charge ${m(total)}`} onPress={startPay} disabled={!cart.length} />
      </Sheet>

      <Sheet visible={sheet === 'pay'} title={`Charge ${m(total)}`} onClose={() => setSheet('')}>
        {tenders.map((x, i) => (
          <Row key={x.key} style={{ alignItems: 'flex-end' }}>
            <Field style={{ flex: 1 }} label={POS_TENDER_LABELS[x.tender]} money value={x.amount} onChangeText={(v) => setTenders((ts) => ts.map((y, k) => (k === i ? { ...y, amount: v } : y)))} />
            {tenders.length > 1 && <IconBtn icon="close" label={`Remove ${POS_TENDER_LABELS[x.tender]}`} onPress={() => setTenders((ts) => ts.filter((_, k) => k !== i))} />}
          </Row>
        ))}
        {remaining !== 0 && <Txt color={remaining > 0 ? th.warn : th.danger} style={{ fontWeight: '700' }}>{remaining > 0 ? `${m(remaining)} still to pay` : `${m(-remaining)} too much`}</Txt>}
        <Txt v="label">Add a payment</Txt>
        <Row gap={6} style={{ flexWrap: 'wrap' }}>
          {POS_TENDERS.filter((t) => !tenders.some((x) => x.tender === t) && (t !== 'credit' || !!clientId)).map((t) => (
            <Btn key={t} small kind="secondary" title={POS_TENDER_LABELS[t]} onPress={() => setTenders((ts) => [...ts, { key: newKey(), tender: t, amount: moneyToInput(Math.max(remaining, 0), precision) }])} />
          ))}
        </Row>
        {!clientId && <Txt v="small">For udhaar, choose the customer in the bill first.</Txt>}
        {total > 0 && (
          <>
            <Txt v="label">Split equally</Txt>
            <Row gap={6}>
              {[2, 3, 4].map((n) => (
                <Btn
                  key={n}
                  small
                  kind="secondary"
                  title={`${n} ways`}
                  onPress={() => {
                    const share = Math.floor(total / n);
                    setTenders(Array.from({ length: n }, (_, i) => ({ key: newKey(), tender: i === 0 ? 'cash' : 'card', amount: moneyToInput(i === n - 1 ? total - share * (n - 1) : share, precision) })));
                  }}
                />
              ))}
            </Row>
          </>
        )}
        {on('loyalty') && (
          <Row style={{ alignItems: 'flex-end' }}>
            <Field style={{ flex: 1 }} label="Gift card code" value={giftCode} onChangeText={setGiftCode} autoCapitalize="characters" />
            <Btn small kind="secondary" title="Use" onPress={addGift} disabled={!giftCode.trim()} />
          </Row>
        )}
        {cashTender && (
          <>
            <Field label="Cash given by the customer" money value={cashGiven} onChangeText={setCashGiven} placeholder={moneyToInput(cashAmount, precision)} />
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              {[500, 1000, 5000].map((n) => n * 10 ** precision).filter((v) => v >= cashAmount).slice(0, 3).map((v) => (
                <Btn key={v} small kind="secondary" title={m(v)} onPress={() => setCashGiven(moneyToInput(v, precision))} />
              ))}
            </Row>
            {change > 0 && <KV k="Change to give" v={m(change)} bold />}
          </>
        )}
        <Btn icon="checkmark-circle-outline" title="Complete sale" onPress={() => complete()} loading={busy === 'pay'} disabled={remaining !== 0} />
      </Sheet>

      <Sheet visible={sheet === 'held'} title="Parked bills" onClose={() => setSheet('')}>
        {(held.data ?? []).map((h) => (
          <Card key={h.id} label={`Parked ${h.name}`} onPress={() => recall(h)}>
            <Row style={{ justifyContent: 'space-between' }}>
              <View>
                <Txt style={{ fontWeight: '700' }}>{h.name}</Txt>
                <Txt v="small">
                  {h.lines.length} items · {h.byName} · {dt(h.createdAt, true)}
                </Txt>
              </View>
              <IconBtn
                icon="trash-outline"
                label="Drop parked bill"
                color={th.danger}
                onPress={async () => {
                  await api(`/pos/held/${h.id}`, { method: 'DELETE' }).catch(() => {});
                  held.reload();
                }}
              />
            </Row>
          </Card>
        ))}
      </Sheet>

      <Sheet visible={sheet === 'counter'} title="Counter settings" onClose={() => setSheet('')}>
        <Txt v="small">These apply to this device only, so each till can work its own way.</Txt>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Txt style={{ fontWeight: '700' }}>Print the slip automatically</Txt>
            <Txt v="small">{printers.receipt ? `On ${printers.receipt.name} (Bluetooth)` : (globalThis as any).kaarobarlyDesktop ? 'On the Windows receipt printer chosen in Printers' : 'Opens the print dialog'}</Txt>
          </View>
          <Switch accessibilityLabel="Print automatically" value={counter.autoPrint} onValueChange={(v) => saveCounter({ autoPrint: v })} />
        </Row>
        <Txt v="label">Copies</Txt>
        <Chips value={String(counter.copies)} onChange={(v) => saveCounter({ copies: Number(v) as 1 | 2 })} options={[{ value: '1', label: '1 copy' }, { value: '2', label: '2 copies' }]} />
        <Txt v="label">Show the change due for</Txt>
        <Chips value={String(counter.changeSecs)} onChange={(v) => saveCounter({ changeSecs: Number(v) as 0 | 3 | 5 })} options={[{ value: '0', label: "Don't show" }, { value: '3', label: '3 seconds' }, { value: '5', label: '5 seconds' }]} />
        {!!printers.receipt && (
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt style={{ flex: 1, fontWeight: '700' }}>Open the cash drawer on cash sales</Txt>
            <Switch accessibilityLabel="Open cash drawer" value={counter.drawer} onValueChange={(v) => saveCounter({ drawer: v })} />
          </Row>
        )}
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Txt style={{ fontWeight: '700' }}>Customer display</Txt>
            <Txt v="small">Shows the items and total to the customer: a second screen on this computer, or a tablet signed in to the shop (Counter → Customer display).</Txt>
          </View>
          <Switch accessibilityLabel="Customer display" value={counter.display} onValueChange={(v) => saveCounter({ display: v })} />
        </Row>
        {counter.display && <Btn kind="secondary" icon="tv-outline" title="Open the customer display" onPress={() => { if (!openCustomerDisplay()) { setSheet(''); router.push('/pos/display'); } }} />}
        {scaleSupported() && (
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Txt style={{ fontWeight: '700' }}>USB scale</Txt>
              <Txt v="small">Plug the scale in, turn this on and pick its port. A scale button then appears on each cart line.</Txt>
            </View>
            <Switch accessibilityLabel="USB scale" value={counter.scale && scaleConnected()} onValueChange={toggleScale} />
          </Row>
        )}
        <Btn kind="secondary" icon="print-outline" title="Printers" onPress={() => { setSheet(''); router.push('/printers'); }} />
        <Btn kind="secondary" icon="shield-outline" title="Counter rules and manager PIN" onPress={() => { setSheet(''); router.push('/pos/rules'); }} />
        {Platform.OS === 'web' && <Txt v="small">Keyboard: F2 search · F4 cash · F8 park · F9 charge · Esc close</Txt>}
      </Sheet>

      <Sheet visible={!!pick} title={pick?.name ?? ''} onClose={() => setPick(null)}>
        {pick && (
          <View style={{ gap: 8 }}>
            {/* the product itself (single and packs), then each variant with its own packs */}
            {[pick, ...variantsOf(pick.id)].map((v) => {
              const label = v === pick ? (variantsOf(pick.id).length ? 'Standard' : `Single ${pick.unit || 'piece'}`) : v.variantLabel || v.name;
              const item = v === pick ? pick : { ...v, name: pick.name };
              return (
                <View key={v.id} style={{ gap: 8 }}>
                  <Card label={`Add ${label}`} onPress={() => { setPick(null); add(item, 1000, undefined, true); }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Txt style={{ fontWeight: '700', flex: 1 }}>{label}</Txt>
                      {v.onHand !== undefined && <Txt v="small" color={v.onHand <= 0 ? th.danger : undefined}>{v.onHand <= 0 ? 'Out' : qtyToString(v.onHand)}</Txt>}
                      <Txt style={{ fontWeight: '800', color: th.primary, minWidth: 90, textAlign: 'right' }}>{m(unitPriceFor(v, { list }))}</Txt>
                    </Row>
                  </Card>
                  {v.packs.map((p) => (
                    <Card key={p.unit} label={`Add ${label} ${p.unit}`} onPress={() => { setPick(null); add(item, 1000, p); }}>
                      <Row style={{ justifyContent: 'space-between' }}>
                        <Txt style={{ fontWeight: '700' }}>
                          {v === pick ? '' : `${label} · `}
                          {p.unit} · {qtyToString(p.qty)} {pick.unit}
                        </Txt>
                        <Txt style={{ fontWeight: '800', color: th.primary }}>{m(p.price || Math.round((p.qty * v.defaultPrice) / 1000))}</Txt>
                      </Row>
                    </Card>
                  ))}
                </View>
              );
            })}
          </View>
        )}
      </Sheet>

      <Sheet visible={!!noteFor} title={noteFor?.serial ? 'Serial / IMEI number' : 'Item note'} onClose={() => setNoteFor(null)}>
        {noteFor && (
          <View style={{ gap: 10 }}>
            <Field label={noteFor.serial ? 'Serial / IMEI (printed on the receipt)' : 'Note (printed on the receipt)'} value={noteFor.text} onChangeText={(v) => setNoteFor({ ...noteFor, text: v })} autoFocus placeholder={noteFor.serial ? '356938035643809' : 'No onions · gift wrap'} />
            <Btn
              title="Save"
              icon="checkmark"
              onPress={() => {
                if (noteFor.serial && !noteFor.text.trim()) return toast('Enter the serial number', 'error');
                setCart((c) => c.map((l) => (l.key === noteFor.key ? { ...l, description: noteFor.text.trim() } : l)));
                setNoteFor(null);
              }}
            />
          </View>
        )}
      </Sheet>

      <Sheet visible={!!approval} title="Manager approval" onClose={() => setApproval(null)}>
        {approval && (
          <View style={{ gap: 10 }}>
            <Notice kind="warn">{approval.why}</Notice>
            <Field label="Manager PIN" value={approval.pin} onChangeText={(v) => setApproval({ ...approval, pin: v.replace(/\D/g, '').slice(0, 8) })} keyboardType="number-pad" secureTextEntry autoFocus />
            <Btn icon="shield-checkmark-outline" title="Approve" loading={busy === 'pay'} disabled={approval.pin.length < 4} onPress={() => approval.retry(approval.pin)} />
            {!limitsQ.data?.hasPin && can('pos.manage') && <Txt v="small">Managers set their PIN in Counter rules.</Txt>}
          </View>
        )}
      </Sheet>

      <Sheet visible={drawerReason !== null} title="Open drawer · no sale" onClose={() => setDrawerReason(null)}>
        <Field label="Why?" value={drawerReason ?? ''} onChangeText={setDrawerReason} placeholder="Change for a 5000 note" autoFocus />
        <Btn icon="file-tray-outline" title="Open and log" onPress={noSale} disabled={(drawerReason ?? '').trim().length < 2} />
      </Sheet>

      {paid && (
        <Pressable accessibilityRole="button" accessibilityLabel="Next customer" onPress={() => setPaid(null)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: th.dark ? 'rgba(4,17,26,0.94)' : 'rgba(238,244,243,0.96)', alignItems: 'center', justifyContent: 'center', gap: 10, zIndex: 50 }}>
          <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: th.success, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="checkmark" size={58} color="#fff" />
          </View>
          <Txt v="h">Paid · {paid.number}</Txt>
          <Txt v="sub">{m(paid.total)}</Txt>
          {paid.change > 0 ? (
            <View style={{ alignItems: 'center', marginTop: 10 }}>
              <Txt v="label">Change to give</Txt>
              <Txt style={{ fontSize: 54, fontWeight: '900', color: th.primary }}>{m(paid.change)}</Txt>
            </View>
          ) : (
            <Txt v="small">No change due</Txt>
          )}
          <Txt v="small" style={{ marginTop: 16 }}>{counter.autoPrint ? 'Slip printing · ' : ''}Tap for the next customer</Txt>
        </Pressable>
      )}

      {done && business && (
        <DocumentViewer visible={!!done} onClose={() => setDone(null)} title={`Sale ${done.invoice.number ?? ''}${done.change ? ` · change ${m(done.change)}` : ''}`} fileName={`receipt-${done.invoice.number ?? todayStr()}`} build={buildReceipt} template={business.invoiceTemplate} defaultPaper="thermal" note="Tap Print for the receipt printer, or share it on WhatsApp as a PDF." actions={printers.receipt ? <Btn small kind="secondary" icon="bluetooth-outline" title={`Print on ${printers.receipt.name}`} onPress={() => btReceipt(done, false)} /> : undefined} />
      )}
    </Screen>
  );
}

