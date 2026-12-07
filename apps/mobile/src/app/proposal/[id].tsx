import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Switch, View } from 'react-native';
import { DocumentViewer } from '@/components/doc-viewer';
import { Badge, Btn, Card, DateField, Field, IconBtn, KV, Loader, Notice, Row, Screen, Section, Select, Txt, addDays, confirm, fm, isDate, todayStr } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { proposalHtml, type Paper } from '@/lib/pdf';
import {
  PROPOSAL_STATUS_LABELS,
  PROPOSAL_TEMPLATES,
  milestoneAmounts,
  moneyToInput,
  parseMoney,
  proposalTotals,
  type BusinessProfile,
  type Client,
  type InvoiceTemplate,
  type Proposal,
  type ProposalMilestone,
  type ProposalSection,
} from '@/lib/shared';

/** Features as typed: prices and days are text until saved. */
interface FeatureForm {
  name: string;
  description: string;
  days: string;
  price: string;
  optional: boolean;
  included: boolean;
}
interface SectionForm {
  name: string;
  features: FeatureForm[];
}
interface Form {
  businessId: string;
  clientId: string;
  title: string;
  summary: string;
  requirements: string;
  sections: SectionForm[];
  milestones: { name: string; percent: string; when: string }[];
  timelineDays: string;
  discount: string;
  validUntil: string;
  terms: string;
  notes: string;
}

const blankFeature = (): FeatureForm => ({ name: '', description: '', days: '', price: '', optional: false, included: false });

function toForm(p: { businessId?: string; clientId?: string; title: string; summary: string; requirements: string; sections: ProposalSection[]; milestones: ProposalMilestone[]; timelineDays?: number; discount?: number; validUntil?: string; terms: string; notes?: string }, precision: number): Form {
  return {
    businessId: p.businessId ?? '',
    clientId: p.clientId ?? '',
    title: p.title,
    summary: p.summary,
    requirements: p.requirements,
    sections: p.sections.map((s) => ({ name: s.name, features: s.features.map((f) => ({ name: f.name, description: f.description, days: f.days ? String(f.days) : '', price: f.price ? moneyToInput(f.price, precision) : '', optional: f.optional, included: f.included })) })),
    milestones: p.milestones.map((m) => ({ name: m.name, percent: String(m.percent), when: m.when })),
    timelineDays: p.timelineDays ? String(p.timelineDays) : '',
    discount: p.discount ? moneyToInput(p.discount, precision) : '',
    validUntil: p.validUntil ?? addDays(todayStr(), 15),
    terms: p.terms,
    notes: p.notes ?? '',
  };
}

