import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, Pressable, View } from 'react-native';
import { Badge, Btn, Card, Chips, Field, IconBtn, Notice, Row, Select, Sheet, Txt, fd, fm, todayStr } from '@/components/ui';
import { ApiError, api, qs, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { type DraftItem, itemAmount, jobBadge, num, parseCount, parseDec, showRate, stageLabel } from '@/lib/press';
import { sendWhatsApp } from '@/lib/tailor';
import { PRICE_BASES, PRICE_BASIS_LABELS, SIZE_UNITS, SUPPLIED_LABELS, VERDICT_LABELS, moneyToInput, type BusinessProfile, type PressJob, type PressProduct, type PriceVerdict, type SuppliedBy } from '@/lib/shared';

type Retry = { path: string; body: any; opts: ActOptions; message: string; override: boolean };
interface ActOptions {
  ok?: string;
  method?: string;
  then?: (r: any) => void;
}
/**
 * Runs an action on the server or the phone. When a rule can be passed with a reason (a low price,
 * an unpaid delivery, starting early), it asks for the reason and tries again.
 */
export function useAct(done?: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Retry | null>(null);
  const [reason, setReason] = useState('');
  async function run(path: string, body: any = {}, opts: ActOptions = {}) {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api(path, { method: opts.method ?? 'POST', body });
      setAsk(null);
      toast(r?.approval ?? opts.ok ?? 'Saved');
      if (r?.approval) done?.();
      else (opts.then ?? (() => {}))(r), done?.();
    } catch (e: any) {
      const d = e instanceof ApiError ? e.data : {};
      if (d.needsReason || d.canOverride) {
        setReason('');
        setAsk({ path, body, opts, message: e.message, override: !!d.canOverride });
      } else toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  const sheet = (
    <Sheet visible={!!ask} title="Reason needed" onClose={() => setAsk(null)}>
      <Notice kind="warn">{ask?.message ?? ''}</Notice>
      <Field label="Reason" value={reason} onChangeText={setReason} autoFocus multiline />
      <Btn title="Continue" loading={busy} disabled={reason.trim().length < 2} onPress={() => ask && run(ask.path, { ...ask.body, reason: reason.trim(), ...(ask.override || ask.body?.override ? { override: true } : {}) }, ask.opts)} />
    </Sheet>
  );
  return { run, busy, sheet };
}

export function useShop() {
  const b = useApi<BusinessProfile[]>('/businesses');
  return (id?: string) => (b.data ?? []).find((x) => x.id === id) ?? b.data?.[0] ?? null;
}

export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: value }} accessibilityLabel={label} onPress={() => onChange(!value)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', minHeight: 40 }}>
      <Ionicons name={value ? 'checkbox' : 'square-outline'} size={24} color={value ? th.primary : th.sub} />
      <Txt style={{ flex: 1 }}>{label}</Txt>
    </Pressable>
  );
}
export function Many({ options, value, onChange }: { options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const th = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((o) => {
        const on = value.includes(o.value);
        return (
          <Pressable key={o.value} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])} style={{ minHeight: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: 1, justifyContent: 'center', borderColor: on ? th.primary : th.border, backgroundColor: on ? th.primarySoft : th.card }}>
            <Txt style={{ fontSize: 14, fontWeight: '600' }} color={on ? th.primary : undefined}>
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A picture kept on the server; loaded only when shown. */
export function PressImage({ id, height = 200 }: { id: string | null; height?: number }) {
  const f = useApi<{ image: string }>(id ? `/press/files/${id}` : null);
  if (!id) return null;
  if (f.data?.image) return <Image source={{ uri: f.data.image }} style={{ width: '100%', height, borderRadius: 12 }} resizeMode="contain" accessibilityLabel="Picture" />;
  return <Txt v="small">{f.error ? 'The picture shows when you are online.' : 'Loading picture…'}</Txt>;
}
export const openLink = (url: string) => (Platform.OS === 'web' ? void window.open(url, '_blank', 'noopener') : void Linking.openURL(url));

/** Edit a message, then open WhatsApp with it ready to send. */
export function MessageSheet({ msg, onClose }: { msg: { phone: string; text: string } | null; onClose: () => void }) {
  const [text, setText] = useState('');
  useEffect(() => setText(msg?.text ?? ''), [msg]);
  return (
    <Sheet visible={!!msg} title="Send on WhatsApp" onClose={onClose}>
      <Field label="Message" value={text} onChangeText={setText} multiline />
      <Btn icon="logo-whatsapp" title="Open WhatsApp" onPress={() => (sendWhatsApp(msg?.phone ?? '', text), onClose())} />
    </Sheet>
  );
}

export function JobRow({ j }: { j: PressJob }) {
  const th = useTheme();
  const late = j.dueAt < todayStr() && !['delivered', 'closed', 'cancelled'].includes(j.status);
  return (
    <Card onPress={() => router.push({ pathname: '/press/job', params: { id: j.id } })} label={`Job ${j.number}`} style={{ gap: 4 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt style={{ fontWeight: '800', flex: 1 }}>
          {j.priority === 'urgent' ? '⚡ ' : ''}
          {j.number}
        </Txt>
        <Badge status={j.waiting ? 'pending' : jobBadge(j.status)} label={stageLabel(j)} />
      </Row>
      <Txt numberOfLines={1}>{`${j.title} · ${num(j.qty)}`}</Txt>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt v="small" style={{ flex: 1 }} numberOfLines={1}>
          {j.clientName}
          {j.where ? ` · ${tr(j.where)}` : ''}
        </Txt>
        <Txt v="small" color={late ? th.danger : undefined} style={{ fontWeight: late ? '700' : '400' }}>
          {late ? 'Late' : 'Due'} {fd(j.dueAt)}
        </Txt>
      </Row>
    </Card>
  );
}

const VERDICT_KIND: Record<PriceVerdict, 'success' | 'warn' | 'danger'> = { ok: 'success', approval: 'warn', below: 'danger' };
interface PriceInfo {
  suggested: number;
  source: string;
  each: number;
  minimum: boolean;
  minPrice: number;
  minQty: number;
  belowMinQty: boolean;
  belowRule: string;
  better: { qty: number; total: number } | null;
  finishing: number;
  designCharge: number;
  verdict: PriceVerdict;
  last: { amount: number; qty: number; date: string } | null;
  stepOk: boolean;
  qtyStep: number;
  cost?: number;
  profit?: number;
  margin?: number;
}

/** One printed item: product or free text, quantity, specification and price. Used by orders and quotations. */
export function ItemForm({ item, onChange, onRemove, clientId, products, quote, priceOpen, index }: { item: DraftItem; onChange: (p: Partial<DraftItem>) => void; onRemove?: () => void; clientId: string; products: PressProduct[]; quote?: boolean; priceOpen?: boolean; index: number }) {
  const th = useTheme();
  const { can } = useAuth();
  const [details, setDetails] = useState(false);
  const [info, setInfo] = useState<PriceInfo | null>(null);
  const [err, setErr] = useState('');
  const product = products.find((p) => p.id === item.productId);
  const qty = parseCount(item.qty);
  const area = product?.unit === 'sqft';
  const latest = useRef(item);
  latest.current = item;
  const setSpec = (p: Partial<DraftItem['spec']>) => onChange({ spec: { ...item.spec, ...p } });
  const finishingKey = item.spec.finishing.join('|');

  // the product's price follows the quantity until somebody types their own
  const amount = itemAmount(item);
  const typed = item.touched ? (amount ?? undefined) : undefined;
  useEffect(() => {
    setErr('');
    if (!product || !qty || (area && !(parseDec(item.width) && parseDec(item.height)))) return setInfo(null);
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<PriceInfo>(`/press/price${qs({ productId: product.id, variant: item.variant, clientId, qty, width: parseDec(item.width) ?? 0, height: parseDec(item.height) ?? 0, sizeUnit: item.spec.sizeUnit, finishing: finishingKey, amount: typed })}`);
        if (!live) return;
        setInfo(r);
        if (!latest.current.touched) onChange({ basis: 'lump', rate: moneyToInput(r.suggested + r.finishing), ...(r.cost ? { cost: moneyToInput(r.cost) } : {}) });
      } catch (e: any) {
        if (live) setInfo(null), setErr(e.message);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product?.id, item.variant, clientId, qty, item.width, item.height, item.spec.sizeUnit, finishingKey, typed]);

  function choose(p: PressProduct) {
    onChange({
      productId: p.id, title: p.name, variant: '', touched: false, width: p.width ? String(p.width) : '', height: p.height ? String(p.height) : '', steps: p.steps,
      spec: { ...item.spec, sizeUnit: p.unit === 'sqft' && !p.width ? 'ft' : p.sizeUnit, paper: p.usesPaper ? p.paper : '', gsm: p.usesPaper ? p.gsm : 0, frontColours: p.frontColours, backColours: p.backColours, finishing: [] },
    });
  }
  const int = (label: string, v: number, set: (n: number) => void) => <Field style={{ flex: 1 }} label={label} keyboardType="number-pad" value={v ? String(v) : ''} onChangeText={(x) => set(parseCount(x) ?? 0)} placeholder="0" />;

  return (
    <Card style={{ gap: 10 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt v="h">
          {'Item'} {index + 1}
        </Txt>
        {onRemove && <IconBtn icon="trash-outline" label="Remove item" onPress={onRemove} />}
      </Row>
      <Select label="Product" value={product?.name ?? (item.productId ? item.title : item.title ? 'Other work' : '')} placeholder="Choose a product, or type the work below" items={products.filter((p) => p.status === 'active')} getKey={(p) => p.id} getLabel={(p) => p.name} getSub={(p) => p.category} onSelect={choose} onAdd={(t) => onChange({ productId: null, title: t || item.title, steps: undefined })} addLabel="Other work" />
      <Field label="What is being printed" value={item.title} onChangeText={(title) => onChange({ title })} placeholder="Visiting cards for Ahmed" />
      {!!product?.variants.length && <Chips value={item.variant} onChange={(variant) => onChange({ variant })} options={[{ value: '', label: 'Standard' }, ...product.variants.map((v) => ({ value: v, label: v }))]} />}
      <Field label="Quantity" keyboardType="number-pad" value={item.qty} onChangeText={(v) => onChange({ qty: v })} placeholder="1000" hint={info && !info.stepOk ? `${tr('Sold in steps of')} ${num(info.qtyStep / 1000)}` : undefined} />
      {(area || details) && (
        <>
          <Row gap={10} style={{ alignItems: 'flex-end' }}>
            <Field style={{ flex: 1 }} label="Width" keyboardType="decimal-pad" value={item.width} onChangeText={(width) => onChange({ width })} />
            <Field style={{ flex: 1 }} label="Height" keyboardType="decimal-pad" value={item.height} onChangeText={(height) => onChange({ height })} />
          </Row>
          <Chips value={item.spec.sizeUnit} onChange={(sizeUnit) => setSpec({ sizeUnit })} options={SIZE_UNITS.map((u) => ({ value: u, label: u }))} />
        </>
      )}
      {!!product?.finishing.length && (
        <View style={{ gap: 5 }}>
          <Txt v="label">Finishing</Txt>
          <Many options={product.finishing.map((f) => ({ value: f.name, label: f.price ? `${tr(f.name)} +${showRate(f.price)}` : f.name }))} value={item.spec.finishing} onChange={(finishing) => setSpec({ finishing })} />
        </View>
      )}
      <Btn small kind="ghost" icon={details ? 'chevron-up' : 'options-outline'} title={details ? 'Hide details' : 'Paper, colours and details'} onPress={() => setDetails(!details)} />
      {details && (
        <>
          <Row gap={10} style={{ alignItems: 'flex-start' }}>
            <Field style={{ flex: 2 }} label="Paper or material" value={item.spec.paper} onChangeText={(paper) => setSpec({ paper })} placeholder="128 GSM art paper" />
            {int('GSM', item.spec.gsm, (gsm) => setSpec({ gsm }))}
          </Row>
          <Txt v="label">Paper supplied by</Txt>
          <Chips value={item.spec.paperBy} onChange={(paperBy) => setSpec({ paperBy })} options={(Object.keys(SUPPLIED_LABELS) as SuppliedBy[]).map((k) => ({ value: k, label: SUPPLIED_LABELS[k] }))} />
          <Row gap={10}>
            {int('Front colours', item.spec.frontColours, (n) => setSpec({ frontColours: Math.min(8, n) }))}
            {int('Back colours', item.spec.backColours, (n) => setSpec({ backColours: Math.min(8, n) }))}
            {int('Pages', item.spec.pages, (pages) => setSpec({ pages: Math.min(5000, pages) }))}
          </Row>
          <Row gap={10}>
            {int('Copies a set', item.spec.copies, (n) => setSpec({ copies: Math.min(10, n) }))}
            {int('Sets a book', item.spec.setsPerBook, (n) => setSpec({ setsPerBook: Math.min(1000, n) }))}
            {int('First serial no.', item.spec.serialFrom, (serialFrom) => setSpec({ serialFrom }))}
          </Row>
          <Row gap={10}>
            <Field style={{ flex: 2 }} label="Spot colour" value={item.spec.spot} onChangeText={(spot) => setSpec({ spot })} />
            {int('Pieces per sheet', item.spec.ups, (ups) => setSpec({ ups: Math.min(10000, ups) }))}
          </Row>
          {!product?.finishing.length && <Field label="Finishing" value={item.spec.finishing.join(', ')} onChangeText={(v) => setSpec({ finishing: v ? v.split(/,\s*/).slice(0, 40) : [] })} placeholder="Matt lamination, spot UV" />}
          <Check label="Installation at the customer’s place" value={item.spec.installation} onChange={(installation) => setSpec({ installation })} />
          <Field label="Notes for the job" value={item.spec.notes} onChangeText={(notes) => setSpec({ notes })} multiline />
        </>
      )}
      {!priceOpen && (
        <>
          <Chips value={item.basis} onChange={(basis) => onChange({ basis, touched: true, rate: '' })} options={[...PRICE_BASES].reverse().map((b) => ({ value: b, label: PRICE_BASIS_LABELS[b] }))} />
          <Field label={item.basis === 'lump' ? 'Price for this quantity' : 'Rate'} money={item.basis === 'lump'} keyboardType="decimal-pad" value={item.rate} onChangeText={(rate) => onChange({ rate, touched: true })} placeholder="0" />
          {!!err && <Notice kind="warn">{err}</Notice>}
          {info && (
            <View style={{ gap: 6 }}>
              <Txt v="small">
                {info.source}: {fm(info.suggested)} · {showRate(info.each)} {'each'}
                {info.minimum ? ' · ' : ''}
                {info.minimum ? 'minimum price' : ''}
              </Txt>
              {info.last && <Txt v="small">{`${tr('Last time')}: ${num(info.last.qty)} · ${fm(info.last.amount)} · ${fd(info.last.date)}`}</Txt>}
              {info.better && (
                <Pressable accessibilityRole="button" onPress={() => onChange({ qty: String(info.better!.qty / 1000), touched: false })}>
                  <Txt v="small" color={th.success} style={{ fontWeight: '700' }}>
                    {`${num(info.better.qty / 1000)} · ${fm(info.better.total)} — ${tr('better offer, tap to use')}`}
                  </Txt>
                </Pressable>
              )}
              {item.touched && amount !== null && (
                <Row style={{ justifyContent: 'space-between' }}>
                  <Notice kind={VERDICT_KIND[info.verdict]}>{VERDICT_LABELS[info.verdict]}</Notice>
                  <Btn small kind="ghost" title="Use product price" onPress={() => onChange({ touched: false })} />
                </Row>
              )}
              {!!info.cost && info.profit !== undefined && <Txt v="small">{`${tr('Cost')} ${fm(info.cost)} · ${tr('Profit')} ${fm(info.profit)} (${info.margin}%)`}</Txt>}
              {!!info.designCharge && !item.extras.some((e) => e.label === 'Design') && <Btn small kind="ghost" icon="add" title={`${tr('Add design charge')} ${fm(info.designCharge)}`} onPress={() => onChange({ extras: [...item.extras, { label: 'Design', amount: moneyToInput(info.designCharge) }] })} />}
            </View>
          )}
          {item.basis !== 'lump' && amount !== null && <Txt style={{ fontWeight: '700' }}>{fm(amount)}</Txt>}
          {item.extras.map((e, i) => (
            <Row key={i} gap={8} style={{ alignItems: 'flex-end' }}>
              <Field style={{ flex: 2 }} label="Extra charge" value={e.label} onChangeText={(label) => onChange({ extras: item.extras.map((x, k) => (k === i ? { ...x, label } : x)) })} placeholder="Design, numbering…" />
              <Field style={{ flex: 1 }} label="Amount" money keyboardType="decimal-pad" value={e.amount} onChangeText={(v) => onChange({ extras: item.extras.map((x, k) => (k === i ? { ...x, amount: v } : x)) })} />
              <IconBtn icon="close" label="Remove charge" onPress={() => onChange({ extras: item.extras.filter((_x, k) => k !== i) })} />
            </Row>
          ))}
          <Btn small kind="ghost" icon="add" title="Add extra charge" onPress={() => onChange({ extras: [...item.extras, { label: '', amount: '' }] })} />
          {can('press.costs') && <Field label="Our cost (never shown to the customer)" money keyboardType="decimal-pad" value={item.cost} onChangeText={(cost) => onChange({ cost })} placeholder="0" />}
          {quote && (
            <>
              {item.more.map((m, i) => (
                <Row key={i} gap={8} style={{ alignItems: 'flex-end' }}>
                  <Field style={{ flex: 1 }} label="Or quantity" keyboardType="number-pad" value={m.qty} onChangeText={(v) => onChange({ more: item.more.map((x, k) => (k === i ? { ...x, qty: v, cost: 0 } : x)) })} />
                  <Field style={{ flex: 1 }} label="Price" money keyboardType="decimal-pad" value={m.amount} onChangeText={(v) => onChange({ more: item.more.map((x, k) => (k === i ? { ...x, amount: v } : x)) })} />
                  <IconBtn icon="close" label="Remove quantity" onPress={() => onChange({ more: item.more.filter((_x, k) => k !== i) })} />
                </Row>
              ))}
              <Btn small kind="ghost" icon="add" title="Offer another quantity" onPress={() => onChange({ more: [...item.more, { qty: '', amount: '', cost: 0 }] })} />
            </>
          )}
        </>
      )}
    </Card>
  );
}

/** Goods or files: a photo from the phone, shown once chosen. */
export function PhotoField({ value, onChange, label = 'Add a photo' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const toast = useToast();
  return (
    <View style={{ gap: 8 }}>
      {!!value && <Image source={{ uri: value }} style={{ width: '100%', height: 160, borderRadius: 12 }} resizeMode="contain" />}
      <Btn
        small
        kind="secondary"
        icon="image-outline"
        title={value ? 'Change photo' : label}
        onPress={async () => {
          try {
            const { pickImage } = await import('@/lib/image');
            const i = await pickImage();
            if (i) onChange(i);
          } catch (e: any) {
            toast(e.message, 'error');
          }
        }}
      />
    </View>
  );
}
