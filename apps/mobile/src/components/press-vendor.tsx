import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Check, Many, MessageSheet, useAct } from '@/components/press';
import { Badge, Btn, Card, Chips, DateField, Field, IconBtn, Row, Select, Sheet, Txt, addDays, fd, fm, todayStr } from '@/components/ui';
import { api, qs, useApi } from '@/lib/api';
import { useToast } from '@/lib/app-context';
import { num, parseCount, parseDec, parseRate, rateText } from '@/lib/press';
import { SUPPLIED_LABELS, VENDOR_INCLUDES, VENDOR_UNITS, VENDOR_UNIT_LABELS, moneyToInput, parseMoney, processName, vendorAmount, vendorRequestText, type NegotiationRound, type PressJob, type PressVendor, type SuppliedBy, type VendorRate, type VendorUnit } from '@/lib/shared';

export interface TermsDraft {
  unit: VendorUnit;
  rate: string;
  units: string;
  min: string;
}
export const blankTerms: TermsDraft = { unit: 'thousand', rate: '', units: '', min: '' };
/** units counted apart from the pieces of the job */
const counted = (u: VendorUnit) => !['pc', 'thousand', 'book', 'job'].includes(u);
export const termsFrom = (r: Pick<VendorRate, 'unit' | 'rate' | 'units' | 'min'>): TermsDraft => ({ unit: r.unit, rate: r.unit === 'job' ? moneyToInput(r.rate) : rateText(r.rate), units: counted(r.unit) && r.units > 1000 ? String(r.units / 1000) : '', min: r.min ? moneyToInput(r.min) : '' });
export function readTerms(t: TermsDraft) {
  const rate = t.unit === 'job' ? parseMoney(t.rate) : parseRate(t.rate);
  const min = t.min.trim() ? parseMoney(t.min) : 0;
  if (!rate || min === null) return null;
  return { unit: t.unit, rate, units: counted(t.unit) ? Math.round((parseDec(t.units) ?? 1) * 1000) : 1000, min };
}
export function TermsFields({ t, set, forJob = true }: { t: TermsDraft; set: (t: TermsDraft) => void; forJob?: boolean }) {
  return (
    <>
      <Chips value={t.unit} onChange={(unit) => set({ ...t, unit })} options={VENDOR_UNITS.map((u) => ({ value: u, label: VENDOR_UNIT_LABELS[u] }))} />
      <Row gap={10} style={{ alignItems: 'flex-start' }}>
        <Field style={{ flex: 1 }} label="Rate" money keyboardType="decimal-pad" value={t.rate} onChangeText={(rate) => set({ ...t, rate })} />
        {forJob && counted(t.unit) && <Field style={{ flex: 1 }} label="How many" keyboardType="decimal-pad" value={t.units} onChangeText={(units) => set({ ...t, units })} placeholder="1" />}
        <Field style={{ flex: 1 }} label="Minimum charge" money keyboardType="decimal-pad" value={t.min} onChangeText={(min) => set({ ...t, min })} placeholder="0" />
      </Row>
    </>
  );
}

