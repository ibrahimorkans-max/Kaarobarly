import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { GarmentPreview } from '@/components/garment-preview';
import { useWide } from '@/components/responsive';
import { Btn, Card, Chips, Empty, Field, IconBtn, Loader, Row, Screen, SearchBar, Select, Sheet, Txt, confirm, fm } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useTheme, useToast } from '@/lib/app-context';
import { pickImage } from '@/lib/image';
import {
  DESIGN_CATEGORIES,
  DESIGN_COLORS,
  DESIGN_OPTIONS,
  DESIGN_OPTION_LABELS,
  blankDesign,
  describeDesign,
  garmentList,
  garmentOf,
  parseMoney,
  scaledToString,
  type BusinessProfile,
  type Design,
  type DesignConfig,
  type DesignOptionKey,
  type TailorSettings,
} from '@/lib/shared';

interface Form {
  id?: string;
  name: string;
  category: string;
  config: DesignConfig;
  image: string;
  price: string;
  description: string;
  favourite: boolean;
}
/** Options that make sense for a garment (no trouser choice on a blouse, no collar on a skirt). */
function optionsFor(garment: string): DesignOptionKey[] {
  const all = Object.keys(DESIGN_OPTIONS) as DesignOptionKey[];
  if (['trouser', 'pajama', 'shalwar', 'kids_trouser'].includes(garment)) return ['fabric', 'trouser', 'pocket', 'stitching', 'decor'];
  if (garment === 'skirt') return ['fabric', 'embroidery', 'lining', 'decor'];
  if (garment === 'waistcoat') return ['fabric', 'collar', 'buttons', 'pocket', 'embroidery', 'lining', 'stitching'];
  const women = ['blouse', 'dress', 'ladies_suit', 'abaya', 'bridal', 'kids_dress'].includes(garment);
  return all.filter((k) => (women ? k !== 'collar' || garment === 'abaya' : k !== 'neck'));
}

