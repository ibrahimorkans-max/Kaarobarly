import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { NewClientSheet } from '@/components/new-client-sheet';
import { PhotoField, PressImage, useAct } from '@/components/press';
import { Badge, Btn, Card, Chips, DateField, Empty, Field, IconBtn, Loader, Row, Screen, SearchBar, Select, Sheet, Txt, addDays, fd, fm, todayStr } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import { useAuth, useTheme } from '@/lib/app-context';
import { handOver, newItem, num, parseCount } from '@/lib/press';
import { INQUIRY_SOURCES, INQUIRY_SOURCE_LABELS, QUOTE_STATUS_LABELS, type Client, type InquirySource, type PressInquiry, type PressQuote, type QuoteStatus } from '@/lib/shared';

export const QUOTE_BADGE: Record<QuoteStatus, string> = { draft: 'draft', sent: 'sent', accepted: 'accepted', rejected: 'rejected', expired: 'expired', replaced: 'cancelled' };
type Draft = { id?: string; clientId: string | null; name: string; phone: string; source: InquirySource; items: { title: string; qty: string; notes: string; productId: string | null }[]; followUp: string; notes: string; photo: string; fileId: string | null };
const blank = (): Draft => ({ clientId: null, name: '', phone: '', source: 'counter', items: [{ title: '', qty: '', notes: '', productId: null }], followUp: addDays(todayStr(), 1), notes: '', photo: '', fileId: null });

