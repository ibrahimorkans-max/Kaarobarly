import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Chips, Txt, fm } from '@/components/ui';
import { api } from '@/lib/api';
import { onLocalDisplay, type DisplayUpdate } from '@/lib/customer-display';
import { qtyToString, type CustomerDisplay } from '@/lib/shared';

type Shown = DisplayUpdate & { at: string; cashier?: string; counterId?: string };

/** Faces the customer: what is being rung up, the total, then thank you and the change. */
export default function CustomerDisplayScreen() {
  const { counter } = useLocalSearchParams<{ counter?: string }>();
  const { width } = useWindowDimensions();
  const [local, setLocal] = useState<Shown | null>(null);
  const [remote, setRemote] = useState<CustomerDisplay[]>([]);
  const [pick, setPick] = useState(counter ?? '');
  const [error, setError] = useState('');

  useEffect(() => onLocalDisplay((d) => setLocal(d)), []);
  // another device's counter: ask the server about once a second
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const list = await api<CustomerDisplay[]>('/pos/display');
        if (!stop) (setRemote(list), setError(''));
      } catch (e: any) {
        if (!stop) setError(e.message);
      }
    };
    void tick();
    const t = setInterval(tick, 1200);
    return () => ((stop = true), clearInterval(t));
  }, []);

  const fromServer = remote.find((d) => d.counterId === pick) ?? (remote.length === 1 || !pick ? remote[0] : undefined);
  // the newest wins: a window on this computer, or the server copy
  const d: Shown | undefined = local && (!fromServer || local.at >= fromServer.at) ? local : fromServer;
  const money = (v: number) => fm(v, { currency: d?.currency || 'PKR', currencyPrecision: d?.precision ?? 2 });
  const big = width >= 700;
  const fg = '#EFF6F5';
  const sub = '#93A6AE';

  return (
    <View style={{ flex: 1, backgroundColor: '#0C2433', padding: big ? 40 : 20, gap: 16 }}>
      <Stack.Screen options={{ headerShown: false, title: 'Customer display' }} />
      <Txt style={{ color: fg, fontSize: big ? 30 : 22, fontWeight: '800' }}>{d?.shop || 'Welcome'}</Txt>
      {remote.length > 1 && !local && (
        <Chips value={fromServer?.counterId ?? ''} onChange={setPick} options={remote.map((r) => ({ value: r.counterId, label: r.cashier }))} />
      )}
      {!d || d.state === 'idle' || (d.state === 'cart' && !d.lines.length) ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
          <Txt style={{ color: fg, fontSize: big ? 48 : 32, fontWeight: '900' }}>Welcome</Txt>
          <Txt style={{ color: sub, fontSize: big ? 20 : 16 }}>{error ? error : 'Your items will show here.'}</Txt>
        </View>
      ) : d.state === 'paid' ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <Txt style={{ color: fg, fontSize: big ? 56 : 36, fontWeight: '900' }}>Thank you!</Txt>
          <Txt style={{ color: sub, fontSize: big ? 24 : 18 }}>Paid {money(d.total)}</Txt>
          {d.change > 0 && <Txt style={{ color: '#5EE0B5', fontSize: big ? 44 : 30, fontWeight: '900' }}>Change {money(d.change)}</Txt>}
        </View>
      ) : (
        <>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 10 }}>
            {d.lines.map((l, i) => (
              <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderColor: 'rgba(255,255,255,0.08)', paddingBottom: 8 }}>
                <Txt style={{ color: fg, fontSize: big ? 22 : 16, flex: 1 }} numberOfLines={2}>
                  {l.name}
                </Txt>
                <Txt style={{ color: sub, fontSize: big ? 20 : 15 }}>
                  {qtyToString(l.qty)} {l.unit}
                </Txt>
                <Txt style={{ color: fg, fontSize: big ? 22 : 16, fontWeight: '700', minWidth: 110, textAlign: 'right' }}>{money(l.total)}</Txt>
              </View>
            ))}
          </ScrollView>
          {d.discount > 0 && <Txt style={{ color: '#5EE0B5', fontSize: big ? 22 : 16, textAlign: 'right' }}>You save {money(d.discount)}</Txt>}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Txt style={{ color: sub, fontSize: big ? 28 : 20 }}>Total</Txt>
            <Txt style={{ color: fg, fontSize: big ? 64 : 40, fontWeight: '900' }}>{money(d.total)}</Txt>
          </View>
        </>
      )}
    </View>
  );
}
