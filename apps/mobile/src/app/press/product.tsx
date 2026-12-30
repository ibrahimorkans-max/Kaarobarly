import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Check, Many, useAct } from '@/components/press';
import { Btn, Card, Chips, DateField, Field, IconBtn, KV, Loader, Notice, Row, Screen, Section, Select, Sheet, Txt, fd, fm, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { num, parseCount, parseDec, parseRate, rateText, showRate } from '@/lib/press';
import { BELOW_RULE_LABELS, PRESS_CUSTOMER_LABELS, PRESS_CUSTOMER_TYPES, PRESS_PROCESSES, PRESS_UNITS, PRESS_UNIT_LABELS, SIZE_UNITS, SLAB_TYPE_LABELS, blankProduct, moneyToInput, parseMoney, pickBook, priceForQty, productMissing, type BelowRule, type Client, type PressCustomerType, type PressProduct, type PressUnit, type PressVendor, type PriceBook, type SizeUnit, type SlabType } from '@/lib/shared';

interface BookDraft {
  minQty: string;
  minPrice: string;
  slabs: { from: string; type: SlabType; price: string }[];
}
const bookDraft = (b?: PriceBook): BookDraft => ({ minQty: b?.minQty ? String(b.minQty / 1000) : '', minPrice: b?.minPrice ? moneyToInput(b.minPrice) : '', slabs: (b?.slabs ?? []).map((s) => ({ from: String(s.from / 1000), type: s.type, price: s.type === 'fixed' ? moneyToInput(s.price) : rateText(s.price) })) });
/** null when a figure cannot be read */
function readBook(d: BookDraft): Pick<PriceBook, 'minQty' | 'minPrice' | 'slabs'> | null {
  const slabs = d.slabs.filter((s) => s.from.trim() || s.price.trim()).map((s) => ({ from: Math.round((parseDec(s.from) ?? 0) * 1000), type: s.type, price: (s.type === 'fixed' ? parseMoney(s.price) : parseRate(s.price)) ?? 0 }));
  if (slabs.some((s) => s.from <= 0 || s.price <= 0)) return null;
  const minPrice = d.minPrice.trim() ? parseMoney(d.minPrice) : 0;
  const q = d.minQty.trim() ? parseDec(d.minQty) : 0;
  return minPrice === null || q === null ? null : { minQty: Math.round(q * 1000), minPrice, slabs };
}

function BookFields({ d, set, unit }: { d: BookDraft; set: (d: BookDraft) => void; unit: PressUnit }) {
  const slab = (i: number, x: Partial<BookDraft['slabs'][number]>) => set({ ...d, slabs: d.slabs.map((s, k) => (k === i ? { ...s, ...x } : s)) });
  const u = PRESS_UNIT_LABELS[unit].toLowerCase();
  return (
    <>
      <Row gap={10} style={{ alignItems: 'flex-start' }}>
        <Field style={{ flex: 1 }} label={`Minimum quantity (${u})`} keyboardType="decimal-pad" value={d.minQty} onChangeText={(minQty) => set({ ...d, minQty })} />
        <Field style={{ flex: 1 }} label="Minimum order price" money keyboardType="decimal-pad" value={d.minPrice} onChangeText={(minPrice) => set({ ...d, minPrice })} />
      </Row>
      <Txt v="label">Prices for bigger quantities</Txt>
      {d.slabs.map((s, i) => (
        <Card key={i} style={{ padding: 12 }}>
          <Row gap={8} style={{ alignItems: 'flex-end' }}>
            <Field style={{ flex: 1 }} label="From quantity" keyboardType="decimal-pad" value={s.from} onChangeText={(from) => slab(i, { from })} />
            <Field style={{ flex: 1 }} label="Price" money keyboardType="decimal-pad" value={s.price} onChangeText={(price) => slab(i, { price })} />
            <IconBtn icon="close" label="Remove price" onPress={() => set({ ...d, slabs: d.slabs.filter((_x, k) => k !== i) })} />
          </Row>
          <Chips value={s.type} onChange={(type) => slab(i, { type })} options={(Object.keys(SLAB_TYPE_LABELS) as SlabType[]).map((k) => ({ value: k, label: SLAB_TYPE_LABELS[k] }))} />
        </Card>
      ))}
      <Btn small kind="ghost" icon="add" title="Add a price" onPress={() => set({ ...d, slabs: [...d.slabs, { from: '', type: 'unit', price: '' }] })} />
    </>
  );
}

/** A product and its prices, with a tester that shows what any quantity would cost. */
export default function PressProductScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const toast = useToast();
  const { can } = useAuth();
  const manage = can('approvals.decide');
  const d = useApi<PressProduct>(id ? `/press/products/${id}` : null);
  const vendors = useApi<PressVendor[]>('/press/vendors');
  const act = useAct(d.reload);
  const [f, setF] = useState(() => ({ name: '', category: '', ...blankProduct(), qtyStep: '1', width: '', height: '', expectedCost: '', designCharge: '', days: '', variants: '', finishing: [] as { name: string; price: string }[] }));
  const [book, setBook] = useState<BookDraft>(bookDraft());
  const [from, setFrom] = useState(todayStr());
  const [test, setTest] = useState('');
  const [special, setSpecial] = useState<null | { variant: string; customerType: PressCustomerType | ''; clientId: string | null; book: BookDraft }>(null);
  const clients = useApi<Client[]>(special ? '/clients?limit=1000' : null);
  const set = (x: Partial<typeof f>) => setF((s) => ({ ...s, ...x }));
  const p = d.data;
  const general = p && pickBook(p.prices.filter((x) => !x.variant && !x.customerType && !x.clientId), { date: '9999-12-31' });
  useEffect(() => {
    if (!p) return;
    setF({ ...p, qtyStep: String(p.qtyStep / 1000), width: p.width ? String(p.width) : '', height: p.height ? String(p.height) : '', expectedCost: rateText(p.expectedCost), designCharge: p.designCharge ? moneyToInput(p.designCharge) : '', days: p.days ? String(p.days) : '', variants: p.variants.join(', '), finishing: p.finishing.map((x) => ({ name: x.name, price: rateText(x.price) })) });
    setBook(bookDraft(general ?? undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p]);

  const read = readBook(book);
  const body = useMemo(() => ({
    name: f.name, category: f.category, unit: f.unit, qtyStep: Math.round((parseDec(f.qtyStep) ?? 0) * 1000), belowRule: f.belowRule, includes: f.includes, width: parseDec(f.width) ?? 0, height: parseDec(f.height) ?? 0, sizeUnit: f.sizeUnit, sized: f.unit === 'sqft' ? false : f.sized, usesPaper: f.usesPaper, paper: f.paper, gsm: f.gsm, printed: f.printed, frontColours: f.frontColours, backColours: f.backColours,
    finishing: f.finishing.filter((x) => x.name.trim()).map((x) => ({ name: x.name.trim(), price: parseRate(x.price) ?? 0 })), variants: f.variants.split(',').map((v) => v.trim()).filter(Boolean), steps: f.steps, doneBy: f.doneBy, vendorId: f.doneBy === 'vendor' ? f.vendorId : null, expectedCost: parseRate(f.expectedCost) ?? 0, designCharge: parseMoney(f.designCharge) ?? 0, days: parseCount(f.days) ?? 0, taxBp: f.taxBp, description: f.description,
  }), [f]);
  const missing = productMissing(body, read ? ({ ...read, validFrom: from, variant: '', customerType: '', clientId: null }) : undefined);
  const changed = !general || !read || JSON.stringify([general.minQty, general.minPrice, general.slabs]) !== JSON.stringify([read.minQty, read.minPrice, read.slabs]);
  const tested = read && parseDec(test) ? priceForQty({ ...read, validFrom: from, variant: '', customerType: '', clientId: null }, Math.round(parseDec(test)! * 1000)) : null;

  function save(active: boolean) {
    if (!read) return toast('Check the prices: every price needs a quantity and an amount', 'error');
    act.run(id ? `/press/products/${id}` : '/press/products', { ...body, ...(can('press.costs') ? {} : { expectedCost: undefined }), ...(changed && (read.minQty || read.minPrice || read.slabs.length) ? { price: { ...read, validFrom: from } } : {}), active, ver: p?.ver }, {
      method: id ? 'PUT' : 'POST', ok: active ? 'Product is ready to sell' : 'Draft saved', then: (r) => !id && router.replace({ pathname: '/press/product', params: { id: r.id } }),
    });
  }
  const small = (label: string, v: number, on: (n: number) => void) => <Field style={{ flex: 1 }} label={label} keyboardType="number-pad" value={v ? String(v) : ''} onChangeText={(x) => on(parseCount(x) ?? 0)} placeholder="0" />;

  return (
    <Screen
      onRefresh={id ? d.reload : undefined}
      footer={
        manage ? (
          <Row>
            {p?.status !== 'active' && <Btn style={{ flex: 1 }} kind="secondary" title="Save draft" loading={act.busy} onPress={() => save(false)} />}
            <Btn style={{ flex: 1 }} title={p?.status === 'active' ? 'Save' : 'Save and sell'} loading={act.busy} disabled={missing.length > 0} onPress={() => save(true)} />
          </Row>
        ) : undefined
      }>
      <Stack.Screen options={{ title: p?.name || 'New product' }} />
      <Loader loading={!!id && d.loading && !p} error={p ? '' : d.error} onRetry={d.reload}>
        {missing.length > 0 && (
          <Notice kind="warn">
            {'Still needed before you can sell it:'} {missing.map((m) => tr(m)).join(', ')}
          </Notice>
        )}
        <Card>
          <Field label="Name" value={f.name} onChangeText={(name) => set({ name })} placeholder="Visiting card" />
          <Field label="Category" value={f.category} onChangeText={(category) => set({ category })} placeholder="Business stationery" />
          <Txt v="label">Sold by</Txt>
          <Chips value={f.unit} onChange={(unit) => set({ unit })} options={PRESS_UNITS.map((u) => ({ value: u, label: PRESS_UNIT_LABELS[u] }))} />
          <Field label="The price includes" value={f.includes} onChangeText={(includes) => set({ includes })} placeholder="Printing, paper and cutting" />
        </Card>
        <Section title="Prices">
          <Card>
            <BookFields d={book} set={setBook} unit={f.unit} />
            {changed && p && <DateField label="New price starts" value={from} onChange={setFrom} />}
            <Field label="Sold in steps of" keyboardType="decimal-pad" value={f.qtyStep} onChangeText={(qtyStep) => set({ qtyStep })} />
            <Txt v="label">When the quantity is below the minimum</Txt>
            <Chips value={f.belowRule} onChange={(belowRule) => set({ belowRule })} options={(Object.keys(BELOW_RULE_LABELS) as BelowRule[]).map((k) => ({ value: k, label: BELOW_RULE_LABELS[k] }))} />
          </Card>
          <Card>
            <Field label="Test a quantity" keyboardType="decimal-pad" value={test} onChangeText={setTest} placeholder="1000" />
            {tested && (
              <>
                <KV k="Price" v={fm(tested.total)} bold />
                <KV k="Each" v={showRate(tested.each)} />
                {tested.minimum && <Txt v="small">The minimum order price is charged.</Txt>}
                {tested.better && <Txt v="small">{`${num(tested.better.qty / 1000)} · ${fm(tested.better.total)} — ${tr('better offer')}`}</Txt>}
              </>
            )}
          </Card>
        </Section>
        <Section title="Specification">
          <Card>
            {f.unit !== 'sqft' && <Check label="Has a fixed finished size" value={f.sized} onChange={(sized) => set({ sized })} />}
            {f.sized && f.unit !== 'sqft' && (
              <>
                <Row gap={10}>
                  <Field style={{ flex: 1 }} label="Width" keyboardType="decimal-pad" value={f.width} onChangeText={(width) => set({ width })} />
                  <Field style={{ flex: 1 }} label="Height" keyboardType="decimal-pad" value={f.height} onChangeText={(height) => set({ height })} />
                </Row>
                <Chips value={f.sizeUnit} onChange={(sizeUnit: SizeUnit) => set({ sizeUnit })} options={SIZE_UNITS.map((u) => ({ value: u, label: u }))} />
              </>
            )}
            <Check label="Uses paper" value={f.usesPaper} onChange={(usesPaper) => set({ usesPaper })} />
            {f.usesPaper && (
              <Row gap={10}>
                <Field style={{ flex: 2 }} label="Paper" value={f.paper} onChangeText={(paper) => set({ paper })} placeholder="300 GSM art card" />
                {small('GSM', f.gsm, (gsm) => set({ gsm }))}
              </Row>
            )}
            <Row gap={10}>
              {small('Front colours', f.frontColours, (n) => set({ frontColours: Math.min(8, n) }))}
              {small('Back colours', f.backColours, (n) => set({ backColours: Math.min(8, n) }))}
              <Field style={{ flex: 1 }} label="Days to deliver" keyboardType="number-pad" value={f.days} onChangeText={(days) => set({ days })} />
            </Row>
            <Field label="Variants" value={f.variants} onChangeText={(variants) => set({ variants })} placeholder="Single side, Double side" hint="Separate with commas." />
          </Card>
        </Section>
        <Section title="Finishing choices">
          <Card>
            {f.finishing.map((x, i) => (
              <Row key={i} gap={8} style={{ alignItems: 'flex-end' }}>
                <Field style={{ flex: 2 }} label="Finishing" value={x.name} onChangeText={(name) => set({ finishing: f.finishing.map((y, k) => (k === i ? { ...y, name } : y)) })} />
                <Field style={{ flex: 1 }} label="Extra each" money keyboardType="decimal-pad" value={x.price} onChangeText={(price) => set({ finishing: f.finishing.map((y, k) => (k === i ? { ...y, price } : y)) })} />
                <IconBtn icon="close" label="Remove finishing" onPress={() => set({ finishing: f.finishing.filter((_y, k) => k !== i) })} />
              </Row>
            ))}
            <Btn small kind="ghost" icon="add" title="Add finishing" onPress={() => set({ finishing: [...f.finishing, { name: '', price: '' }] })} />
          </Card>
        </Section>
        <Section title="How it is made">
          <Card>
            <Many options={PRESS_PROCESSES.map((x) => ({ value: x.key, label: f.steps.includes(x.key) ? `${f.steps.indexOf(x.key) + 1}. ${tr(x.name)}` : x.name }))} value={f.steps} onChange={(steps) => set({ steps })} />
            <Txt v="small">Tap the steps in the order the work is done.</Txt>
            <Chips value={f.doneBy} onChange={(doneBy) => set({ doneBy })} options={[{ value: 'shop', label: 'Our shop' }, { value: 'vendor', label: 'Vendor' }]} />
            {f.doneBy === 'vendor' && <Select label="Usual vendor" value={vendors.data?.find((v) => v.id === f.vendorId)?.name ?? ''} placeholder="Choose the vendor" items={vendors.data ?? []} getKey={(v) => v.id} getLabel={(v) => v.name} onSelect={(v) => set({ vendorId: v.id })} />}
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              {can('press.costs') && <Field style={{ flex: 1 }} label="Our cost each" money keyboardType="decimal-pad" value={f.expectedCost} onChangeText={(expectedCost) => set({ expectedCost })} placeholder="0" />}
              <Field style={{ flex: 1 }} label="Design charge" money keyboardType="decimal-pad" value={f.designCharge} onChangeText={(designCharge) => set({ designCharge })} placeholder="0" />
            </Row>
          </Card>
        </Section>
        {p && (
          <Section title="Special prices and history" action={manage ? <Btn small kind="ghost" icon="add" title="Special price" onPress={() => setSpecial({ variant: '', customerType: '', clientId: null, book: bookDraft() })} /> : undefined}>
            {[...p.prices].reverse().map((b) => (
              <Card key={b.id} style={{ gap: 2 }}>
                <Txt style={{ fontWeight: '700' }}>{[b.clientName, b.customerType && PRESS_CUSTOMER_LABELS[b.customerType], b.variant].filter(Boolean).join(' · ') || 'Everyone'}</Txt>
                <Txt v="small">{`${fd(b.validFrom)} · ${num(b.minQty / 1000)} = ${fm(b.minPrice)}${b.slabs.map((s) => ` · ${num(s.from / 1000)}+ ${s.type === 'fixed' ? fm(s.price) : showRate(s.price)}${s.type === 'thousand' ? ' / 1,000' : ''}`).join('')}`}</Txt>
              </Card>
            ))}
          </Section>
        )}
        {p && manage && (
          <Row>
            <Btn small kind="ghost" icon="copy-outline" title="Copy" onPress={() => act.run(`/press/products/${p.id}/copy`, {}, { ok: 'Copied as a draft', then: (r) => router.replace({ pathname: '/press/product', params: { id: r.id } }) })} />
            {p.status !== 'archived' && <Btn small kind="ghost" icon="archive-outline" title="Archive" onPress={() => act.run(`/press/products/${p.id}/archive`, {}, { ok: 'Archived' })} />}
          </Row>
        )}
      </Loader>
      <Sheet visible={!!special} title="Special price" onClose={() => setSpecial(null)}>
        {special && p && (
          <>
            {p.variants.length > 0 && <Chips value={special.variant} onChange={(variant) => setSpecial({ ...special, variant })} options={[{ value: '', label: 'Any variant' }, ...p.variants.map((v) => ({ value: v, label: v }))]} />}
            <Txt v="label">Customer type</Txt>
            <Chips value={special.customerType} onChange={(customerType) => setSpecial({ ...special, customerType, clientId: null })} options={[{ value: '', label: 'Any' }, ...PRESS_CUSTOMER_TYPES.map((t) => ({ value: t, label: PRESS_CUSTOMER_LABELS[t] }))]} />
            <Select label="Or one customer" value={clients.data?.find((c) => c.id === special.clientId)?.name ?? ''} placeholder="Choose a customer" items={clients.data ?? []} getKey={(c) => c.id} getLabel={(c) => c.name} onSelect={(c) => setSpecial({ ...special, clientId: c.id, customerType: '' })} />
            <BookFields d={special.book} set={(b) => setSpecial({ ...special, book: b })} unit={p.unit} />
            <Btn
              title="Save price"
              loading={act.busy}
              onPress={() => {
                const b = readBook(special.book);
                if (!b) return toast('Check the prices: every price needs a quantity and an amount', 'error');
                act.run(`/press/products/${p.id}/prices`, { variant: special.variant, customerType: special.customerType, clientId: special.clientId, ...b }, { then: () => setSpecial(null) });
              }}
            />
          </>
        )}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
