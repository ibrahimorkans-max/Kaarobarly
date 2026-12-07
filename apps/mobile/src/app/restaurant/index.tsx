import { Stack, router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Switch, View } from 'react-native';
import { DocumentViewer } from '@/components/doc-viewer';
import { Badge, Btn, Card, Chips, Empty, Field, Loader, Row, Screen, Section, Sheet, Txt, dt, fm } from '@/components/ui';
import { API_URL, api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import type { Paper } from '@/lib/pdf';
import { qrSvg } from '@/lib/qr';
import { ORDER_KIND_LABELS, TABLE_STATE_LABELS, moneyToInput, parseMoney, tableState, type Kot, type OrderKind, type RestaurantSettings, type TableOrder, type TableState } from '@/lib/shared';

interface TableDef {
  name: string;
  area: string;
  seats: number;
}
interface RiderRow {
  rider: string;
  orders: number;
  delivered: number;
  total: number;
}

/** The floor: tables in colour by state, and open takeaway, delivery and online orders. */
export default function RestaurantScreen() {
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const tables = useApi<TableDef[]>('/restaurant/tables');
  const orders = useApi<TableOrder[]>('/orders');
  const kots = useApi<Kot[]>('/kots');
  const settings = useApi<RestaurantSettings>('/restaurant/settings');
  const riders = useApi<RiderRow[]>('/restaurant/riders');
  const [area, setArea] = useState('');
  const [edit, setEdit] = useState<string | null>(null);
  const [start, setStart] = useState<{ kind: OrderKind; table: string; guests: string; customer: string; phone: string; address: string } | null>(null);
  const [act, setAct] = useState<TableOrder | null>(null);
  const [setup, setSetup] = useState<{ riders: string; fee: string; qr: boolean } | null>(null);
  const [qrs, setQrs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const open = orders.data ?? [];
  const byTable = new Map(open.filter((o) => o.kind === 'dine_in').map((o) => [o.table, o]));
  const areas = [...new Set((tables.data ?? []).map((t) => t.area).filter(Boolean))];
  const shown = (tables.data ?? []).filter((t) => !area || t.area === area);
  const others = open.filter((o) => o.kind !== 'dine_in');
  const covers = open.filter((o) => o.kind === 'dine_in').reduce((s, o) => s + o.guests, 0);
  const reload = useCallback(() => {
    tables.reload();
    orders.reload();
    kots.reload();
    riders.reload();
  }, [tables.reload, orders.reload, kots.reload, riders.reload]);
  // the floor stays open on a tablet: refresh every 20 seconds
  useEffect(() => {
    const t = setInterval(() => {
      orders.reload();
      kots.reload();
      setNow(Date.now());
    }, 20_000);
    return () => clearInterval(t);
  }, [orders.reload, kots.reload]);

  const COLOURS: Record<TableState, { bg: string; fg: string }> = {
    free: { bg: th.card, fg: th.text },
    seated: { bg: '#2563EB', fg: '#fff' },
    ordered: { bg: th.primary, fg: '#fff' },
    ready: { bg: '#16A34A', fg: '#fff' },
    bill: { bg: '#D97706', fg: '#fff' },
  };
  const stateOf = (o?: TableOrder) => tableState(o, (kots.data ?? []).filter((k) => k.orderId === o?.id));

  async function create() {
    if (!start) return;
    setBusy(true);
    try {
      const o = await api<TableOrder>('/orders', { body: { kind: start.kind, table: start.table, guests: Number(start.guests) || 0, customer: start.customer, phone: start.phone, address: start.address } });
      setStart(null);
      if (o.kind !== 'dine_in') toast(`Token ${o.token}`);
      router.push({ pathname: '/restaurant/order', params: { id: o.id } });
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function saveTables() {
    if (edit === null) return;
    // one table per line: "T1, Hall, 4"
    const list = edit
      .split('\n')
      .map((l) => l.split(',').map((x) => x.trim()))
      .filter((p) => p[0])
      .map(([name, a = '', seats = '4']) => ({ name: name.slice(0, 20), area: a.slice(0, 30), seats: Math.min(50, Number(seats) || 4) }));
    try {
      await api('/restaurant/tables', { method: 'PUT', body: { tables: list } });
      setEdit(null);
      tables.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  /** Move the order to a free table, or merge another busy table into it. */
  async function moveOrMerge(o: TableOrder, to: string) {
    const other = byTable.get(to);
    setBusy(true);
    try {
      if (other) {
        await api(`/orders/${other.id}/merge`, { body: { from: o.id } });
        toast(`${o.table} merged into ${to}`);
      } else {
        await api(`/orders/${o.id}`, { method: 'PUT', body: { table: to } });
        toast(`Moved to ${to}`);
      }
      setAct(null);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function saveSetup() {
    if (!setup) return;
    const fee = setup.fee.trim() ? parseMoney(setup.fee) : 0;
    if (fee === null || fee < 0) return toast('Delivery charge is not a valid amount', 'error');
    const list = setup.riders
      .split('\n')
      .map((l) => l.split(',').map((x) => x.trim()))
      .filter((p) => p[0])
      .map(([name, phone = '']) => ({ name: name.slice(0, 60), phone: phone.slice(0, 30) }));
    try {
      await api('/restaurant/settings', { method: 'PUT', body: { riders: list, deliveryFee: fee, qrOrdering: setup.qr } });
      setSetup(null);
      settings.reload();
      toast('Saved');
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const qrLink = (table: string) => `${API_URL}/s/${settings.data?.token}/t/${encodeURIComponent(table)}`;
  const buildQrs = useCallback(
    (paper: Paper) =>
      `<!doctype html><html><head><meta charset="utf-8"/><title>Table QR codes</title><style>
@page { size: ${paper === 'A5' ? 'A5' : 'A4'}; margin: 12mm; } body { font-family: system-ui, sans-serif; }
.g { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10mm; } .c { border: 1px dashed #999; border-radius: 6mm; padding: 6mm; text-align: center; page-break-inside: avoid; }
.c b { display: block; font-size: 22px; margin-bottom: 3mm; } .c small { display: block; color: #555; margin-top: 3mm; }
</style></head><body><div class="g">${(tables.data ?? []).map((t) => `<div class="c"><b>Table ${t.name}</b>${qrSvg(qrLink(t.name), 150)}<small>Scan to see the menu and order</small></div>`).join('')}</div></body></html>`,
    [tables.data, settings.data?.token],
  );

  return (
    <Screen onRefresh={reload}>
      <Stack.Screen options={{ title: 'Restaurant' }} />
      <Row gap={8}>
        <Btn style={{ flex: 1 }} small kind="secondary" icon="bag-handle-outline" title="Takeaway" onPress={() => setStart({ kind: 'takeaway', table: '', guests: '', customer: '', phone: '', address: '' })} />
        <Btn style={{ flex: 1 }} small kind="secondary" icon="bicycle-outline" title="Delivery" onPress={() => setStart({ kind: 'delivery', table: '', guests: '', customer: '', phone: '', address: '' })} />
        <Btn style={{ flex: 1 }} small kind="secondary" icon="flame-outline" title="Kitchen" onPress={() => router.push('/restaurant/kitchen')} />
      </Row>
      <Loader loading={tables.loading && !tables.data} error={tables.data ? '' : tables.error} onRetry={reload}>
        <Section
          title={`Tables${covers ? ` · ${covers} guests seated` : ''}`}
          action={can('pos.manage') ? <Btn small kind="ghost" title="Edit" onPress={() => setEdit((tables.data ?? []).map((t) => `${t.name}, ${t.area}, ${t.seats}`).join('\n'))} /> : undefined}>
          {areas.length > 1 && <Chips value={area} onChange={setArea} options={[{ value: '', label: 'All' }, ...areas.map((a) => ({ value: a, label: a }))]} />}
          {shown.length === 0 ? (
            <Empty icon="grid-outline" title="No tables yet" hint="Add your tables to take dine-in orders." action={can('pos.manage') ? <Btn small title="Add tables" onPress={() => setEdit('T1, Hall, 4\nT2, Hall, 4\nT3, Hall, 2')} /> : undefined} />
          ) : (
            <>
              <Row gap={10} style={{ flexWrap: 'wrap' }}>
                {(Object.keys(TABLE_STATE_LABELS) as TableState[]).map((s) => (
                  <Row key={s} gap={4}>
                    <View style={{ width: 12, height: 12, borderRadius: 4, backgroundColor: COLOURS[s].bg, borderWidth: s === 'free' ? 1 : 0, borderColor: th.border }} />
                    <Txt v="small">{TABLE_STATE_LABELS[s]}</Txt>
                  </Row>
                ))}
              </Row>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {shown.map((t) => {
                  const o = byTable.get(t.name);
                  const st = stateOf(o);
                  const c = COLOURS[st];
                  const mins = o ? Math.max(0, Math.round((now - Date.parse(o.createdAt)) / 60_000)) : 0;
                  return (
                    <Pressable
                      key={t.name}
                      accessibilityRole="button"
                      accessibilityLabel={`Table ${t.name}, ${TABLE_STATE_LABELS[st]}`}
                      onPress={() => (o ? router.push({ pathname: '/restaurant/order', params: { id: o.id } }) : setStart({ kind: 'dine_in', table: t.name, guests: String(t.seats || ''), customer: '', phone: '', address: '' }))}
                      onLongPress={() => o && setAct(o)}
                      style={{ width: '30%', flexGrow: 1, minHeight: 96, borderRadius: 18, padding: 12, gap: 4, backgroundColor: c.bg, boxShadow: '0 4px 14px rgba(41,52,110,0.06)' } as any}>
                      <Row style={{ justifyContent: 'space-between' }}>
                        <Txt style={{ fontWeight: '800', fontSize: 18, color: c.fg }}>{t.name}</Txt>
                        {o && <Txt v="small" color={c.fg} style={{ fontWeight: '700' }}>{mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`}</Txt>}
                      </Row>
                      <Txt v="small" color={o ? c.fg : th.sub}>
                        {o ? `${o.guests ? `${o.guests} guests · ` : ''}${fm(o.total)}` : `Free · ${t.seats} seats`}
                      </Txt>
                      {o && <Txt v="small" color={c.fg}>{TABLE_STATE_LABELS[st]}</Txt>}
                      {o && o.lines.some((l) => l.sent < l.qty) && <Badge status="partially_paid" label="Not sent" />}
                    </Pressable>
                  );
                })}
              </View>
              <Txt v="small">Long-press a busy table to move it or join it with another.</Txt>
            </>
          )}
        </Section>
      </Loader>
      <Section title={`Takeaway, delivery and online (${others.length})`}>
        {others.length === 0 ? (
          <Txt v="sub">No open orders.</Txt>
        ) : (
          others.map((o) => (
            <Card key={o.id} label={`Order ${o.number}`} onPress={() => router.push({ pathname: '/restaurant/order', params: { id: o.id } })}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: th.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Txt style={{ fontWeight: '900', fontSize: 18, color: th.primary }}>{o.token || '–'}</Txt>
                </View>
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: '700' }}>
                    {o.number} · {o.customer || ORDER_KIND_LABELS[o.kind]}
                  </Txt>
                  <Txt v="small">
                    {ORDER_KIND_LABELS[o.kind]}
                    {o.waiter === 'Online shop' ? ' · online' : ''} · {dt(o.createdAt, true)}
                    {o.rider ? ` · rider ${o.rider}` : ''}
                  </Txt>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Txt style={{ fontWeight: '800' }}>{fm(o.total)}</Txt>
                  {o.deliveryStatus ? <Badge status={o.deliveryStatus === 'on_the_way' ? 'partially_paid' : 'unpaid'} label={o.deliveryStatus.replace(/_/g, ' ')} /> : null}
                </View>
              </Row>
            </Card>
          ))
        )}
      </Section>
      {!!riders.data?.length && (
        <Section title="Riders today">
          {riders.data.map((r) => (
            <Card key={r.rider || 'none'}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: '700' }}>{r.rider || 'No rider yet'}</Txt>
                  <Txt v="small">
                    {r.orders} orders · {r.delivered} delivered
                  </Txt>
                </View>
                <Txt style={{ fontWeight: '800' }}>{fm(r.total)}</Txt>
              </Row>
            </Card>
          ))}
        </Section>
      )}
      {can('pos.manage') && (
        <Row gap={8}>
          <Btn
            style={{ flex: 1 }}
            small
            kind="ghost"
            icon="settings-outline"
            title="Riders and QR ordering"
            onPress={() => setSetup({ riders: (settings.data?.riders ?? []).map((r) => `${r.name}${r.phone ? `, ${r.phone}` : ''}`).join('\n'), fee: settings.data?.deliveryFee ? moneyToInput(settings.data.deliveryFee) : '', qr: !!settings.data?.qrOrdering })}
          />
          {settings.data?.qrOrdering && !!settings.data.token && !!tables.data?.length && <Btn style={{ flex: 1 }} small kind="ghost" icon="qr-code-outline" title="Print table QR codes" onPress={() => setQrs(true)} />}
        </Row>
      )}

      <Sheet visible={!!start} title={start ? (start.kind === 'dine_in' ? `Table ${start.table}` : ORDER_KIND_LABELS[start.kind]) : ''} onClose={() => setStart(null)}>
        {start?.kind === 'dine_in' && <Field label="Guests" keyboardType="number-pad" value={start.guests} onChangeText={(v) => setStart((s) => s && { ...s, guests: v })} />}
        {start && start.kind !== 'dine_in' && (
          <>
            <Field label="Customer name" value={start.customer} onChangeText={(v) => setStart((s) => s && { ...s, customer: v })} />
            <Field label="Phone" keyboardType="phone-pad" value={start.phone} onChangeText={(v) => setStart((s) => s && { ...s, phone: v })} />
            {start.kind === 'delivery' && <Field label="Address" value={start.address} onChangeText={(v) => setStart((s) => s && { ...s, address: v })} multiline />}
            {start.kind === 'delivery' && !!settings.data?.deliveryFee && <Txt v="small">Delivery charge {fm(settings.data.deliveryFee)} is added.</Txt>}
          </>
        )}
        <Btn icon="add" title="Start order" onPress={create} loading={busy} />
      </Sheet>
      <Sheet visible={!!act} title={act ? `Table ${act.table}` : ''} onClose={() => setAct(null)}>
        {act && (
          <>
            <Txt v="sub">Tap a free table to move these guests, or a busy one to join the two bills.</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {(tables.data ?? [])
                .filter((t) => t.name !== act.table)
                .map((t) => {
                  const busyT = byTable.has(t.name);
                  return <Btn key={t.name} small kind={busyT ? 'secondary' : 'primary'} title={`${t.name}${busyT ? ' · join' : ''}`} onPress={() => moveOrMerge(act, t.name)} disabled={busy} />;
                })}
            </View>
          </>
        )}
      </Sheet>
      <Sheet visible={edit !== null} title="Tables" onClose={() => setEdit(null)}>
        <Txt v="small">One table per line: name, area, seats. For example: T1, Hall, 4</Txt>
        <Field label="Tables" value={edit ?? ''} onChangeText={setEdit} multiline style={{ minHeight: 160 } as any} autoCapitalize="characters" />
        <Btn title="Save tables" onPress={saveTables} />
      </Sheet>
      <Sheet visible={!!setup} title="Riders and QR ordering" onClose={() => setSetup(null)}>
        {setup && (
          <>
            <Field label="Riders (one per line: name, phone)" value={setup.riders} onChangeText={(v) => setSetup({ ...setup, riders: v })} multiline placeholder={'Asif, 0300 1234567\nBilal'} />
            <Field label="Delivery charge on counter orders" money placeholder="None" value={setup.fee} onChangeText={(v) => setSetup({ ...setup, fee: v })} />
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Txt style={{ fontWeight: '600' }}>Guests order from a QR code on the table</Txt>
                <Txt v="small">Their order shows on the table as Not sent; a waiter checks it and sends it to the kitchen.</Txt>
              </View>
              <Switch accessibilityLabel="Table QR ordering" value={setup.qr} onValueChange={(v) => setSetup({ ...setup, qr: v })} />
            </Row>
            <Btn title="Save" onPress={saveSetup} />
          </>
        )}
      </Sheet>
      {qrs && <DocumentViewer visible={qrs} onClose={() => setQrs(false)} title="Table QR codes" fileName="table-qr-codes" build={buildQrs} defaultPaper="A4" />}
    </Screen>
  );
}
