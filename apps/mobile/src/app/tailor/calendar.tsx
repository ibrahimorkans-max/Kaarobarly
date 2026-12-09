import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Card, IconBtn, Loader, Row, Screen, Txt, addMonths, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useTheme } from '@/lib/app-context';

interface Day {
  date: string;
  orders: number;
  urgent: number;
  ready: number;
}
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Orders due each day of the month (not yet delivered). Tap a day for its orders. */
export default function DeliveryCalendarScreen() {
  const th = useTheme();
  const [month, setMonth] = useState(todayStr().slice(0, 7));
  const data = useApi<Day[]>(`/tailor/calendar?month=${month}`);
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  const lead = (first + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const by = new Map((data.data ?? []).map((d) => [d.date, d]));
  const today = todayStr();

  return (
    <Screen onRefresh={data.reload}>
      <Stack.Screen options={{ title: 'Delivery calendar' }} />
      <Row style={{ justifyContent: 'space-between' }}>
        <IconBtn icon="chevron-back" label="Previous month" onPress={() => setMonth(addMonths(`${month}-01`, -1).slice(0, 7))} />
        <Txt style={{ fontWeight: '800', fontSize: 17 }}>{`${MONTHS[m - 1]} ${y}`}</Txt>
        <IconBtn icon="chevron-forward" label="Next month" onPress={() => setMonth(addMonths(`${month}-01`, 1).slice(0, 7))} />
      </Row>
      <Loader loading={data.loading && !data.data} error={data.data ? '' : data.error} onRetry={data.reload}>
        <Card style={{ padding: 8 }}>
          <View style={{ flexDirection: 'row' }}>
            {WEEK.map((w) => (
              <Txt key={w} v="small" style={{ flex: 1, textAlign: 'center', fontWeight: '700' }}>
                {w}
              </Txt>
            ))}
          </View>
          {Array.from({ length: cells.length / 7 }, (_, r) => (
            <View key={r} style={{ flexDirection: 'row' }}>
              {cells.slice(r * 7, r * 7 + 7).map((d, i) => {
                const date = d ? `${month}-${String(d).padStart(2, '0')}` : '';
                const info = date ? by.get(date) : undefined;
                const late = !!info && date < today;
                return (
                  <Pressable
                    key={i}
                    disabled={!info}
                    onPress={() => router.push({ pathname: '/tailor/orders', params: { status: '', date } })}
                    accessibilityRole="button"
                    accessibilityLabel={info ? `${date}: ${info.orders} orders due` : date}
                    style={{ flex: 1, aspectRatio: 1, margin: 2, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: info ? (late ? th.dangerSoft : info.urgent ? th.warnSoft : th.primarySoft) : 'transparent', borderWidth: date === today ? 2 : 0, borderColor: th.primary }}>
                    {!!d && <Txt style={{ fontWeight: date === today ? '800' : '500' }}>{d}</Txt>}
                    {!!info && (
                      <Txt v="small" style={{ fontSize: 11, fontWeight: '800' }} color={late ? th.danger : info.urgent ? th.warn : th.primary}>
                        {info.orders}
                        {info.urgent ? '⚡' : ''}
                      </Txt>
                    )}
                  </Pressable>
                );
              })}
            </View>
          ))}
        </Card>
        <Txt v="small">Numbers are orders due that day and not yet delivered. ⚡ marks urgent ones; red days are late.</Txt>
      </Loader>
    </Screen>
  );
}
