import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { CustomFieldInputs } from '@/components/custom-fields';
import { BarcodeScanner } from '@/components/scanner';
import { Badge, Btn, Card, Chips, DateField, Empty, Field, IconBtn, Loader, Row, Screen, SearchBar, Select, Sheet, Txt, fm } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { moneyToInput, parseMoney, parsePercent, parseQty, percentToString, qtyToString, type BusinessProfile, type CustomValues, type Service, type Supplier } from '@/lib/shared';
import { lower, useWorkspace } from '@/lib/workspace';
import { pickImage } from '@/lib/image';
import { useAiStatus } from '@/lib/ai-status';

interface Form {
  id?: string;
  name: string;
  category: string;
  description: string;
  price: string;
  unit: string;
  tax: string;
  discount: string;
  status: 'active' | 'inactive';
  itemType: string;
  custom: CustomValues;
  trackStock: boolean;
  sku: string;
  barcode: string;
  cost: string;
  reorder: string;
  nameUr: string;
  mrp: string;
  max: string;
  pack: string;
  supplierId: string | null;
  batches: boolean;
  warnDays: string;
  /** "Extra cheese: 50" per line */
  mods: string;
  section: string;
  recipe: { itemId: string; name: string; qty: string }[];
  wholesale: string;
  member: string;
  /** shelf price per branch (business id → typed amount; empty = normal price) */
  branch: Record<string, string>;
  /** "Carton, 12, 1500" per line: name, how many, pack price */
  packs: string;
  /** "12, 95" per line: from this qty, this price each */
  tiers: string;
  salePrice: string;
  saleFrom: string;
  saleTo: string;
  favourite: boolean;
  warranty: string;
  serial: boolean;
  upsell: string[];
  parentId: string | null;
  variantLabel: string;
  availFrom: string;
  availTo: string;
}
const blank: Form = { name: '', category: '', description: '', price: '', unit: '', tax: '', discount: '', status: 'active', itemType: '', custom: {}, trackStock: false, sku: '', barcode: '', cost: '', reorder: '', nameUr: '', mrp: '', max: '', pack: '', supplierId: null, batches: false, warnDays: '', mods: '', section: '', recipe: [], wholesale: '', member: '', branch: {}, packs: '', tiers: '', salePrice: '', saleFrom: '', saleTo: '', favourite: false, warranty: '', serial: false, upsell: [], parentId: null, variantLabel: '', availFrom: '', availTo: '' };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const num = (s: string) => s.replace(/,/g, '').trim();
const EXAMPLES = ['Software Development', 'Consultancy', 'Laboratory Testing', 'Weighbridge Services', 'Transportation', 'Installation', 'Maintenance', 'Technical Support'];

