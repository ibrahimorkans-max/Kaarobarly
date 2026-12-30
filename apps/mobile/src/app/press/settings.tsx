import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Check, useAct } from '@/components/press';
import { Btn, Card, Chips, Field, IconBtn, Loader, Row, Screen, Section, Sheet, Txt, fm } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { parseDec } from '@/lib/press';
import { FINISH_UNIT_LABELS, MACHINE_TYPE_LABELS, PRESS_CUSTOMER_LABELS, PRESS_CUSTOMER_TYPES, moneyToInput, newMachine, parseMoney, type BusinessProfile, type FinishUnit, type MachineType, type PressMachine, type PressSettings } from '@/lib/shared';

const NUMS: [keyof PressMachine, string, MachineType[]][] = [
  ['maxW', 'Biggest width (in)', ['offset', 'digital', 'large']], ['maxH', 'Biggest height (in)', ['offset', 'digital']], ['gripper', 'Gripper (in)', ['offset']], ['colours', 'Colours', ['offset', 'digital']], ['speed', 'Speed an hour', ['offset', 'digital', 'large']],
  ['setupMinutes', 'Setup minutes', ['offset', 'digital', 'large']], ['setupSheets', 'Setup sheets', ['offset', 'digital']], ['wastePct', 'Waste %', ['offset', 'digital', 'large']], ['minImpressions', 'Minimum impressions', ['offset']],
];
const RUN: Record<MachineType, string> = { offset: 'Printing per 1,000 per colour', digital: 'Price per side', large: 'Price per square foot' };
type MachineDraft = { m: PressMachine; n: Record<string, string>; isNew: boolean };
const draftOf = (m: PressMachine, isNew = false): MachineDraft => ({ m, isNew, n: { ...Object.fromEntries(NUMS.map(([k]) => [k, m[k] ? String(m[k]) : ''])), hourly: m.hourly ? moneyToInput(m.hourly) : '', platePrice: m.platePrice ? moneyToInput(m.platePrice) : '', runPrice: m.runPrice ? moneyToInput(m.runPrice) : '' } });

