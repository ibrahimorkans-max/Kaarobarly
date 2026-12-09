import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Chips, Empty, Loader, Row, Screen, SearchBar, Txt, fd, fm, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useTheme } from '@/lib/app-context';
import { STITCH_STATUSES, STITCH_STATUS_LABELS, garmentOf, type StitchOrder } from '@/lib/shared';
import { statusBadge } from '@/lib/tailor';

/** Every stitching order, by stage. Urgent and late orders come first. */
export default function StitchOrdersScreen() {
  const th = useTheme();
  const params = useLocalSearchParams<{ status?: string; workerId?: string; date?: string }>();
  const [status, setStatus] = useState(params.status ?? 'open');
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const date = params.date ?? '';
  const qs = `status=${status}&q=${encodeURIComponent(debounced)}&workerId=${params.workerId ?? ''}${date ? `&from=${date}&to=${date}` : ''}`;
  const list = useApi<StitchOrder[]>(`/tailor/orders?${qs}`);
  const today = todayStr();

  return (
    <Screen onRefresh={list.reload} footer={<Btn icon="add" title="New order" onPress={() => router.push('/tailor/order')} />}>
      <Stack.Screen options={{ title: date ? `Orders due ${fd(date)}` : 'Stitching orders' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Order no., customer or phone" />
      <Chips value={status} onChange={setStatus} options={[{ value: 'open', label: 'In work' }, { value: '', label: 'All' }, ...STITCH_STATUSES.map((s) => ({ value: s, label: STITCH_STATUS_LABELS[s] }))]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {(list.data ?? []).length === 0 ? (
          <Empty icon="cut-outline" title="No orders here" hint="Book a stitching order with the customer's measurements and design." />
        ) : (
          list.data!.map((o) => {
            const late = o.deliveryDate < today && !['ready', 'delivered', 'cancelled'].includes(o.status);
            return (
              <Card key={o.id} onPress={() => router.push({ pathname: '/tailor/order', params: { id: o.id } })} label={`Order ${o.number}`} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ fontWeight: '800', flex: 1 }}>
                    {o.urgent ? '⚡ ' : ''}
                    {o.number} · {o.clientName}
                  </Txt>
                  <Badge status={statusBadge(o.status)} label={STITCH_STATUS_LABELS[o.status]} />
                </Row>
                <Txt v="small">{o.items.map((i) => `${i.qty} × ${garmentOf(i.garment).name}`).join(', ')}</Txt>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt v="small" color={late ? th.danger : undefined} style={{ fontWeight: late ? '700' : '400' }}>
                    {late ? 'Late · ' : ''}Due {fd(o.deliveryDate)}
                    {o.workerName ? ` · ${o.workerName}` : ''}
                  </Txt>
                  <Txt v="small" style={{ fontWeight: '700' }} color={o.balance ? th.warn : th.success}>
                    {o.balance ? `${fm(o.balance, o)} due` : 'Paid'}
                  </Txt>
                </Row>
              </Card>
            );
          })
        )}
      </Loader>
    </Screen>
  );
}
