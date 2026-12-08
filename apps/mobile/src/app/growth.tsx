import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Switch, View } from 'react-native';
import { Btn, Card, Chips, Empty, Field, KV, Loader, Notice, Row, Screen, Section, Select, Txt, dt, fm, todayStr, addDays } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import {
  WEEKDAYS,
  fillMessage,
  parseMoney,
  waLink,
  type BusinessProfile,
  type Campaign,
  type FeedbackSummary,
  type Heatmap,
  type ReportSchedule,
  type Segment,
  type SegmentMember,
  type Service,
  type StampSettings,
} from '@/lib/shared';

type Tab = 'campaigns' | 'stamps' | 'feedback' | 'hours' | 'email';
const TABS: { value: Tab; label: string }[] = [
  { value: 'campaigns', label: 'Campaigns' },
  { value: 'stamps', label: 'Stamp card' },
  { value: 'feedback', label: 'Feedback' },
  { value: 'hours', label: 'Busy hours' },
  { value: 'email', label: 'Email reports' },
];

/** Growing the business: campaigns to customer groups, stamp cards, feedback, busy hours and emailed reports. */
export default function GrowthScreen() {
  const params = useLocalSearchParams<{ tab?: Tab }>();
  const [tab, setTab] = useState<Tab>(params.tab ?? 'campaigns');
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Customers & growth' }} />
      <Chips value={tab} onChange={setTab} options={TABS} />
      {tab === 'campaigns' && <Campaigns />}
      {tab === 'stamps' && <Stamps />}
      {tab === 'feedback' && <FeedbackTab />}
      {tab === 'hours' && <Hours />}
      {tab === 'email' && <EmailReports />}
    </Screen>
  );
}

// ---------------------------------------------------------------- campaigns

type Who = 'all' | 'birthday' | 'inactive' | 'active' | 'owes' | 'spent';
const WHO: { value: Who; label: string; msg: string }[] = [
  { value: 'all', label: 'Everyone', msg: 'Assalam o Alaikum {name}! New stock has arrived at {business}. Visit us this week.' },
  { value: 'birthday', label: 'Birthdays soon', msg: 'Happy birthday {name}! 🎂 Visit {business} this week for a special treat.' },
  { value: 'inactive', label: 'Not seen lately', msg: 'We miss you, {name}! Come back to {business} this week for a special discount.' },
  { value: 'active', label: 'Bought recently', msg: 'Thank you for shopping at {business}, {name}! Tell us how we did.' },
  { value: 'spent', label: 'Big spenders', msg: 'Dear {name}, as one of our best customers at {business}, you get early access to our sale.' },
  { value: 'owes', label: 'Owe money', msg: 'Dear {name}, a gentle reminder from {business} about your pending balance. Thank you!' },
];