export default function Services() {
  const toast = useToast();
  const { can } = useAuth();
  const { data, loading, error, reload, refreshing } = useApi<Service[]>('/services');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const canEdit = can('invoices.create');
  const set = (p: Partial<Form>) => setForm((f) => (f ? { ...f, ...p } : f));
  const { t, ws, on } = useWorkspace();
  const [scan, setScan] = useState(false);
  const [kind, setKind] = useState('');
  const suppliers = useApi<Supplier[]>(on('purchases') ? '/suppliers' : null);
  const branches = useApi<BusinessProfile[]>('/businesses');
  const aiOn = !!useAiStatus()?.available;
  async function addSamples() {
    try {
      const r = await api<{ items: number }>('/workspace/sample-data', { body: { type: ws.businessType } });
      toast(`${r.items} sample items, customers and a supplier added: edit or delete them any time`);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const [reading, setReading] = useState(false);
  /** Photograph the product or its pack; AI suggests the name, category and barcode. */
  async function fromPhoto() {
    try {
      const image = await pickImage();
      if (!image) return;
      setReading(true);
      const p = await api<{ name: string; category: string; barcode: string; unit: string; description: string }>('/ai/scan-product', { body: { image } });
      set({ ...(p.name ? { name: p.name } : {}), ...(p.category ? { category: p.category } : {}), ...(p.barcode ? { barcode: p.barcode } : {}), ...(p.unit ? { unit: p.unit } : {}), ...(p.description ? { description: p.description } : {}) });
      toast('Filled from the photo: check before saving');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setReading(false);
    }
  }
  // opened from a scan of an unknown barcode: start a new stock item with that code
  const params = useLocalSearchParams<{ barcode?: string }>();
  useEffect(() => {
    if (params.barcode) setForm({ ...blank, barcode: params.barcode, trackStock: true, itemType: ws.itemTypes[0] ?? '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.barcode]);

  const needle = q.trim().toLowerCase();
  // variants are listed under their product
  const shown = (data ?? []).filter((s) => !s.parentId && (!kind || s.itemType === kind) && (!needle || `${s.name} ${s.category} ${s.itemType}`.toLowerCase().includes(needle)));
  const variantsOf = (id?: string) => (id ? (data ?? []).filter((s) => s.parentId === id) : []);
  const [variant, setVariant] = useState<{ label: string; price: string; barcode: string } | null>(null);
  async function addVariant() {
    if (!form?.id || !variant?.label.trim()) return;
    const price = variant.price.trim() ? parseMoney(variant.price) : parseMoney(form.price || '0');
    if (price === null) return toast('Price is not a valid amount', 'error');
    try {
      const parent = (data ?? []).find((s) => s.id === form.id)!;
      const { id: _i, onHand: _o, labelPending: _l, ...copy } = parent;
      await api('/services', { body: { ...copy, name: `${parent.name} ${variant.label.trim()}`, variantLabel: variant.label.trim(), parentId: parent.id, defaultPrice: price, barcode: variant.barcode.trim(), sku: '', packs: [], favourite: false } });
      toast(`${variant.label.trim()} added`);
      setVariant(null);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }

  const edit = (s: Service) =>
    setForm({
      id: s.id,
      name: s.name,
      category: s.category,
      description: s.description,
      price: moneyToInput(s.defaultPrice),
      unit: s.unit,
      tax: s.taxRateBp ? percentToString(s.taxRateBp) : '',
      discount: s.defaultDiscountBp ? percentToString(s.defaultDiscountBp) : '',
      status: s.status,
      itemType: s.itemType,
      custom: s.custom ?? {},
      trackStock: s.trackStock,
      sku: s.sku,
      barcode: s.barcode,
      cost: s.costPrice ? moneyToInput(s.costPrice) : '',
      reorder: s.reorderLevel ? qtyToString(s.reorderLevel) : '',
      nameUr: s.nameUr ?? '',
      mrp: s.mrp ? moneyToInput(s.mrp) : '',
      max: s.maxLevel ? qtyToString(s.maxLevel) : '',
      pack: s.packSize ? qtyToString(s.packSize) : '',
      supplierId: s.preferredSupplierId ?? null,
      batches: !!s.trackBatches,
      warnDays: s.expiryWarnDays ? String(s.expiryWarnDays) : '',
      mods: (s.modifiers ?? []).map((m) => (m.price ? `${m.name}: ${moneyToInput(m.price)}` : m.name)).join('\n'),
      section: s.kitchenSection ?? '',
      recipe: (s.recipe ?? []).map((r) => ({ itemId: r.itemId, name: r.name, qty: qtyToString(r.qty) })),
      wholesale: s.listPrices?.wholesale ? moneyToInput(s.listPrices.wholesale) : '',
      member: s.listPrices?.member ? moneyToInput(s.listPrices.member) : '',
      branch: Object.fromEntries(Object.entries(s.branchPrices ?? {}).map(([k, v]) => [k, v ? moneyToInput(v) : ''])),
      packs: (s.packs ?? []).map((p) => `${p.unit}, ${qtyToString(p.qty)}${p.price ? `, ${moneyToInput(p.price)}` : ''}`).join('\n'),
      tiers: (s.tiers ?? []).map((t) => `${qtyToString(t.minQty)}, ${moneyToInput(t.price)}`).join('\n'),
      salePrice: s.salePrice ? moneyToInput(s.salePrice) : '',
      saleFrom: s.saleFrom ?? '',
      saleTo: s.saleTo ?? '',
      favourite: !!s.favourite,
      warranty: s.warrantyMonths ? String(s.warrantyMonths) : '',
      serial: !!s.trackSerial,
      upsell: s.upsell ?? [],
      parentId: s.parentId ?? null,
      variantLabel: s.variantLabel ?? '',
      availFrom: s.availFrom ?? '',
      availTo: s.availTo ?? '',
    });

  async function save() {
    if (!form) return;
    if (!form.name.trim()) return toast(`Enter the ${lower(t('item'))} name`, 'error');
    const tax = form.tax.trim() ? parsePercent(form.tax) : 0;
    const discount = form.discount.trim() ? parsePercent(form.discount) : 0;
    const price = form.price.trim() ? parseMoney(form.price) : 0;
    if (price === null || price < 0) return toast('Default price is not a valid amount', 'error');
    if (tax === null || tax < 0 || tax > 10000 || discount === null || discount < 0 || discount > 10000) return toast('Tax and discount must be between 0 and 100%', 'error');
    setBusy(true);
    try {
      const costPrice = form.cost.trim() ? parseMoney(form.cost) : 0;
      const reorderLevel = form.reorder.trim() ? parseQty(form.reorder) : 0;
      if (costPrice === null || costPrice < 0) throw new Error('Cost price is not a valid amount');
      if (reorderLevel === null || reorderLevel < 0) throw new Error('Reorder level is not a valid quantity');
      const mrp = form.mrp.trim() ? parseMoney(form.mrp) : 0;
      if (mrp === null || mrp < 0) throw new Error('MRP is not a valid amount');
      const maxLevel = form.max.trim() ? parseQty(form.max) : 0;
      const packSize = form.pack.trim() ? parseQty(form.pack) : 0;
      if (maxLevel === null || maxLevel < 0 || packSize === null || packSize < 0) throw new Error('Maximum and pack size must be quantities');
      const expiryWarnDays = Math.max(0, Math.min(730, Math.floor(Number(form.warnDays) || 0)));
      const modifiers = form.mods
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [n, p] = l.split(':');
          return { name: n.trim().slice(0, 60), price: p ? (parseMoney(p.trim()) ?? 0) : 0 };
        });
      const recipe = form.recipe.filter((r) => r.itemId && parseQty(r.qty)).map((r) => ({ itemId: r.itemId, name: r.name, qty: parseQty(r.qty)! }));
      const money = (s: string, what: string) => {
        if (!s.trim()) return 0;
        const v = parseMoney(num(s));
        if (v === null || v < 0) throw new Error(`${what} is not a valid amount`);
        return v;
      };
      const packs = form.packs.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const [unit, qty, price] = l.split(',').map((x) => x.trim());
        const q = parseQty(qty ?? '');
        if (!unit || !q) throw new Error(`Packs: write "Carton, 12, 1500" (name, how many, price)`);
        return { unit: unit.slice(0, 30), qty: q, price: money(price ?? '', 'Pack price') };
      });
      const tiers = form.tiers.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const [qty, price] = l.split(',').map((x) => x.trim());
        const q = parseQty(qty ?? '');
        if (!q || !price) throw new Error(`Quantity prices: write "12, 95" (from this many, price each)`);
        return { minQty: q, price: money(price, 'Quantity price') };
      });
      const listPrices = { ...(form.wholesale.trim() ? { wholesale: money(form.wholesale, 'Wholesale price') } : {}), ...(form.member.trim() ? { member: money(form.member, 'Member price') } : {}) };
      const branchPrices = Object.fromEntries(Object.entries(form.branch).filter(([, v]) => v.trim()).map(([k, v]) => [k, money(v, 'Branch price')]));
      for (const t of [form.availFrom, form.availTo]) if (t.trim() && !TIME.test(t.trim())) throw new Error('Menu hours: write times like 07:00 or 23:30');
      const selling = {
        availFrom: form.availFrom.trim(),
        availTo: form.availTo.trim(), listPrices, branchPrices, packs, tiers, salePrice: money(form.salePrice, 'Sale price'), saleFrom: form.salePrice.trim() ? form.saleFrom : '', saleTo: form.salePrice.trim() ? form.saleTo : '', favourite: form.favourite, warrantyMonths: Math.max(0, Math.min(240, Math.floor(Number(form.warranty) || 0))), trackSerial: form.serial, upsell: form.upsell, parentId: form.parentId, variantLabel: form.variantLabel.trim() };
      const body = { modifiers, kitchenSection: form.section.trim(), recipe, maxLevel, packSize, preferredSupplierId: form.supplierId, trackBatches: form.batches, expiryWarnDays, nameUr: form.nameUr.trim(), mrp, trackStock: form.trackStock, sku: form.sku.trim(), barcode: form.barcode.trim(), costPrice, reorderLevel, name: form.name.trim(), category: form.category.trim(), description: form.description.trim(), defaultPrice: price, unit: form.unit.trim(), taxRateBp: tax, defaultDiscountBp: discount, status: form.status, itemType: form.itemType, custom: form.custom, ...selling };
      await api(form.id ? `/services/${form.id}` : '/services', { method: form.id ? 'PUT' : 'POST', body });
      toast(form.id ? `${t('item')} updated` : `${t('item')} added`);
      setForm(null);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <Stack.Screen options={{ title: t('items') }} />
      <SearchBar value={q} onChange={setQ} placeholder={`Search ${lower(t('items'))}`} />
      {ws.itemTypes.length > 1 && <Chips value={kind} onChange={setKind} options={[{ value: '', label: 'All' }, ...ws.itemTypes.map((x) => ({ value: x, label: x }))]} />}
      <Row gap={10}>
        {canEdit && <Btn style={{ flex: 1 }} icon="add" title={`Add ${lower(t('item'))}`} onPress={() => setForm({ ...blank, itemType: kind || ws.itemTypes[0] || '' })} />}
        {on('inventory') && <Btn style={{ flex: 1 }} kind="secondary" icon="pricetag-outline" title="Print labels" onPress={() => router.push('/labels')} />}
      </Row>
      <Loader loading={loading && !data} error={data ? '' : error} onRetry={reload}>
        {shown.length === 0 ? (
          <Empty icon="pricetags-outline" title={needle || kind ? 'Nothing matches' : `No ${lower(t('items'))} yet`} hint={needle ? undefined : `Add anything you bill for: ${EXAMPLES.slice(0, 4).join(', ')} and more.`} action={!needle && !kind && canEdit && !(data ?? []).length ? <Btn small kind="secondary" icon="sparkles-outline" title="Add sample items to try" onPress={addSamples} /> : undefined} />
        ) : (
          shown.map((s) => (
            <Card key={s.id} onPress={canEdit ? () => edit(s) : undefined} label={`Service ${s.name}`}>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt style={{ fontWeight: '700' }}>
                    {s.favourite ? '★ ' : ''}
                    {s.name}
                  </Txt>
                  {variantsOf(s.id).length > 0 && <Txt v="small">{variantsOf(s.id).length === 1 ? "1 variant" : `${variantsOf(s.id).length} variants`}: {variantsOf(s.id).map((v) => v.variantLabel).join(', ')}</Txt>}
                  <Txt v="small">
                    {[s.itemType, s.category, s.taxRateBp ? `tax ${percentToString(s.taxRateBp)}%` : '', s.defaultDiscountBp ? `discount ${percentToString(s.defaultDiscountBp)}%` : ''].filter(Boolean).join(' · ') || 'No category'}
                  </Txt>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Txt style={{ fontWeight: '700' }}>
                    {fm(s.defaultPrice)}
                    {s.unit ? ` / ${s.unit}` : ''}
                  </Txt>
                  {s.onHand !== undefined && <Txt v="small">in stock {qtyToString(s.onHand)}</Txt>}
                  {s.status === 'inactive' && <Badge status="inactive" />}
                </View>
              </Row>
            </Card>
          ))
        )}
      </Loader>

      <Sheet visible={!!form} title={form?.id ? `Edit ${lower(t('item'))}` : `New ${lower(t('item'))}`} onClose={() => setForm(null)}>
        {aiOn && !form?.id && <Btn small kind="secondary" icon="camera-outline" title="Fill from a product photo" onPress={fromPhoto} loading={reading} />}
        <Field label="Name" value={form?.name ?? ''} onChangeText={(v) => set({ name: v })} placeholder="e.g. Laboratory Testing" />
        {on('inventory') && <Field label="Name in Urdu (for labels)" value={form?.nameUr ?? ''} onChangeText={(v) => set({ nameUr: v })} textAlign="right" />}
        {ws.itemTypes.length > 1 && <Chips value={form?.itemType ?? ''} onChange={(v) => set({ itemType: v })} options={ws.itemTypes.map((x) => ({ value: x, label: x }))} />}
        <Field label="Category" value={form?.category ?? ''} onChangeText={(v) => set({ category: v })} />
        <Field label="Description" value={form?.description ?? ''} onChangeText={(v) => set({ description: v })} multiline />
        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          <Field style={{ flex: 1 }} label="Default price" money placeholder="0" value={form?.price ?? ''} onChangeText={(v) => set({ price: v })} />
          <Field style={{ flex: 1 }} label="Unit" placeholder="hour, kg, trip" value={form?.unit ?? ''} onChangeText={(v) => set({ unit: v })} autoCapitalize="none" />
        </Row>
        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          <Field style={{ flex: 1 }} label="Tax %" money placeholder="0" value={form?.tax ?? ''} onChangeText={(v) => set({ tax: v })} />
          <Field style={{ flex: 1 }} label="Default discount %" money placeholder="0" value={form?.discount ?? ''} onChangeText={(v) => set({ discount: v })} />
        </Row>
        {on('inventory') && (
          <>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Txt style={{ fontWeight: '600' }}>Keep stock</Txt>
                <Txt v="small">Count it in and out: purchases add, finalized {lower(t('invoices'))} remove</Txt>
              </View>
              <Switch accessibilityLabel="Keep stock" value={!!form?.trackStock} onValueChange={(v) => set({ trackStock: v })} />
            </Row>
            <Row gap={10} style={{ alignItems: 'flex-end' }}>
              <Field style={{ flex: 1 }} label="SKU / code" value={form?.sku ?? ''} onChangeText={(v) => set({ sku: v })} autoCapitalize="characters" />
              <Field style={{ flex: 1 }} label="Barcode" value={form?.barcode ?? ''} onChangeText={(v) => set({ barcode: v })} autoCapitalize="none" right={<IconBtn icon="barcode-outline" label="Scan barcode" onPress={() => setScan(true)} />} />
            </Row>
            <Field label="MRP (printed retail price, optional)" money placeholder="0" value={form?.mrp ?? ''} onChangeText={(v) => set({ mrp: v })} />
            {!form?.id && !form?.barcode && form?.trackStock && <Txt v="small">Leave the barcode empty to get the shop's own barcode automatically.</Txt>}
            {form?.trackStock && (
              <Row gap={10} style={{ alignItems: 'flex-start' }}>
                <Field style={{ flex: 1 }} label="Cost price" money placeholder="0" value={form?.cost ?? ''} onChangeText={(v) => set({ cost: v })} />
                <Field style={{ flex: 1 }} label="Reorder at (qty)" money placeholder="0" value={form?.reorder ?? ''} onChangeText={(v) => set({ reorder: v })} />
              </Row>
            )}
            {form?.trackStock && (
              <>
                <Row gap={10} style={{ alignItems: 'flex-start' }}>
                  <Field style={{ flex: 1 }} label="Refill up to (max)" money placeholder="0" value={form?.max ?? ''} onChangeText={(v) => set({ max: v })} />
                  <Field style={{ flex: 1 }} label="Order in packs of" money placeholder="1" value={form?.pack ?? ''} onChangeText={(v) => set({ pack: v })} />
                </Row>
                <Select<Supplier> label="Preferred supplier" value={(suppliers.data ?? []).find((x) => x.id === form?.supplierId)?.name ?? ''} placeholder="Last supplier it came from" items={(suppliers.data ?? []).filter((x) => x.status === 'active')} getKey={(x) => x.id} getLabel={(x) => x.name} onSelect={(x) => set({ supplierId: x.id })} />
                <Row style={{ justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Txt style={{ fontWeight: '600' }}>Batches and expiry</Txt>
                    <Txt v="small">Record batch and expiry when goods arrive; sell the oldest first and block expired stock</Txt>
                  </View>
                  <Switch accessibilityLabel="Batches and expiry" value={!!form?.batches} onValueChange={(v) => set({ batches: v })} />
                </Row>
                {form?.batches && <Field label="Warn this many days before expiry" keyboardType="number-pad" placeholder="Shop default (30)" value={form?.warnDays ?? ''} onChangeText={(v) => set({ warnDays: v })} />}
              </>
            )}
          </>
        )}
        {on('restaurant') && (
          <>
            <Field label="Kitchen section" value={form?.section ?? ''} onChangeText={(v) => set({ section: v })} placeholder="Kitchen, Bar, Tandoor (empty = not cooked)" />
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <Field style={{ flex: 1 }} label="On the menu from" placeholder="All day" value={form?.availFrom ?? ''} onChangeText={(v) => set({ availFrom: v.replace(/[^\d:]/g, '').slice(0, 5) })} keyboardType="numbers-and-punctuation" />
              <Field style={{ flex: 1 }} label="Until" placeholder="e.g. 11:30" value={form?.availTo ?? ''} onChangeText={(v) => set({ availTo: v.replace(/[^\d:]/g, '').slice(0, 5) })} keyboardType="numbers-and-punctuation" />
            </Row>
            <Txt v="small">Breakfast 07:00 to 11:30, dinner 18:00 to 02:00. Outside these hours the dish is hidden at the counter and on the table QR menu.</Txt>
            <Field label="Extras to choose (one per line, name: price)" value={form?.mods ?? ''} onChangeText={(v) => set({ mods: v })} multiline placeholder={'Extra cheese: 50\nLess spicy'} />
          </>
        )}
        {on('inventory') && (on('restaurant') || (form?.recipe.length ?? 0) > 0) && (
          <>
            <Txt v="label">Recipe: stock used for 1 sold</Txt>
            {form?.recipe.map((r, i) => (
              <Row key={i} gap={6} style={{ alignItems: 'flex-end' }}>
                <Txt style={{ flex: 1.4 }}>{r.name}</Txt>
                <Field style={{ flex: 1 }} label="Qty" money value={r.qty} onChangeText={(v) => set({ recipe: form.recipe.map((x, k) => (k === i ? { ...x, qty: v } : x)) })} />
                <IconBtn icon="close" label={`Remove ${r.name}`} onPress={() => set({ recipe: form.recipe.filter((_, k) => k !== i) })} />
              </Row>
            ))}
            <Select<Service> label="Add an ingredient" placeholder="Choose a stock item" value="" items={(data ?? []).filter((x) => x.trackStock && x.id !== form?.id && !form?.recipe.some((r) => r.itemId === x.id))} getKey={(x) => x.id} getLabel={(x) => x.name} getSub={(x) => x.unit} onSelect={(x) => set({ recipe: [...(form?.recipe ?? []), { itemId: x.id, name: x.name, qty: '1' }] })} />
          </>
        )}
        <Txt v="label">Selling</Txt>
        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          <Field style={{ flex: 1 }} label="Wholesale price" money placeholder="Same as retail" value={form?.wholesale ?? ''} onChangeText={(v) => set({ wholesale: v })} />
          <Field style={{ flex: 1 }} label="Member price" money placeholder="Same as retail" value={form?.member ?? ''} onChangeText={(v) => set({ member: v })} />
        </Row>
        {(branches.data?.length ?? 0) > 1 && (
          <>
            <Txt v="small">Price in each branch (leave empty for the normal price)</Txt>
            <Row gap={10} style={{ flexWrap: 'wrap', alignItems: 'flex-start' }}>
              {branches.data!.map((b) => (
                <Field key={b.id} style={{ flexGrow: 1, flexBasis: 150 }} label={b.tradingName || b.legalName} money placeholder={form?.price || 'Normal price'} value={form?.branch[b.id] ?? ''} onChangeText={(v) => set({ branch: { ...(form?.branch ?? {}), [b.id]: v } })} />
              ))}
            </Row>
          </>
        )}
        <Field label="Packs sold as one (name, how many, price)" value={form?.packs ?? ''} onChangeText={(v) => set({ packs: v })} multiline placeholder={'Carton, 12, 1500\nDozen, 12'} hint="The counter offers each pack; stock goes out in single units." />
        <Field label="Quantity prices (from how many, price each)" value={form?.tiers ?? ''} onChangeText={(v) => set({ tiers: v })} multiline placeholder={'12, 95\n50, 90'} />
        <Field label="Sale price (optional)" money placeholder="0" value={form?.salePrice ?? ''} onChangeText={(v) => set({ salePrice: v })} />
        {!!form?.salePrice.trim() && (
          <Row gap={10}>
            <View style={{ flex: 1 }}>
              <DateField label="Sale from" value={form.saleFrom} onChange={(v) => set({ saleFrom: v })} />
            </View>
            <View style={{ flex: 1 }}>
              <DateField label="Sale until" value={form.saleTo} onChange={(v) => set({ saleTo: v })} />
            </View>
          </Row>
        )}
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt style={{ flex: 1, fontWeight: '600' }}>★ Favourite (first at the counter)</Txt>
          <Switch accessibilityLabel="Favourite" value={!!form?.favourite} onValueChange={(v) => set({ favourite: v })} />
        </Row>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Txt style={{ fontWeight: '600' }}>Serial / IMEI number</Txt>
            <Txt v="small">The counter asks for it on each one sold; it prints on the receipt</Txt>
          </View>
          <Switch accessibilityLabel="Serial number" value={!!form?.serial} onValueChange={(v) => set({ serial: v })} />
        </Row>
        <Field label="Warranty (months)" keyboardType="number-pad" placeholder="None" value={form?.warranty ?? ''} onChangeText={(v) => set({ warranty: v.replace(/\D/g, '') })} />
        <Select<Service>
          label="Customers also buy (suggested at the counter)"
          placeholder={form?.upsell.length ? `${form.upsell.length} chosen · add another` : 'Choose items'}
          value=""
          items={(data ?? []).filter((x) => x.id !== form?.id && !form?.upsell.includes(x.id) && !x.parentId)}
          getKey={(x) => x.id}
          getLabel={(x) => x.name}
          onSelect={(x) => set({ upsell: [...(form?.upsell ?? []), x.id].slice(0, 6) })}
        />
        {!!form?.upsell.length && (
          <Row gap={6} style={{ flexWrap: 'wrap' }}>
            {form.upsell.map((id) => (
              <Btn key={id} small kind="secondary" icon="close" title={(data ?? []).find((x) => x.id === id)?.name ?? 'Item'} onPress={() => set({ upsell: form.upsell.filter((x) => x !== id) })} />
            ))}
          </Row>
        )}
        {form?.id && !form.parentId && (
          <>
            <Txt v="label">Variants (size, colour…)</Txt>
            {variantsOf(form.id).map((v) => (
              <Row key={v.id} style={{ justifyContent: 'space-between' }}>
                <Txt style={{ flex: 1 }}>{v.variantLabel}</Txt>
                <Txt v="small">{v.barcode}</Txt>
                <Txt style={{ fontWeight: '700', minWidth: 80, textAlign: 'right' }}>{fm(v.defaultPrice)}</Txt>
              </Row>
            ))}
            {variant ? (
              <Card style={{ gap: 8 }}>
                <Field label="Variant" value={variant.label} onChangeText={(v) => setVariant({ ...variant, label: v })} placeholder="Large / Red" autoFocus />
                <Row gap={10}>
                  <Field style={{ flex: 1 }} label="Price" money value={variant.price} onChangeText={(v) => setVariant({ ...variant, price: v })} placeholder={form.price || '0'} />
                  <Field style={{ flex: 1 }} label="Barcode" value={variant.barcode} onChangeText={(v) => setVariant({ ...variant, barcode: v })} placeholder="Automatic" />
                </Row>
                <Btn small icon="add" title="Add variant" onPress={addVariant} disabled={!variant.label.trim()} />
              </Card>
            ) : (
              <Btn small kind="secondary" icon="git-branch-outline" title="Add a variant" onPress={() => setVariant({ label: '', price: '', barcode: '' })} />
            )}
            <Txt v="small">Each variant has its own stock and barcode. The counter shows the product once and asks which.</Txt>
          </>
        )}
        {form?.parentId && <Txt v="small">Variant “{form.variantLabel}” of {(data ?? []).find((x) => x.id === form.parentId)?.name ?? 'a product'}</Txt>}
        <CustomFieldInputs entity="item" values={form?.custom ?? {}} onChange={(custom) => set({ custom })} />
        <Chips
          value={form?.status ?? 'active'}
          onChange={(v) => set({ status: v })}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'inactive', label: 'Inactive' },
          ]}
        />
        <Btn title="Save" onPress={save} loading={busy} />
      </Sheet>
      <BarcodeScanner visible={scan} onClose={() => setScan(false)} onCode={(code) => set({ barcode: code })} />
    </Screen>
  );
}