/** The design library, and a customizer that redraws the garment as each option is chosen. */
export default function DesignsScreen() {
  const th = useTheme();
  const toast = useToast();
  const wide = useWide();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useApi<Design[]>(`/tailor/designs?q=${encodeURIComponent(debounced)}&category=${encodeURIComponent(cat)}`);
  const settings = useApi<TailorSettings>('/tailor/settings');
  const biz = useApi<BusinessProfile[]>('/businesses');
  const custom = settings.data?.garments ?? [];
  const precision = biz.data?.[0]?.currencyPrecision ?? 2;
  const [f, setF] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Form>) => setF((x) => (x ? { ...x, ...patch } : x));
  const setOpt = (k: DesignOptionKey, v: string) => setF((x) => (x ? { ...x, config: { ...x.config, options: { ...x.config.options, [k]: v } } } : x));

  const open = (d?: Design) =>
    setF(d ? { id: d.id, name: d.name, category: d.category, config: d.config, image: d.image, price: d.price ? scaledToString(d.price, precision, true) : '', description: d.description, favourite: d.favourite } : { name: '', category: 'Shalwar Kameez', config: blankDesign(), image: '', price: '', description: '', favourite: false });

  async function save() {
    if (!f) return;
    if (!f.name.trim()) return toast('Name the design', 'error');
    setBusy(true);
    try {
      const body = { name: f.name.trim(), category: f.category, config: f.config, image: f.image, price: parseMoney(f.price, precision) ?? 0, description: f.description, favourite: f.favourite };
      await api(f.id ? `/tailor/designs/${f.id}` : '/tailor/designs', { method: f.id ? 'PUT' : 'POST', body });
      setF(null);
      list.reload();
      toast('Design saved');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!f?.id || !(await confirm('Delete design', `Delete "${f.name}"? Orders that used it keep their details.`, 'Delete'))) return;
    try {
      await api(`/tailor/designs/${f.id}`, { method: 'DELETE' });
      setF(null);
      list.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  async function toggleFav(d: Design) {
    try {
      await api(`/tailor/designs/${d.id}`, { method: 'PUT', body: { name: d.name, category: d.category, config: d.config, image: d.image, price: d.price, description: d.description, favourite: !d.favourite } });
      list.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }

  const cardW = wide ? '23%' : '47%';
  return (
    <Screen onRefresh={list.reload} footer={<Btn icon="color-palette-outline" title="Design a garment" onPress={() => open()} />}>
      <Stack.Screen options={{ title: 'Designs' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Search designs" />
      <Chips value={cat} onChange={setCat} options={[{ value: '', label: 'All' }, ...DESIGN_CATEGORIES.map((c) => ({ value: c, label: c }))]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {(list.data ?? []).length === 0 ? (
          <Empty icon="color-palette-outline" title="No designs" hint="Design a garment and save it for your customers to choose from." />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {list.data!.map((d) => (
              <Card key={d.id} onPress={() => open(d)} label={d.name} style={{ flexBasis: cardW, flexGrow: 1, alignItems: 'center', gap: 4, padding: 10 }}>
                <View style={{ position: 'absolute', right: 6, top: 6, zIndex: 2 }}>
                  <IconBtn icon={d.favourite ? 'heart' : 'heart-outline'} color={d.favourite ? th.danger : th.sub} label={d.favourite ? 'Remove from favourites' : 'Add to favourites'} onPress={() => toggleFav(d)} />
                </View>
                {d.image ? <Image source={{ uri: d.image }} style={{ width: 110, height: 165, borderRadius: 10 }} resizeMode="cover" /> : <GarmentPreview config={d.config} custom={custom} size={110} />}
                <Txt style={{ fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
                  {d.name}
                </Txt>
                <Txt v="small">{d.price ? fm(d.price) : d.category}</Txt>
              </Card>
            ))}
          </View>
        )}
      </Loader>

      <Sheet visible={!!f} title={f?.id ? 'Edit design' : 'New design'} onClose={() => setF(null)}>
        {f && (
          <>
            <View style={{ alignItems: 'center', backgroundColor: th.input, borderRadius: 14, paddingVertical: 8 }}>
              <GarmentPreview config={f.config} custom={custom} size={wide ? 220 : 170} />
              <Txt v="small" style={{ textAlign: 'center', paddingHorizontal: 10 }}>
                {describeDesign(f.config, custom)}
              </Txt>
            </View>
            <Select label="Garment" placeholder="Choose" value={garmentOf(f.config.garment, custom).name} items={garmentList(custom)} getKey={(g) => g.key} getLabel={(g) => g.name} getSub={(g) => g.group} onSelect={(g) => set({ config: { ...f.config, garment: g.key } })} />
            <Txt v="label">Colour</Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {DESIGN_COLORS.map((c) => {
                const on = c.hex === f.config.colorHex;
                return (
                  <Pressable key={c.hex} onPress={() => set({ config: { ...f.config, color: c.name, colorHex: c.hex } })} accessibilityRole="button" accessibilityLabel={c.name} accessibilityState={{ selected: on }} style={{ alignItems: 'center', gap: 3 }}>
                    <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.hex, borderWidth: on ? 3 : 1, borderColor: on ? th.primary : th.border }} />
                    <Txt v="small" style={{ fontSize: 10 }}>
                      {c.name}
                    </Txt>
                  </Pressable>
                );
              })}
            </ScrollView>
            {optionsFor(f.config.garment).map((k) => (
              <View key={k} style={{ gap: 4 }}>
                <Txt v="label">{DESIGN_OPTION_LABELS[k]}</Txt>
                <Chips value={f.config.options[k] ?? ''} onChange={(v) => setOpt(k, v)} options={DESIGN_OPTIONS[k].map((v) => ({ value: v, label: v }))} />
              </View>
            ))}
            <Field label="Notes on the design" value={f.config.notes} onChangeText={(notes) => set({ config: { ...f.config, notes } })} placeholder="e.g. contrast piping on the collar" />
            <Field label="Design name" value={f.name} onChangeText={(name) => set({ name })} placeholder="e.g. Eid special kurta" />
            <Row gap={8} style={{ alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Select label="Category" placeholder="Choose" value={f.category} items={[...DESIGN_CATEGORIES]} getKey={(c) => c} getLabel={(c) => c} onSelect={(category) => set({ category })} />
              </View>
              <Field style={{ flex: 1 }} label="Stitching price" money value={f.price} onChangeText={(price) => set({ price })} />
            </Row>
            <Field label="Description" multiline value={f.description} onChangeText={(description) => set({ description })} />
            <Row gap={8} style={{ alignItems: 'center' }}>
              {f.image ? <Image source={{ uri: f.image }} style={{ width: 56, height: 84, borderRadius: 8 }} /> : null}
              <Btn
                small
                kind="secondary"
                icon="image-outline"
                title={f.image ? 'Change photo' : 'Add a photo of the design'}
                onPress={async () => {
                  try {
                    const img = await pickImage();
                    if (img) set({ image: img });
                  } catch (e: any) {
                    toast(e.message, 'error');
                  }
                }}
              />
              {!!f.image && <Btn small kind="ghost" title="Use the drawing" onPress={() => set({ image: '' })} />}
            </Row>
            <Btn title="Save design" icon="checkmark" onPress={save} loading={busy} />
            {!!f.id && (
              <Row gap={8}>
                <Btn style={{ flex: 1 }} kind="secondary" icon="cut-outline" title="Order this" onPress={() => (setF(null), router.push({ pathname: '/tailor/order', params: { designId: f.id } }))} />
                <Btn style={{ flex: 1 }} kind="secondary" icon="sparkles-outline" title="AI preview" onPress={() => (setF(null), router.push({ pathname: '/tailor/studio', params: { designId: f.id } }))} />
              </Row>
            )}
            {!!f.id && <Btn kind="danger" icon="trash-outline" title="Delete design" onPress={remove} />}
          </>
        )}
      </Sheet>
    </Screen>
  );
}