function Campaigns() {
  const toast = useToast();
  const th = useTheme();
  const { can } = useAuth();
  const businesses = useApi<BusinessProfile[]>('/businesses');
  const past = useApi<Campaign[]>(can('clients.manage') ? '/campaigns' : null);
  const [who, setWho] = useState<Who>('birthday');
  const [days, setDays] = useState('7');
  const [tag, setTag] = useState('');
  const [spend, setSpend] = useState('');
  const [message, setMessage] = useState(WHO[1].msg);
  const [name, setName] = useState('');
  const [members, setMembers] = useState<SegmentMember[] | null>(null);
  const [sent, setSent] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const biz = businesses.data?.[0];
  const bizName = biz?.tradingName || biz?.legalName || '';

  const segment = (): Segment => {
    const n = Math.max(1, Math.min(3650, Number(days) || 30));
    const s: Segment = tag.trim() ? { tag: tag.trim().toLowerCase() } : {};
    if (who === 'birthday') s.birthdayDays = Math.min(n, 366);
    if (who === 'inactive') s.inactiveDays = n;
    if (who === 'active') s.activeDays = n;
    if (who === 'owes') s.owes = true;
    if (who === 'spent') s.minSpend = parseMoney(spend || '0') ?? 0;
    return s;
  };
  async function find() {
    setBusy(true);
    try {
      setMembers(await api<SegmentMember[]>('/customers/segment', { body: segment() }));
      setSent({});
      setSaved(false);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function send(mem: SegmentMember) {
    const phone = mem.whatsapp || mem.phone;
    if (!phone) return toast(`${mem.name} has no phone number`, 'error');
    // the campaign is recorded once, when the first message goes out
    if (!saved) {
      try {
        await api('/campaigns', { body: { name: name.trim() || `${WHO.find((w) => w.value === who)?.label} · ${todayStr()}`, segment: segment(), message, recipients: members?.length ?? 0 } });
        setSaved(true);
        past.reload();
      } catch (e: any) {
        return toast(e.message, 'error');
      }
    }
    setSent((s) => ({ ...s, [mem.id]: true }));
    await Linking.openURL(waLink(phone, fillMessage(message, { name: mem.name, business: bizName })));
  }

  if (!can('clients.manage')) return <Empty icon="lock-closed-outline" title="Not allowed" hint="Ask the owner for permission to manage customers." />;
  const withPhone = (members ?? []).filter((x) => x.whatsapp || x.phone);
  return (
    <>
      <Section title="Who">
        <Chips
          value={who}
          onChange={(v) => {
            setWho(v);
            setMessage(WHO.find((w) => w.value === v)!.msg);
            setDays(v === 'birthday' ? '7' : v === 'inactive' ? '60' : '30');
            setMembers(null);
          }}
          options={WHO.map(({ value, label }) => ({ value, label }))}
        />
        <Row gap={10} style={{ alignItems: 'flex-start' }}>
          {(who === 'birthday' || who === 'inactive' || who === 'active') && (
            <Field style={{ flex: 1 }} label={who === 'birthday' ? 'Birthday within (days)' : who === 'inactive' ? 'No visit for (days)' : 'Visited within (days)'} keyboardType="number-pad" value={days} onChangeText={(v) => setDays(v.replace(/[^0-9]/g, ''))} />
          )}
          {who === 'spent' && <Field style={{ flex: 1 }} label="Spent at least" money value={spend} onChangeText={setSpend} />}
          <Field style={{ flex: 1 }} label="Only with tag" value={tag} onChangeText={setTag} placeholder="vip" autoCapitalize="none" />
        </Row>
        <Btn icon="people-outline" title="Find customers" onPress={find} loading={busy} />
      </Section>
      {members && (
        <Section title={`${members.length} customers · ${withPhone.length} with a phone`}>
          <Field label="Campaign name" value={name} onChangeText={setName} placeholder={`${WHO.find((w) => w.value === who)?.label} · ${todayStr()}`} />
          <Field label="Message" value={message} onChangeText={setMessage} multiline hint="{name} becomes the customer's first name, {business} your business name." />
          {!!withPhone[0] && <Notice>Preview: {fillMessage(message, { name: withPhone[0].name, business: bizName })}</Notice>}
          <Txt v="small">Tap Send for each customer: WhatsApp opens with the message ready. (Bulk SMS needs an SMS account; ask us to connect one.)</Txt>
          {withPhone.map((mem) => (
            <Card key={mem.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: '700' }}>{mem.name}</Txt>
                  <Txt v="small">
                    {mem.whatsapp || mem.phone} · spent {fm(mem.spent)}
                    {mem.lastVisit ? ` · last ${mem.lastVisit}` : ' · no purchase yet'}
                  </Txt>
                </View>
                <Btn small kind={sent[mem.id] ? 'secondary' : 'primary'} icon="logo-whatsapp" title={sent[mem.id] ? 'Sent' : 'Send'} onPress={() => send(mem)} />
              </Row>
            </Card>
          ))}
          {members.length === 0 && <Txt v="sub">Nobody matches. Try more days or another group.</Txt>}
        </Section>
      )}
      {!!past.data?.length && (
        <Section title="Past campaigns">
          {past.data.map((c) => (
            <Card key={c.id}>
              <Txt style={{ fontWeight: '700' }}>{c.name}</Txt>
              <Txt v="small" color={th.sub}>
                {dt(c.createdAt)} · {c.recipients} customers · {c.createdBy}
              </Txt>
              <Txt v="small" numberOfLines={2}>
                {c.message}
              </Txt>
            </Card>
          ))}
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- stamp card

function Stamps() {
  const toast = useToast();
  const { can } = useAuth();
  const q = useApi<StampSettings>('/stamps/settings');
  const items = useApi<Service[]>('/services?limit=100');
  const [f, setF] = useState<{ enabled: boolean; need: string; reward: string; itemIds: string[] } | null>(null);
  useEffect(() => {
    if (q.data) setF({ enabled: q.data.enabled, need: String(q.data.need), reward: q.data.reward, itemIds: q.data.itemIds });
  }, [q.data]);
  async function save() {
    if (!f) return;
    try {
      await api('/stamps/settings', { method: 'PUT', body: { enabled: f.enabled, need: Number(f.need) || 10, reward: f.reward, itemIds: f.itemIds } });
      toast('Stamp card saved');
      q.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  const name = (id: string) => items.data?.find((s) => s.id === id)?.name ?? 'Item';
  return (
    <Loader loading={q.loading && !q.data} error={q.data ? '' : q.error} onRetry={q.reload}>
      {f && (
        <>
          <Txt v="sub">Buy 9 chai, the 10th is free: the counter stamps the customer's card on every sale and offers the reward when the card is full.</Txt>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt style={{ flex: 1, fontWeight: '600' }}>Stamp cards on</Txt>
            <Switch accessibilityLabel="Stamp cards on" value={f.enabled} disabled={!can('pos.manage')} onValueChange={(v) => setF({ ...f, enabled: v })} />
          </Row>
          <Row gap={10} style={{ alignItems: 'flex-start' }}>
            <Field style={{ flex: 1 }} label="Stamps for a reward" keyboardType="number-pad" value={f.need} onChangeText={(v) => setF({ ...f, need: v.replace(/[^0-9]/g, '') })} />
            <Field style={{ flex: 2 }} label="Reward" value={f.reward} onChangeText={(v) => setF({ ...f, reward: v })} placeholder="Free chai" />
          </Row>
          <Select<Service>
            label="Items that earn stamps (one per unit)"
            placeholder={f.itemIds.length ? `${f.itemIds.length} chosen · add another` : 'Any purchase: one stamp per visit'}
            value=""
            items={(items.data ?? []).filter((s) => !f.itemIds.includes(s.id) && !s.parentId)}
            getKey={(s) => s.id}
            getLabel={(s) => s.name}
            onSelect={(s) => setF({ ...f, itemIds: [...f.itemIds, s.id] })}
          />
          {!!f.itemIds.length && (
            <Row gap={6} style={{ flexWrap: 'wrap' }}>
              {f.itemIds.map((id) => (
                <Btn key={id} small kind="secondary" icon="close" title={name(id)} onPress={() => setF({ ...f, itemIds: f.itemIds.filter((x) => x !== id) })} />
              ))}
            </Row>
          )}
          <Txt v="small">Stamps are only given when a customer is chosen at the counter, not for walk-in sales.</Txt>
          {can('pos.manage') && <Btn title="Save" onPress={save} />}
        </>
      )}
    </Loader>
  );
}

// ---------------------------------------------------------------- feedback

function FeedbackTab() {
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const q = useApi<FeedbackSummary>('/feedback');
  const settings = useApi<{ qrOnReceipt: boolean }>('/feedback/settings');
  async function toggle(v: boolean) {
    settings.setData({ qrOnReceipt: v });
    await api('/feedback/settings', { method: 'PUT', body: { qrOnReceipt: v } }).catch((e) => toast(e.message, 'error'));
  }
  const s = q.data;
  return (
    <>
      <Row style={{ justifyContent: 'space-between' }}>
        <View style={{ flex: 1 }}>
          <Txt style={{ fontWeight: '600' }}>Feedback QR on receipts</Txt>
          <Txt v="small">Customers scan it and give 1 to 5 stars with a comment.</Txt>
        </View>
        <Switch accessibilityLabel="Feedback QR on receipts" value={!!settings.data?.qrOnReceipt} disabled={!can('pos.manage')} onValueChange={toggle} />
      </Row>
      <Loader loading={q.loading && !s} error={s ? '' : q.error} onRetry={q.reload}>
        {s && s.count === 0 && <Empty icon="star-outline" title="No feedback yet" hint="Turn on the QR above; ratings show here." />}
        {s && s.count > 0 && (
          <>
            <Card style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontSize: 30, fontWeight: '900' }}>{(s.avg100 / 100).toFixed(1)} ★</Txt>
                <Txt v="small">{s.count} ratings</Txt>
              </Row>
              {[5, 4, 3, 2, 1].map((n) => (
                <Row key={n} gap={8}>
                  <Txt v="small" style={{ width: 22 }}>
                    {n}★
                  </Txt>
                  <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: th.border }}>
                    <View style={{ width: `${(s.byRating[n - 1] / s.count) * 100}%` as any, height: 8, borderRadius: 4, backgroundColor: n >= 4 ? th.success : n === 3 ? th.warn : th.danger }} />
                  </View>
                  <Txt v="small" style={{ width: 26, textAlign: 'right' }}>
                    {s.byRating[n - 1]}
                  </Txt>
                </Row>
              ))}
            </Card>
            {s.recent.map((r) => (
              <Card key={r.id}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ fontWeight: '800', color: r.rating >= 4 ? th.success : r.rating === 3 ? th.warn : th.danger }}>{'★'.repeat(r.rating)}</Txt>
                  <Txt v="small">
                    {r.invoiceNumber} · {dt(r.at)}
                  </Txt>
                </Row>
                {!!r.comment && <Txt>{r.comment}</Txt>}
                {!!r.clientName && <Txt v="small">{r.clientName}</Txt>}
              </Card>
            ))}
          </>
        )}
      </Loader>
    </>
  );
}

// ---------------------------------------------------------------- busy hours

function Hours() {
  const th = useTheme();
  const [range, setRange] = useState('30');
  const to = todayStr();
  const from = addDays(to, -(Number(range) - 1));
  const q = useApi<Heatmap>(`/reports/heatmap?from=${from}&to=${to}&tz=${new Date().getTimezoneOffset()}`);
  const h = q.data;
  let peak = { w: 0, h: 0, n: 0 };
  if (h) for (let w = 0; w < 7; w++) for (let x = 0; x < 24; x++) if (h.count[w][x] > peak.n) peak = { w, h: x, n: h.count[w][x] };
  const hours = Array.from({ length: 24 }, (_, i) => i).filter((x) => !h || h.count.some((row) => row[x] > 0) || (x >= 9 && x <= 22));
  const label = (x: number) => (x === 0 ? '12a' : x < 12 ? `${x}a` : x === 12 ? '12p' : `${x - 12}p`);
  return (
    <>
      <Chips value={range} onChange={setRange} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
      <Loader loading={q.loading && !h} error={h ? '' : q.error} onRetry={q.reload}>
        {h && (
          <>
            {peak.n > 0 ? (
              <Notice kind="info">
                Busiest: {WEEKDAYS[peak.w]} around {label(peak.h)} ({peak.n} sales). Plan staff and fresh stock for it.
              </Notice>
            ) : (
              <Txt v="sub">No sales in this period yet.</Txt>
            )}
            <Card style={{ gap: 3 }}>
              <Row gap={3}>
                <View style={{ width: 34 }} />
                {hours.map((x) => (
                  <Txt key={x} v="small" style={{ flex: 1, textAlign: 'center', fontSize: 9 }}>
                    {x % 3 === 0 ? label(x) : ''}
                  </Txt>
                ))}
              </Row>
              {WEEKDAYS.map((d, w) => (
                <Row key={d} gap={3}>
                  <Txt v="small" style={{ width: 34 }}>
                    {d}
                  </Txt>
                  {hours.map((x) => {
                    const n = h.count[w][x];
                    const a = h.max ? n / h.max : 0;
                    return <View key={x} accessibilityLabel={`${d} ${label(x)}: ${n} sales, ${fm(h.total[w][x])}`} style={{ flex: 1, height: 22, borderRadius: 4, backgroundColor: n ? th.primary : th.border, opacity: n ? 0.25 + a * 0.75 : 0.5 }} />;
                  })}
                </Row>
              ))}
            </Card>
            <Txt v="small">Darker = more sales in that hour. Based on when each sale was made.</Txt>
          </>
        )}
      </Loader>
    </>
  );
}

// ---------------------------------------------------------------- scheduled reports by email

function EmailReports() {
  const toast = useToast();
  const { can } = useAuth();
  const q = useApi<ReportSchedule>('/reports/schedule');
  const today = useApi<{ subject: string; text: string }>('/reports/summary');
  const [f, setF] = useState<{ daily: boolean; weekly: boolean; at: string; emails: string } | null>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (q.data) setF({ daily: q.data.daily, weekly: q.data.weekly, at: q.data.at, emails: q.data.emails.join(', ') });
  }, [q.data]);
  const owner = can('businesses.manage');
  async function save() {
    if (!f) return;
    setBusy('save');
    try {
      await api('/reports/schedule', { method: 'PUT', body: { daily: f.daily, weekly: f.weekly, at: f.at.trim(), emails: f.emails.split(',').map((e) => e.trim()).filter(Boolean) } });
      toast('Saved');
      q.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function sendNow() {
    setBusy('send');
    try {
      const r = await api<{ sent: number }>('/reports/schedule/send', { body: { kind: 'daily' } });
      toast(`Sent to ${r.sent} address${r.sent === 1 ? '' : 'es'}`);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  return (
    <Loader loading={q.loading && !q.data} error={q.data ? '' : q.error} onRetry={q.reload}>
      {f && (
        <>
          <Txt v="sub">Get the day's sales by email every evening, and the week's every Sunday, without opening the app.</Txt>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt style={{ flex: 1, fontWeight: '600' }}>Daily summary</Txt>
            <Switch accessibilityLabel="Daily summary" disabled={!owner} value={f.daily} onValueChange={(v) => setF({ ...f, daily: v })} />
          </Row>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt style={{ flex: 1, fontWeight: '600' }}>Weekly summary (Sundays)</Txt>
            <Switch accessibilityLabel="Weekly summary" disabled={!owner} value={f.weekly} onValueChange={(v) => setF({ ...f, weekly: v })} />
          </Row>
          <Row gap={10} style={{ alignItems: 'flex-start' }}>
            <Field style={{ flex: 1 }} label="Send at" value={f.at} editable={owner} onChangeText={(v) => setF({ ...f, at: v.replace(/[^0-9:]/g, '').slice(0, 5) })} placeholder="21:00" />
            <Field style={{ flex: 3 }} label="To (comma between addresses)" value={f.emails} editable={owner} onChangeText={(v) => setF({ ...f, emails: v })} keyboardType="email-address" autoCapitalize="none" placeholder="owner@example.com" />
          </Row>
          {owner && (
            <Row gap={10}>
              <Btn style={{ flex: 1 }} title="Save" onPress={save} loading={busy === 'save'} />
              <Btn style={{ flex: 1 }} kind="secondary" icon="send-outline" title="Send today's now" onPress={sendNow} loading={busy === 'send'} disabled={!q.data?.emails.length} />
            </Row>
          )}
          {!!q.data?.lastDaily && <KV k="Last daily email" v={q.data.lastDaily} />}
          {today.data && (
            <Section title="Today's summary">
              <Card>
                <Txt style={{ fontFamily: 'monospace' } as any}>{today.data.text}</Txt>
              </Card>
            </Section>
          )}
          <Txt v="small">Email must be set up on the server (SaaS dashboard → Messaging) for reports to go out.</Txt>
        </>
      )}
    </Loader>
  );
}

