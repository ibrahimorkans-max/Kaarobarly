import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useAct } from '@/components/press';
import { Badge, Btn, Card, Chips, DateField, Empty, Loader, Row, Screen, Section, Select, Sheet, Txt, addDays, fd, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useTheme } from '@/lib/app-context';
import { num } from '@/lib/press';
import { processName, type PressSettings, type PressStep } from '@/lib/shared';

interface Work {
  step: PressStep;
  job: { id: string; number: string; title: string; qty: number; redo: number; dueAt: string; priority: string; clientName: string; paperReady: boolean; platesReady: boolean };
  next: boolean;
  waitingFor: string;
  minutes: number;
  late: boolean;
}

/** The work waiting on each machine, urgent and earliest first. */
export default function Schedule() {
  const th = useTheme();
  const { can } = useAuth();
  const [mine, setMine] = useState<'all' | 'mine'>('all');
  const [day, setDay] = useState<'all' | 'today'>('all');
  const list = useApi<Work[]>(`/press/schedule${mine === 'mine' ? '?mine=1' : ''}`);
  const settings = useApi<PressSettings>('/press/settings');
  const [move, setMove] = useState<Work | null>(null);
  const act = useAct(list.reload);
  const today = todayStr();
  const shown = (list.data ?? []).filter((w) => day === 'all' || (w.step.plannedDate ? w.step.plannedDate <= today : w.next));
  const names = [...new Set(shown.map((w) => w.step.machineName))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b));
  return (
    <Screen onRefresh={list.reload}>
      <Stack.Screen options={{ title: 'Work plan' }} />
      <Row style={{ flexWrap: 'wrap' }}>
        <Chips value={mine} onChange={setMine} options={[{ value: 'all', label: 'Everyone' }, { value: 'mine', label: 'My work' }]} />
        <Chips value={day} onChange={setDay} options={[{ value: 'all', label: 'All dates' }, { value: 'today', label: 'Today' }]} />
      </Row>
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {!shown.length && <Empty icon="calendar-outline" title="No work waiting" hint="Approved jobs with steps in your own shop show up here." />}
        {names.map((m) => {
          const rows = shown.filter((w) => w.step.machineName === m);
          const min = rows.reduce((a, w) => a + w.minutes, 0);
          return (
            <Section key={m || '-'} title={m || 'No machine chosen'} action={min ? <Txt v="small">{`${Math.floor(min / 60)}h ${min % 60}m`}</Txt> : undefined}>
              {rows.map((w) => (
                <Card key={w.step.id} label={w.job.number} onPress={() => router.push({ pathname: '/press/job', params: { id: w.job.id } })} style={{ gap: 4 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt style={{ fontWeight: '800', flex: 1 }}>
                      {w.job.priority === 'urgent' ? '⚡ ' : ''}
                      {processName(w.step.process)}
                      {` · ${w.job.number}`}
                    </Txt>
                    <Badge status={w.step.status === 'running' ? 'active' : w.step.status === 'paused' ? 'paused' : w.next ? 'pending' : 'draft'} label={w.step.status === 'running' ? 'Running' : w.step.status === 'paused' ? 'Paused' : w.next ? 'Ready to start' : 'Later'} />
                  </Row>
                  <Txt v="small" numberOfLines={1}>{`${w.job.title} · ${num(w.job.redo || w.job.qty)} · ${w.job.clientName}`}</Txt>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt v="small" color={w.late ? th.danger : undefined}>
                      {w.step.plannedDate ? fd(w.step.plannedDate) : 'No date'}
                      {w.step.workerName ? ` · ${w.step.workerName}` : ''} · {'Due'} {fd(w.job.dueAt)}
                    </Txt>
                    {can('press.operate') && w.step.status === 'pending' && <Btn small kind="ghost" title="Move" onPress={() => setMove(w)} />}
                  </Row>
                  {!!w.waitingFor && (
                    <Txt v="small">
                      {'Waiting for'} {w.waitingFor}
                    </Txt>
                  )}
                  {w.next && w.step.kind === 'print' && (!w.job.paperReady || !w.job.platesReady) && <Txt v="small" color={th.warn}>{!w.job.paperReady ? 'Paper is not ready' : 'Plates are not ready'}</Txt>}
                </Card>
              ))}
            </Section>
          );
        })}
      </Loader>
      <Sheet visible={!!move} title="Move this work" onClose={() => setMove(null)}>
        {move && (
          <>
            <DateField label="Date" value={move.step.plannedDate} onChange={(plannedDate) => setMove({ ...move, step: { ...move.step, plannedDate } })} quick={[{ label: 'Today', value: today }, { label: 'Tomorrow', value: addDays(today, 1) }]} />
            {!!settings.data?.machines.length && <Select label="Machine" value={settings.data.machines.find((m) => m.id === move.step.machineId)?.name ?? ''} placeholder="Any" items={settings.data.machines} getKey={(m) => m.id} getLabel={(m) => m.name} onSelect={(m) => setMove({ ...move, step: { ...move.step, machineId: m.id } })} />}
            <Btn title="Save" loading={act.busy} onPress={() => act.run(`/press/steps/${move.step.id}`, { ...(move.step.plannedDate ? { plannedDate: move.step.plannedDate } : {}), machineId: move.step.machineId }, { method: 'PUT', then: () => setMove(null) })} />
          </>
        )}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