/** Machines, finishing rates and the limits after which a manager is asked. */
export default function PressSettingsScreen() {
  const toast = useToast();
  const { can } = useAuth();
  const d = useApi<PressSettings>('/press/settings');
  const shops = useApi<BusinessProfile[]>('/businesses');
  const act = useAct(d.reload);
  const [s, setS] = useState<PressSettings | null>(null);
  const [n, setN] = useState<Record<string, string>>({});
  const [machine, setMachine] = useState<MachineDraft | null>(null);
  const [fin, setFin] = useState<{ name: string; unit: FinishUnit; rate: string; min: string }[]>([]);
  const [parents, setParents] = useState('');
  useEffect(() => {
    if (!d.data) return;
    const x = d.data;
    setS(x);
    setFin(x.finishing.map((f) => ({ name: f.name, unit: f.unit, rate: f.rate ? String(f.rate / 100) : '', min: f.min ? moneyToInput(f.min) : '' })));
    setParents(x.parents.map((p) => `${p.w}x${p.h}`).join(', '));
    setN({ overheadPct: String(x.overheadPct), marginPct: String(x.marginPct), minMarginPct: String(x.minMarginPct), tax: x.taxBp ? String(x.taxBp / 100) : '', quoteDays: String(x.quoteDays), bleed: String(x.bleed), minOrder: x.minOrder ? moneyToInput(x.minOrder) : '', billTolerance: x.billTolerance ? moneyToInput(x.billTolerance) : '', ...Object.fromEntries(PRESS_CUSTOMER_TYPES.map((t) => [`a_${t}`, x.advancePct[t] ? String(x.advancePct[t]) : ''])) });
  }, [d.data]);
  const v = (k: string) => parseDec(n[k] ?? '') ?? 0;
  const text = (k: string, label: string, money = false) => <Field key={k} style={{ flex: 1, minWidth: 130 }} label={label} money={money} keyboardType="decimal-pad" value={n[k] ?? ''} onChangeText={(x) => setN({ ...n, [k]: x })} placeholder="0" />;

  function save() {
    if (!s) return;
    const sheets = parents.split(',').map((p) => p.trim()).filter(Boolean).map((p) => p.split(/\s*[x×*]\s*/i).map(Number));
    if (sheets.some((p) => p.length !== 2 || !p.every((x) => x > 0))) return toast('Write sheet sizes like 23x36, 20x30', 'error');
    act.run('/press/settings', {
      ...s, parents: sheets.map(([w, h]) => ({ w, h })), finishing: fin.filter((f) => f.name.trim()).map((f) => ({ name: f.name, unit: f.unit, rate: Math.round((parseDec(f.rate) ?? 0) * 10_000) / 100, min: parseMoney(f.min) ?? 0 })), overheadPct: v('overheadPct'), marginPct: v('marginPct'), minMarginPct: v('minMarginPct'), taxBp: Math.round(v('tax') * 100), quoteDays: v('quoteDays') || 15, bleed: v('bleed'),
      minOrder: parseMoney(n.minOrder ?? '') ?? 0, billTolerance: parseMoney(n.billTolerance ?? '') ?? 0, advancePct: Object.fromEntries(PRESS_CUSTOMER_TYPES.map((t) => [t, v(`a_${t}`)])),
    }, { method: 'PUT', ok: 'Settings saved' });
  }
  function keepMachine() {
    if (!machine || !s) return;
    if (!machine.m.name.trim()) return toast('Name every machine', 'error');
    const m = { ...machine.m, ...Object.fromEntries(NUMS.map(([k]) => [k, parseDec(machine.n[k]) ?? 0])), colours: Math.max(1, parseDec(machine.n.colours) ?? 4), hourly: parseMoney(machine.n.hourly) ?? 0, platePrice: parseMoney(machine.n.platePrice) ?? 0, runPrice: parseMoney(machine.n.runPrice) ?? 0 } as PressMachine;
    setS({ ...s, machines: machine.isNew ? [...s.machines, m] : s.machines.map((x) => (x.id === m.id ? m : x)) });
    setMachine(null);
  }
  const mm = machine;
  const mField = (k: string, label: string, money = false) => <Field key={k} style={{ flex: 1, minWidth: 130 }} label={label} money={money} keyboardType="decimal-pad" value={mm?.n[k] ?? ''} onChangeText={(x) => mm && setMachine({ ...mm, n: { ...mm.n, [k]: x } })} placeholder="0" />;

  return (
    <Screen footer={<Btn title="Save settings" loading={act.busy} onPress={save} />}>
      <Stack.Screen options={{ title: 'Press settings' }} />
      <Loader loading={!s && d.loading} error={s ? '' : d.error} onRetry={d.reload}>
        {s && (
          <>
            <Section title="Machines" action={<Btn small kind="ghost" icon="add" title="Add machine" onPress={() => setMachine(draftOf(newMachine(`m${Date.now().toString(36)}`), true))} />}>
              {!s.machines.length && <Txt v="sub">No machines. That is fine if all your work goes to vendors.</Txt>}
              {s.machines.map((m) => (
                <Card key={m.id} label={m.name} onPress={() => setMachine(draftOf(m))}>
                  <Row>
                    <Txt style={{ flex: 1, fontWeight: '700' }}>{`${m.name} · ${m.maxW}${m.maxH ? ` × ${m.maxH}` : ''} in`}</Txt>
                    <Txt v="small">{fm(m.runPrice)}</Txt>
                    <IconBtn icon="trash-outline" label="Remove machine" onPress={() => setS({ ...s, machines: s.machines.filter((x) => x.id !== m.id) })} />
                  </Row>
                </Card>
              ))}
            </Section>
            <Section title="Finishing rates (our cost)">
              <Card>
                {fin.map((f, i) => {
                  const set = (x: Partial<typeof f>) => setFin(fin.map((y, k) => (k === i ? { ...y, ...x } : y)));
                  return (
                    <Card key={i} style={{ padding: 12 }}>
                      <Row gap={8} style={{ alignItems: 'flex-end' }}>
                        <Field style={{ flex: 2 }} label="Finishing" value={f.name} onChangeText={(name) => set({ name })} />
                        <Field style={{ flex: 1 }} label="Rate" money keyboardType="decimal-pad" value={f.rate} onChangeText={(rate) => set({ rate })} />
                        <Field style={{ flex: 1 }} label="Minimum charge" money keyboardType="decimal-pad" value={f.min} onChangeText={(min) => set({ min })} />
                        <IconBtn icon="close" label="Remove finishing" onPress={() => setFin(fin.filter((_y, k) => k !== i))} />
                      </Row>
                      <Chips value={f.unit} onChange={(unit) => set({ unit })} options={(Object.keys(FINISH_UNIT_LABELS) as FinishUnit[]).map((k) => ({ value: k, label: FINISH_UNIT_LABELS[k] }))} />
                    </Card>
                  );
                })}
                <Btn small kind="ghost" icon="add" title="Add finishing" onPress={() => setFin([...fin, { name: '', unit: 'pc', rate: '', min: '' }])} />
                <Field label="Paper sheet sizes (inches)" value={parents} onChangeText={setParents} placeholder="23x36, 20x30" />
              </Card>
            </Section>
            <Section title="Prices and approval">
              <Card>
                <Row gap={10} style={{ flexWrap: 'wrap' }}>
                  {text('overheadPct', 'Overhead %')}
                  {text('marginPct', 'Usual profit %')}
                  {text('minMarginPct', 'Ask a manager below profit %')}
                  {text('minOrder', 'Smallest order', true)}
                  {text('tax', 'Tax %')}
                  {text('billTolerance', 'Vendor bill may differ by', true)}
                </Row>
                <Chips value={s.marginOn} onChange={(marginOn) => setS({ ...s, marginOn })} options={[{ value: 'price', label: 'Profit % of price' }, { value: 'cost', label: 'Profit % on cost' }]} />
                <Check label="Customer pays before delivery" value={s.payBeforeDispatch} onChange={(payBeforeDispatch) => setS({ ...s, payBeforeDispatch })} />
              </Card>
            </Section>
            <Section title="Advance needed %">
              <Card>
                <Row gap={10} style={{ flexWrap: 'wrap' }}>
                  {PRESS_CUSTOMER_TYPES.map((t) => text(`a_${t}`, PRESS_CUSTOMER_LABELS[t]))}
                </Row>
              </Card>
            </Section>
            <Section title="Documents">
              <Card>
                <Row gap={10}>
                  {text('quoteDays', 'Quotation valid for days')}
                  {text('bleed', 'Bleed (in)')}
                </Row>
                <Field label="Quotation terms" value={s.terms} onChangeText={(terms) => setS({ ...s, terms })} multiline />
                <Txt v="label">Language of messages and documents</Txt>
                <Chips value={s.docLang} onChange={(docLang) => setS({ ...s, docLang })} options={[{ value: 'en', label: 'English' }, { value: 'ur', label: 'اردو' }]} />
                {(shops.data ?? []).map((b) => (
                  <Field key={b.id} label={`Branch code in job numbers: ${b.tradingName || b.legalName}`} autoCapitalize="characters" value={s.codes[b.id] ?? ''} onChangeText={(c) => setS({ ...s, codes: { ...s.codes, [b.id]: c.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) } })} placeholder="LHR" />
                ))}
              </Card>
            </Section>
            {can('users.manage') && (
              <Section title="Staff roles">
                <Card>
                  <Txt v="sub">Adds ready roles: press operator, quality checker, rider, storekeeper and vendor coordinator. They never see prices. Give them to people under Team.</Txt>
                  <Btn small kind="secondary" title="Add press roles" loading={act.busy} onPress={() => act.run('/press/roles', {}, { ok: 'Roles added' })} />
                </Card>
              </Section>
            )}
          </>
        )}
      </Loader>
      <Sheet visible={!!mm} title={mm?.isNew ? 'Add machine' : 'Edit machine'} onClose={() => setMachine(null)}>
        {mm && (
          <>
            <Field label="Name" value={mm.m.name} onChangeText={(name) => setMachine({ ...mm, m: { ...mm.m, name } })} placeholder="Heidelberg GTO" />
            <Chips value={mm.m.type} onChange={(type) => setMachine({ ...draftOf({ ...newMachine(mm.m.id, type), name: mm.m.name }, mm.isNew) })} options={(Object.keys(MACHINE_TYPE_LABELS) as MachineType[]).map((k) => ({ value: k, label: MACHINE_TYPE_LABELS[k] }))} />
            <Row gap={10} style={{ flexWrap: 'wrap' }}>
              {NUMS.filter((x) => x[2].includes(mm.m.type)).map(([k, label]) => mField(k, label))}
              {mField('runPrice', RUN[mm.m.type], true)}
              {mm.m.type === 'offset' && mField('platePrice', 'Price per plate', true)}
              {mField('hourly', 'Cost per hour', true)}
            </Row>
            <Btn title="Keep machine" onPress={keepMachine} />
            <Txt v="small">Press “Save settings” to finish.</Txt>
          </>
        )}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
