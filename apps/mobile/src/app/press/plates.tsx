import { Stack } from 'expo-router';
import { useState } from 'react';
import { useAct } from '@/components/press';
import { Btn, Card, Chips, Empty, Field, Loader, Row, Screen, SearchBar, Select, Sheet, Txt, fd, fm } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import { useAuth } from '@/lib/app-context';
import { moneyToInput, parseMoney, type PressJob, type PressPlate } from '@/lib/shared';

type Draft = Omit<PressPlate, 'id' | 'cost' | 'lastUsed'> & { id?: string; costText: string };
const blank: Draft = { kind: 'plate', label: '', jobId: null, size: '', colour: '', side: '', location: '', condition: '', madeBy: 'shop', remadeReason: '', costText: '' };

/** Where every plate and die is kept, so an old one is found before a new one is made. */
export default function Plates() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const list = useApi<PressPlate[]>(`/press/plates${qs({ q })}`);
  const [f, setF] = useState<Draft | null>(null);
  const jobs = useApi<PressJob[]>(f ? '/press/jobs?status=open' : null);
  const act = useAct(list.reload);
  return (
    <Screen onRefresh={list.reload} footer={can('press.operate') ? <Btn icon="add" title="Add plate or die" onPress={() => setF(blank)} /> : undefined}>
      <Stack.Screen options={{ title: 'Plates & dies' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Name, shelf or job no." />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {!list.data?.length && <Empty icon="albums-outline" title="No plates yet" hint="Save where each plate and die is kept." />}
        {list.data?.map((p) => (
          <Card key={p.id} label={p.label} onPress={can('press.operate') ? () => setF({ ...p, costText: p.cost ? moneyToInput(p.cost) : '' }) : undefined} style={{ gap: 2 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt style={{ fontWeight: '800', flex: 1 }}>{p.label}</Txt>
              <Txt style={{ fontWeight: '700' }}>{p.location}</Txt>
            </Row>
            <Txt v="small">{[p.kind === 'die' ? 'Die' : 'Plate', p.jobNumber, p.colour, p.size, p.condition, p.lastUsed && fd(p.lastUsed), p.cost ? fm(p.cost) : ''].filter(Boolean).join(' · ')}</Txt>
          </Card>
        ))}
      </Loader>
      <Sheet visible={!!f} title={f?.id ? 'Edit plate or die' : 'Add plate or die'} onClose={() => setF(null)}>
        {f && (
          <>
            <Chips value={f.kind} onChange={(kind) => setF({ ...f, kind })} options={[{ value: 'plate', label: 'Plate' }, { value: 'die', label: 'Die' }]} />
            <Field label="Name" value={f.label} onChangeText={(label) => setF({ ...f, label })} />
            <Select label="Job" value={f.jobNumber ?? jobs.data?.find((j) => j.id === f.jobId)?.number ?? ''} placeholder="Not for one job" items={jobs.data ?? []} getKey={(j) => j.id} getLabel={(j) => j.number} getSub={(j) => j.title} onSelect={(j) => setF({ ...f, jobId: j.id, jobNumber: j.number })} />
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Colour" value={f.colour} onChangeText={(colour) => setF({ ...f, colour })} />
              <Field style={{ flex: 1 }} label="Size" value={f.size} onChangeText={(size) => setF({ ...f, size })} />
            </Row>
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Shelf" value={f.location} onChangeText={(location) => setF({ ...f, location })} />
              <Field style={{ flex: 1 }} label="Condition" value={f.condition} onChangeText={(condition) => setF({ ...f, condition })} />
            </Row>
            <Chips value={f.madeBy} onChange={(madeBy) => setF({ ...f, madeBy })} options={[{ value: 'shop', label: 'Made here' }, { value: 'vendor', label: 'Made by a vendor' }]} />
            {can('press.costs') && <Field label="Cost" money keyboardType="decimal-pad" value={f.costText} onChangeText={(costText) => setF({ ...f, costText })} placeholder="0" />}
            <Field label="If made again, why" value={f.remadeReason} onChangeText={(remadeReason) => setF({ ...f, remadeReason })} />
            <Btn title="Save" loading={act.busy} onPress={() => act.run(f.id ? `/press/plates/${f.id}` : '/press/plates', { kind: f.kind, label: f.label, jobId: f.jobId, size: f.size, colour: f.colour, side: f.side, location: f.location, condition: f.condition, madeBy: f.madeBy, remadeReason: f.remadeReason, cost: parseMoney(f.costText) ?? 0 }, { method: f.id ? 'PUT' : 'POST', then: () => setF(null) })} />
          </>
        )}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
