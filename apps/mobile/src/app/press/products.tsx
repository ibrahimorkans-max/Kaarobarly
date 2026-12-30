import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useAct } from '@/components/press';
import { Badge, Btn, Card, Chips, Empty, Field, Loader, Notice, Row, Screen, SearchBar, Sheet, Txt, fm } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { num } from '@/lib/press';
import { pickBook, PRESS_UNIT_LABELS, type PressProduct } from '@/lib/shared';

/** The price list: what the press sells, each with a minimum quantity and price. */
export default function PressProducts() {
  const { can } = useAuth();
  const toast = useToast();
  const list = useApi<PressProduct[]>('/press/products');
  const act = useAct(list.reload);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'' | 'active' | 'draft' | 'archived'>('');
  const [bulk, setBulk] = useState<string | null>(null);
  const [review, setReview] = useState<{ id: string; number: string; clientName: string; total: number }[] | null>(null);
  const manage = can('approvals.decide');
  const shown = (list.data ?? []).filter((p) => (status ? p.status === status : p.status !== 'archived') && `${p.name} ${p.category}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Screen onRefresh={list.reload} footer={manage ? <Btn icon="add" title="New product" onPress={() => router.push('/press/product')} /> : undefined}>
      <Stack.Screen options={{ title: 'Products & prices' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Search products" />
      <Chips value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'draft', label: 'Draft' }, { value: 'archived', label: 'Archived' }]} />
      {manage && (
        <Row style={{ flexWrap: 'wrap' }}>
          <Btn small kind="ghost" icon="sparkles-outline" title="Add common products" loading={act.busy} onPress={() => act.run('/press/products/starter', {}, { ok: 'Products added as drafts' })} />
          <Btn small kind="ghost" icon="trending-up-outline" title="Change all prices" onPress={() => setBulk('')} />
        </Row>
      )}
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {!shown.length && <Empty icon="pricetags-outline" title="No products" hint="Add common products as drafts, then fill in your own prices." />}
        {shown.map((p) => {
          const b = pickBook(p.prices.filter((x) => !x.variant && !x.customerType && !x.clientId), { date: '9999-12-31' });
          return (
            <Card key={p.id} label={p.name} onPress={() => router.push({ pathname: '/press/product', params: { id: p.id } })} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '800', flex: 1 }}>{p.name}</Txt>
                <Badge status={p.status === 'active' ? 'active' : p.status === 'draft' ? 'draft' : 'cancelled'} label={p.status === 'active' ? 'Active' : p.status === 'draft' ? 'Draft' : 'Archived'} />
              </Row>
              <Txt v="small">{p.category}</Txt>
              {b && b.minPrice > 0 ? (
                <Txt v="small">
                  {'Minimum'} {num(b.minQty / 1000)} {tr(PRESS_UNIT_LABELS[p.unit]).toLowerCase()} · {fm(b.minPrice)}
                </Txt>
              ) : (
                <Txt v="small">No price yet</Txt>
              )}
            </Card>
          );
        })}
      </Loader>
      <Sheet visible={bulk !== null} title="Change all prices" onClose={() => setBulk(null)}>
        <Field label="Percent up or down" keyboardType="numbers-and-punctuation" value={bulk ?? ''} onChangeText={setBulk} placeholder="10" hint="Use a minus to lower prices. Old prices stay as history; sent quotations do not change." />
        <Btn
          title="Change prices"
          loading={act.busy}
          onPress={() => {
            const percent = Number(bulk);
            if (!percent) return toast('Enter a percentage', 'error');
            act.run('/press/products/bulk', { percent }, { ok: 'Prices changed', then: (r) => (setBulk(null), setReview(r.review)) });
          }}
        />
      </Sheet>
      <Sheet visible={!!review?.length} title="Quotations to check" onClose={() => setReview(null)}>
        <Notice>These open quotations still have the old price.</Notice>
        {review?.map((r) => (
          <Card key={r.id} label={r.number} onPress={() => (setReview(null), router.push({ pathname: '/press/quote', params: { id: r.id } }))}>
            <Txt>{`${r.number} · ${r.clientName} · ${fm(r.total)}`}</Txt>
          </Card>
        ))}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
