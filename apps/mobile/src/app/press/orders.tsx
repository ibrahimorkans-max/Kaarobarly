import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Badge, Btn, Card, Chips, Empty, Loader, Row, Screen, SearchBar, Txt, fd, fm } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import { useAuth, useTheme } from '@/lib/app-context';
import { useAct } from '@/components/press';
import type { PressOrder } from '@/lib/shared';

export const ORDER_BADGE = { pending: ['pending', 'Waiting for approval'], open: ['active', 'Open'], cancelled: ['cancelled', 'Cancelled'] } as const;

/** Every print order with its balance. Several orders of one customer can go on one bill. */
export default function PressOrders() {
  const th = useTheme();
  const { can } = useAuth();
  const p = useLocalSearchParams<{ status?: string; clientId?: string }>();
  const [status, setStatus] = useState(p.status ?? 'open');
  const [q, setQ] = useState('');
  const [find, setFind] = useState('');
  const [pick, setPick] = useState<string[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setFind(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useApi<PressOrder[]>(`/press/orders${qs({ status, q: find, clientId: p.clientId })}`);
  const act = useAct(list.reload);
  const billable = (o: PressOrder) => o.status === 'open' && !o.priceOpen && o.invoiced < o.total;
  const first = list.data?.find((o) => o.id === pick?.[0]);
  const shown = (list.data ?? []).filter((o) => !pick || (billable(o) && (!first || o.clientId === first.clientId)));
  return (
    <Screen
      onRefresh={list.reload}
      footer={
        pick ? (
          <Row>
            <Btn style={{ flex: 1 }} kind="secondary" title="Cancel" onPress={() => setPick(null)} />
            <Btn style={{ flex: 2 }} title={`Bill together (${pick.length})`} disabled={!pick.length} loading={act.busy} onPress={() => act.run('/press/bills', { orderIds: pick }, { ok: 'Bill made', then: (r) => (setPick(null), router.push({ pathname: '/invoice/[id]', params: { id: r.invoiceId } })) })} />
          </Row>
        ) : can('invoices.create') ? (
          <Btn icon="add" title="New order" onPress={() => router.push('/press/new')} />
        ) : undefined
      }>
      <Stack.Screen options={{ title: 'Print orders' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Order no., customer, phone or job" />
      <Chips value={status} onChange={setStatus} options={[{ value: 'open', label: 'In work' }, { value: 'unpaid', label: 'Unpaid' }, { value: 'pending', label: 'Waiting for approval' }, { value: 'closed', label: 'Closed' }, { value: 'cancelled', label: 'Cancelled' }, { value: '', label: 'All' }]} />
      {!pick && can('invoices.finalize') && <Btn small kind="ghost" icon="duplicate-outline" title="Bill several orders together" onPress={() => setPick([])} />}
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {shown.length ? (
          shown.map((o) => {
            const on = pick?.includes(o.id);
            return (
              <Card key={o.id} label={`Order ${o.number}`} style={[{ gap: 4 }, on && { borderColor: th.primary, borderWidth: 2 }]} onPress={() => (pick ? setPick(on ? pick.filter((x) => x !== o.id) : [...pick, o.id]) : router.push({ pathname: '/press/order', params: { id: o.id } }))}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ fontWeight: '800', flex: 1 }}>{`${o.priority === 'urgent' ? '⚡ ' : ''}${o.number} · ${o.clientName}`}</Txt>
                  {o.jobs.length > 0 && o.jobs.every((j) => j.status === 'closed' || j.status === 'cancelled') && o.status === 'open' ? <Badge status="paid" label="Closed" /> : <Badge status={ORDER_BADGE[o.status][0]} label={ORDER_BADGE[o.status][1]} />}
                </Row>
                <Txt v="small" numberOfLines={1}>
                  {o.jobs.map((j) => j.title).join(', ')}
                </Txt>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt v="small">
                    {'Due'} {fd(o.dueAt)}
                  </Txt>
                  <Txt v="small" style={{ fontWeight: '700' }} color={o.priceOpen || o.balance ? th.warn : th.success}>
                    {o.priceOpen ? 'Price to be agreed' : o.balance ? `${fm(o.balance, o)}` : 'Paid'}
                    {!o.priceOpen && o.balance ? ' to pay' : ''}
                  </Txt>
                </Row>
              </Card>
            );
          })
        ) : (
          <Empty icon="receipt-outline" title={pick ? 'Nothing left to bill' : 'No orders here'} hint="Add an order, or accept a quotation." />
        )}
      </Loader>
      {act.sheet}
    </Screen>
  );
}