/** Quotations, and the inquiries that come before them. */
export default function PressQuotes() {
  const th = useTheme();
  const { can } = useAuth();
  const sell = can('invoices.create');
  const [tab, setTab] = useState<'quotes' | 'inquiries'>('quotes');
  const [status, setStatus] = useState('open');
  const [q, setQ] = useState('');
  const quotes = useApi<PressQuote[]>(tab === 'quotes' ? `/press/quotes${qs({ status, q })}` : null);
  const inq = useApi<PressInquiry[]>(tab === 'inquiries' ? `/press/inquiries${qs({ status: status === 'open' ? 'open' : '', q })}` : null);
  const [f, setF] = useState<Draft | null>(null);
  const [lost, setLost] = useState<{ id: string; reason: string } | null>(null);
  const [adding, setAdding] = useState<{ name: string; from: PressInquiry } | null>(null);
  const clients = useApi<Client[]>(f ? '/clients?limit=1000' : null);
  const act = useAct(inq.reload);
  const list = tab === 'quotes' ? quotes : inq;

  function toQuote(i: PressInquiry, clientId: string) {
    handOver.items = i.items.map((x) => newItem({ title: x.title, qty: x.qty ? String(x.qty) : '', productId: x.productId }));
    handOver.clientId = clientId;
    handOver.inquiryId = i.id;
    router.push({ pathname: '/press/new', params: { mode: 'quote' } });
  }
  return (
    <Screen onRefresh={list.reload} footer={sell ? <Btn icon="add" title={tab === 'quotes' ? 'New quotation' : 'New inquiry'} onPress={() => (tab === 'quotes' ? router.push({ pathname: '/press/new', params: { mode: 'quote' } }) : setF(blank()))} /> : undefined}>
      <Stack.Screen options={{ title: 'Quotations' }} />
      <Chips value={tab} onChange={(t) => (setTab(t), setStatus('open'))} options={[{ value: 'quotes', label: 'Quotations' }, { value: 'inquiries', label: 'Inquiries' }]} />
      <SearchBar value={q} onChange={setQ} placeholder="Number, customer or phone" />
      <Chips value={status} onChange={setStatus} options={tab === 'quotes' ? [{ value: 'open', label: 'Open' }, { value: 'accepted', label: 'Accepted' }, { value: 'rejected', label: 'Rejected' }, { value: 'expired', label: 'Expired' }, { value: '', label: 'All' }] : [{ value: 'open', label: 'Open' }, { value: '', label: 'All' }]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {tab === 'quotes'
          ? quotes.data?.map((x) => (
              <Card key={x.id} label={x.number} onPress={() => router.push({ pathname: '/press/quote', params: { id: x.id } })} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ fontWeight: '800', flex: 1 }}>{`${x.number} · ${x.clientName}`}</Txt>
                  <Badge status={QUOTE_BADGE[x.status]} label={QUOTE_STATUS_LABELS[x.status]} />
                </Row>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt v="small" numberOfLines={1} style={{ flex: 1 }}>
                    {x.items.map((i) => i.title).join(', ')}
                  </Txt>
                  <Txt style={{ fontWeight: '700' }}>{fm(x.total, x)}</Txt>
                </Row>
              </Card>
            ))
          : inq.data?.map((i) => (
              <Card key={i.id} style={{ gap: 4 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ fontWeight: '800', flex: 1 }}>{i.name || i.phone}</Txt>
                  <Badge status={i.status === 'won' ? 'paid' : i.status === 'lost' ? 'cancelled' : i.status === 'quoted' ? 'sent' : 'pending'} label={{ open: 'Open', quoted: 'Quoted', won: 'Won', lost: 'Lost' }[i.status]} />
                </Row>
                {i.items.map((x, k) => (
                  <Txt key={k} v="small">{`${x.title}${x.qty ? ` · ${num(x.qty)}` : ''}${x.notes ? ` · ${x.notes}` : ''}`}</Txt>
                ))}
                {!!i.followUp && i.status === 'open' && (
                  <Txt v="small" color={i.followUp <= todayStr() ? th.danger : undefined}>
                    {'Follow up'} {fd(i.followUp)}
                  </Txt>
                )}
                {!!i.lostReason && <Txt v="small">{i.lostReason}</Txt>}
                {sell && (i.status === 'open' || i.status === 'quoted') && (
                  <Row style={{ flexWrap: 'wrap' }}>
                    {i.status === 'open' && <Btn small title="Make quotation" onPress={() => (i.clientId ? toQuote(i, i.clientId) : setAdding({ name: i.name || i.phone, from: i }))} />}
                    <Btn small kind="ghost" title="Edit" onPress={() => setF({ id: i.id, clientId: i.clientId, name: i.name, phone: i.phone, source: i.source, items: i.items.map((x) => ({ ...x, qty: x.qty ? String(x.qty) : '' })), followUp: i.followUp, notes: i.notes, photo: '', fileId: i.fileId })} />
                    <Btn small kind="ghost" title="Lost" onPress={() => setLost({ id: i.id, reason: '' })} />
                  </Row>
                )}
              </Card>
            ))}
        {!list.data?.length && <Empty icon="document-text-outline" title="Nothing here" hint={tab === 'quotes' ? 'Make a quotation when a customer asks for a price.' : 'Write down who asked for what, so nobody is forgotten.'} />}
      </Loader>
      <Sheet visible={!!f} title={f?.id ? 'Edit inquiry' : 'New inquiry'} onClose={() => setF(null)}>
        {f && (
          <>
            <Select label="Customer" value={clients.data?.find((c) => c.id === f.clientId)?.name ?? ''} placeholder="Choose, or write the name below" items={clients.data ?? []} getKey={(c) => c.id} getLabel={(c) => c.name} getSub={(c) => c.phone} onSelect={(c) => setF({ ...f, clientId: c.id, name: c.name, phone: c.phone })} />
            {!f.clientId && (
              <Row gap={10}>
                <Field style={{ flex: 1 }} label="Name" value={f.name} onChangeText={(name) => setF({ ...f, name })} />
                <Field style={{ flex: 1 }} label="Phone" keyboardType="phone-pad" value={f.phone} onChangeText={(phone) => setF({ ...f, phone })} />
              </Row>
            )}
            <Chips value={f.source} onChange={(source) => setF({ ...f, source })} options={INQUIRY_SOURCES.map((s) => ({ value: s, label: INQUIRY_SOURCE_LABELS[s] }))} />
            {f.items.map((x, i) => (
              <Row key={i} gap={8} style={{ alignItems: 'flex-end' }}>
                <Field style={{ flex: 2 }} label="What they want printed" value={x.title} onChangeText={(title) => setF({ ...f, items: f.items.map((y, k) => (k === i ? { ...y, title } : y)) })} />
                <Field style={{ flex: 1 }} label="Quantity" keyboardType="number-pad" value={x.qty} onChangeText={(qty) => setF({ ...f, items: f.items.map((y, k) => (k === i ? { ...y, qty } : y)) })} />
                {f.items.length > 1 && <IconBtn icon="close" label="Remove item" onPress={() => setF({ ...f, items: f.items.filter((_y, k) => k !== i) })} />}
              </Row>
            ))}
            <Btn small kind="ghost" icon="add" title="Add another item" onPress={() => setF({ ...f, items: [...f.items, { title: '', qty: '', notes: '', productId: null }] })} />
            <DateField label="Follow up on" value={f.followUp} onChange={(followUp) => setF({ ...f, followUp })} quick={[{ label: 'Today', value: todayStr() }, { label: 'Tomorrow', value: addDays(todayStr(), 1) }]} />
            <Field label="Notes" value={f.notes} onChangeText={(notes) => setF({ ...f, notes })} multiline />
            {f.fileId && !f.photo && <PressImage id={f.fileId} height={140} />}
            <PhotoField value={f.photo} onChange={(photo) => setF({ ...f, photo })} label="Photo of a sample" />
            <Btn title="Save inquiry" loading={act.busy} onPress={() => act.run(f.id ? `/press/inquiries/${f.id}` : '/press/inquiries', { clientId: f.clientId, name: f.name, phone: f.phone, source: f.source, items: f.items.filter((x) => x.title.trim()).map((x) => ({ ...x, qty: parseCount(x.qty) ?? 0 })), followUp: f.followUp, notes: f.notes, photo: f.photo }, { method: f.id ? 'PUT' : 'POST', ok: 'Inquiry saved', then: () => setF(null) })} />
          </>
        )}
      </Sheet>
      <Sheet visible={!!lost} title="Why was it lost?" onClose={() => setLost(null)}>
        {lost && (
          <>
            <Field label="Reason" value={lost.reason} onChangeText={(reason) => setLost({ ...lost, reason })} placeholder="Price too high" />
            <Btn title="Save" loading={act.busy} onPress={() => act.run(`/press/inquiries/${lost.id}/lost`, { reason: lost.reason }, { then: () => setLost(null) })} />
          </>
        )}
      </Sheet>
      <NewClientSheet name={adding?.name ?? null} phone={adding?.from.phone} onClose={() => setAdding(null)} onSaved={(c) => adding && (toQuote(adding.from, c.id), setAdding(null))} />
      {act.sheet}
    </Screen>
  );
}
