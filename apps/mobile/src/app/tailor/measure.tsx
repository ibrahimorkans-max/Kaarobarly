import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { Body3D } from '@/components/body-3d';
import { BodyDiagram } from '@/components/body-diagram';
import { useWide } from '@/components/responsive';
import { Btn, Card, Chips, Field, IconBtn, Loader, Notice, Row, Screen, Section, Select, Sheet, Txt, confirm, fd } from '@/components/ui';
import { NewClientSheet } from '@/components/new-client-sheet';
import { api, useApi } from '@/lib/api';
import { useTheme, useToast } from '@/lib/app-context';
import { printDoc, sharePdf } from '@/lib/pdf';
import { qrSvg } from '@/lib/qr';
import {
  BODY_SHAPES,
  BODY_VIEWS,
  FIELD_BY_KEY,
  FIT_LABELS,
  GROUP_LABELS,
  checkMeasurements,
  compareMeasurements,
  garmentList,
  garmentOf,
  parseMeasure,
  parseSpokenMeasurements,
  roundMeasure,
  showMeasure,
  toUnit,
  type BodyView,
  type BusinessProfile,
  type Client,
  type FitPreference,
  type GarmentGroup,
  type MeasureUnit,
  type MeasurementProfile,
  type MeasurementVersion,
  type TailorSettings,
} from '@/lib/shared';
import { listen, measurementHtml, sendWhatsApp, speechAvailable } from '@/lib/tailor';

type Full = MeasurementProfile & { versions: MeasurementVersion[] };
interface Form {
  clientId: string;
  garment: string;
  name: string;
  unit: MeasureUnit;
  vals: Record<string, string>;
  notes: string;
  bodyShape: string[];
  fit: FitPreference;
}
const VIEW_LABEL: Record<BodyView, string> = { front: 'Front', back: 'Back', side: 'Side' };
const num = (s: string | undefined) => (s ? parseMeasure(s) : null);
const txt = (v: number) => String(Math.round(v * 100) / 100);

/**
 * Measurement Studio: a body diagram where every measurement is a line with its value written on it.
 * Tap a line (or a row) to edit it; values update on the drawing as you type.
 */
