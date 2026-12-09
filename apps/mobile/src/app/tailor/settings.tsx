import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Btn, Card, Chips, Empty, Field, IconBtn, Loader, Row, Screen, Section, Sheet, Txt } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useTheme, useToast } from '@/lib/app-context';
import { router } from 'expo-router';
import { CARD_THEMES, CARD_THEME_KEYS, GARMENTS, GROUP_LABELS, MEASURE_FIELDS, fieldIdFor, type BusinessProfile, type CardTheme, type GarmentGroup, type GarmentTemplate, type MeasureUnit, type TailorSettings } from '@/lib/shared';
import { printDoc } from '@/lib/pdf';
import { cardSlipHtml, sampleOrder } from '@/lib/tailor-card';

/** The shop's own garment templates (with their own measurement names), the default unit and delivery time. */
export default function TailorSettingsScreen() {
  const th = useTheme();
  const toast = useToast();
  const s = useApi<TailorSettings>('/tailor/settings');
  const [unit, setUnit] = useState<MeasureUnit>('in');
  const [days, setDays] = useState('7');
  const [theme, setTheme] = useState<CardTheme>('noir');
  const [tagline, setTagline] = useState('');
  const biz = useApi<BusinessProfile[]>('/businesses');
  const b = biz.data?.[0] ?? null;
  const [garments, setGarments] = useState<GarmentTemplate[]>([]);
  const [edit, setEdit] = useState<{ i: number; g: GarmentTemplate; extra: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!s.data) return;
    setUnit(s.data.unit);
    setDays(String(s.data.deliveryDays));
    setTheme(s.data.cardTheme ?? 'noir');
    setTagline(s.data.cardTagline ?? '');
    setGarments(s.data.garments);
  }, [s.data]);

  async function save(list = garments) {
    setBusy(true);
    try {
      const out = await api<TailorSettings>('/tailor/settings', { method: 'PUT', body: { garments: list, unit, deliveryDays: Math.max(0, Math.min(120, Number(days) || 0)), cardTheme: theme, cardTagline: tagline } });
      s.setData(out);
      setEdit(null);
      toast('Saved');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  function commit() {
    if (!edit) return;
    const g = { ...edit.g, name: edit.g.name.trim() };
    if (!g.name) return toast('Name the template', 'error');
    if (!g.fields.length && !g.extra?.length) return toast('Choose at least one measurement', 'error');
    const key = g.key || `my_${fieldIdFor(g.name, [...GARMENTS.map((x) => x.key), ...garments.map((x) => x.key)])}`;
    const list = edit.i >= 0 ? garments.map((x, j) => (j === edit.i ? { ...g, key } : x)) : [...garments, { ...g, key }];
    setGarments(list);
    void save(list);
  }

  return (
    <Screen footer={<Btn title="Save" icon="checkmark" loading={busy} onPress={() => save()} />}>
      <Stack.Screen options={{ title: 'Tailoring settings' }} />
      <Loader loading={!s.data} error={s.error} onRetry={s.reload}>
        <Section title="Defaults">
          <Txt v="label">Measure in</Txt>
          <Chips value={unit} onChange={setUnit} options={[{ value: 'in', label: 'Inches' }, { value: 'cm', label: 'Centimetres' }]} />
          <Field label="Usual days to delivery" keyboardType="number-pad" value={days} onChangeText={setDays} />
        </Section>
        <Section title="Card slip">
          <Txt v="small">The slip prints as a fold-over business card: your shop on the front, the customer's dates, price and tracking QR on the back.</Txt>
          <Txt v="label">Colours</Txt>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {CARD_THEME_KEYS.map((k) => {
              const c = CARD_THEMES[k];
              const on = theme === k;
              return (
                <Pressable
                  key={k}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={c.name}
                  onPress={() => setTheme(k)}
                  style={{ width: 104, borderRadius: 12, borderWidth: 2, borderColor: on ? th.primary : th.border, overflow: 'hidden', backgroundColor: th.card }}>
                  <View style={{ height: 46, backgroundColor: c.bg1, padding: 6, justifyContent: 'space-between' }}>
                    <View style={{ height: 5, borderRadius: 2, backgroundColor: c.tape }} />
                    <View style={{ height: 7, width: '70%', borderRadius: 2, backgroundColor: c.ink, opacity: 0.9 }} />
                    <View style={{ height: 4, width: '45%', borderRadius: 2, backgroundColor: c.accent }} />
                  </View>
                  <Txt v="small" style={{ padding: 6, fontWeight: on ? '800' : '600' }}>
                    {c.name}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
          <Field label="Line under your shop name" value={tagline} onChangeText={setTagline} maxLength={60} placeholder="e.g. Perfect fit, every time" />
          <Card style={{ gap: 4 }}>
            <Txt style={{ fontWeight: '700' }}>{b?.tradingName || b?.legalName || 'Your shop'}</Txt>
            <Txt v="small">Owner: {b?.ownerName || 'not set'} · WhatsApp: {b?.whatsapp || b?.phone || 'not set'}</Txt>
            <Txt v="small">Address: {b?.address || 'not set'}</Txt>
            {(!b?.ownerName || !(b?.whatsapp || b?.phone) || !b?.address) && <Txt v="small" color={th.warn}>Fill these in Business details so they print on the card.</Txt>}
            <Row gap={8} style={{ marginTop: 4, flexWrap: 'wrap' }}>
              <Btn small icon="eye-outline" title="Preview card" onPress={() => printDoc(cardSlipHtml(sampleOrder(b?.currency || 'PKR', b?.currencyPrecision ?? 0), b, { theme, tagline }), 'A4').catch((e) => toast(e.message, 'error'))} />
              {b && <Btn small kind="secondary" icon="create-outline" title="Business details" onPress={() => router.push({ pathname: '/business/edit', params: { id: b.id } })} />}
            </Row>
          </Card>
        </Section>
        <Section title="My garment templates" action={<Btn small kind="ghost" icon="add" title="Template" onPress={() => setEdit({ i: -1, g: { key: '', name: '', ur: '', group: 'men', fields: ['chest', 'waist', 'shoulder'], extra: [] }, extra: '' })} />}>
          {garments.length === 0 ? (
            <Empty icon="shirt-outline" title="Only the built-in garments" hint="Add your own garment with the measurements you take, including ones with your own names." />
          ) : (
            garments.map((g, i) => (
              <Card key={g.key} onPress={() => setEdit({ i, g, extra: '' })} label={g.name} style={{ gap: 2 }}>
                <Txt style={{ fontWeight: '700' }}>{g.name}</Txt>
                <Txt v="small">{[...g.fields.map((k) => MEASURE_FIELDS.find((f) => f.key === k)?.label ?? k), ...(g.extra ?? [])].join(', ')}</Txt>
              </Card>
            ))
          )}
        </Section>
      </Loader>

      <Sheet visible={!!edit} title={edit?.i === -1 ? 'New template' : 'Edit template'} onClose={() => setEdit(null)}>
        {edit && (
          <>
            <Field label="Garment name" value={edit.g.name} onChangeText={(name) => setEdit({ ...edit, g: { ...edit.g, name } })} placeholder="e.g. Angrakha, Gown" />
            <Field label="Name in Urdu (optional)" value={edit.g.ur} onChangeText={(ur) => setEdit({ ...edit, g: { ...edit.g, ur } })} />
            <Chips value={edit.g.group} onChange={(group: GarmentGroup) => setEdit({ ...edit, g: { ...edit.g, group } })} options={(['men', 'women', 'kids'] as GarmentGroup[]).map((x) => ({ value: x, label: GROUP_LABELS[x] }))} />
            <Txt v="label">Measurements on the body diagram</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {MEASURE_FIELDS.map((f) => {
                const on = edit.g.fields.includes(f.key);
                return (
                  <Pressable key={f.key} onPress={() => setEdit({ ...edit, g: { ...edit.g, fields: on ? edit.g.fields.filter((k) => k !== f.key) : [...edit.g.fields, f.key] } })} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 16, borderWidth: 1, borderColor: on ? th.primary : th.border, backgroundColor: on ? th.primarySoft : th.card }}>
                    <Txt v="small" color={on ? th.primary : th.text} style={{ fontWeight: '600' }}>
                      {f.label}
                    </Txt>
                  </Pressable>
                );
              })}
            </View>
            <Txt v="label">Your own measurements</Txt>
            {(edit.g.extra ?? []).map((x, j) => (
              <Row key={x} style={{ justifyContent: 'space-between' }}>
                <Txt>{x}</Txt>
                <IconBtn icon="close" label={`Remove ${x}`} onPress={() => setEdit({ ...edit, g: { ...edit.g, extra: (edit.g.extra ?? []).filter((_, k) => k !== j) } })} />
              </Row>
            ))}
            <Row gap={8} style={{ alignItems: 'flex-end' }}>
              <Field style={{ flex: 1 }} label="Add a measurement" value={edit.extra} onChangeText={(extra) => setEdit({ ...edit, extra })} placeholder="e.g. Pocket depth" />
              <Btn
                small
                kind="secondary"
                title="Add"
                onPress={() => {
                  const v = edit.extra.trim();
                  if (!v || (edit.g.extra ?? []).includes(v)) return;
                  setEdit({ ...edit, extra: '', g: { ...edit.g, extra: [...(edit.g.extra ?? []), v] } });
                }}
              />
            </Row>
            <Btn title="Save template" icon="checkmark" loading={busy} onPress={commit} />
            {edit.i >= 0 && (
              <Btn
                kind="danger"
                icon="trash-outline"
                title="Delete template"
                onPress={() => {
                  const list = garments.filter((_, j) => j !== edit.i);
                  setGarments(list);
                  void save(list);
                }}
              />
            )}
          </>
        )}
      </Sheet>
    </Screen>
  );
}
