import * as Clipboard from 'expo-clipboard';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { GarmentPreview } from '@/components/garment-preview';
import { Badge, Btn, Card, Chips, DateField, Field, IconBtn, KV, Loader, Notice, Row, Screen, Section, Select, Sheet, Txt, addDays, confirm, fd, fm, todayStr } from '@/components/ui';
import { NewClientSheet } from '@/components/new-client-sheet';
import { api, useApi } from '@/lib/api';
import { tr } from '@/lib/i18n';
import { useTheme, useToast } from '@/lib/app-context';
import { pickImage } from '@/lib/image';
import { printDoc, sharePdf } from '@/lib/pdf';
import { qrSvg } from '@/lib/qr';
import {
  PAYMENT_METHOD_LABELS,
  STITCH_STATUSES,
  STITCH_STATUS_LABELS,
  TAILOR_MESSAGES,
  garmentList,
  garmentOf,
  parseMoney,
  parseQty,
  scaledToString,
  type BusinessProfile,
  type Client,
  type Design,
  type Employee,
  type MeasurementProfile,
  type PaymentMethod,
  type Service,
  type StitchItem,
  type StitchOrder,
  type StitchStatus,
  type TailorMessage,
  type TailorSettings,
} from '@/lib/shared';
import { orderMessage, orderSlipHtml, sendWhatsApp, statusBadge, trackUrl } from '@/lib/tailor';
import { cardSlipHtml } from '@/lib/tailor-card';

