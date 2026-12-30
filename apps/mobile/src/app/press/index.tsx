import { Stack, router } from 'expo-router';
import { View } from 'react-native';
import { JobRow } from '@/components/press';
import { useWide } from '@/components/responsive';
import { Btn, Card, Empty, Loader, Notice, Row, Screen, Section, Txt, fm, type IconName } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useTheme } from '@/lib/app-context';
import { JOB_STAGE_ORDER, JOB_STATUS_LABELS, type PressJob } from '@/lib/shared';

interface Dash {
  today: string;
  counts: Record<'ordersToday' | 'open' | 'dueToday' | 'late' | 'withVendors' | 'vendorLate' | 'ready' | 'urgent' | 'approvals' | 'inquiries' | 'followUps', number>;
  stages: Record<string, number>;
  receivable: number;
  receivedThisMonth: number;
  next: PressJob[];
  products: number;
}

/** The press page. */
export default function PressHome() {
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Printing press' }} />
      <PressDashboard />
    </Screen>
  );
}

/** The press day at a glance. Also the Home of a printing press. */
export function PressDashboard() {
  const th = useTheme();
  const wide = useWide();
  const { can } = useAuth();
  const d = useApi<Dash>('/press/dashboard');
  const c = d.data?.counts;
  const money = can('invoices.view');
  const jobs = (status: string) => router.push({ pathname: '/press/jobs', params: { status } });
  const tile = (label: string, value: number, onPress: () => void, tone?: string) => (
    <Card key={label} onPress={onPress} label={label} style={{ flexBasis: wide ? '23%' : '47%', flexGrow: 1, gap: 2 }}>
      <Txt v="small">{label}</Txt>
      <Txt style={{ fontSize: 24, fontWeight: '800' }} color={value ? tone : undefined}>
        {value}
      </Txt>
    </Card>
  );
  const links: [IconName, string, string, boolean][] = [
    ['add-circle-outline', 'New order', '/press/new', can('invoices.create')],
    ['document-text-outline', 'Quotations', '/press/quotes', money],
    ['receipt-outline', 'Orders', '/press/orders', money],
    ['layers-outline', 'Jobs', '/press/jobs', true],
    ['calendar-outline', 'Work plan', '/press/schedule', true],
    ['people-outline', 'Vendors', '/press/vendors', can('press.vendors')],
    ['cube-outline', 'Deliveries', '/press/challans', true],
    ['calculator-outline', 'Estimate', '/press/estimate', can('press.costs')],
    ['pricetags-outline', 'Products & prices', '/press/products', money],
    ['albums-outline', 'Plates & dies', '/press/plates', true],
    ['bar-chart-outline', 'Press reports', '/press/reports', can('reports.view')],
    ['settings-outline', 'Press settings', '/press/settings', can('businesses.manage')],
  ];
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {links.filter((l) => l[3]).map(([icon, title, href], i) => (
          <Btn key={href} small kind={i === 0 ? 'primary' : 'secondary'} icon={icon} title={title} onPress={() => router.push(href as never)} />
        ))}
      </View>
      <Loader loading={d.loading && !d.data} error={d.data ? '' : d.error} onRetry={d.reload}>
        {c && d.data && (
          <>
            {!d.data.products && can('approvals.decide') && (
              <Card onPress={() => router.push('/press/products')} label="Add your products">
                <Notice>Start here: add your products with a minimum quantity and a minimum order price.</Notice>
              </Card>
            )}
            {!!c.approvals && (
              <Card onPress={() => router.push('/press/approvals')} label="Waiting for your approval">
                <Notice kind="warn">
                  {c.approvals} {'waiting for your approval'}
                </Notice>
              </Card>
            )}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {tile('Jobs in work', c.open, () => jobs('open'))}
              {tile('Due today', c.dueToday, () => router.push({ pathname: '/press/jobs', params: { due: d.data!.today } }), th.warn)}
              {tile('Late', c.late, () => jobs('late'), th.danger)}
              {tile('Ready to deliver', c.ready, () => jobs('ready'), th.success)}
              {tile('With vendors', c.withVendors, () => router.push('/press/vendor-orders'))}
              {tile('Late at vendors', c.vendorLate, () => router.push({ pathname: '/press/vendor-orders', params: { status: 'late' } }), th.danger)}
              {money && tile('Orders today', c.ordersToday, () => router.push('/press/orders'))}
              {money && tile('Open inquiries', c.inquiries, () => router.push('/press/quotes'), c.followUps ? th.warn : undefined)}
            </View>
            {money && (
              <Row gap={10}>
                <Card style={{ flex: 1, gap: 2 }}>
                  <Txt v="small">Received this month</Txt>
                  <Txt style={{ fontSize: 20, fontWeight: '800' }}>{fm(d.data.receivedThisMonth)}</Txt>
                </Card>
                <Card style={{ flex: 1, gap: 2 }} onPress={() => router.push({ pathname: '/press/orders', params: { status: 'unpaid' } })} label="Still to collect">
                  <Txt v="small">Still to collect</Txt>
                  <Txt style={{ fontSize: 20, fontWeight: '800' }} color={d.data.receivable ? th.warn : undefined}>
                    {fm(d.data.receivable)}
                  </Txt>
                </Card>
              </Row>
            )}
            {c.open > 0 && (
              <Section title="Jobs by stage">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[...JOB_STAGE_ORDER, 'rework' as const, 'hold' as const, 'part_delivered' as const].filter((s) => d.data!.stages[s]).map((s) => (
                    <Card key={s} onPress={() => jobs(s)} label={JOB_STATUS_LABELS[s]} style={{ paddingVertical: 8, paddingHorizontal: 12, flexDirection: 'row', gap: 6 }}>
                      <Txt v="small">{JOB_STATUS_LABELS[s]}</Txt>
                      <Txt v="small" color={th.text} style={{ fontWeight: '800' }}>
                        {d.data!.stages[s]}
                      </Txt>
                    </Card>
                  ))}
                </View>
              </Section>
            )}
            <Section title="Next to deliver">{d.data.next.length ? d.data.next.map((j) => <JobRow key={j.id} j={j} />) : <Empty icon="print-outline" title="No jobs in work" hint="Add an order to see its jobs here." />}</Section>
          </>
        )}
      </Loader>
    </>
  );
}
