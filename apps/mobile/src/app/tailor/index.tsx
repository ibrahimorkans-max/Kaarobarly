import { Stack, router } from 'expo-router';
import { View } from 'react-native';
import { useWide } from '@/components/responsive';
import { Badge, Btn, Card, Empty, Loader, Row, Screen, Section, Txt, fd, fm } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useTheme } from '@/lib/app-context';
import { STITCH_STATUS_LABELS, garmentOf, type StitchOrder } from '@/lib/shared';
import { statusBadge } from '@/lib/tailor';
import type { IconName } from '@/components/ui';

interface Dash {
  today: string;
  counts: { newToday: number; pending: number; ready: number; deliveredToday: number; dueToday: number; overdue: number; urgent: number; customers: number };
  receivedThisMonth: number;
  pendingBalance: number;
  upcoming: StitchOrder[];
  workers: { id: string; name: string; role: string; open: number }[];
}

/** The tailoring page. */
export default function TailorHome() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Tailoring' }} />
      <TailorDashboard />
    </Screen>
  );
}

/** The tailor's day at a glance: what is due, what is ready, who is working on what. Also the Home of a tailor business. */
export function TailorDashboard() {
  const th = useTheme();
  const wide = useWide();
  const d = useApi<Dash>('/tailor/dashboard');
  const c = d.data?.counts;
  const tile = (label: string, value: number | string, icon: IconName, onPress: () => void, tone?: string) => (
    <Card key={label} onPress={onPress} label={label} style={{ flexBasis: wide ? '23%' : '47%', flexGrow: 1, gap: 2 }}>
      <Txt v="small">{label}</Txt>
      <Txt style={{ fontSize: 24, fontWeight: '800' }} color={tone}>
        {value}
      </Txt>
    </Card>
  );
  const go = (status: string) => router.push({ pathname: '/tailor/orders', params: { status } });
  const actions: { icon: IconName; title: string; href: string }[] = [
    { icon: 'add-circle-outline', title: 'New order', href: '/tailor/order' },
    { icon: 'body-outline', title: 'Measurement Studio', href: '/tailor/measure' },
    { icon: 'book-outline', title: 'Measurement book', href: '/tailor/book' },
    { icon: 'list-outline', title: 'Orders', href: '/tailor/orders' },
    { icon: 'color-palette-outline', title: 'Designs', href: '/tailor/designs' },
    { icon: 'sparkles-outline', title: 'AI Fashion Studio', href: '/tailor/studio' },
    { icon: 'calendar-outline', title: 'Delivery calendar', href: '/tailor/calendar' },
    { icon: 'settings-outline', title: 'Templates', href: '/tailor/settings' },
  ];

  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {actions.map((a) => (
          <Btn key={a.href} small kind={a.href === '/tailor/order' ? 'primary' : 'secondary'} icon={a.icon} title={a.title} onPress={() => router.push(a.href as any)} />
        ))}
      </View>
      <Loader loading={d.loading && !d.data} error={d.data ? '' : d.error} onRetry={d.reload}>
        {c && d.data && (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {tile('New today', c.newToday, 'add', () => go(''))}
              {tile('In work', c.pending, 'construct-outline', () => go('open'))}
              {tile('Ready for pickup', c.ready, 'bag-check-outline', () => go('ready'), th.success)}
              {tile('Due today', c.dueToday, 'today-outline', () => go('open'), c.dueToday ? th.warn : undefined)}
              {tile('Late', c.overdue, 'alert-circle-outline', () => go('open'), c.overdue ? th.danger : undefined)}
              {tile('Urgent', c.urgent, 'flash-outline', () => go('open'), c.urgent ? th.danger : undefined)}
              {tile('Delivered today', c.deliveredToday, 'checkmark-done-outline', () => go('delivered'))}
              {tile('Customers measured', c.customers, 'people-outline', () => router.push('/tailor/book'))}
            </View>
            <Row gap={10}>
              <Card style={{ flex: 1, gap: 2 }}>
                <Txt v="small">Received this month</Txt>
                <Txt style={{ fontSize: 20, fontWeight: '800' }}>{fm(d.data.receivedThisMonth)}</Txt>
              </Card>
              <Card style={{ flex: 1, gap: 2 }}>
                <Txt v="small">Still to collect</Txt>
                <Txt style={{ fontSize: 20, fontWeight: '800' }} color={d.data.pendingBalance ? th.warn : undefined}>
                  {fm(d.data.pendingBalance)}
                </Txt>
              </Card>
            </Row>
            <Section title="Next deliveries">
              {d.data.upcoming.length ? (
                d.data.upcoming.map((o) => (
                  <Card key={o.id} onPress={() => router.push({ pathname: '/tailor/order', params: { id: o.id } })} label={`Order ${o.number}`} style={{ gap: 4 }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Txt style={{ fontWeight: '700', flex: 1 }}>
                        {o.urgent ? '⚡ ' : ''}
                        {o.number} · {o.clientName}
                      </Txt>
                      <Badge status={statusBadge(o.status)} label={STITCH_STATUS_LABELS[o.status]} />
                    </Row>
                    <Txt v="small" color={o.deliveryDate < d.data!.today ? th.danger : undefined}>
                      {`Due ${fd(o.deliveryDate)} · ${o.items.map((i) => `${i.qty} ${garmentOf(i.garment).name}`).join(', ')}${o.workerName ? ` · ${o.workerName}` : ''}${o.balance ? ` · ${fm(o.balance, o)} to pay` : ''}`}
                    </Txt>
                  </Card>
                ))
              ) : (
                <Empty icon="cut-outline" title="No orders in work" hint="Book a stitching order to see it here." />
              )}
            </Section>
            {d.data.workers.length > 0 && (
              <Section title="Workers">
                {d.data.workers.map((w) => (
                  <Card key={w.id} onPress={() => router.push({ pathname: '/tailor/orders', params: { status: 'open', workerId: w.id } })} label={w.name} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Txt style={{ fontWeight: '700' }}>{w.name}</Txt>
                      {!!w.role && <Txt v="small">{w.role}</Txt>}
                    </View>
                    <Txt style={{ fontWeight: '800' }}>{w.open}</Txt>
                    <Txt v="small">in hand</Txt>
                  </Card>
                ))}
              </Section>
            )}
          </>
        )}
      </Loader>
    </>
  );
}
