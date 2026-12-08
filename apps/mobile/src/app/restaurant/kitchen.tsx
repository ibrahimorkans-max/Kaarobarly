import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Switch, View, useWindowDimensions } from 'react-native';
import { Btn, Card, Chips, Empty, Loader, Row, Screen, SearchBar, Sheet, Txt, todayStr } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useTheme, useToast } from '@/lib/app-context';
import { ORDER_KIND_LABELS, qtyToString, soldOut, type Kot, type Service } from '@/lib/shared';

const AMBER_MIN = 10;
const ago = (mins: number) => (mins < 60 ? `${mins} min` : mins < 1440 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${Math.floor(mins / 1440)} days`);
const RED_MIN = 20;

/** The kitchen display: tickets oldest first with timers. Bump when cooked, Served when it leaves. */
export default function KitchenScreen() {
  const th = useTheme();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [section, setSection] = useState('');
  const { data, loading, error, reload, setData } = useApi<Kot[]>('/kots');
  const items = useApi<Service[]>('/services?limit=100');
  const [now, setNow] = useState(Date.now());
  const [eightySix, setEightySix] = useState(false);
  const [q, setQ] = useState('');
  // bump bar / keyboard: the highlighted ticket
  const [cursor, setCursor] = useState(0);
  const keys = Platform.OS === 'web';
  // a kitchen screen stays open: refresh every 10 seconds
  useEffect(() => {
    const t = setInterval(() => {
      reload();
      setNow(Date.now());
    }, 10_000);
    return () => clearInterval(t);
  }, [reload]);
  const sections = [...new Set((data ?? []).map((k) => k.section))];
  // cancel tickets first: the cooks must stop before starting anything else
  const shown = (data ?? []).filter((k) => !section || k.section === section).sort((a, b) => Number(b.cancel) - Number(a.cancel) || a.createdAt.localeCompare(b.createdAt));
  const cols = width >= 1000 ? 3 : width >= 650 ? 2 : 1;
  const today = todayStr();
  const menu = (items.data ?? []).filter((s) => s.status === 'active' && !s.parentId && (s.kitchenSection || s.modifiers.length || s.defaultPrice > 0));
  const out = menu.filter((s) => soldOut(s, today));
  const needle = q.trim().toLowerCase();

  async function move(k: Kot, status: 'ready' | 'served') {
    setData((data ?? []).map((x) => (x.id === k.id ? { ...x, status } : x)).filter((x) => x.status !== 'served'));
    await api(`/kots/${k.id}/status`, { body: { status } }).catch((e) => toast(e.message, 'error'));
  }
  async function recall() {
    try {
      const k = await api<Kot>('/kots/recall', { method: 'POST' });
      toast(`KOT ${k.number} is back`);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  // the next step for a ticket: cooked → ready, ready or cancel → off the screen
  const bump = (k: Kot) => move(k, k.cancel || k.status !== 'new' ? 'served' : 'ready');
  // bump bars are keyboards: 1–9 bump that ticket, arrows move, Enter bumps, R recalls
  const live = useRef({ shown, cursor, bump, recall });
  live.current = { shown, cursor, bump, recall };
  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const { shown: list, cursor: c, bump: b, recall: r } = live.current;
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && list[n - 1]) (e.preventDefault(), setCursor(n - 1), void b(list[n - 1]));
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') (e.preventDefault(), setCursor(Math.min(c + 1, list.length - 1)));
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') (e.preventDefault(), setCursor(Math.max(c - 1, 0)));
      else if ((e.key === 'Enter' || e.key === ' ') && list[c]) (e.preventDefault(), void b(list[c]));
      else if (e.key === 'r' || e.key === 'R' || e.key === 'Backspace') (e.preventDefault(), void r());
      else if (e.key === 'Home') setCursor(0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys]);
  async function toggle86(s: Service, on: boolean) {
    items.setData((items.data ?? []).map((x) => (x.id === s.id ? { ...x, soldOutOn: on ? today : '' } : x)));
    await api(`/services/${s.id}/sold-out`, { method: 'PUT', body: { on, date: today } }).catch((e) => toast(e.message, 'error'));
  }

  return (
    <Screen onRefresh={reload}>
      <Stack.Screen options={{ title: 'Kitchen' }} />
      <Row gap={8}>
        <Btn style={{ flex: 1 }} small kind="secondary" icon="arrow-undo-outline" title="Recall last" onPress={recall} />
        <Btn style={{ flex: 1 }} small kind="secondary" icon="ban-outline" title={out.length ? `Sold out (${out.length})` : 'Sold out (86)'} onPress={() => setEightySix(true)} />
      </Row>
      {out.length > 0 && <Txt v="small" color={th.danger}>Sold out today: {out.map((s) => s.name).join(', ')}</Txt>}
      {sections.length > 1 && <Chips value={section} onChange={setSection} options={[{ value: '', label: 'All' }, ...sections.map((s) => ({ value: s, label: s }))]} />}
      <Loader loading={loading && !data} error={data ? '' : error} onRetry={reload}>
        {shown.length === 0 ? (
          <Empty icon="flame-outline" title="No tickets" hint="Orders sent to the kitchen show here." />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {shown.map((k, idx) => {
              const mins = Math.max(0, Math.round((now - Date.parse(k.createdAt)) / 60_000));
              const tone = k.cancel ? th.danger : k.status === 'ready' ? th.success : mins >= RED_MIN ? th.danger : mins >= AMBER_MIN ? th.warn : 'transparent';
              return (
                <Card key={k.id} style={{ width: `${100 / cols - 2}%` as any, flexGrow: 1, gap: 6, borderWidth: 3, borderColor: keys && idx === cursor ? th.primary : tone, ...(keys && idx === cursor ? { boxShadow: `0 0 0 3px ${th.primarySoft}` } : {}), ...(k.cancel ? { backgroundColor: th.dangerSoft ?? th.card } : {}) }}>
                  {k.cancel && <Txt style={{ fontWeight: '900', fontSize: 18, color: th.danger }}>CANCEL · stop making</Txt>}
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt style={{ fontWeight: '900', fontSize: 18 }}>{keys && idx < 9 ? `${idx + 1} · ` : ''}{k.kind === 'dine_in' ? `Table ${k.table}` : `${ORDER_KIND_LABELS[k.kind]} · #${k.token}`}</Txt>
                    {!k.cancel && (
                      <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8, backgroundColor: tone === 'transparent' ? th.primarySoft : tone }}>
                        <Txt v="small" color={tone === 'transparent' ? th.primary : '#fff'} style={{ fontWeight: '800' }}>
                          {k.status === 'ready' ? 'Ready' : ago(mins)}
                        </Txt>
                      </View>
                    )}
                  </Row>
                  <Txt v="small">
                    {k.section} · KOT {k.number} · {k.orderNumber}
                    {k.guests ? ` · ${k.guests} guests` : ''}
                  </Txt>
                  {k.items.map((i, n) => (
                    <View key={n}>
                      <Txt style={{ fontSize: 16, fontWeight: '700', textDecorationLine: k.cancel ? 'line-through' : 'none' }}>
                        {qtyToString(i.qty)} × {i.name}
                      </Txt>
                      {!!i.note && <Txt color={th.warn}>→ {i.note}</Txt>}
                    </View>
                  ))}
                  {k.cancel ? (
                    <Btn small kind="danger" icon="checkmark" title="Seen, stopped" onPress={() => move(k, 'served')} />
                  ) : k.status === 'new' ? (
                    <Btn small icon="checkmark" title="Bump: ready" onPress={() => move(k, 'ready')} />
                  ) : (
                    <Btn small kind="secondary" icon="walk-outline" title="Served" onPress={() => move(k, 'served')} />
                  )}
                </Card>
              );
            })}
          </View>
        )}
      </Loader>
      <Txt v="small">
        Amber after {AMBER_MIN} minutes, red after {RED_MIN}. Recall brings back the ticket bumped last.
        {keys ? ' Bump bar or keyboard: 1–9 bump that ticket, arrows move, Enter bumps, R recalls.' : ''}
      </Txt>
      <Sheet visible={eightySix} title="Sold out today (86)" onClose={() => setEightySix(false)}>
        <Txt v="small">Switch a dish off when it runs out. Every till and the table QR menu stop selling it; it comes back by itself tomorrow.</Txt>
        <SearchBar value={q} onChange={setQ} placeholder="Find a dish" />
        {menu
          .filter((s) => !needle || s.name.toLowerCase().includes(needle))
          .slice(0, 60)
          .map((s) => (
            <Row key={s.id} style={{ justifyContent: 'space-between' }}>
              <Txt style={{ flex: 1, color: soldOut(s, today) ? th.danger : th.text }}>{s.name}</Txt>
              <Switch accessibilityLabel={`${s.name} sold out`} value={soldOut(s, today)} onValueChange={(v) => toggle86(s, v)} />
            </Row>
          ))}
      </Sheet>
    </Screen>
  );
}
