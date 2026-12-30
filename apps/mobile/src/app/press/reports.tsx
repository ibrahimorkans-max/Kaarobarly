import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Card, Chips, DateField, KV, Loader, Progress, Row, Screen, Section, Txt, addDays, fm, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useTheme } from '@/lib/app-context';
import { num } from '@/lib/press';

interface Group { name: string; jobs: number; sales: number; profit: number }
interface Report {
  jobs: { id: string; number: string; title: string; client: string; sales: number; profit: number }[];
  sales: number;
  profit: number;
  byCustomer: Group[];
  byProduct: Group[];
  bySeller: Group[];
  delivered: number;
  onTime: number;
  quotesSent: number;
  quotesWon: number;
  lost: { reason: string; n: number }[];
  waste: { name: string; good: number; waste: number }[];
  pauses: { reason: string; n: number }[];
  vendors: { name: string; done: number; late: number; rejectPct: number; score: number | null }[];
}

/** Sales, profit, waste, delays and vendors for any period. Money totals live in the normal reports. */
export default function PressReports() {
  const th = useTheme();
  const { can } = useAuth();
  const costs = can('press.costs');
  const [from, setFrom] = useState(`${todayStr().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayStr());
  const [by, setBy] = useState<'byCustomer' | 'byProduct' | 'bySeller' | 'jobs'>('byCustomer');
  const d = useApi<Report>(from <= to ? `/press/report?from=${from}&to=${to}` : null);
  const r = d.data;
  const line = (key: string, name: string, sub: string, sales: number, profit: number, onPress?: () => void) => (
    <Card key={key} onPress={onPress} label={name} style={{ gap: 2 }}>
      <KV k={name} v={fm(sales)} bold />
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt v="small">{sub}</Txt>
        {costs && (
          <Txt v="small" color={profit < 0 ? th.danger : th.success}>
            {'Profit'} {fm(profit)}
          </Txt>
        )}
      </Row>
    </Card>
  );
  return (
    <Screen onRefresh={d.reload}>
      <Stack.Screen options={{ title: 'Press reports' }} />
      <Row gap={10} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <DateField label="From" value={from} onChange={setFrom} quick={[{ label: 'This month', value: `${todayStr().slice(0, 7)}-01` }, { label: '30 days', value: addDays(todayStr(), -30) }]} />
        <DateField label="To" value={to} onChange={setTo} />
      </Row>
      <Loader loading={d.loading && !r} error={r ? '' : d.error} onRetry={d.reload}>
        {r && (
          <>
            <Card>
              <KV k="Print sales" v={fm(r.sales)} bold />
              {costs && <KV k="Profit" v={fm(r.profit)} bold />}
              <KV k="Jobs" v={num(r.jobs.length)} />
            </Card>
            <Card>
              <Txt v="sub">Delivered on time</Txt>
              <Progress value={r.onTime} total={r.delivered} word="on time" />
              <Txt v="sub">Quotations won</Txt>
              <Progress value={r.quotesWon} total={r.quotesSent} word="won" />
              {r.lost.map((l) => (
                <KV key={l.reason} k={l.reason} v={String(l.n)} />
              ))}
            </Card>
            <Chips value={by} onChange={setBy} options={[{ value: 'byCustomer', label: 'Customers' }, { value: 'byProduct', label: 'Products' }, { value: 'bySeller', label: 'Salespeople' }, { value: 'jobs', label: 'Jobs' }]} />
            {by === 'jobs' ? r.jobs.slice(0, 100).map((j) => line(j.id, j.number, `${j.title} · ${j.client}`, j.sales, j.profit, () => router.push({ pathname: '/press/job', params: { id: j.id } }))) : r[by].map((g) => line(g.name, g.name || '—', `${g.jobs}`, g.sales, g.profit))}
            {r.waste.length > 0 && (
              <Section title="Waste by step">
                <Card>
                  {r.waste.map((w) => (
                    <KV key={w.name} k={w.name} v={`${num(w.waste)} (${w.good + w.waste ? Math.round((w.waste / (w.good + w.waste)) * 1000) / 10 : 0}%)`} />
                  ))}
                </Card>
              </Section>
            )}
            {r.pauses.length > 0 && (
              <Section title="Why work stopped">
                <Card>
                  {r.pauses.map((p) => (
                    <KV key={p.reason} k={p.reason} v={String(p.n)} />
                  ))}
                </Card>
              </Section>
            )}
            {r.vendors.length > 0 && (
              <Section title="Vendors">
                {r.vendors.map((v) => (
                  <Card key={v.name} style={{ gap: 2 }}>
                    <KV k={v.name} v={v.score === null ? '—' : `${v.score}%`} bold />
                    <Txt v="small">
                      {v.done} {'done'} · {v.late} {'late'} · {v.rejectPct}% {'rejected'}
                    </Txt>
                  </Card>
                ))}
              </Section>
            )}
          </>
        )}
      </Loader>
    </Screen>
  );
}
