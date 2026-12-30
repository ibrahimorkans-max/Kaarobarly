import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Badge, Card, Chips, Empty, Loader, Row, Screen, Txt, fd, fm } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import { useTheme } from '@/lib/app-context';
import { num } from '@/lib/press';
import { VENDOR_STATUS_LABELS, type VendorJobOrder } from '@/lib/shared';

export const vendorBadge = (v: VendorJobOrder) => (v.late ? 'overdue' : v.status === 'settled' || v.status === 'billed' ? 'paid' : v.status === 'cancelled' || v.status === 'refused' ? 'cancelled' : v.status === 'received' ? 'active' : 'pending');

/** Work lying at outside presses. */
export default function VendorOrders() {
  const th = useTheme();
  const p = useLocalSearchParams<{ status?: string; supplierId?: string }>();
  const [status, setStatus] = useState(p.status ?? 'open');
  const list = useApi<VendorJobOrder[]>(`/press/vendor-orders${qs({ status, supplierId: p.supplierId })}`);
  return (
    <Screen onRefresh={list.reload}>
      <Stack.Screen options={{ title: 'Vendor orders' }} />
      <Chips value={status} onChange={setStatus} options={[{ value: 'open', label: 'With vendors' }, { value: 'late', label: 'Late' }, { value: 'to_bill', label: 'Bill not posted' }, { value: '', label: 'All' }]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {!list.data?.length && <Empty icon="people-outline" title="Nothing here" hint="Open a job and choose “Give work to a vendor”." />}
        {list.data?.map((v) => (
          <Card key={v.id} label={v.number} onPress={() => router.push({ pathname: '/press/vendor-order', params: { id: v.id } })} style={{ gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt style={{ fontWeight: '800', flex: 1 }}>{`${v.number} · ${v.supplierName}`}</Txt>
              <Badge status={vendorBadge(v)} label={VENDOR_STATUS_LABELS[v.status]} />
            </Row>
            <Txt v="small" numberOfLines={1}>{`${v.work} · ${v.title} · ${num(v.accepted)}/${num(v.qty)}`}</Txt>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt v="small" color={v.late ? th.danger : undefined}>
                {'Return by'} {fd(v.returnDue)}
              </Txt>
              {v.amount > 0 && <Txt style={{ fontWeight: '700' }}>{fm(v.amount)}</Txt>}
            </Row>
          </Card>
        ))}
      </Loader>
    </Screen>
  );
}
