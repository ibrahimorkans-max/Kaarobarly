import { Stack, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Btn, Card, Chips, Empty, Field, IconBtn, KV, Loader, Notice, Row, Screen, Section, Txt, fm } from '@/components/ui';
import { Many } from '@/components/press';
import { useApi } from '@/lib/api';
import { useAuth } from '@/lib/app-context';
import { handOver, newItem, num, parseCount, parseDec, showRate } from '@/lib/press';
import { MACHINE_TYPE_LABELS, PRINT_STYLE_LABELS, SIZE_UNITS, compareMachines, estimateJob, moneyToInput, parseMoney, toInch, type EstimateInput, type PressSettings, type PrintStyle, type SizeUnit } from '@/lib/shared';

/** What a job will cost us and what to charge: the best machine and sheet are found automatically. */
export default function Estimate() {
  const { can } = useAuth();
  const s = useApi<PressSettings>('/press/settings');
  const [f, setF] = useState({ title: '', qty: '1000', width: '', height: '', sizeUnit: 'in' as SizeUnit, pages: '', front: '4', back: '0', style: 'sheetwise' as PrintStyle, gsm: '', paperBy: 'kg' as 'kg' | 'sheet', paperRate: '', finishing: [] as string[], extras: [] as { label: string; amount: string }[], margin: '' });
  const [pick, setPick] = useState('');
  const set = (x: Partial<typeof f>) => setF((v) => ({ ...v, ...x }));
  const cfg = s.data;
  const base = useMemo(() => {
    const [w, h, qty] = [parseDec(f.width) ?? 0, parseDec(f.height) ?? 0, parseCount(f.qty) ?? 0];
    if (!cfg || !w || !h || !qty) return null;
    return {
      qty, width: toInch(w, f.sizeUnit), height: toInch(h, f.sizeUnit), bleed: cfg.bleed, gutter: 0, pages: parseCount(f.pages) ?? 0, front: parseCount(f.front) ?? 0, back: parseCount(f.back) ?? 0, style: f.style, gsm: parseDec(f.gsm) ?? 0, paperBy: f.paperBy, paperRate: parseMoney(f.paperRate) ?? 0, upsOverride: 0,
      finishing: cfg.finishing.filter((x) => f.finishing.includes(x.name)), extras: f.extras.map((e) => ({ label: e.label || 'Other', amount: parseMoney(e.amount) ?? 0 })), overheadPct: cfg.overheadPct, marginPct: parseDec(f.margin) ?? cfg.marginPct, marginOn: cfg.marginOn,
    } satisfies Omit<EstimateInput, 'machine' | 'sheetW' | 'sheetH' | 'cuts' | 'parentW' | 'parentH'>;
  }, [f, cfg]);
  const choices = useMemo(() => {
    if (!base || !cfg) return [];
    const best = new Map<string, { key: string; name: string; sub: string; result: ReturnType<typeof estimateJob> }>();
    for (const c of compareMachines(base, cfg.machines, cfg.parents)) if (!best.has(c.machine.id)) best.set(c.machine.id, { key: c.machine.id, name: c.machine.name, sub: `${c.parentW}×${c.parentH} ÷ ${c.cuts} · ${num(c.result.ups)} × `, result: c.result });
    for (const m of cfg.machines) if (m.type === 'large') best.set(m.id, { key: m.id, name: m.name, sub: MACHINE_TYPE_LABELS.large, result: estimateJob({ ...base, machine: m, sheetW: 0, sheetH: 0, cuts: 1, parentW: 0, parentH: 0 }) });
    return [...best.values()].sort((a, b) => a.result.cost - b.result.cost);
  }, [base, cfg]);
  const sel = choices.find((c) => c.key === pick) ?? choices[0];
  const r = sel?.result;
  /** quoted in whole rupees */
  const charge = r ? Math.ceil(r.price / 100) * 100 : 0;
  function use(quote: boolean) {
    if (!r) return;
    const item = newItem({ title: f.title || 'Printing', qty: f.qty, width: f.width, height: f.height, basis: 'lump', rate: moneyToInput(charge), touched: true, cost: moneyToInput(r.cost), costLines: r.lines });
    item.spec = { ...item.spec, sizeUnit: f.sizeUnit, gsm: Math.round(parseDec(f.gsm) ?? 0), pages: parseCount(f.pages) ?? 0, frontColours: Math.min(8, parseCount(f.front) ?? 0), backColours: Math.min(8, parseCount(f.back) ?? 0), finishing: f.finishing, ups: r.ups };
    handOver.items = [item];
    router.push({ pathname: '/press/new', params: quote ? { mode: 'quote' } : {} });
  }
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Estimate a job' }} />
      <Loader loading={s.loading && !cfg} error={cfg ? '' : s.error} onRetry={s.reload}>
        {cfg && !cfg.machines.length ? (
          <Empty icon="print-outline" title="Add your machines first" hint="The estimate uses your machine sizes, speeds and rates." action={can('businesses.manage') ? <Btn small title="Press settings" onPress={() => router.push('/press/settings')} /> : undefined} />
        ) : (
          <>
            <Card>
              <Field label="What is being printed" value={f.title} onChangeText={(title) => set({ title })} />
              <Field label="Quantity" keyboardType="number-pad" value={f.qty} onChangeText={(qty) => set({ qty })} />
              <Row gap={10}>
                <Field style={{ flex: 1 }} label="Width" keyboardType="decimal-pad" value={f.width} onChangeText={(width) => set({ width })} />
                <Field style={{ flex: 1 }} label="Height" keyboardType="decimal-pad" value={f.height} onChangeText={(height) => set({ height })} />
                <Field style={{ flex: 1 }} label="Pages" keyboardType="number-pad" value={f.pages} onChangeText={(pages) => set({ pages })} placeholder="1" />
              </Row>
              <Chips value={f.sizeUnit} onChange={(sizeUnit) => set({ sizeUnit })} options={SIZE_UNITS.map((u) => ({ value: u, label: u }))} />
              <Row gap={10}>
                <Field style={{ flex: 1 }} label="Front colours" keyboardType="number-pad" value={f.front} onChangeText={(front) => set({ front })} />
                <Field style={{ flex: 1 }} label="Back colours" keyboardType="number-pad" value={f.back} onChangeText={(back) => set({ back })} />
              </Row>
              {!!parseCount(f.back) && <Chips value={f.style} onChange={(style) => set({ style })} options={(Object.keys(PRINT_STYLE_LABELS) as PrintStyle[]).map((k) => ({ value: k, label: PRINT_STYLE_LABELS[k] }))} />}
              <Row gap={10}>
                <Field style={{ flex: 1 }} label="GSM" keyboardType="number-pad" value={f.gsm} onChangeText={(gsm) => set({ gsm })} />
                <Field style={{ flex: 1 }} label="Paper price" money keyboardType="decimal-pad" value={f.paperRate} onChangeText={(paperRate) => set({ paperRate })} />
              </Row>
              <Chips value={f.paperBy} onChange={(paperBy) => set({ paperBy })} options={[{ value: 'kg', label: 'Per kg' }, { value: 'sheet', label: 'Per sheet' }]} />
              {!!cfg?.finishing.length && <Many options={cfg.finishing.map((x) => ({ value: x.name, label: x.name }))} value={f.finishing} onChange={(finishing) => set({ finishing })} />}
              {f.extras.map((e, i) => (
                <Row key={i} gap={8} style={{ alignItems: 'flex-end' }}>
                  <Field style={{ flex: 2 }} label="Other cost" value={e.label} onChangeText={(label) => set({ extras: f.extras.map((x, k) => (k === i ? { ...x, label } : x)) })} placeholder="Design, delivery, outside work" />
                  <Field style={{ flex: 1 }} label="Amount" money keyboardType="decimal-pad" value={e.amount} onChangeText={(amount) => set({ extras: f.extras.map((x, k) => (k === i ? { ...x, amount } : x)) })} />
                  <IconBtn icon="close" label="Remove cost" onPress={() => set({ extras: f.extras.filter((_x, k) => k !== i) })} />
                </Row>
              ))}
              <Btn small kind="ghost" icon="add" title="Add other cost" onPress={() => set({ extras: [...f.extras, { label: '', amount: '' }] })} />
              <Field label="Profit %" keyboardType="decimal-pad" value={f.margin} onChangeText={(margin) => set({ margin })} placeholder={String(cfg?.marginPct ?? 25)} />
            </Card>
            {base && !choices.length && <Notice kind="warn">This size does not fit on any of your machines and sheets.</Notice>}
            {r && (
              <>
                {choices.length > 1 && (
                  <Section title="Machines, cheapest first">
                    {choices.map((c) => (
                      <Card key={c.key} label={c.name} onPress={() => setPick(c.key)} style={{ gap: 2, ...(c === sel ? { borderWidth: 2 } : {}) }}>
                        <KV k={c.name} v={fm(c.result.cost)} bold={c === sel} />
                        <Txt v="small">
                          {c.sub}
                          {c.result.ups ? 'per sheet' : ''}
                        </Txt>
                      </Card>
                    ))}
                  </Section>
                )}
                <Card>
                  {!!r.ups && <KV k="Pieces per sheet" v={num(r.ups)} />}
                  {!!r.parentSheets && <KV k="Full sheets needed" v={num(r.parentSheets)} />}
                  {!!r.paperKg && <KV k="Paper weight" v={`${num(r.paperKg)} kg`} />}
                  {!!r.minutes && <KV k="Machine time" v={`${num(r.minutes)} min`} />}
                </Card>
                <Card>
                  {r.lines.map((l, i) => (
                    <Row key={i} style={{ justifyContent: 'space-between' }}>
                      <Txt v="sub" style={{ flex: 1 }}>
                        {l.label}
                      </Txt>
                      <Txt v="small" style={{ flex: 2 }}>
                        {l.calc}
                      </Txt>
                      <Txt v="sub">{fm(l.amount)}</Txt>
                    </Row>
                  ))}
                  <KV k="Overhead" v={fm(r.overhead)} />
                  <KV k="Our cost" v={fm(r.cost)} bold />
                  <KV k="Price to charge" v={fm(charge)} bold />
                  <KV k="Each" v={showRate(r.each)} />
                </Card>
                {r.problems.map((x) => (
                  <Notice key={x} kind="warn">
                    {x}
                  </Notice>
                ))}
                {can('invoices.create') && (
                  <Row>
                    <Btn style={{ flex: 1 }} kind="secondary" title="Make quotation" onPress={() => use(true)} />
                    <Btn style={{ flex: 1 }} title="Make order" onPress={() => use(false)} />
                  </Row>
                )}
              </>
            )}
          </>
        )}
      </Loader>
    </Screen>
  );
}