/** Create, edit, preview and accept a project proposal. */
export default function ProposalScreen() {
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const { id, template } = useLocalSearchParams<{ id: string; template?: string }>();
  const isNew = id === 'new';
  const existing = useApi<Proposal>(isNew ? null : `/proposals/${id}`);
  const businesses = useApi<BusinessProfile[]>('/businesses');
  const clients = useApi<Client[]>('/clients?limit=100');
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState('');
  const [viewer, setViewer] = useState(false);

  const p = existing.data;
  const biz = businesses.data?.find((b) => b.id === (form?.businessId || p?.businessId)) ?? businesses.data?.[0];
  const precision = biz?.currencyPrecision ?? 2;
  const money = (v: number) => fm(v, biz ?? null);
  const locked = p?.status === 'accepted';

  // fill the form: an existing proposal, a template, or blank
  useEffect(() => {
    if (form) return;
    if (!isNew && p) return setForm(toForm(p, p.currencyPrecision));
    if (isNew && businesses.data) {
      const t = PROPOSAL_TEMPLATES.find((x) => x.id === template);
      const base = t ?? { title: '', summary: '', requirements: '', sections: [{ name: 'Scope', features: [] }], milestones: [{ name: 'Advance', percent: 50, when: 'On signing' }, { name: 'Delivery', percent: 50, when: 'On delivery' }], terms: '' };
      setForm(toForm({ ...base, businessId: businesses.data[0]?.id }, businesses.data[0]?.currencyPrecision ?? 2));
    }
  }, [p, businesses.data, isNew, template, form]);

  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const setSection = (i: number, patch: Partial<SectionForm>) => set({ sections: form!.sections.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const setFeature = (si: number, fi: number, patch: Partial<FeatureForm>) => setSection(si, { features: form!.sections[si].features.map((f, k) => (k === fi ? { ...f, ...patch } : f)) });

  // what is sent to the server, and the live totals
  const body = useMemo(() => {
    if (!form) return null;
    const sections: ProposalSection[] = form.sections.map((s) => ({
      name: s.name.trim(),
      features: s.features.filter((f) => f.name.trim()).map((f) => ({ name: f.name.trim(), description: f.description.trim(), days: Number(f.days) || 0, price: parseMoney(f.price || '0', precision) ?? 0, optional: f.optional, included: f.optional && f.included })),
    }));
    const milestones: ProposalMilestone[] = form.milestones.filter((m) => m.name.trim()).map((m) => ({ name: m.name.trim(), percent: Number(m.percent) || 0, when: m.when.trim() }));
    return { businessId: form.businessId || biz?.id || '', clientId: form.clientId, title: form.title.trim(), summary: form.summary.trim(), requirements: form.requirements.trim(), sections, milestones, timelineDays: Number(form.timelineDays) || 0, discount: parseMoney(form.discount || '0', precision) ?? 0, validUntil: form.validUntil, terms: form.terms.trim(), notes: form.notes.trim() };
  }, [form, precision, biz]);
  const totals = body ? proposalTotals(body.sections, body.discount, body.timelineDays) : null;
  const pct = body?.milestones.reduce((a, m) => a + m.percent, 0) ?? 0;
  const parts = body && totals ? milestoneAmounts(totals.total, body.milestones) : [];

  async function save(): Promise<Proposal | null> {
    if (!body) return null;
    if (!body.clientId) return toast('Choose the client', 'error'), null;
    if (body.title.length < 2) return toast('Give the project a title', 'error'), null;
    if (!isDate(body.validUntil)) return toast('Enter how long the proposal is valid', 'error'), null;
    if (body.milestones.length && Math.abs(pct - 100) > 0.001) return toast(`Milestones add up to ${pct}%; make them 100%`, 'error'), null;
    setBusy('save');
    try {
      const saved = await api<Proposal>(isNew ? '/proposals' : `/proposals/${id}`, { method: isNew ? 'POST' : 'PUT', body: { ...body, sections: body.sections.filter((s) => s.name) } });
      toast(`${saved.number} saved`);
      if (isNew) router.replace({ pathname: '/proposal/[id]', params: { id: saved.id } });
      else existing.reload();
      return saved;
    } catch (e: any) {
      toast(e.message, 'error');
      return null;
    } finally {
      setBusy('');
    }
  }
  async function action(path: string, done: string, payload?: object) {
    setBusy(path);
    try {
      await api(`/proposals/${id}/${path}`, { body: payload ?? {} });
      toast(done);
      existing.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function accept() {
    const n = body?.milestones.length ?? 0;
    if (!(await confirm('Client accepted?', n ? `This makes ${n} draft invoices, one per milestone. Issue each one when its milestone is reached.` : 'This makes one draft invoice with the included features.', 'Make invoices'))) return;
    await action('accept', n ? `${n} milestone invoices made as drafts` : 'Invoice made as a draft');
  }

  const buildDoc = useCallback((paper: Paper, tpl: InvoiceTemplate) => (p && biz ? proposalHtml(p, biz, clients.data?.find((c) => c.id === p.clientId) ?? null, paper, tpl) : ''), [p, biz, clients.data]);

  if (!form)
    return (
      <Screen>
        <Loader loading error={existing.error} onRetry={existing.reload}>
          <View />
        </Loader>
      </Screen>
    );
  const client = clients.data?.find((c) => c.id === form.clientId);

  return (
    <Screen
      footer={
        <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <View>
            <Txt v="small">{totals?.days ? `${totals.days} working days` : 'Proposal total'}</Txt>
            <Txt style={{ fontWeight: '900', fontSize: 20 }}>{money(totals?.total ?? 0)}</Txt>
          </View>
          {!locked && <Btn icon="save-outline" title={isNew ? 'Save proposal' : 'Save changes'} onPress={save} loading={busy === 'save'} />}
        </Row>
      }>
      <Stack.Screen options={{ title: isNew ? 'New proposal' : p ? `${p.number} · ${p.title}` : 'Proposal' }} />

      {p && (
        <Card style={{ gap: 10 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt v="h">{p.number}</Txt>
            <Badge status={p.status === 'accepted' ? 'paid' : p.status} label={PROPOSAL_STATUS_LABELS[p.status]} />
          </Row>
          <Btn icon="document-text-outline" title="Proposal PDF · print or share" onPress={() => setViewer(true)} disabled={!biz} />
          {p.status === 'draft' && <Btn kind="secondary" icon="paper-plane-outline" title="Mark as sent" loading={busy === 'status'} onPress={() => action('status', 'Marked as sent', { status: 'sent' })} />}
          {(p.status === 'sent' || p.status === 'draft') && (
            <Row gap={10}>
              <Btn style={{ flex: 1 }} icon="checkmark-circle-outline" title="Client accepted" loading={busy === 'accept'} onPress={accept} />
              <Btn style={{ flex: 1 }} kind="secondary" icon="close-circle-outline" title="Rejected" onPress={() => action('status', 'Marked as rejected', { status: 'rejected' })} />
            </Row>
          )}
          {locked && (
            <>
              <Notice kind="success">Accepted. {p.invoiceIds.length} draft invoice{p.invoiceIds.length === 1 ? '' : 's'} made; issue each when its milestone is reached.</Notice>
              {p.invoiceIds.map((inv, i) => (
                <Btn key={inv} small kind="secondary" icon="document-outline" title={p.milestones[i] ? `Milestone ${i + 1}: ${p.milestones[i].name}` : 'Open invoice'} onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: inv } })} />
              ))}
            </>
          )}
        </Card>
      )}

      <Section title="Client">
        <Card style={{ gap: 10 }}>
          <Select<Client> label="Client" value={client?.name ?? ''} placeholder="Choose the client" items={clients.data ?? []} getKey={(c) => c.id} getLabel={(c) => c.name} getSub={(c) => c.phone} onSelect={(c) => set({ clientId: c.id })} />
          {(businesses.data?.length ?? 0) > 1 && <Select<BusinessProfile> label="From business" value={biz?.tradingName || biz?.legalName || ''} placeholder="Choose business" items={businesses.data ?? []} getKey={(b) => b.id} getLabel={(b) => b.tradingName || b.legalName} onSelect={(b) => set({ businessId: b.id })} />}
          <DateField label="Valid until" value={form.validUntil} onChange={(v) => set({ validUntil: v })} quick={[{ label: '7 days', value: addDays(todayStr(), 7) }, { label: '15 days', value: addDays(todayStr(), 15) }, { label: '30 days', value: addDays(todayStr(), 30) }]} />
        </Card>
      </Section>

      <Section title="Project">
        <Card style={{ gap: 10 }}>
          <Field label="Project title" value={form.title} onChangeText={(v) => set({ title: v })} placeholder="e.g. Website for Ahmed Store" />
          <Field label="Summary" value={form.summary} onChangeText={(v) => set({ summary: v })} multiline placeholder="What you will build and why it helps the client" />
          <Field label="Requirements" value={form.requirements} onChangeText={(v) => set({ requirements: v })} multiline placeholder={'• 5 pages\n• English and Urdu\n• Contact form'} />
        </Card>
      </Section>

      {form.sections.map((s, si) => (
        <Section
          key={si}
          title={`Features · ${s.name || `Section ${si + 1}`}`}
          action={!locked && form.sections.length > 1 ? <IconBtn icon="trash-outline" label={`Remove section ${s.name}`} color={th.danger} onPress={() => set({ sections: form.sections.filter((_, k) => k !== si) })} /> : undefined}>
          <Field label="Section name" value={s.name} onChangeText={(v) => setSection(si, { name: v })} placeholder="Design, Development, Launch…" />
          {s.features.map((f, fi) => (
            <Card key={fi} style={{ gap: 8, opacity: f.optional && !f.included ? 0.75 : 1 }}>
              <Row style={{ alignItems: 'flex-start' }}>
                <Field style={{ flex: 1 }} label={`Feature ${fi + 1}`} value={f.name} onChangeText={(v) => setFeature(si, fi, { name: v })} placeholder="e.g. Home page design" />
                {!locked && <IconBtn icon="close" label={`Remove ${f.name || 'feature'}`} onPress={() => setSection(si, { features: s.features.filter((_, k) => k !== fi) })} />}
              </Row>
              <Field label="Description" value={f.description} onChangeText={(v) => setFeature(si, fi, { description: v })} placeholder="What the client gets" />
              <Row gap={10} style={{ alignItems: 'flex-start' }}>
                <Field style={{ flex: 1 }} label="Days" value={f.days} onChangeText={(v) => setFeature(si, fi, { days: v.replace(/[^\d.]/g, '') })} keyboardType="decimal-pad" placeholder="0" />
                <Field style={{ flex: 1.6 }} label="Proposed price" money value={f.price} onChangeText={(v) => setFeature(si, fi, { price: v })} placeholder="0" />
              </Row>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ flex: 1 }}>Optional extra (client chooses)</Txt>
                <Switch accessibilityLabel="Optional feature" value={f.optional} onValueChange={(v) => setFeature(si, fi, { optional: v, included: false })} />
              </Row>
              {f.optional && (
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ flex: 1 }} v="small">Client chose this extra</Txt>
                  <Switch accessibilityLabel="Extra included" value={f.included} onValueChange={(v) => setFeature(si, fi, { included: v })} />
                </Row>
              )}
            </Card>
          ))}
          {!locked && <Btn small kind="secondary" icon="add" title="Add feature" onPress={() => setSection(si, { features: [...s.features, blankFeature()] })} />}
        </Section>
      ))}
      {!locked && <Btn kind="ghost" icon="add-circle-outline" title="Add section" onPress={() => set({ sections: [...form.sections, { name: '', features: [blankFeature()] }] })} />}

      <Section title="Price">
        <Card>
          <KV k="Features included" v={money(totals?.subtotal ?? 0)} />
          {(totals?.optionalAvailable ?? 0) > 0 && <KV k="Optional extras not chosen" v={money(totals!.optionalAvailable)} />}
          <Field label="Discount" money value={form.discount} onChangeText={(v) => set({ discount: v })} placeholder="0" />
          <KV k="Proposal total" v={money(totals?.total ?? 0)} bold />
          <Field label="Timeline (working days)" value={form.timelineDays} onChangeText={(v) => set({ timelineDays: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder={totals ? `${proposalTotals(body!.sections, 0).days} (from the features)` : ''} />
        </Card>
      </Section>

      <Section title={`Milestones${body?.milestones.length ? ` · ${pct}%` : ''}`}>
        {form.milestones.map((m, i) => (
          <Card key={i} style={{ gap: 8 }}>
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <Field style={{ flex: 2 }} label={`Milestone ${i + 1}`} value={m.name} onChangeText={(v) => set({ milestones: form.milestones.map((x, k) => (k === i ? { ...x, name: v } : x)) })} placeholder="Advance" />
              <Field style={{ flex: 1 }} label="%" value={m.percent} onChangeText={(v) => set({ milestones: form.milestones.map((x, k) => (k === i ? { ...x, percent: v.replace(/[^\d.]/g, '') } : x)) })} keyboardType="decimal-pad" />
              {!locked && <IconBtn icon="close" label={`Remove milestone ${i + 1}`} onPress={() => set({ milestones: form.milestones.filter((_, k) => k !== i) })} />}
            </Row>
            <Field label="When" value={m.when} onChangeText={(v) => set({ milestones: form.milestones.map((x, k) => (k === i ? { ...x, when: v } : x)) })} placeholder="On signing / After design approval" />
            {!!parts[i] && <Txt v="small">{money(parts[i])}</Txt>}
          </Card>
        ))}
        {!!body?.milestones.length && Math.abs(pct - 100) > 0.001 && <Notice kind="warn">Milestones add up to {pct}%. Make them 100%.</Notice>}
        {!locked && <Btn small kind="secondary" icon="add" title="Add milestone" onPress={() => set({ milestones: [...form.milestones, { name: '', percent: '', when: '' }] })} />}
        {!form.milestones.length && <Txt v="small">No milestones: accepting makes one invoice with every included feature.</Txt>}
      </Section>

      <Section title="Terms and notes">
        <Card style={{ gap: 10 }}>
          <Field label="Terms" value={form.terms} onChangeText={(v) => set({ terms: v })} multiline placeholder="Revisions included, what the client provides, ownership…" />
          <Field label="Private notes (not printed)" value={form.notes} onChangeText={(v) => set({ notes: v })} multiline />
        </Card>
      </Section>

      {!isNew && p && !locked && can('invoices.create') && (
        <Btn
          kind="danger"
          icon="trash-outline"
          title="Delete proposal"
          onPress={async () => {
            if (!(await confirm(`Delete ${p.number}?`, 'This cannot be undone.', 'Delete'))) return;
            await api(`/proposals/${p.id}`, { method: 'DELETE' }).then(() => router.back()).catch((e) => toast(e.message, 'error'));
          }}
        />
      )}
      {p && biz && <DocumentViewer visible={viewer} onClose={() => setViewer(false)} title={`${p.number} · ${p.title}`} fileName={`proposal-${p.number}`} build={buildDoc} template={biz.invoiceTemplate ?? 'tijar'} defaultPaper="A4" />}
      <Row gap={6} style={{ justifyContent: 'center', opacity: 0.6, marginTop: 4 }}>
        <Ionicons name="information-circle-outline" size={14} color={th.sub} />
        <Txt v="small">Save before previewing the PDF; it shows the saved version.</Txt>
      </Row>
    </Screen>
  );
}
