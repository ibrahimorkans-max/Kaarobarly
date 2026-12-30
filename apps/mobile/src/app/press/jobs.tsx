import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { JobRow } from '@/components/press';
import { Chips, Empty, Loader, Screen, SearchBar, fd } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import { JOB_STATUSES, JOB_STATUS_LABELS, type PressJob } from '@/lib/shared';

/** Every print job by stage; urgent and earliest first. */
export default function PressJobs() {
  const p = useLocalSearchParams<{ status?: string; due?: string }>();
  const [status, setStatus] = useState(p.status ?? 'open');
  const [q, setQ] = useState('');
  const [find, setFind] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setFind(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useApi<PressJob[]>(`/press/jobs${qs({ status, q: find, due: p.due })}`);
  return (
    <Screen onRefresh={list.reload}>
      <Stack.Screen options={{ title: p.due ? `Jobs due ${fd(p.due)}` : 'Print jobs' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Job no., title, customer or phone" />
      <Chips value={status} onChange={setStatus} options={[{ value: 'open', label: 'In work' }, { value: 'late', label: 'Late' }, { value: '', label: 'All' }, ...JOB_STATUSES.map((s) => ({ value: s as string, label: JOB_STATUS_LABELS[s] }))]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {list.data?.length ? list.data.map((j) => <JobRow key={j.id} j={j} />) : <Empty icon="layers-outline" title="No jobs here" hint="Jobs appear when an order is added." />}
      </Loader>
    </Screen>
  );
}
