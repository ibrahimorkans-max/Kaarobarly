import { Stack } from 'expo-router';
import { useState } from 'react';
import { ChallanCard } from '@/components/press-delivery';
import { Chips, Empty, Loader, Screen } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import type { PressChallan } from '@/lib/shared';

/** Goods going to customers, and paper or plates sent to vendors. */
export default function Challans() {
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('delivery');
  const list = useApi<PressChallan[]>(`/press/challans${qs({ status, kind })}`);
  return (
    <Screen onRefresh={list.reload}>
      <Stack.Screen options={{ title: 'Deliveries' }} />
      <Chips value={kind} onChange={setKind} options={[{ value: 'delivery', label: 'To customers' }, { value: 'outward', label: 'To vendors' }]} />
      <Chips value={status} onChange={setStatus} options={[{ value: 'open', label: 'Open' }, { value: 'delivered', label: 'Delivered' }, { value: 'returned', label: 'Returned' }, { value: '', label: 'All' }]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {list.data?.length ? list.data.map((c) => <ChallanCard key={c.id} c={c} onDone={list.reload} />) : <Empty icon="car-outline" title="Nothing here" hint="Make a delivery from an order once its goods are packed." />}
      </Loader>
    </Screen>
  );
}
