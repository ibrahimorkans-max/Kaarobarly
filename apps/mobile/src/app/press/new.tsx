import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NewClientSheet } from '@/components/new-client-sheet';
import { Check, ItemForm, useAct } from '@/components/press';
import { Btn, Card, Chips, DateField, Field, KV, Loader, Notice, Row, Screen, Section, Select, Sheet, Txt, addDays, fm, todayStr } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { fromQuoteItem, itemProblem, itemTotal, newItem, num, orderItem, parseCount, quoteItem, takeOver, type DraftItem } from '@/lib/press';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PRESS_CUSTOMER_LABELS, PRESS_CUSTOMER_TYPES, moneyToInput, parseMoney, type BusinessProfile, type Client, type PaymentMethod, type PressCustomerType, type PressProduct, type PressQuote, type PressSettings } from '@/lib/shared';

interface Cust { days: number; type: PressCustomerType; balance: number; creditLimit: number; available: number; overdue: number; advancePct: number }

/** A new order, a new quotation (mode=quote) or a revised one (quoteId). Several items on one page. */
export default function NewPressOrder() {
  const toast = useToast();
  const { can } = useAuth();
  const p = useLocalSearchParams<{ mode?: string; quoteId?: string; fromQuote?: string }>();
  /** the quotation this form is filled from: to revise it, or to turn it into an order */
  const source = p.quoteId || p.fromQuote;
  const quote = p.mode === 'quote' || !!p.quoteId;
  const [given] = useState(takeOver);
  const [clientId, setClientId] = useState(given.clientId);
  const [adding, setAdding] = useState<string | null>(null);
  const [items, setItems] = useState<DraftItem[]>(() => given.items ?? [newItem()]);
  const [due, setDue] = useState(addDays(todayStr(), 3));
  const [valid, setValid] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [f, setF] = useState({ urgent: false, poNo: '', acceptance: '', discount: '', delivery: '', notes: '', terms: '', advance: '', method: 'cash' as PaymentMethod, reference: '', priceOpen: false });
  const set = (x: Partial<typeof f>) => setF((s) => ({ ...s, ...x }));
  const [agreedTax, setAgreedTax] = useState<number | null>(null);
  const [ver, setVer] = useState<number | undefined>();
  const [more, setMore] = useState(false);
  const [terms, setTerms] = useState<{ type: PressCustomerType; days: string } | null>(null);
  const request = useRef(`press-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  const clients = useApi<Client[]>('/clients?limit=1000');
  const products = useApi<PressProduct[]>('/press/products');
  const settings = useApi<PressSettings>('/press/settings');
  const shops = useApi<BusinessProfile[]>('/businesses');
  const cust = useApi<Cust>(clientId ? `/press/customers/${clientId}` : null);
  const client = clients.data?.find((c) => c.id === clientId);
  const act = useAct();

  useEffect(() => {
    if (!source) return;
    api<PressQuote>(`/press/quotes/${source}`).then((q) => {
      setClientId(q.clientId);
      setBusinessId(q.businessId);
      setItems(q.items.map(fromQuoteItem));
      setValid(q.validUntil >= todayStr() ? q.validUntil : '');
      setVer(q.ver);
      set({ discount: q.discount ? moneyToInput(q.discount) : '', notes: q.notes, terms: q.terms });
      setAgreedTax(q.taxBp);
    }, (e) => toast(e.message, 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);
  useEffect(() => {
    if (!p.quoteId && settings.data) setF((s) => ({ ...s, terms: s.terms || settings.data!.terms }));
  }, [settings.data, p.quoteId]);

  const discount = parseMoney(f.discount) ?? 0;
  const delivery = parseMoney(f.delivery) ?? 0;
  const net = useMemo(() => items.reduce((a, i) => a + itemTotal(i), 0), [items]);
  const shop = shops.data?.find((b) => b.id === businessId) ?? shops.data?.[0];
  const taxBp = (p.fromQuote ? agreedTax : null) ?? settings.data?.taxBp ?? 0;
  const tax = shop?.taxInclusive ? 0 : Math.round(((net - discount) * taxBp) / 10_000);
  const total = net - discount + tax + (quote ? 0 : delivery);
  const needAdvance = cust.data ? Math.ceil((total * cust.data.advancePct) / 100) : 0;
  const change = (i: number) => (x: Partial<DraftItem>) => setItems((l) => l.map((it, k) => (k === i ? { ...it, ...x } : it)));

  function save() {
    if (!clientId) return toast('Choose a customer', 'error');
    for (const i of items) {
      const bad = itemProblem(i, f.priceOpen && !quote);
      if (bad) return toast(bad, 'error');
    }
    if (f.discount.trim() && parseMoney(f.discount) === null) return toast('The discount is not a valid amount', 'error');
    if (quote)
      return act.run(p.quoteId ? `/press/quotes/${p.quoteId}` : '/press/quotes', { clientId, businessId: businessId || undefined, inquiryId: given.inquiryId || null, items: items.map(quoteItem), discount, notes: f.notes, terms: f.terms, ver, ...(valid ? { validUntil: valid } : {}) }, {
        method: p.quoteId ? 'PUT' : 'POST', ok: 'Quotation saved', then: (q) => router.replace({ pathname: '/press/quote', params: { id: q.id } }),
      });
    const advance = f.advance.trim() ? parseMoney(f.advance) : 0;
    if (advance === null) return toast('The advance is not a valid amount', 'error');
    act.run('/press/orders', {
      clientId, businessId: businessId || undefined, quoteId: p.fromQuote ?? null, items: p.fromQuote ? [] : items.map(orderItem), dueAt: due, priority: f.urgent ? 'urgent' : 'normal', poNo: f.poNo, acceptance: f.acceptance, discount: f.priceOpen ? 0 : discount, charges: delivery ? [{ label: 'Delivery', amount: delivery }] : [], notes: f.notes, priceOpen: f.priceOpen,
      ...(advance ? { advance: { amount: advance, method: f.method, reference: f.reference } } : {}), clientRequestId: request.current,
    }, { ok: 'Order saved', then: (o) => router.replace({ pathname: '/press/order', params: { id: o.id } }) });
  }

  return (
    <Screen
      footer={
        <Row gap={12}>
          <Txt style={{ flex: 1, fontSize: 20, fontWeight: '800' }}>{f.priceOpen && !quote ? '—' : fm(total, shop)}</Txt>
          <Btn style={{ flex: 1 }} title={quote ? 'Save quotation' : 'Save order'} loading={act.busy} onPress={save} />
        </Row>
      }>
      <Stack.Screen options={{ title: p.quoteId ? 'Revise quotation' : quote ? 'New quotation' : 'New print order' }} />
      <Loader loading={(clients.loading && !clients.data) || (products.loading && !products.data)} error={clients.data ? '' : clients.error} onRetry={clients.reload}>
        {(shops.data?.length ?? 0) > 1 && !source && <Select label="Business" value={shop?.tradingName || shop?.legalName || ''} placeholder="Choose a business" items={shops.data!} getKey={(b) => b.id} getLabel={(b) => b.tradingName || b.legalName} onSelect={(b) => setBusinessId(b.id)} />}
        {source ? <KV k="Customer" v={client?.name ?? ''} bold /> : <Select label="Customer" value={client?.name ?? ''} placeholder="Choose a customer" items={clients.data ?? []} getKey={(c) => c.id} getLabel={(c) => c.name} getSub={(c) => [c.phone, c.category].filter(Boolean).join(' · ')} onSelect={(c) => setClientId(c.id)} onAdd={setAdding} addLabel="Add customer" />}
        {cust.data && client && (
          <Txt v="small">
            {PRESS_CUSTOMER_LABELS[cust.data.type]} · {'Balance'} {fm(cust.data.balance)}
            {cust.data.creditLimit ? ' · ' : ''}
            {cust.data.creditLimit ? 'Credit left' : ''} {cust.data.creditLimit ? fm(cust.data.available) : ''}
          </Txt>
        )}
        {cust.data && client && can('clients.manage') && <Btn small kind="ghost" icon="options-outline" title="Customer type and credit days" onPress={() => setTerms({ type: cust.data!.type, days: cust.data!.days ? String(cust.data!.days) : '' })} />}
        {!!cust.data?.overdue && <Notice kind="danger">{'Overdue'} {fm(cust.data.overdue)}</Notice>}
        {p.fromQuote ? items.map((i) => (
          <Card key={i.key}>
            <KV k={i.title} v={fm(itemTotal(i), shop)} bold />
            <Txt v="small">{num(parseCount(i.qty) ?? 0)}</Txt>
          </Card>
        )) : items.map((i, k) => (
          <ItemForm key={i.key} index={k} item={i} onChange={change(k)} onRemove={items.length > 1 ? () => setItems((l) => l.filter((x) => x.key !== i.key)) : undefined} clientId={clientId} products={products.data ?? []} quote={quote} priceOpen={f.priceOpen && !quote} />
        ))}
        {!p.fromQuote && <Btn kind="secondary" icon="add" title="Add another item" onPress={() => setItems((l) => [...l, newItem()])} />}
        {quote ? (
          <Card>
            <Field label="Discount" money keyboardType="decimal-pad" value={f.discount} onChangeText={(discount) => set({ discount })} placeholder="0" />
            <DateField label="Valid until" value={valid || addDays(todayStr(), settings.data?.quoteDays ?? 15)} onChange={setValid} />
            <Field label="Notes for the customer" value={f.notes} onChangeText={(notes) => set({ notes })} multiline />
            <Field label="Terms" value={f.terms} onChangeText={(terms) => set({ terms })} multiline />
          </Card>
        ) : (
          <>
            <Card>
              <DateField label="Due date" value={due} onChange={setDue} quick={[{ label: 'Today', value: todayStr() }, { label: 'Tomorrow', value: addDays(todayStr(), 1) }, { label: '3 days', value: addDays(todayStr(), 3) }, { label: '1 week', value: addDays(todayStr(), 7) }]} />
              <Check label="Urgent" value={f.urgent} onChange={(urgent) => set({ urgent })} />
              <Btn small kind="ghost" icon={more ? 'chevron-up' : 'chevron-down'} title={more ? 'Hide options' : 'Discount, delivery charge, PO and notes'} onPress={() => setMore(!more)} />
              {more && (
                <>
                  <Row gap={10}>
                    {!p.fromQuote && <Field style={{ flex: 1 }} label="Discount" money keyboardType="decimal-pad" value={f.discount} onChangeText={(discount) => set({ discount })} placeholder="0" />}
                    <Field style={{ flex: 1 }} label="Delivery charge" money keyboardType="decimal-pad" value={f.delivery} onChangeText={(delivery) => set({ delivery })} placeholder="0" />
                  </Row>
                  <Field label="Customer’s PO number" value={f.poNo} onChangeText={(poNo) => set({ poNo })} />
                  <Field label="How the customer agreed" value={f.acceptance} onChangeText={(acceptance) => set({ acceptance })} placeholder="Phone, counter, WhatsApp" />
                  <Field label="Notes" value={f.notes} onChangeText={(notes) => set({ notes })} multiline />
                  {!p.fromQuote && <Check label="Price will be agreed later" value={f.priceOpen} onChange={(priceOpen) => set({ priceOpen })} />}
                </>
              )}
            </Card>
            {can('payments.record') && (
              <Section title="Advance">
                <Card>
                  <Field label="Advance received now" money keyboardType="decimal-pad" value={f.advance} onChangeText={(advance) => set({ advance })} placeholder="0" />
                  {needAdvance > 0 && !f.priceOpen && <Btn small kind="ghost" title={`${cust.data!.advancePct}% = ${fm(needAdvance)}`} onPress={() => set({ advance: moneyToInput(needAdvance) })} />}
                  {!!f.advance && (
                    <>
                      <Chips value={f.method} onChange={(method) => set({ method })} options={PAYMENT_METHODS.filter((m) => m !== 'cheque').map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
                      <Field label="Reference" value={f.reference} onChangeText={(reference) => set({ reference })} />
                    </>
                  )}
                </Card>
              </Section>
            )}
          </>
        )}
        <Card>
          <KV k="Items" v={fm(net, shop)} />
          {!!discount && <KV k="Discount" v={`−${fm(discount, shop)}`} />}
          {!!tax && <KV k="Tax" v={fm(tax, shop)} />}
          {!quote && !!delivery && <KV k="Delivery" v={fm(delivery, shop)} />}
          <KV k="Total" v={fm(total, shop)} bold />
        </Card>
      </Loader>
      <NewClientSheet name={adding} onClose={() => setAdding(null)} onSaved={(c) => (clients.reload(), setClientId(c.id))} />
      <Sheet visible={!!terms} title="Customer type and credit days" onClose={() => setTerms(null)}>
        {terms && (
          <>
            <Chips value={terms.type} onChange={(type) => setTerms({ ...terms, type })} options={PRESS_CUSTOMER_TYPES.map((t) => ({ value: t, label: PRESS_CUSTOMER_LABELS[t] }))} />
            <Field label="Days of credit" keyboardType="number-pad" value={terms.days} onChangeText={(days) => setTerms({ ...terms, days })} placeholder="0" hint="The credit limit is on the customer’s own page." />
            <Btn title="Save" loading={act.busy} onPress={() => act.run(`/press/customers/${clientId}`, { type: terms.type, days: parseCount(terms.days) ?? 0 }, { method: 'PUT', then: () => (setTerms(null), cust.reload()) })} />
          </>
        )}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
