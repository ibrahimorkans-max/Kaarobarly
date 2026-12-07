import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { DocumentViewer } from '@/components/doc-viewer';
import { Btn, Card, Chips, Field, IconBtn, KV, Loader, Row, Screen, SearchBar, Section, Sheet, Txt, confirm, fm } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import type { Paper } from '@/lib/pdf';
import { kotHtml } from '@/lib/restaurant-docs';
import { kotEscPos } from '@/lib/escpos';
import { getPrinters, sendBytes } from '@/lib/printer';
import { ApiError } from '@/lib/api';
import { todayStr } from '@/components/ui';
import { ORDER_KIND_LABELS, hhmm, onMenuNow, qtyToString, soldOut, type Kot, type OrderLine, type RestaurantSettings, type Service, type TableOrder } from '@/lib/shared';

/** One order: add dishes with extras, send new items to the kitchen, then bill it at the counter. */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const { data, loading, error, reload, setData } = useApi<TableOrder>(`/orders/${id}`);
  const items = useApi<Service[]>('/services?limit=100');
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [dirty, setDirty] = useState(false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [pick, setPick] = useState<{ s: Service; mods: string[]; note: string } | null>(null);
  const [kots, setKots] = useState<Kot[] | null>(null);
  const [busy, setBusy] = useState('');
  const settings = useApi<RestaurantSettings>('/restaurant/settings');
  // taking a dish off: what the kitchen has needs a reason (and a manager's PIN for staff)
  const [voiding, setVoiding] = useState<{ index: number; reason: string; pin: string; needPin: boolean } | null>(null);
  const o = data;

  useEffect(() => {
    if (data && !dirty) setLines(data.lines);
  }, [data, dirty]);

  const day = todayStr();
  const at = hhmm();
  const menu = (items.data ?? []).filter((s) => s.status === 'active' && s.defaultPrice > 0 && !s.parentId && onMenuNow(s, at));
  const cats = [...new Set(menu.map((s) => s.category).filter(Boolean))];
  const needle = q.trim().toLowerCase();
  const shown = menu.filter((s) => (!cat || s.category === cat) && (!needle || s.name.toLowerCase().includes(needle)));
  const total = lines.reduce((s, l) => s + Math.round((l.qty * l.unitPrice) / 1000), 0);
  const unsent = lines.some((l) => l.sent < l.qty);
  const build = useCallback((paper: Paper) => (kots ? kotHtml(kots, paper) : ''), [kots]);

  const change = (next: OrderLine[]) => {
    setLines(next);
    setDirty(true);
  };
  function add(s: Service, mods: string[] = [], note = '') {
    const extra = s.modifiers.filter((m) => mods.includes(m.name)).reduce((a, m) => a + m.price, 0);
    const name = `${s.name}${mods.length ? ` (${mods.join(', ')})` : ''}`;
    const i = lines.findIndex((l) => l.serviceId === s.id && l.name === name && !note && !l.note);
    if (i >= 0) change(lines.map((l, k) => (k === i ? { ...l, qty: l.qty + 1000 } : l)));
    else change([...lines, { serviceId: s.id, name, qty: 1000, unit: s.unit, unitPrice: s.defaultPrice + extra, modifiers: mods, note, section: s.kitchenSection, sent: 0, taxRateBp: s.taxRateBp }]);
  }
  async function save(): Promise<TableOrder | null> {
    if (!dirty) return o ?? null;
    try {
      const r = await api<TableOrder>(`/orders/${id}`, { method: 'PUT', body: { lines } });
      setDirty(false);
      setData(r);
      return r;
    } catch (e: any) {
      toast(e.message, 'error');
      return null;
    }
  }
  async function send() {
    setBusy('kot');
    try {
      if (!(await save())) return;
      const k = await api<Kot[]>(`/orders/${id}/kot`, { method: 'POST' });
      const pr = (await getPrinters()).kitchen;
      if (pr?.autoPrint) {
        await sendBytes(pr.address, kotEscPos(k, pr.widthMm)).then(
          () => toast(`${k.length} ticket${k.length === 1 ? '' : 's'} sent to the kitchen`),
          (e: any) => (toast(`Kitchen printer: ${e.message}`, 'error'), setKots(k)),
        );
      } else setKots(k);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function bill() {
    if (unsent && !(await confirm('Not sent to the kitchen', 'Some items were not sent to the kitchen. Bill anyway?', 'Bill'))) return;
    if (!(await save())) return;
    router.push({ pathname: '/(tabs)/pos', params: { orderId: id } });
  }
  async function cancel() {
    if (!(await confirm('Cancel this order?', 'It is logged for the owner, with what the kitchen already made.', 'Cancel order'))) return;
    await api(`/orders/${id}/cancel`, { body: { reason: 'Cancelled at the counter' } }).catch((e) => toast(e.message, 'error'));
    router.back();
  }
  async function askBill(on: boolean) {
    if (!(await save())) return;
    const r = await api<TableOrder>(`/orders/${id}`, { method: 'PUT', body: { bill: on } }).catch((e) => toast(e.message, 'error'));
    if (r) setData(r);
  }
  async function voidNow() {
    if (!voiding) return;
    if (voiding.reason.trim().length < 2) return toast('Give a reason', 'error');
    setBusy('void');
    try {
      if (!(await save())) return;
      const r = await api<{ order: TableOrder; kot: Kot | null }>(`/orders/${id}/void`, { body: { index: voiding.index, qty: 1000, reason: voiding.reason.trim(), ...(voiding.pin ? { approvalPin: voiding.pin } : {}) } });
      setVoiding(null);
      setData(r.order);
      setLines(r.order.lines);
      if (r.kot) {
        toast('Cancel ticket sent to the kitchen');
        const pr = (await getPrinters()).kitchen;
        if (pr?.autoPrint) await sendBytes(pr.address, kotEscPos([r.kot], pr.widthMm)).catch(() => undefined);
      }
    } catch (e: any) {
      if (e instanceof ApiError && e.needsApproval) setVoiding((v) => v && { ...v, needPin: true });
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function delivery(status: 'preparing' | 'on_the_way' | 'delivered', rider?: string) {
    const r = await api<TableOrder>(`/orders/${id}`, { method: 'PUT', body: { deliveryStatus: status, ...(rider !== undefined ? { rider } : {}) } }).catch((e) => toast(e.message, 'error'));
    if (r) setData(r);
  }

  return (
    <Screen
      footer={
        o?.status === 'open' ? (
          <Row gap={10}>
            <Btn style={{ flex: 1 }} kind="secondary" icon="flame-outline" title="Send to kitchen" onPress={send} loading={busy === 'kot'} disabled={!unsent} />
            <Btn style={{ flex: 1 }} icon="card-outline" title={`Bill ${fm(total)}`} onPress={bill} disabled={!lines.length} />
          </Row>
        ) : undefined
      }>
      <Stack.Screen options={{ title: o ? (o.kind === 'dine_in' ? `Table ${o.table}` : `${ORDER_KIND_LABELS[o.kind]} ${o.number}`) : 'Order' }} />
      <Loader loading={loading && !o} error={o ? '' : error} onRetry={reload}>
        {o && (
          <>
            <Card style={{ gap: 2 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '700' }}>
                  {o.token ? `Token ${o.token} · ` : ''}
                  {o.number} · {ORDER_KIND_LABELS[o.kind]}
                  {o.guests ? ` · ${o.guests} guests` : ''}
                </Txt>
                <Txt style={{ fontWeight: '800' }}>{fm(total)}</Txt>
              </Row>
              {o.kind === 'dine_in' && o.status === 'open' && (
                <Btn small kind={o.billAt ? 'secondary' : 'ghost'} icon="receipt-outline" title={o.billAt ? 'Bill asked · undo' : 'Guests asked for the bill'} onPress={() => askBill(!o.billAt)} />
              )}
              {!!(o.customer || o.phone) && <Txt v="small">{[o.customer, o.phone, o.address].filter(Boolean).join(' · ')}</Txt>}
              {o.status !== 'open' && <Txt color={th.danger}>This order is {o.status}.</Txt>}
            </Card>
            {o.kind === 'delivery' && o.status === 'open' && (
              <Card style={{ gap: 8 }}>
                {!!settings.data?.riders.length && (
                  <Chips value={o.rider} onChange={(v) => (setData({ ...o, rider: v }), delivery((o.deliveryStatus || 'preparing') as any, v))} options={settings.data.riders.map((r) => ({ value: r.name, label: r.name }))} />
                )}
                <Field label="Rider" value={o.rider} onChangeText={(v) => setData({ ...o, rider: v })} onEndEditing={() => delivery((o.deliveryStatus || 'preparing') as any, o.rider)} />
                <Chips value={o.deliveryStatus || 'preparing'} onChange={(v) => delivery(v as any)} options={[{ value: 'preparing', label: 'Preparing' }, { value: 'on_the_way', label: 'On the way' }, { value: 'delivered', label: 'Delivered' }]} />
                <Txt v="small">Collect the cash on delivery, then bill the order at the counter.</Txt>
              </Card>
            )}
            <Section title={`On the order (${lines.length})`}>
              {lines.length === 0 && <Txt v="sub">Tap dishes below to add them.</Txt>}
              {lines.map((l, i) => (
                <Row key={`${l.name}-${i}`} style={{ alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <Txt style={{ fontWeight: '700' }}>{l.name}</Txt>
                    <Txt v="small">
                      {fm(l.unitPrice)}
                      {l.note ? ` · ${l.note}` : ''}
                      {l.sent >= l.qty ? ' · in kitchen' : l.sent ? ` · ${qtyToString(l.qty - l.sent)} not sent` : l.section ? ' · not sent' : ''}
                    </Txt>
                  </View>
                  {o.status === 'open' && <IconBtn icon="remove" label={`Less ${l.name}`} onPress={() => (l.qty - 1000 < l.sent ? setVoiding({ index: i, reason: '', pin: '', needPin: false }) : change(l.qty <= 1000 ? lines.filter((_, k) => k !== i) : lines.map((x, k) => (k === i ? { ...x, qty: x.qty - 1000 } : x))))} />}
                  <Txt style={{ minWidth: 26, textAlign: 'center', fontWeight: '800' }}>{qtyToString(l.qty)}</Txt>
                  {o.status === 'open' && <IconBtn icon="add" label={`More ${l.name}`} onPress={() => change(lines.map((x, k) => (k === i ? { ...x, qty: x.qty + 1000 } : x)))} />}
                </Row>
              ))}
              {dirty && <Btn small kind="secondary" title="Save changes" onPress={() => void save()} />}
            </Section>
            {o.status === 'open' && (
              <Section title="Menu">
                <SearchBar value={q} onChange={setQ} placeholder="Search the menu" />
                {cats.length > 1 && <Chips value={cat} onChange={setCat} options={[{ value: '', label: 'All' }, ...cats.map((c) => ({ value: c, label: c }))]} />}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {shown.map((s) => {
                    const gone = soldOut(s, day);
                    return (
                      <Pressable
                        key={s.id}
                        accessibilityRole="button"
                        accessibilityLabel={gone ? `${s.name}, sold out` : `Add ${s.name}`}
                        disabled={gone}
                        onPress={() => (s.modifiers.length ? setPick({ s, mods: [], note: '' }) : add(s))}
                        onLongPress={() => setPick({ s, mods: [], note: '' })}
                        style={{ width: '47%', flexGrow: 1, backgroundColor: th.card, borderRadius: 16, padding: 12, gap: 4, opacity: gone ? 0.45 : 1, boxShadow: '0 4px 14px rgba(41,52,110,0.06)' } as any}>
                        <Txt numberOfLines={2} style={{ fontWeight: '700' }}>
                          {s.name}
                        </Txt>
                        <Row style={{ justifyContent: 'space-between' }}>
                          <Txt style={{ color: gone ? th.danger : th.primary, fontWeight: '800' }}>{gone ? 'Sold out' : fm(s.defaultPrice)}</Txt>
                          {s.modifiers.length > 0 && <Ionicons name="options-outline" size={16} color={th.sub} />}
                        </Row>
                      </Pressable>
                    );
                  })}
                </View>
                <Txt v="small">Long-press a dish to add a note (less spicy, no onion).</Txt>
              </Section>
            )}
            {o.status === 'open' && can('pos.manage') && <Btn kind="ghost" title="Cancel order" onPress={cancel} />}
          </>
        )}
      </Loader>
      <Sheet visible={!!pick} title={pick?.s.name ?? ''} onClose={() => setPick(null)}>
        {pick?.s.modifiers.map((md) => {
          const onIt = pick.mods.includes(md.name);
          return (
            <Pressable key={md.name} accessibilityRole="checkbox" accessibilityState={{ checked: onIt }} onPress={() => setPick((p) => p && { ...p, mods: onIt ? p.mods.filter((x) => x !== md.name) : [...p.mods, md.name] })} style={{ paddingVertical: 8 }}>
              <Row>
                <Ionicons name={onIt ? 'checkbox' : 'square-outline'} size={22} color={onIt ? th.primary : th.sub} />
                <Txt style={{ flex: 1 }}>{md.name}</Txt>
                {md.price > 0 && <Txt v="small">+ {fm(md.price)}</Txt>}
              </Row>
            </Pressable>
          );
        })}
        <Field label="Note for the kitchen" value={pick?.note ?? ''} onChangeText={(v) => setPick((p) => p && { ...p, note: v })} placeholder="less spicy, no onion" />
        <KV k="Price" v={fm((pick?.s.defaultPrice ?? 0) + (pick?.s.modifiers.filter((m) => pick.mods.includes(m.name)).reduce((a, m) => a + m.price, 0) ?? 0))} bold />
        <Btn
          icon="add"
          title="Add to order"
          onPress={() => {
            if (pick) add(pick.s, pick.mods, pick.note.trim());
            setPick(null);
          }}
        />
      </Sheet>
      <Sheet visible={!!voiding} title={voiding ? `Take off ${lines[voiding.index]?.name ?? ''}` : ''} onClose={() => setVoiding(null)}>
        {voiding && (
          <>
            <Txt v="sub">The kitchen already has this. A cancel ticket goes to them so they stop.</Txt>
            <Chips value={voiding.reason} onChange={(v) => setVoiding({ ...voiding, reason: v })} options={['Guest changed mind', 'Ordered by mistake', 'Took too long', 'Wrong dish'].map((r) => ({ value: r, label: r }))} />
            <Field label="Reason" value={voiding.reason} onChangeText={(v) => setVoiding({ ...voiding, reason: v })} />
            {(voiding.needPin || !can('pos.manage')) && (
              <Field label="Manager PIN" value={voiding.pin} onChangeText={(v) => setVoiding({ ...voiding, pin: v.replace(/[^0-9]/g, '').slice(0, 8) })} keyboardType="number-pad" secureTextEntry hint="A manager enters their approval PIN" />
            )}
            <Btn kind="danger" icon="close-circle-outline" title="Take off and tell the kitchen" onPress={voidNow} loading={busy === 'void'} />
          </>
        )}
      </Sheet>
      {kots && <DocumentViewer visible={!!kots} onClose={() => setKots(null)} title={`Kitchen tickets (${kots.length})`} fileName="kot" build={build} defaultPaper="thermal" papers={[{ value: 'thermal', label: 'Thermal 80mm' }, { value: 'thermal58', label: 'Thermal 58mm' }]} note="Sent to the kitchen screen. Print for a kitchen printer." />}
    </Screen>
  );
}