/** Give steps of a job to an outside press, starting from its saved rate. */
export function VendorOrderSheet({ job, supplierId = '', price = 0, askId, onClose, onDone }: { job: PressJob; supplierId?: string; price?: number; askId?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const given = new Set((job.vendorOrders ?? []).filter((v) => !['cancelled', 'refused'].includes(v.status)).flatMap((v) => v.stepIds));
  const free = job.steps.filter((s) => s.status === 'pending' && !given.has(s.id));
  const [vendor, setVendor] = useState(supplierId);
  const [steps, setSteps] = useState<string[]>(() => {
    const v = free.filter((s) => s.doneBy === 'vendor');
    return (v.length ? v : free.slice(0, 1)).map((s) => s.id);
  });
  const [f, setF] = useState({ qty: String(job.redo || job.qty), includes: [] as string[], paperBy: 'vendor' as SuppliedBy, returnDue: job.dueAt > todayStr() ? addDays(job.dueAt, -1) : todayStr(), waste: '', instructions: '', saveRate: false });
  const [terms, setTerms] = useState<TermsDraft>(price ? { ...blankTerms, unit: 'job', rate: moneyToInput(price) } : blankTerms);
  const vendors = useApi<PressVendor[]>('/press/vendors');
  const act = useAct(onDone);
  const first = job.steps.find((s) => s.id === steps[0]);
  useEffect(() => {
    if (!vendor || price || !first) return;
    let live = true;
    api<VendorRate[]>(`/press/rates${qs({ supplierId: vendor, process: first.process })}`).then((r) => {
      if (live && r[0]) setTerms(termsFrom(r[0])), setF((s) => ({ ...s, includes: r[0].includes }));
    }, () => {});
    return () => void (live = false);
  }, [vendor, first?.process, price]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = readTerms(terms);
  const qty = parseCount(f.qty) ?? 0;
  return (
    <Sheet visible title="Give work to a vendor" onClose={onClose}>
      <Many options={free.map((s) => ({ value: s.id, label: processName(s.process) }))} value={steps} onChange={setSteps} />
      {!free.length && <Txt v="sub">All steps are done or already given out.</Txt>}
      <Select label="Vendor" value={vendors.data?.find((v) => v.id === vendor)?.name ?? ''} placeholder="Choose the vendor" items={vendors.data ?? []} getKey={(v) => v.id} getLabel={(v) => v.name} getSub={(v) => [v.area, v.services.map(processName).join(', ')].filter(Boolean).join(' · ')} onSelect={(v) => setVendor(v.id)} />
      <Field label="Quantity" keyboardType="number-pad" value={f.qty} onChangeText={(v) => setF({ ...f, qty: v })} />
      <TermsFields t={terms} set={setTerms} />
      {t && qty > 0 && <Txt style={{ fontWeight: '800' }}>{fm(vendorAmount(t, qty, qty))}</Txt>}
      <Txt v="label">The rate includes</Txt>
      <Many options={VENDOR_INCLUDES.map((x) => ({ value: x, label: x }))} value={f.includes} onChange={(includes) => setF({ ...f, includes })} />
      <Txt v="label">Paper supplied by</Txt>
      <Chips value={f.paperBy} onChange={(paperBy) => setF({ ...f, paperBy })} options={(Object.keys(SUPPLIED_LABELS) as SuppliedBy[]).map((k) => ({ value: k, label: SUPPLIED_LABELS[k] }))} />
      <DateField label="Return by" value={f.returnDue} onChange={(returnDue) => setF({ ...f, returnDue })} />
      <Field label="Allowed waste" keyboardType="number-pad" value={f.waste} onChangeText={(waste) => setF({ ...f, waste })} placeholder="0" />
      <Field label="Instructions" value={f.instructions} onChangeText={(instructions) => setF({ ...f, instructions })} multiline />
      <Check label="Save this rate for next time" value={f.saveRate} onChange={(saveRate) => setF({ ...f, saveRate })} />
      <Btn
        title="Make vendor order"
        loading={act.busy}
        onPress={() => {
          if (!vendor) return toast('Choose the vendor', 'error');
          if (!t) return toast('Enter the agreed rate', 'error');
          act.run('/press/vendor-orders', { jobId: job.id, stepIds: steps, supplierId: vendor, qty, ...t, includes: f.includes, paperBy: f.paperBy, returnDue: f.returnDue, allowedWaste: parseCount(f.waste) ?? 0, instructions: f.instructions, saveRate: f.saveRate, askId }, { ok: 'Vendor order made', then: onClose });
        }}
      />
      {act.sheet}
    </Sheet>
  );
}

const CHANNELS = ['Phone', 'WhatsApp', 'In person'];
/** Every price said by either side, and a form for the next one. */
export function Rounds({ rounds, themLabel, onAdd, busy }: { rounds: NegotiationRound[]; themLabel: string; onAdd?: (b: { side: 'us' | 'them'; amount: number; person: string; channel: string; note: string }, done: () => void) => void; busy?: boolean }) {
  const toast = useToast();
  const [f, setF] = useState({ side: 'them' as 'us' | 'them', amount: '', person: '', channel: 'Phone', note: '' });
  return (
    <View style={{ gap: 8 }}>
      {rounds.map((r) => (
        <Row key={r.id} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Txt style={{ fontWeight: '700' }}>{r.side === 'us' ? 'Our price' : themLabel}</Txt>
            <Txt v="small">{[r.person, r.channel, fd(r.at.slice(0, 10)), r.note].filter(Boolean).join(' · ')}</Txt>
          </View>
          <Txt style={{ fontWeight: '800' }}>{fm(r.amount)}</Txt>
        </Row>
      ))}
      {onAdd && (
        <>
          <Chips value={f.side} onChange={(side) => setF({ ...f, side })} options={[{ value: 'them', label: themLabel }, { value: 'us', label: 'Our price' }]} />
          <Row gap={10}>
            <Field style={{ flex: 1 }} label="Total price" money keyboardType="decimal-pad" value={f.amount} onChangeText={(amount) => setF({ ...f, amount })} />
            <Field style={{ flex: 1 }} label="Spoke with" value={f.person} onChangeText={(person) => setF({ ...f, person })} />
          </Row>
          <Chips value={f.channel} onChange={(channel) => setF({ ...f, channel })} options={CHANNELS.map((c) => ({ value: c, label: c }))} />
          <Field label="Note" value={f.note} onChangeText={(note) => setF({ ...f, note })} />
          <Btn
            small
            kind="secondary"
            title="Save this price"
            loading={busy}
            onPress={() => {
              const amount = parseMoney(f.amount);
              if (!amount) return toast('Enter the price', 'error');
              onAdd({ ...f, amount }, () => setF((s) => ({ ...s, amount: '', note: '' })));
            }}
          />
        </>
      )}
    </View>
  );
}

interface Ask {
  id: string;
  work: string;
  supplierId: string;
  supplierName: string;
  supplierPhone: string;
  includes: string[];
  transport: number;
  readyBy: string;
  rounds: NegotiationRound[];
  price: number;
  landed: number;
}
/** Ask several vendors for a rate and compare what they said, cheapest first. */
export function AskSheet({ job, shop, onClose, onGive }: { job: PressJob; shop: string; onClose: () => void; onGive: (a: Ask) => void }) {
  const list = useApi<Ask[]>(`/press/compare?jobId=${job.id}`);
  const vendors = useApi<PressVendor[]>('/press/vendors');
  const act = useAct(list.reload);
  const [work, setWork] = useState(job.steps.filter((s) => s.status === 'pending').map((s) => processName(s.process)).join(', '));
  const [open, setOpen] = useState('');
  const [transport, setTransport] = useState('');
  const [msg, setMsg] = useState<{ phone: string; text: string } | null>(null);
  const asked = new Set((list.data ?? []).filter((a) => a.work === work.trim()).map((a) => a.supplierId));
  return (
    <Sheet visible title="Compare vendors" onClose={onClose}>
      <Field label="Work needed" value={work} onChangeText={setWork} />
      <Select label="Ask a vendor" value="" placeholder="Choose the vendor" items={(vendors.data ?? []).filter((v) => !asked.has(v.id))} getKey={(v) => v.id} getLabel={(v) => v.name} getSub={(v) => [v.area, v.score === null ? '' : `${v.score}%`].filter(Boolean).join(' · ')} onSelect={(v) => act.run('/press/asks', { jobId: job.id, work, supplierIds: [v.id] }, { ok: 'Vendor added' })} />
      {(list.data ?? []).map((a, i) => (
        <Card key={a.id} style={{ gap: 6 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Txt style={{ fontWeight: '800', flex: 1 }}>{a.supplierName}</Txt>
            {a.landed > 0 && i === 0 && <Badge status="paid" label="Cheapest" />}
            <Txt style={{ fontWeight: '800' }}>{a.landed ? fm(a.landed) : '—'}</Txt>
          </Row>
          <Txt v="small">{[a.work, a.transport ? `+ ${fm(a.transport)}` : ''].filter(Boolean).join(' · ')}</Txt>
          <Row style={{ flexWrap: 'wrap' }}>
            <IconBtn icon="logo-whatsapp" label="Ask on WhatsApp" onPress={() => setMsg({ phone: a.supplierPhone, text: vendorRequestText(job, a.work, job.dueAt, shop) })} />
            <Btn small kind="secondary" title="Prices" onPress={() => (setOpen(open === a.id ? '' : a.id), setTransport(a.transport ? moneyToInput(a.transport) : ''))} />
            {a.price > 0 && <Btn small title="Give the work" onPress={() => onGive(a)} />}
          </Row>
          {open === a.id && (
            <>
              <Field label="Transport on top" money keyboardType="decimal-pad" value={transport} onChangeText={setTransport} placeholder="0" />
              <Rounds rounds={a.rounds} themLabel="Vendor’s price" busy={act.busy} onAdd={(b, done) => act.run(`/press/asks/${a.id}/offers`, { ...b, transport: parseMoney(transport) ?? 0 }, { then: done })} />
            </>
          )}
        </Card>
      ))}
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      {act.sheet}
    </Sheet>
  );
}
export const lineOf = (v: { title: string; qty: number }) => `${v.title} · ${num(v.qty)}`;