export default function MeasureScreen() {
  const th = useTheme();
  const toast = useToast();
  const wide = useWide();
  const params = useLocalSearchParams<{ id?: string; clientId?: string; garment?: string }>();
  const [id, setId] = useState(params.id ?? '');
  const settings = useApi<TailorSettings>('/tailor/settings');
  const existing = useApi<Full>(id ? `/tailor/measurements/${id}` : null);
  const clients = useApi<Client[]>('/clients?limit=500');
  const biz = useApi<BusinessProfile[]>('/businesses');
  const custom = settings.data?.garments ?? [];
  const [f, setF] = useState<Form | null>(null);
  const [group, setGroup] = useState<GarmentGroup | 'custom'>('men');
  const [newClient, setNewClient] = useState<string | null>(null);
  const [view, setView] = useState<BodyView>('front');
  const [flat, setFlat] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<{ text: string; listening: boolean; stop?: () => void } | null>(null);
  const [heard, setHeard] = useState<{ values: Record<string, number>; unknown: string[] } | null>(null);
  const [compare, setCompare] = useState<MeasurementVersion | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [showQr, setShowQr] = useState(false);

  useEffect(() => {
    if (f) return;
    if (id && existing.data) {
      const p = existing.data;
      setF({ clientId: p.clientId, garment: p.garment, name: p.name, unit: p.unit, vals: Object.fromEntries(Object.entries(p.values).map(([k, v]) => [k, txt(v)])), notes: p.notes, bodyShape: p.bodyShape, fit: p.fit });
      const g = garmentOf(p.garment, custom);
      setGroup(g.custom ? 'custom' : g.group);
    } else if (!id && settings.data) {
      const garment = params.garment ?? 'shalwar_kameez';
      setF({ clientId: params.clientId ?? '', garment, name: '', unit: settings.data.unit, vals: {}, notes: '', bodyShape: [], fit: 'regular' });
      setGroup(garmentOf(garment, custom).custom ? 'custom' : garmentOf(garment, custom).group);
    }
  }, [existing.data, settings.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const g = f ? garmentOf(f.garment, custom) : null;
  const values = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(f?.vals ?? {})) {
      const n = num(v);
      if (n !== null) out[k] = n;
    }
    return out;
  }, [f?.vals]);
  const warnings = g && f ? checkMeasurements(g, values, f.unit) : [];
  const unusual = warnings.filter((w) => w.kind === 'unusual');
  const missing = warnings.filter((w) => w.kind === 'missing');
  const diagramFields = g ? g.fields.filter((k) => FIELD_BY_KEY[k]) : [];
  const viewsWithLines = BODY_VIEWS.filter((v) => diagramFields.some((k) => FIELD_BY_KEY[k].lines[v]));
  const client = (clients.data ?? []).find((c) => c.id === f?.clientId);
  const set = (patch: Partial<Form>) => setF((x) => (x ? { ...x, ...patch } : x));
  const setVal = (k: string, v: string) => setF((x) => (x ? { ...x, vals: { ...x.vals, [k]: v } } : x));

  function pick(k: string) {
    setSel(k);
    const fld = FIELD_BY_KEY[k];
    if (fld && !fld.lines[view]) {
      const v = BODY_VIEWS.find((x) => fld.lines[x]);
      if (v) setView(v);
    }
  }
  function step(dir: 1 | -1) {
    if (!g) return;
    const all = [...g.fields, ...(g.extra ?? [])];
    const i = sel ? all.indexOf(sel) : -1;
    const next = all[(i + dir + all.length) % all.length];
    if (next) pick(next);
  }
  function nudge(k: string, d: number) {
    if (!f) return;
    const cur = num(f.vals[k]) ?? 0;
    setVal(k, txt(Math.max(0, roundMeasure(cur + d, f.unit))));
  }
  function switchUnit(u: MeasureUnit) {
    if (!f || u === f.unit) return;
    setF({ ...f, unit: u, vals: Object.fromEntries(Object.entries(f.vals).map(([k, v]) => [k, num(v) !== null ? txt(roundMeasure(toUnit(num(v)!, f.unit, u), u)) : v])) });
  }

  function startVoice() {
    if (!g) return;
    if (!speechAvailable()) {
      setVoice({ text: '', listening: false });
      return;
    }
    const stop = listen(
      'en-PK',
      (text) => setVoice((v) => ({ ...(v ?? { listening: true }), text, listening: true })),
      (err) => {
        setVoice((v) => (v ? { ...v, listening: false } : v));
        if (err) toast(err, 'error');
      },
    );
    setVoice({ text: '', listening: true, stop });
  }
  function readVoice() {
    if (!g || !voice) return;
    voice.stop?.();
    const r = parseSpokenMeasurements(voice.text, [...g.fields]);
    if (!Object.keys(r.values).length) return toast('No measurements were understood. Say them like "Chest 40, waist 36".', 'error');
    setHeard(r);
    setVoice(null);
  }

  async function save() {
    if (!f || !g) return;
    if (!f.clientId) return toast('Choose the customer', 'error');
    const bad = Object.entries(f.vals).filter(([, v]) => v.trim() && num(v) === null);
    if (bad.length) return toast(`Check ${FIELD_BY_KEY[bad[0][0]]?.label ?? bad[0][0]}: "${bad[0][1]}" is not a number`, 'error');
    if (!Object.keys(values).length) return toast('Enter at least one measurement', 'error');
    if (unusual.length && !(await confirm('Unusual measurements', `${unusual.map((u) => u.text).join('\n')}\n\nSave anyway?`, 'Save'))) return;
    setBusy(true);
    try {
      const body = { clientId: f.clientId, garment: f.garment, name: f.name, unit: f.unit, values, notes: f.notes, bodyShape: f.bodyShape, fit: f.fit, changeNote };
      const saved = await api<Full>(id ? `/tailor/measurements/${id}` : '/tailor/measurements', { method: id ? 'PUT' : 'POST', body });
      existing.setData(saved);
      setChangeNote('');
      if (!id) {
        setId(saved.id);
        router.setParams({ id: saved.id });
      }
      toast('Measurements saved');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!id || !(await confirm('Delete measurements', 'Delete these measurements and their history?', 'Delete'))) return;
    try {
      await api(`/tailor/measurements/${id}`, { method: 'DELETE' });
      router.back();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const saved = existing.data;
  const doc = () => (saved ? measurementHtml({ ...saved, clientName: saved.clientName ?? client?.name }, biz.data?.[0] ?? null, custom) : '');

  const editor = sel && f && (
    <Card style={{ gap: 8, borderColor: th.primary, borderWidth: 1.5 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Txt style={{ fontWeight: '800', fontSize: 17 }}>{FIELD_BY_KEY[sel]?.label ?? sel}</Txt>
          {!!FIELD_BY_KEY[sel]?.ur && <Txt v="small">{FIELD_BY_KEY[sel].ur}</Txt>}
        </View>
        <IconBtn icon="chevron-back" label="Previous measurement" onPress={() => step(-1)} />
        <IconBtn icon="chevron-forward" label="Next measurement" onPress={() => step(1)} />
      </Row>
      <Row gap={8} style={{ alignItems: 'flex-end' }}>
        <IconBtn icon="remove" label="Smaller" onPress={() => nudge(sel, f.unit === 'in' ? -0.25 : -0.5)} />
        <Field
          key={sel}
          style={{ flex: 1 }}
          label={f.unit === 'in' ? 'Inches (40½ = 40.5)' : 'Centimetres'}
          autoFocus
          blurOnSubmit={false}
          selectTextOnFocus
          keyboardType="decimal-pad"
          value={f.vals[sel] ?? ''}
          onChangeText={(v) => setVal(sel, v)}
          onSubmitEditing={() => step(1)}
          returnKeyType="next"
          error={f.vals[sel]?.trim() && num(f.vals[sel]) === null ? 'Not a number' : undefined}
        />
        <IconBtn icon="add" label="Bigger" onPress={() => nudge(sel, f.unit === 'in' ? 0.25 : 0.5)} />
      </Row>
      {!!warnings.find((w) => w.key === sel && w.kind === 'unusual') && <Notice kind="warn">{warnings.find((w) => w.key === sel && w.kind === 'unusual')!.text}</Notice>}
    </Card>
  );

  const list = g && f && (
    <Card style={{ gap: 2 }}>
      {[...g.fields, ...(g.extra ?? [])].map((k) => {
        const fld = FIELD_BY_KEY[k];
        const on = sel === k;
        const w = warnings.find((x) => x.key === k && x.kind === 'unusual');
        return (
          <Pressable key={k} onPress={() => pick(k)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 8, borderRadius: 10, backgroundColor: on ? th.primarySoft : 'transparent' }}>
            <View style={{ flex: 1 }}>
              <Txt style={{ fontWeight: on ? '800' : '600' }}>{fld?.label ?? k}</Txt>
              {!!fld?.ur && (
                <Txt v="small" style={{ textAlign: 'left', writingDirection: 'ltr' }}>
                  {fld.ur}
                </Txt>
              )}
            </View>
            <Txt style={{ fontWeight: '800', fontSize: 16, minWidth: 64, textAlign: 'right' }} color={w ? th.warn : values[k] ? th.text : th.sub}>
              {values[k] ? showMeasure(values[k], f.unit) : '–'}
            </Txt>
          </Pressable>
        );
      })}
    </Card>
  );

  const diagram = f && g && (
    <View style={{ gap: 8 }}>
      {viewsWithLines.length > 0 ? (
        <>
          <Row gap={8} style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <Chips value={view} onChange={setView} options={(flat ? viewsWithLines : BODY_VIEWS).map((v) => ({ value: v, label: VIEW_LABEL[v] }))} />
            <Chips value={flat ? 'flat' : '3d'} onChange={(v) => setFlat(v === 'flat')} options={[{ value: '3d', label: '3D' }, { value: 'flat', label: 'Flat' }]} />
          </Row>
          {flat ? (
            <BodyDiagram view={view} fields={diagramFields} values={values} unit={f.unit} selected={sel} warn={unusual.map((u) => u.key)} onSelect={pick} height={wide ? 560 : 440} />
          ) : (
            <Body3D view={view} fields={diagramFields} values={values} unit={f.unit} selected={sel} warn={unusual.map((u) => u.key)} onSelect={pick} height={wide ? 600 : 480} />
          )}
          {!flat && <Txt v="small">Drag to turn the body, scroll or pinch to zoom. Tap a line or label to enter that measurement.</Txt>}
        </>
      ) : (
        <Notice>This template uses your own measurement names, so it has no body diagram. Fill them in the list.</Notice>
      )}
    </View>
  );

  return (
    <Screen
      footer={
        <Row gap={8}>
          {!!saved && <Btn style={{ flex: 1 }} kind="secondary" icon="cut-outline" title="New order" onPress={() => router.push({ pathname: '/tailor/order', params: { clientId: saved.clientId, profileId: saved.id } })} />}
          <Btn style={{ flex: 1 }} icon="checkmark" title={id ? 'Save changes' : 'Save'} onPress={save} loading={busy} />
        </Row>
      }>
      <Stack.Screen options={{ title: 'Measurement Studio' }} />
      <Loader loading={!f} error={existing.error || settings.error} onRetry={() => (existing.reload(), settings.reload())}>
        {f && g && (
          <>
            <Select<Client>
              label="Customer"
              placeholder="Choose or add a customer"
              value={client?.name ?? existing.data?.clientName ?? ''}
              items={clients.data ?? []}
              getKey={(c) => c.id}
              getLabel={(c) => c.name}
              getSub={(c) => c.phone}
              onSelect={(c) => set({ clientId: c.id })}
              onAdd={(typed) => setNewClient(typed)}
              addLabel="Add customer"
            />
            <Chips value={group} onChange={setGroup} options={[...(['men', 'women', 'kids'] as GarmentGroup[]).map((x) => ({ value: x, label: GROUP_LABELS[x] })), ...(custom.length ? [{ value: 'custom' as const, label: 'My templates' }] : [])]} />
            <Chips
              value={f.garment}
              onChange={(garment) => {
                set({ garment });
                setSel(null);
                setView('front');
              }}
              options={garmentList(custom)
                .filter((x) => (group === 'custom' ? x.custom : !x.custom && x.group === group))
                .map((x) => ({ value: x.key, label: x.name }))}
            />
            <Row gap={8} style={{ alignItems: 'flex-end' }}>
              <Field style={{ flex: 1 }} label="Profile name (optional)" placeholder="e.g. Eid suit, wedding" value={f.name} onChangeText={(name) => set({ name })} />
              <Chips value={f.unit} onChange={switchUnit} options={[{ value: 'in', label: 'inch' }, { value: 'cm', label: 'cm' }]} />
            </Row>
            <Row gap={8}>
              <Btn style={{ flex: 1 }} small kind="secondary" icon="mic-outline" title={speechAvailable() ? 'Speak measurements' : 'Say or type them'} onPress={startVoice} />
              {!!saved?.versions.length && <Btn style={{ flex: 1 }} small kind="secondary" icon="git-compare-outline" title="Compare with before" onPress={() => setCompare(saved.versions[0])} />}
            </Row>

            {wide ? (
              <Row gap={16} style={{ alignItems: 'flex-start' }}>
                <View style={{ flex: 1.2 }}>{diagram}</View>
                <View style={{ flex: 1, gap: 10 }}>
                  {editor}
                  {list}
                </View>
              </Row>
            ) : (
              <>
                {diagram}
                {editor}
                {list}
              </>
            )}

            {unusual.length > 0 && <Notice kind="warn">{unusual.map((u) => u.text).join('\n')}</Notice>}
            {missing.length > 0 && Object.keys(values).length > 0 && <Notice>{`Still to take: ${missing.map((m) => FIELD_BY_KEY[m.key]?.label ?? m.key).join(', ')}`}</Notice>}

            <Section title="Fit and body">
              <Chips value={f.fit} onChange={(fit) => set({ fit })} options={(Object.keys(FIT_LABELS) as FitPreference[]).map((x) => ({ value: x, label: FIT_LABELS[x] }))} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {BODY_SHAPES.map((s) => {
                  const on = f.bodyShape.includes(s);
                  return (
                    <Pressable key={s} onPress={() => set({ bodyShape: on ? f.bodyShape.filter((x) => x !== s) : [...f.bodyShape, s] })} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 18, borderWidth: 1, borderColor: on ? th.primary : th.border, backgroundColor: on ? th.primarySoft : th.card }}>
                      <Txt v="small" color={on ? th.primary : th.text} style={{ fontWeight: '600' }}>
                        {s}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
              <Field label="Notes for the cutting master" multiline value={f.notes} onChangeText={(notes) => set({ notes })} placeholder="e.g. left shoulder lower, prefers short kameez" />
              {!!id && <Field label="Why did it change? (kept in history)" value={changeNote} onChangeText={setChangeNote} placeholder="e.g. lost weight" />}
            </Section>

            {!!saved && (
              <Section title="Share">
                <Row gap={8} style={{ flexWrap: 'wrap' }}>
                  <Btn small kind="secondary" icon="print-outline" title="Print" onPress={() => printDoc(doc(), 'A5').catch((e) => toast(e.message, 'error'))} />
                  <Btn small kind="secondary" icon="share-outline" title="PDF" onPress={() => sharePdf(doc(), 'A5', 'Measurements').catch((e) => toast(e.message, 'error'))} />
                  <Btn small kind="secondary" icon="qr-code-outline" title="QR" onPress={() => setShowQr(true)} />
                  <Btn
                    small
                    kind="secondary"
                    icon="logo-whatsapp"
                    title="WhatsApp"
                    onPress={() => {
                      const lines = Object.entries(saved.values).map(([k, v]) => `${FIELD_BY_KEY[k]?.label ?? k}: ${showMeasure(v, saved.unit)}`).join('\n');
                      sendWhatsApp(client?.whatsapp || client?.phone || '', `${saved.clientName ?? ''} – ${g.name} measurements (${fd(saved.takenOn)}):\n${lines}\n${biz.data?.[0]?.tradingName || biz.data?.[0]?.legalName || ''}`);
                    }}
                  />
                  <Btn small kind="danger" icon="trash-outline" title="Delete" onPress={remove} />
                </Row>
              </Section>
            )}
          </>
        )}
      </Loader>

      <Sheet visible={!!voice} title="Voice entry" onClose={() => (voice?.stop?.(), setVoice(null))}>
        <Txt v="small">{voice?.listening ? 'Listening… say "Chest 40, waist 36, shoulder 18, sleeve 24".' : 'Tap the microphone on your keyboard and speak, or type: "Chest 40, waist 36 and a half, shoulder 18".'}</Txt>
        <Field label="What was heard" multiline value={voice?.text ?? ''} onChangeText={(text) => setVoice((v) => (v ? { ...v, text } : v))} placeholder="Chest 40, waist 36, shoulder 18, sleeve 24" />
        <Btn title="Read the measurements" icon="list-outline" onPress={readVoice} />
      </Sheet>

      <Sheet visible={!!heard} title="Is this right?" onClose={() => setHeard(null)}>
        {heard && f && (
          <>
            <Txt v="small">Check each value before it goes into the book.</Txt>
            {Object.entries(heard.values).map(([k, v]) => (
              <Row key={k} style={{ justifyContent: 'space-between' }}>
                <Txt>{FIELD_BY_KEY[k]?.label ?? k}</Txt>
                <Txt style={{ fontWeight: '800' }}>
                  {showMeasure(v, f.unit)}
                  {f.vals[k] && num(f.vals[k]) !== v ? `  (was ${showMeasure(num(f.vals[k])!, f.unit)})` : ''}
                </Txt>
              </Row>
            ))}
            {heard.unknown.length > 0 && <Notice kind="warn">{`Not understood: ${heard.unknown.join(' · ')}`}</Notice>}
            <Btn
              title="Use these values"
              icon="checkmark"
              onPress={() => {
                setF((x) => (x ? { ...x, vals: { ...x.vals, ...Object.fromEntries(Object.entries(heard.values).map(([k, v]) => [k, txt(v)])) } } : x));
                setHeard(null);
              }}
            />
          </>
        )}
      </Sheet>

      <Sheet visible={!!compare} title="Compare with before" onClose={() => setCompare(null)}>
        {compare && saved && (
          <>
            <Chips value={compare.id} onChange={(vid) => setCompare(saved.versions.find((v) => v.id === vid) ?? null)} options={saved.versions.slice(0, 6).map((v) => ({ value: v.id, label: fd(v.at.slice(0, 10)) }))} />
            {!!compare.note && <Txt v="small">{`Changed because: ${compare.note}${compare.by ? ` · ${compare.by}` : ''}`}</Txt>}
            {(() => {
              const before = Object.fromEntries(Object.entries(compare.values).map(([k, v]) => [k, roundMeasure(toUnit(v, compare.unit, saved.unit), saved.unit)]));
              const rows = compareMeasurements(before, saved.values);
              return rows.length ? (
                rows.map((r) => (
                  <Row key={r.key} style={{ justifyContent: 'space-between' }}>
                    <Txt style={{ flex: 1 }}>{FIELD_BY_KEY[r.key]?.label ?? r.key}</Txt>
                    <Txt v="small">{r.before !== undefined ? showMeasure(r.before, saved.unit) : '–'} → </Txt>
                    <Txt style={{ fontWeight: '800', minWidth: 60, textAlign: 'right' }}>{r.after !== undefined ? showMeasure(r.after, saved.unit) : '–'}</Txt>
                    <Txt style={{ minWidth: 56, textAlign: 'right', fontWeight: '700' }} color={r.diff > 0 ? th.warn : th.info}>
                      {r.before !== undefined && r.after !== undefined ? `${r.diff > 0 ? '+' : ''}${Math.round(r.diff * 100) / 100}` : ''}
                    </Txt>
                  </Row>
                ))
              ) : (
                <Txt>No differences.</Txt>
              );
            })()}
          </>
        )}
      </Sheet>

      <Sheet visible={showQr} title="Measurement QR" onClose={() => setShowQr(false)}>
        {!!saved && (
          <View style={{ alignItems: 'center', gap: 8 }}>
            <SvgXml xml={qrSvg(`TIJAR-M:${saved.id}`, 220)} width={220} height={220} />
            <Txt v="small" style={{ textAlign: 'center' }}>Scan this in the measurement book to open {saved.clientName}'s measurements. It holds only a code, no sizes.</Txt>
          </View>
        )}
      </Sheet>
      <NewClientSheet
        name={newClient}
        onClose={() => setNewClient(null)}
        onSaved={(c) => {
          clients.setData([c, ...(clients.data ?? [])]);
          setF((x) => x && { ...x, clientId: c.id });
        }}
      />
    </Screen>
  );
}