const METHODS: PaymentMethod[] = ['cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'card', 'other'];
const MSG_LABELS: Record<TailorMessage, string> = { confirmation: 'Booking', measurement: 'Measurements saved', payment: 'Payment received', progress: 'Progress', reminder: 'Reminder', ready: 'Ready', approval: 'Design approval' };
const FLOW: StitchStatus[] = STITCH_STATUSES.filter((s) => s !== 'cancelled');

interface ItemForm {
  garment: string;
  profileId: string | null;
  designId: string | null;
  qty: string;
  price: string;
  fabric: string;
  fabricItemId: string | null;
  fabricQty: string;
  fabricPrice: string;
  notes: string;
}
interface Form {
  clientId: string;
  orderDate: string;
  deliveryDate: string;
  urgent: boolean;
  workerId: string | null;
  items: ItemForm[];
  instructions: string;
  notes: string;
  advance: string;
  method: PaymentMethod;
  reason: string;
}
const blankItem = (garment = 'shalwar_kameez', profileId: string | null = null, designId: string | null = null): ItemForm => ({ garment, profileId, designId, qty: '1', price: '', fabric: '', fabricItemId: null, fabricQty: '', fabricPrice: '', notes: '' });

/** One stitching order: book it, follow it through the stages, take payments, and keep the customer posted. */
export default function StitchOrderScreen() {
  const th = useTheme();
  const toast = useToast();
  const params = useLocalSearchParams<{ id?: string; clientId?: string; profileId?: string; designId?: string }>();
  const [id, setId] = useState(params.id ?? '');
  const order = useApi<StitchOrder>(id ? `/tailor/orders/${id}` : null);
  const settings = useApi<TailorSettings>('/tailor/settings');
  const clients = useApi<Client[]>('/clients?limit=500');
  const designs = useApi<Design[]>('/tailor/designs');
  const services = useApi<Service[]>('/services?limit=500');
  const staff = useApi<Employee[]>('/employees');
  const biz = useApi<BusinessProfile[]>('/businesses');
  const custom = settings.data?.garments ?? [];
  const precision = biz.data?.[0]?.currencyPrecision ?? 2;
  const [f, setF] = useState<Form | null>(null);
  const profiles = useApi<MeasurementProfile[]>(f?.clientId || order.data?.clientId ? `/tailor/measurements?clientId=${f?.clientId || order.data?.clientId}` : null);
  const [busy, setBusy] = useState('');
  const [newClient, setNewClient] = useState<string | null>(null);
  const [pay, setPay] = useState<{ amount: string; method: PaymentMethod; reference: string } | null>(null);
  const [qr, setQr] = useState(false);
  const [moveTo, setMoveTo] = useState<{ status: StitchStatus; note: string } | null>(null);

  // a new order starts from the measurements or design it was opened from
  useEffect(() => {
    if (id || f || !settings.data) return;
    const days = settings.data.deliveryDays;
    const startGarment = 'shalwar_kameez';
    setF({ clientId: params.clientId ?? '', orderDate: todayStr(), deliveryDate: addDays(todayStr(), days), urgent: false, workerId: null, items: [blankItem(startGarment, params.profileId ?? null, params.designId ?? null)], instructions: '', notes: '', advance: '', method: 'cash', reason: '' });
  }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!f || id) return;
    // pick the garment of the measurements or design it came with
    const p = (profiles.data ?? []).find((x) => x.id === params.profileId);
    const d = (designs.data ?? []).find((x) => x.id === params.designId);
    const garment = p?.garment ?? d?.config.garment;
    if (garment && f.items[0].garment !== garment) setItem(0, { garment, price: d && !f.items[0].price ? scaledToString(d.price, precision, true) : f.items[0].price });
  }, [profiles.data, designs.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Form>) => setF((x) => (x ? { ...x, ...patch } : x));
  const setItem = (i: number, patch: Partial<ItemForm>) => setF((x) => (x ? { ...x, items: x.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) } : x));
  const items: StitchItem[] = useMemo(
    () =>
      (f?.items ?? []).map((i) => ({
        garment: i.garment,
        profileId: i.profileId,
        designId: i.designId,
        qty: Math.max(1, Math.round(Number(i.qty) || 1)),
        price: parseMoney(i.price, precision) ?? 0,
        fabric: i.fabric,
        fabricItemId: i.fabricItemId,
        fabricQty: i.fabricItemId ? (parseQty(i.fabricQty) ?? 0) : 0,
        fabricPrice: i.fabricItemId ? (parseMoney(i.fabricPrice, precision) ?? 0) : 0,
        notes: i.notes,
      })),
    [f?.items, precision],
  );
  const total = items.reduce((s, i) => s + i.qty * i.price + (i.fabricItemId ? Math.round((i.fabricQty * i.fabricPrice) / 1000) : 0), 0);
  const cur = { currency: biz.data?.[0]?.currency ?? 'PKR', currencyPrecision: precision };
  const fabrics = (services.data ?? []).filter((s) => s.trackStock && s.status === 'active');
  const workers = (staff.data ?? []).filter((e) => e.status === 'active');
  const o = order.data;

  function editFrom(o: StitchOrder) {
    setF({
      clientId: o.clientId, orderDate: o.orderDate, deliveryDate: o.deliveryDate, urgent: o.urgent, workerId: o.workerId, instructions: o.instructions, notes: o.notes, advance: '', method: 'cash', reason: '',
      items: o.items.map((i) => ({ garment: i.garment, profileId: i.profileId, designId: i.designId, qty: String(i.qty), price: scaledToString(i.price, o.currencyPrecision, true), fabric: i.fabric, fabricItemId: i.fabricItemId, fabricQty: i.fabricQty ? scaledToString(i.fabricQty, 3, true) : '', fabricPrice: i.fabricPrice ? scaledToString(i.fabricPrice, o.currencyPrecision, true) : '', notes: i.notes })),
    });
  }

  async function save() {
    if (!f) return;
    if (!f.clientId) return toast('Choose the customer', 'error');
    if (!f.items.length) return toast('Add a garment', 'error');
    if (f.items.some((i) => i.price && parseMoney(i.price, precision) === null)) return toast('Check the prices', 'error');
    const advance = parseMoney(f.advance, precision) ?? 0;
    if (advance > total) return toast('The advance is more than the total', 'error');
    setBusy('save');
    try {
      const body = { clientId: f.clientId, orderDate: f.orderDate, deliveryDate: f.deliveryDate, urgent: f.urgent, workerId: f.workerId, items, instructions: f.instructions, notes: f.notes };
      const saved = id
        ? await api<StitchOrder>(`/tailor/orders/${id}`, { method: 'PUT', body: { ...body, reason: f.reason } })
        : await api<StitchOrder>('/tailor/orders', { body: { ...body, ...(advance > 0 ? { advance: { amount: advance, method: f.method, reference: '' } } : {}) } });
      order.setData(saved);
      setF(null);
      if (!id) {
        setId(saved.id);
        router.setParams({ id: saved.id });
      }
      toast(id ? 'Order updated' : `Order ${saved.number} booked`);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function move(status: StitchStatus, note = '') {
    if (!o) return;
    setBusy(status);
    try {
      const next = await api<StitchOrder>(`/tailor/orders/${o.id}/status`, { body: { status, note } });
      order.setData(next);
      setMoveTo(null);
      if (status === 'ready' && (await confirm('Tell the customer?', `Send ${o.clientName} a WhatsApp message that the order is ready?`, 'WhatsApp'))) sendWhatsApp(next.clientPhone, orderMessage('ready', next, biz.data?.[0] ?? null));
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function takePayment() {
    if (!o || !pay) return;
    const amount = parseMoney(pay.amount, o.currencyPrecision);
    if (!amount || amount <= 0) return toast('Enter the amount', 'error');
    setBusy('pay');
    try {
      const next = await api<StitchOrder>(`/tailor/orders/${o.id}/pay`, { body: { amount, method: pay.method, reference: pay.reference } });
      order.setData(next);
      setPay(null);
      toast('Payment recorded');
      if (await confirm('Send a receipt?', 'Send the payment message on WhatsApp?', 'WhatsApp')) sendWhatsApp(next.clientPhone, orderMessage('payment', next, biz.data?.[0] ?? null, { amount: fm(amount, next) }));
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function addPhoto() {
    if (!o) return;
    try {
      const img = await pickImage();
      if (!img) return;
      if (o.photos.length >= 8) return toast('Up to 8 photos per order', 'error');
      order.setData(await api<StitchOrder>(`/tailor/orders/${o.id}/photos`, { method: 'PUT', body: { photos: [...o.photos, img] } }));
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  async function removePhoto(i: number) {
    if (!o || !(await confirm('Remove photo', 'Remove this photo from the order?', 'Remove'))) return;
    order.setData(await api<StitchOrder>(`/tailor/orders/${o.id}/photos`, { method: 'PUT', body: { photos: o.photos.filter((_, j) => j !== i) } }));
  }
  async function repeat() {
    if (!o || !(await confirm('Repeat order', `Book a new order for ${o.clientName} with the same garments, measurements and design?`, 'Book'))) return;
    try {
      const n = await api<StitchOrder>(`/tailor/orders/${o.id}/repeat`, { body: {} });
      router.replace({ pathname: '/tailor/order', params: { id: n.id } });
      toast(`Order ${n.number} booked`);
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const slip = () => (o ? orderSlipHtml(o, biz.data?.[0] ?? null, profiles.data ?? [], designs.data ?? [], custom) : '');
  const card = () =>
    o ? cardSlipHtml(o, biz.data?.find((x) => x.id === o.businessId) ?? biz.data?.[0] ?? null, { theme: settings.data?.cardTheme ?? 'noir', tagline: settings.data?.cardTagline ?? '', custom }) : '';

  // ---------------------------------------------------------------- the form
  if (f) {
    return (
      <Screen
        footer={
          <Row gap={8}>
            {!!id && <Btn style={{ flex: 1 }} kind="secondary" title="Cancel" onPress={() => setF(null)} />}
            <Btn style={{ flex: 2 }} icon="checkmark" title={id ? 'Save changes' : `${tr('Book order')} · ${fm(total, cur)}`} onPress={save} loading={busy === 'save'} />
          </Row>
        }>
        <Stack.Screen options={{ title: id ? `Edit ${o?.number ?? 'order'}` : 'New stitching order' }} />
        <Select<Client>
          label="Customer"
          placeholder="Choose or add a customer"
          value={(clients.data ?? []).find((c) => c.id === f.clientId)?.name ?? o?.clientName ?? ''}
          items={id ? [] : (clients.data ?? [])}
          getKey={(c) => c.id}
          getLabel={(c) => c.name}
          getSub={(c) => c.phone}
          onSelect={(c) => set({ clientId: c.id, items: f.items.map((i) => ({ ...i, profileId: null })) })}
          onAdd={id ? undefined : (typed) => setNewClient(typed)}
          addLabel="Add customer"
        />
        {f.items.map((it, i) => {
          const mine = (profiles.data ?? []).filter((p) => p.garment === it.garment);
          const design = (designs.data ?? []).find((d) => d.id === it.designId);
          const fabric = fabrics.find((s) => s.id === it.fabricItemId);
          return (
            <Card key={i} style={{ gap: 10 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '800' }}>Garment {i + 1}</Txt>
                {f.items.length > 1 && <IconBtn icon="trash-outline" label="Remove garment" onPress={() => set({ items: f.items.filter((_, j) => j !== i) })} />}
              </Row>
              <Select
                label="Garment"
                placeholder="Choose"
                value={garmentOf(it.garment, custom).name}
                items={garmentList(custom)}
                getKey={(g) => g.key}
                getLabel={(g) => g.name}
                getSub={(g) => (g.custom ? 'My template' : g.group)}
                onSelect={(g) => setItem(i, { garment: g.key, profileId: (profiles.data ?? []).find((p) => p.garment === g.key)?.id ?? null })}
              />
              <Select<MeasurementProfile>
                label="Measurements"
                placeholder={f.clientId ? (mine.length ? 'Choose measurements' : 'None yet for this garment') : 'Choose the customer first'}
                value={mine.find((p) => p.id === it.profileId) ? `${garmentOf(it.garment, custom).name}${mine.find((p) => p.id === it.profileId)!.name ? ` · ${mine.find((p) => p.id === it.profileId)!.name}` : ''} (${fd(mine.find((p) => p.id === it.profileId)!.updatedAt.slice(0, 10))})` : ''}
                items={mine}
                getKey={(p) => p.id}
                getLabel={(p) => `${p.name || garmentOf(p.garment, custom).name}`}
                getSub={(p) => `Updated ${fd(p.updatedAt.slice(0, 10))}`}
                onSelect={(p) => setItem(i, { profileId: p.id })}
              />
              {!!f.clientId && !mine.length && <Btn small kind="ghost" icon="body-outline" title="Take measurements now" onPress={() => router.push({ pathname: '/tailor/measure', params: { clientId: f.clientId, garment: it.garment } })} />}
              <Select<Design>
                label="Design (optional)"
                placeholder="Choose from the design library"
                value={design?.name ?? ''}
                items={designs.data ?? []}
                getKey={(d) => d.id}
                getLabel={(d) => d.name}
                getSub={(d) => `${d.category}${d.price ? ` · ${fm(d.price, cur)}` : ''}`}
                onSelect={(d) => setItem(i, { designId: d.id, garment: d.config.garment, price: it.price || (d.price ? scaledToString(d.price, precision, true) : '') })}
              />
              <Row gap={8} style={{ alignItems: 'flex-start' }}>
                <Field style={{ flex: 1 }} label="Pieces" keyboardType="number-pad" value={it.qty} onChangeText={(qty) => setItem(i, { qty })} />
                <Field style={{ flex: 2 }} label="Stitching price (each)" money value={it.price} onChangeText={(price) => setItem(i, { price })} />
              </Row>
              <Field label="Fabric" placeholder="e.g. customer's own, white wash & wear 4.5 m" value={it.fabric} onChangeText={(fabric) => setItem(i, { fabric })} />
              {fabrics.length > 0 && (
                <Select<Service>
                  label="Shop fabric from stock (optional)"
                  placeholder="Customer brings fabric"
                  value={fabric?.name ?? ''}
                  items={[{ id: '', name: 'Customer brings fabric' } as Service, ...fabrics]}
                  getKey={(s) => s.id}
                  getLabel={(s) => s.name}
                  getSub={(s) => (s.id ? `${fm(s.defaultPrice, cur)} per ${s.unit || 'unit'}` : '')}
                  onSelect={(s) => setItem(i, { fabricItemId: s.id || null, fabricPrice: s.id ? scaledToString(s.defaultPrice, precision, true) : '', fabricQty: s.id ? it.fabricQty : '' })}
                />
              )}
              {!!fabric && (
                <Row gap={8} style={{ alignItems: 'flex-start' }}>
                  <Field style={{ flex: 1 }} label={`Fabric used (${fabric.unit || 'units'})`} keyboardType="decimal-pad" value={it.fabricQty} onChangeText={(fabricQty) => setItem(i, { fabricQty })} />
                  <Field style={{ flex: 1 }} label={`Price per ${fabric.unit || 'unit'}`} money value={it.fabricPrice} onChangeText={(fabricPrice) => setItem(i, { fabricPrice })} hint="0 if included" />
                </Row>
              )}
              <Field label="Notes for this garment" value={it.notes} onChangeText={(notes) => setItem(i, { notes })} />
            </Card>
          );
        })}
        <Btn kind="secondary" icon="add" title="Add another garment" onPress={() => set({ items: [...f.items, blankItem(f.items[f.items.length - 1]?.garment)] })} />
        <Row gap={8} style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <DateField label="Order date" value={f.orderDate} onChange={(orderDate) => set({ orderDate })} />
          </View>
          <View style={{ flex: 1 }}>
            <DateField label="Delivery date" value={f.deliveryDate} onChange={(deliveryDate) => set({ deliveryDate })} quick={[3, 7, 14].map((d) => ({ label: `${d} days`, value: addDays(f.orderDate, d) }))} />
          </View>
        </Row>
        <Chips value={f.urgent ? 'yes' : 'no'} onChange={(v) => set({ urgent: v === 'yes' })} options={[{ value: 'no', label: 'Normal' }, { value: 'yes', label: '⚡ Urgent' }]} />
        {workers.length > 0 && (
          <Select<Employee> label="Worker" placeholder="Not assigned" value={workers.find((w) => w.id === f.workerId)?.name ?? ''} items={workers} getKey={(w) => w.id} getLabel={(w) => w.name} getSub={(w) => w.designation} onSelect={(w) => set({ workerId: w.id })} />
        )}
        <Field label="Special instructions" multiline value={f.instructions} onChangeText={(instructions) => set({ instructions })} placeholder="e.g. double stitching, extra pocket inside" />
        <Field label="Internal notes" value={f.notes} onChangeText={(notes) => set({ notes })} />
        {!id ? (
          <Card style={{ gap: 8 }}>
            <KV k="Total" v={fm(total, cur)} bold />
            <Field label="Advance taken now" money value={f.advance} onChangeText={(advance) => set({ advance })} />
            {!!f.advance && <Chips value={f.method} onChange={(method) => set({ method })} options={METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />}
            <KV k="Balance at delivery" v={fm(Math.max(0, total - (parseMoney(f.advance, precision) ?? 0)), cur)} />
          </Card>
        ) : (
          <>
            <KV k="New total" v={fm(total, cur)} bold />
            <Field label="Reason for the change (kept with the bill)" value={f.reason} onChangeText={(reason) => set({ reason })} />
          </>
        )}
        <NewClientSheet
          name={newClient}
          onClose={() => setNewClient(null)}
          onSaved={(c) => {
            clients.setData([c, ...(clients.data ?? [])]);
            setF((x) => x && { ...x, clientId: c.id, items: x.items.map((i) => ({ ...i, profileId: null })) });
          }}
        />
      </Screen>
    );
  }

  // ---------------------------------------------------------------- the order
  const at = o ? FLOW.indexOf(o.status) : -1;
  const next = o && at >= 0 && at < FLOW.length - 1 ? FLOW[at + 1] : null;
  const closed = o?.status === 'delivered' || o?.status === 'cancelled';
  return (
    <Screen onRefresh={order.reload}>
      <Stack.Screen options={{ title: o ? `Order ${o.number}` : 'Order' }} />
      <Loader loading={!o} error={order.error} onRetry={order.reload}>
        {o && (
          <>
            <Card style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '800', fontSize: 18, flex: 1 }}>
                  {o.urgent ? '⚡ ' : ''}
                  {o.clientName}
                </Txt>
                <Badge status={statusBadge(o.status)} label={STITCH_STATUS_LABELS[o.status]} />
              </Row>
              <Txt v="small">{`${o.number} · booked ${fd(o.orderDate)} · delivery ${fd(o.deliveryDate)}${o.clientPhone ? ` · ${o.clientPhone}` : ''}`}</Txt>
              {!!o.workerName && <Txt v="small">{`Worker: ${o.workerName}`}</Txt>}
              {!closed && next && <Btn icon="arrow-forward" title={`Move to: ${STITCH_STATUS_LABELS[next]}`} loading={busy === next} onPress={() => move(next)} />}
            </Card>

            <Section title="Stages">
              <Card style={{ gap: 0 }}>
                {FLOW.map((s, i) => {
                  const done = o.status !== 'cancelled' && i <= at;
                  const when = o.history?.filter((h) => h.status === s).pop();
                  return (
                    <Pressable key={s} disabled={closed} onPress={() => setMoveTo({ status: s, note: '' })} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 }}>
                      <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: done ? th.primary : th.border, borderWidth: s === o.status ? 3 : 0, borderColor: th.primarySoft }} />
                      <Txt style={{ flex: 1, fontWeight: s === o.status ? '800' : '500' }} color={done ? th.text : th.sub}>
                        {STITCH_STATUS_LABELS[s]}
                      </Txt>
                      {!!when && <Txt v="small">{`${fd(when.at.slice(0, 10))}${when.by ? ` · ${when.by}` : ''}`}</Txt>}
                    </Pressable>
                  );
                })}
                {o.status === 'cancelled' && <Notice kind="danger">{`Cancelled${o.history?.slice(-1)[0]?.note ? `: ${o.history.slice(-1)[0].note}` : ''}`}</Notice>}
              </Card>
            </Section>

            <Section title="Garments">
              {o.items.map((i, k) => {
                const d = (designs.data ?? []).find((x) => x.id === i.designId);
                const p = (profiles.data ?? []).find((x) => x.id === i.profileId);
                return (
                  <Card key={k} style={{ flexDirection: 'row', gap: 12 }}>
                    {d && (d.image ? <Image source={{ uri: d.image }} style={{ width: 64, height: 96, borderRadius: 8 }} /> : <GarmentPreview config={d.config} custom={custom} size={64} />)}
                    <View style={{ flex: 1, gap: 3 }}>
                      <Txt style={{ fontWeight: '800' }}>{`${i.qty} × ${garmentOf(i.garment, custom).name}`}</Txt>
                      {!!d && <Txt v="small">{d.name}</Txt>}
                      {!!i.fabric && <Txt v="small">{`Fabric: ${i.fabric}`}</Txt>}
                      {!!i.notes && <Txt v="small">{i.notes}</Txt>}
                      <Txt v="small" style={{ fontWeight: '700' }}>
                        {fm(i.qty * i.price, o)}
                      </Txt>
                      {p ? (
                        <Btn small kind="ghost" icon="body-outline" title="Measurements" onPress={() => router.push({ pathname: '/tailor/measure', params: { id: p.id } })} />
                      ) : (
                        <Txt v="small" color={th.warn}>
                          No measurements linked
                        </Txt>
                      )}
                    </View>
                  </Card>
                );
              })}
              {!!o.instructions && <Notice>{o.instructions}</Notice>}
            </Section>

            <Section title="Money">
              <Card style={{ gap: 4 }}>
                <KV k="Total" v={fm(o.total, o)} />
                <KV k="Paid" v={fm(o.paid, o)} />
                <KV k="Balance" v={fm(o.balance, o)} bold color={o.balance ? th.warn : th.success} />
                {!!o.invoiceNumber && <Btn small kind="ghost" icon="document-text-outline" title={`Bill ${o.invoiceNumber}`} onPress={() => router.push(`/invoice/${o.invoiceId}` as any)} />}
                {o.balance > 0 && o.status !== 'cancelled' && <Btn icon="cash-outline" title="Take payment" onPress={() => setPay({ amount: scaledToString(o.balance, o.currencyPrecision, true), method: 'cash', reference: '' })} />}
              </Card>
            </Section>

            <Section title="WhatsApp">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(Object.keys(TAILOR_MESSAGES) as TailorMessage[])
                  .filter((k) => k !== 'approval' && k !== 'payment')
                  .map((k) => (
                    <Btn key={k} small kind="secondary" icon="logo-whatsapp" title={MSG_LABELS[k]} onPress={() => sendWhatsApp(o.clientPhone, orderMessage(k, o, biz.data?.[0] ?? null))} />
                  ))}
              </View>
              {!o.clientPhone && <Txt v="small">Add the customer's phone number to send to them directly.</Txt>}
            </Section>

            <Section title="Photos">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {o.photos.map((p, i) => (
                  <Pressable key={i} onLongPress={() => removePhoto(i)} accessibilityLabel="Photo; long-press to remove">
                    <Image source={{ uri: p }} style={{ width: 92, height: 92, borderRadius: 10 }} />
                  </Pressable>
                ))}
                <Btn small kind="secondary" icon="camera-outline" title="Add photo" onPress={addPhoto} />
              </View>
              {o.photos.length > 0 && <Txt v="small">Long-press a photo to remove it.</Txt>}
            </Section>

            <Section title="More">
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Btn small icon="card-outline" title="Print card slip" onPress={() => printDoc(card(), 'A4').catch((e) => toast(e.message, 'error'))} />
                <Btn small kind="secondary" icon="share-outline" title="Card PDF" onPress={() => sharePdf(card(), 'A4', `Card ${o.number}`).catch((e) => toast(e.message, 'error'))} />
                <Btn small kind="secondary" icon="print-outline" title="Print slip" onPress={() => printDoc(slip(), 'A5').catch((e) => toast(e.message, 'error'))} />
                <Btn small kind="secondary" icon="share-outline" title="PDF" onPress={() => sharePdf(slip(), 'A5', `Order ${o.number}`).catch((e) => toast(e.message, 'error'))} />
                <Btn small kind="secondary" icon="qr-code-outline" title="Tracking QR" onPress={() => setQr(true)} />
                <Btn small kind="secondary" icon="sparkles-outline" title="AI preview" onPress={() => router.push({ pathname: '/tailor/studio', params: { orderId: o.id, designId: o.items.find((i) => i.designId)?.designId ?? '', clientId: o.clientId } })} />
                <Btn small kind="secondary" icon="repeat-outline" title="Repeat order" onPress={repeat} />
                {!closed && <Btn small kind="secondary" icon="create-outline" title="Edit" onPress={() => editFrom(o)} />}
                {!closed && <Btn small kind="danger" icon="close-circle-outline" title="Cancel order" onPress={() => setMoveTo({ status: 'cancelled', note: '' })} />}
              </View>
            </Section>
          </>
        )}
      </Loader>

      <Sheet visible={!!pay} title="Take payment" onClose={() => setPay(null)}>
        {pay && o && (
          <>
            <Field label={`Amount (balance ${fm(o.balance, o)})`} money value={pay.amount} onChangeText={(amount) => setPay({ ...pay, amount })} />
            <Chips value={pay.method} onChange={(method) => setPay({ ...pay, method })} options={METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
            {pay.method !== 'cash' && <Field label="Transaction ID / reference" value={pay.reference} onChangeText={(reference) => setPay({ ...pay, reference })} />}
            <Btn title="Record payment" icon="checkmark" onPress={takePayment} loading={busy === 'pay'} />
          </>
        )}
      </Sheet>

      <Sheet visible={!!moveTo} title={moveTo?.status === 'cancelled' ? 'Cancel this order?' : `Move to: ${moveTo ? STITCH_STATUS_LABELS[moveTo.status] : ''}`} onClose={() => setMoveTo(null)}>
        {moveTo && (
          <>
            {moveTo.status === 'cancelled' && <Notice kind="warn">The bill is cancelled too; money already paid stays with the customer as credit.</Notice>}
            <Field label="Note (optional)" value={moveTo.note} onChangeText={(note) => setMoveTo({ ...moveTo, note })} />
            <Btn kind={moveTo.status === 'cancelled' ? 'danger' : 'primary'} title={moveTo.status === 'cancelled' ? 'Cancel order' : 'Move'} loading={busy === moveTo.status} onPress={() => move(moveTo.status, moveTo.note)} />
          </>
        )}
      </Sheet>

      <Sheet visible={qr} title="Order tracking" onClose={() => setQr(false)}>
        {o && (
          <View style={{ alignItems: 'center', gap: 10 }}>
            <SvgXml xml={qrSvg(trackUrl(o), 220)} width={220} height={220} />
            <Txt v="small" style={{ textAlign: 'center' }}>
              The customer scans this to see the order stage and delivery date. Prices and measurements are not shown.
            </Txt>
            <Row gap={8}>
              <Btn small kind="secondary" icon="copy-outline" title="Copy link" onPress={() => Clipboard.setStringAsync(trackUrl(o)).then(() => toast('Link copied'))} />
              <Btn small kind="secondary" icon="logo-whatsapp" title="Send link" onPress={() => sendWhatsApp(o.clientPhone, `${orderMessage('progress', o, biz.data?.[0] ?? null)}\n${trackUrl(o)}`)} />
            </Row>
          </View>
        )}
      </Sheet>
    </Screen>
  );
}
