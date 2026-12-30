import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { TermsFields, blankTerms, readTerms, type TermsDraft } from '@/components/press-vendor';
import { Many, useAct } from '@/components/press';
import { SupplierSheet, blankSupplier, type SupplierForm } from '@/components/supplier-sheet';
import { Btn, Card, Chips, Empty, Field, KV, Loader, Row, Screen, SearchBar, Section, Select, Sheet, Txt, fd, fm } from '@/components/ui';
import { qs, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { parseCount, showRate } from '@/lib/press';
import { PRESS_PROCESSES, VENDOR_INCLUDES, VENDOR_UNIT_LABELS, processName, type Client, type PressVendor, type VendorRate } from '@/lib/shared';

/** Outside presses and binders: the suppliers of this business, with their services, rates and record. */
export default function PressVendors() {
  const toast = useToast();
  const { can } = useAuth();
  const manage = can('press.vendors');
  const [q, setQ] = useState('');
  const [service, setService] = useState('');
  const list = useApi<PressVendor[]>(`/press/vendors${qs({ q, service })}`);
  const act = useAct(list.reload);
  const [form, setForm] = useState<SupplierForm | null>(null);
  const [v, setV] = useState<PressVendor | null>(null);
  const [days, setDays] = useState('');
  const rates = useApi<VendorRate[]>(v ? `/press/rates?supplierId=${v.id}` : null);
  const clients = useApi<Client[]>(v && can('invoices.view') ? '/clients?limit=1000' : null);
  const [rate, setRate] = useState<null | { process: string; terms: TermsDraft; includes: string[] }>(null);
  const edit = (x: PressVendor) => (setV(x), setDays(x.turnaround ? String(x.turnaround) : ''), setRate(null));
  return (
    <Screen
      onRefresh={list.reload}
      footer={
        <Row>
          <Btn style={{ flex: 1 }} kind="secondary" title="Vendor orders" onPress={() => router.push('/press/vendor-orders')} />
          {can('finance.manage') && <Btn style={{ flex: 1 }} icon="add" title="New vendor" onPress={() => setForm({ ...blankSupplier })} />}
        </Row>
      }>
      <Stack.Screen options={{ title: 'Vendors' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Name, phone or area" />
      <Chips value={service} onChange={setService} options={[{ value: '', label: 'All work' }, ...PRESS_PROCESSES.map((p) => ({ value: p.key, label: p.name }))]} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {!list.data?.length && <Empty icon="people-outline" title="No vendors" hint="Vendors are your suppliers. Add one, then set what work they do." />}
        {list.data?.map((x) => (
          <Card key={x.id} label={x.name} onPress={manage ? () => edit(x) : undefined} style={{ gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt style={{ fontWeight: '800', flex: 1 }}>{x.name}</Txt>
              {x.owed > 0 && <Txt style={{ fontWeight: '700' }}>{fm(x.owed)}</Txt>}
            </Row>
            <Txt v="small">{[x.phone, x.area, x.services.map((s) => tr(processName(s))).join(', ')].filter(Boolean).join(' · ')}</Txt>
            {x.score !== null && (
              <Txt v="small">
                {'Score'} {x.score}% · {x.done} {'done'} · {x.late} {'late'} · {x.rejectPct}% {'rejected'}
              </Txt>
            )}
          </Card>
        ))}
      </Loader>
      <SupplierSheet form={form} setForm={setForm} onSaved={() => list.reload()} />
      <Sheet visible={!!v} title={v?.name ?? ''} onClose={() => setV(null)}>
        {v && (
          <>
            <Txt v="label">Work they do</Txt>
            <Many options={PRESS_PROCESSES.map((p) => ({ value: p.key, label: p.name }))} value={v.services} onChange={(services) => setV({ ...v, services })} />
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Area" value={v.area} onChangeText={(area) => setV({ ...v, area })} />
              <Field style={{ flex: 1 }} label="Days they take" keyboardType="number-pad" value={days} onChangeText={setDays} />
            </Row>
            <Field label="Their machines" value={v.machines} onChangeText={(machines) => setV({ ...v, machines })} />
            {can('invoices.view') && <Select label="Also a customer" value={clients.data?.find((c) => c.id === v.clientId)?.name ?? ''} placeholder="No" items={clients.data ?? []} getKey={(c) => c.id} getLabel={(c) => c.name} onSelect={(c) => setV({ ...v, clientId: c.id })} />}
            <Row>
              <Btn style={{ flex: 1 }} title="Save" loading={act.busy} onPress={() => act.run(`/press/vendors/${v.id}`, { services: v.services, area: v.area, machines: v.machines, turnaround: parseCount(days) ?? 0, clientId: v.clientId }, { method: 'PUT' })} />
              {can('invoices.view') && <Btn style={{ flex: 1 }} kind="secondary" title="Account" onPress={() => (setV(null), router.push({ pathname: '/supplier/[id]', params: { id: v.id } }))} />}
            </Row>
            <Section title="Rates" action={<Btn small kind="ghost" icon="add" title="Add rate" onPress={() => setRate({ process: v.services[0] ?? 'offset', terms: blankTerms, includes: [] })} />}>
              {rates.data?.map((r) => (
                <KV key={r.id} k={`${tr(processName(r.process))} · ${fd(r.validFrom)}`} v={`${r.unit === 'job' ? fm(r.rate) : showRate(r.rate)} ${tr(VENDOR_UNIT_LABELS[r.unit])}`} />
              ))}
            </Section>
            {rate && (
              <Card>
                <Select label="Work" value={processName(rate.process)} placeholder="" items={PRESS_PROCESSES} getKey={(p) => p.key} getLabel={(p) => p.name} onSelect={(p) => setRate({ ...rate, process: p.key })} />
                <TermsFields t={rate.terms} set={(terms) => setRate({ ...rate, terms })} forJob={false} />
                <Txt v="label">The rate includes</Txt>
                <Many options={VENDOR_INCLUDES.map((x) => ({ value: x, label: x }))} value={rate.includes} onChange={(includes) => setRate({ ...rate, includes })} />
                <Btn
                  small
                  title="Save rate"
                  loading={act.busy}
                  onPress={() => {
                    const t = readTerms(rate.terms);
                    if (!t) return toast('Enter the agreed rate', 'error');
                    act.run('/press/rates', { supplierId: v.id, process: rate.process, ...t, includes: rate.includes }, { ok: 'Rate saved', then: () => (setRate(null), rates.reload()) });
                  }}
                />
              </Card>
            )}
          </>
        )}
      </Sheet>
      {act.sheet}
    </Screen>
  );
}
