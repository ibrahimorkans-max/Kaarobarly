import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { AskSheet, VendorOrderSheet } from '@/components/press-vendor';
import { Check, Many, MessageSheet, PhotoField, PressImage, openLink, useAct, useShop } from '@/components/press';
import { Badge, Btn, Card, Chips, DateField, Field, IconBtn, KV, Loader, Notice, Progress, Row, Screen, Section, Select, Sheet, Txt, addDays, dt, fd, fm, todayStr } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import { printDoc, sharePdf } from '@/lib/pdf';
import { jobBadge, jobCardHtml, num, parseCount, parseDec, parseRate, pressMessage, proofUrl, rateText, stageLabel } from '@/lib/press';
import { JOB_STATUS_LABELS, OPEN_JOB, PAUSE_REASONS, PRESS_PROCESSES, PRICE_BASES, PRICE_BASIS_LABELS, QC_CHECKS, VENDOR_STATUS_LABELS, moneyToInput, parseMoney, processName, specText, type JobStatus, type PressArt, type PressJob, type PressSettings, type PressStep, type PriceBasis } from '@/lib/shared';

/** a stage name in the reader's language */
const label = (s: string) => tr(JOB_STATUS_LABELS[s as JobStatus] ?? s);
type StepDraft = { id?: string; process: string; doneBy: 'shop' | 'vendor'; machineId: string | null; supplierId: string | null; workerId: string | null; plannedDate: string; shift: string; unit: 'pc' | 'sheet'; note: string };
type Open =
  | null
  | { k: 'art'; name: string; image: string; link: string; note: string }
  | { k: 'approve'; art: PressArt | null; decision: 'approved' | 'changes'; name: string; evidence: string }
  | { k: 'plan'; steps: StepDraft[]; ready: boolean }
  | { k: 'finish'; step: PressStep; good: string; waste: string; reason: string; firstSheet: boolean }
  | { k: 'pause'; step: PressStep; reason: string }
  | { k: 'stock'; back: boolean; itemId: string; qty: string }
  | { k: 'cost'; kind: string; label: string; amount: string; pay: boolean }
  | { k: 'qc'; passed: string; rejected: string; checks: string[]; defects: string; photo: string; from: string }
  | { k: 'short'; choice: 'reprint' | 'short' | 'invoice'; reason: string; bornBy: 'press' | 'vendor' | 'customer' }
  | { k: 'pack'; qty: string; packs: string; shelf: string }
  | { k: 'hold'; reason: string }
  | { k: 'repeat'; dueAt: string; qty: string; amount: string }
  | { k: 'change'; qty: string; basis: PriceBasis; rate: string; reason: string }
  | { k: 'complaint'; text: string; outcome: string; qty: string; bornBy: string }
  | { k: 'vendor'; supplierId?: string; price?: number; askId?: string }
  | { k: 'ask' };

const BORN = [{ value: 'press', label: 'Our press' }, { value: 'vendor', label: 'Vendor' }, { value: 'customer', label: 'Customer' }];
const STEP_BADGE = { pending: ['pending', 'Waiting'], running: ['active', 'Running'], paused: ['overdue', 'Paused'], done: ['paid', 'Done'] } as const;

/** One print job from artwork to delivery: only what can be done now is offered. */
export default function PressJobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { can } = useAuth();
  const d = useApi<PressJob>(`/press/jobs/${id}`);
  const settings = useApi<PressSettings>('/press/settings');
  const employees = useApi<{ id: string; name: string; status: string }[]>(can('payroll.manage') ? '/employees' : null);
  const [open, setOpen] = useState<Open>(null);
  const stock = useApi<{ id: string; name: string; unit: string; onHand: number }[]>(open?.k === 'stock' ? '/press/materials' : null);
  const [msg, setMsg] = useState<{ phone: string; text: string } | null>(null);
  const [history, setHistory] = useState(false);
  const shop = useShop();
  const act = useAct(d.reload);
  const close = () => setOpen(null);
  const j = d.data;
  const work = can('press.operate');
  const lang = settings.data?.docLang ?? 'en';
  const post = (path: string, body: object = {}, ok?: string) => act.run(`/press/jobs/${id}/${path}`, body, { ok, then: close });

  async function card(share: boolean) {
    if (!j) return;
    try {
      const full = await api<PressJob>(`/press/jobs/${j.id}/card`);
      const art = full.art?.find((a) => a.final && a.fileId);
      // the picture needs the server; the card still prints without it
      const image = art?.fileId ? await api<{ image: string }>(`/press/files/${art.fileId}`).then((f) => f.image, () => '') : '';
      const html = jobCardHtml(full, shop(), image);
      await (share ? sharePdf(html, 'A4', j.number) : printDoc(html, 'A4'));
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  /** the link opens for the customer without a login */
  function sendProof(a: PressArt) {
    if (!j) return;
    act.run(`/press/art/${a.id}/send`, {}, {
      ok: 'Proof ready to send',
      then: async (r: PressJob | PressArt) => {
        const token = 'token' in r && r.token ? r.token : (r as PressJob).art?.find((x) => x.id === a.id)?.token || a.token;
        const phone = await api<{ clientPhone: string }>(`/press/orders/${j.orderId}`).then((o) => o.clientPhone, () => '');
        setMsg({ phone, text: pressMessage('proof', lang, { name: j.clientName, number: j.number, link: proofUrl(token) }, shop()) });
      },
    });
  }
  const step = (s: PressStep, body: object, ok: string) => act.run(`/press/steps/${s.id}/action`, body, { ok, then: close });

  if (!j) return (
    <Screen>
      <Stack.Screen options={{ title: 'Print job' }} />
      <Loader loading={d.loading} error={d.error} onRetry={d.reload}>{null}</Loader>
    </Screen>
  );
  const live = OPEN_JOB.includes(j.status) && j.status !== 'hold' && !j.waiting;
  const arts = [...(j.art ?? [])].sort((a, b) => b.version - a.version);
  const approved = arts.some((a) => a.final && a.decision === 'approved');
  const early = ['confirmed', 'design', 'proof'].includes(j.status);
  const making = ['approved', 'planned', 'printing', 'finishing', 'rework'].includes(j.status);
  const next = j.steps.find((s) => s.status !== 'done');
  const last = [...j.steps].reverse().find((s) => s.status === 'done');
  const made = last?.good ?? 0;
  const machines = settings.data?.machines ?? [];
  const failed = j.inspections?.length ? j.inspections[0] : null;
  const toDraft = (s: PressStep): StepDraft => ({ id: s.id, process: s.process, doneBy: s.doneBy, machineId: s.machineId, supplierId: s.supplierId, workerId: s.workerId, plannedDate: s.plannedDate, shift: s.shift, unit: s.unit, note: s.note });
  const goodQty = open?.k === 'finish' ? parseCount(open.good) : null;

  return (
    <Screen onRefresh={d.reload}>
      <Stack.Screen options={{ title: j.number }} />
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt v="h" style={{ flex: 1 }}>
            {j.title}
          </Txt>
          <Badge status={j.waiting ? 'pending' : jobBadge(j.status)} label={stageLabel(j)} />
        </Row>
        <Txt style={{ fontSize: 20, fontWeight: '800' }}>{num(j.qty)}</Txt>
        <Txt v="sub">{specText(j.spec)}</Txt>
        {!!j.spec.notes && <Notice>{j.spec.notes}</Notice>}
        <KV k="Customer" v={j.clientName} />
        <KV k="Due" v={`${j.priority === 'urgent' ? '⚡ ' : ''}${fd(j.dueAt)}`} />
        {!!j.where && <KV k="Where it is" v={j.where} />}
        {!!j.shelf && <KV k="Shelf" v={j.shelf} />}
        {can('invoices.view') && <KV k="Price" v={j.priceOpen ? 'To be agreed' : fm(j.amount + j.extras.reduce((a, e) => a + e.amount, 0))} bold />}
        {(j.passed > 0 || j.delivered > 0) && <Progress value={j.delivered} total={j.target || j.qty} word="delivered" />}
        <Row style={{ flexWrap: 'wrap' }}>
          <Btn small kind="secondary" icon="receipt-outline" title="Open order" onPress={() => router.push({ pathname: '/press/order', params: { id: j.orderId } })} />
          <Btn small kind="secondary" icon="print-outline" title="Job card" onPress={() => card(false)} />
          <Btn small kind="ghost" icon="share-outline" title="Share" onPress={() => card(true)} />
        </Row>
        {j.waiting && <Notice kind="warn">Work starts when a manager approves this order.</Notice>}
        {j.status === 'hold' && (
          <>
            <Notice kind="warn">This job is on hold.</Notice>
            {work && <Btn small title="Resume the job" loading={act.busy} onPress={() => post('hold', { hold: false, reason: '' }, 'Job resumed')} />}
          </>
        )}
      </Card>

      <Section title="Artwork" action={work && live && !['ready', 'part_delivered', 'delivered'].includes(j.status) ? <Btn small kind="ghost" icon="add" title="Add version" onPress={() => setOpen({ k: 'art', name: `${j.title} v${arts.length + 1}`, image: '', link: '', note: '' })} /> : undefined}>
        {!arts.length && <Txt v="sub">No artwork yet. Add a picture or a link, or approve what the customer brought.</Txt>}
        {arts.map((a, i) => (
          <Card key={a.id} style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt style={{ fontWeight: '700', flex: 1 }}>{`v${a.version} · ${tr(a.name)}`}</Txt>
              <Badge status={a.decision === 'approved' ? 'paid' : a.decision === 'changes' ? 'overdue' : 'pending'} label={a.decision === 'approved' ? 'Approved' : a.decision === 'changes' ? 'Changes wanted' : i === 0 && j.status === 'proof' ? 'Proof sent' : 'Not sent'} />
            </Row>
            {i === 0 && <PressImage id={a.fileId} />}
            {!!a.link && <Btn small kind="ghost" icon="link-outline" title="Open file link" onPress={() => openLink(a.link)} />}
            {!!a.note && <Txt v="small">{a.note}</Txt>}
            {!!a.decidedBy && <Txt v="small">{[a.decidedBy, a.evidence, dt(a.decidedAt)].filter(Boolean).join(' · ')}</Txt>}
            {i === 0 && work && live && early && !a.decision && (
              <Row style={{ flexWrap: 'wrap' }}>
                <Btn small icon="logo-whatsapp" title="Send proof" loading={act.busy} onPress={() => sendProof(a)} />
                <Btn small kind="secondary" title="Customer approved" onPress={() => setOpen({ k: 'approve', art: a, decision: 'approved', name: j.clientName, evidence: '' })} />
                <Btn small kind="ghost" title="Changes wanted" onPress={() => setOpen({ k: 'approve', art: a, decision: 'changes', name: j.clientName, evidence: '' })} />
              </Row>
            )}
          </Card>
        ))}
        {!arts.length && work && live && early && <Btn small kind="secondary" icon="checkmark" title="Customer approved" onPress={() => setOpen({ k: 'approve', art: null, decision: 'approved', name: j.clientName, evidence: '' })} />}
      </Section>

      <Section title="Steps" action={work && live && (making || early) ? <Btn small kind="ghost" icon="create-outline" title="Plan" onPress={() => setOpen({ k: 'plan', steps: j.steps.map(toDraft), ready: approved })} /> : undefined}>
        {making && work && (
          <Card style={{ paddingVertical: 6 }}>
            <Check label="Paper is ready" value={j.paperReady} onChange={(paper) => post('ready', { paper }, 'Saved')} />
            <Check label="Plates are ready" value={j.platesReady} onChange={(plates) => post('ready', { plates }, 'Saved')} />
          </Card>
        )}
        {j.steps.map((s, i) => (
          <Card key={s.id} style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt style={{ fontWeight: '700', flex: 1 }}>
                {i + 1}. {processName(s.process)}
              </Txt>
              <Badge status={STEP_BADGE[s.status][0]} label={STEP_BADGE[s.status][1]} />
            </Row>
            <Txt v="small">{[s.doneBy === 'vendor' ? s.supplierName || tr('Vendor') : s.machineName || tr('Our shop'), s.workerName, s.plannedDate && fd(s.plannedDate)].filter(Boolean).join(' · ')}</Txt>
            {s.status === 'done' && (
              <Txt v="small">
                {'Good'} {num(s.good)} · {'Waste'} {num(s.waste)}
              </Txt>
            )}
            {!!s.note && <Txt v="small">{s.note}</Txt>}
            {work && live && making && s.doneBy === 'shop' && s.status !== 'done' && (s === next || s.status !== 'pending') && (
              <Row style={{ flexWrap: 'wrap' }}>
                {s.status !== 'running' && <Btn small icon="play" title={s.status === 'paused' ? 'Continue' : 'Start'} loading={act.busy} onPress={() => step(s, { action: 'start' }, 'Started')} />}
                {s.status === 'running' && <Btn small icon="checkmark" title="Finish" onPress={() => setOpen({ k: 'finish', step: s, good: '', waste: '', reason: '', firstSheet: false })} />}
                {s.status === 'running' && <Btn small kind="ghost" icon="pause" title="Pause" onPress={() => setOpen({ k: 'pause', step: s, reason: PAUSE_REASONS[0] })} />}
              </Row>
            )}
          </Card>
        ))}
        {can('press.vendors') && live && making && (
          <Row style={{ flexWrap: 'wrap' }}>
            <Btn small kind="secondary" icon="people-outline" title="Give work to a vendor" onPress={() => setOpen({ k: 'vendor' })} />
            <Btn small kind="ghost" icon="git-compare-outline" title="Compare vendors" onPress={() => setOpen({ k: 'ask' })} />
          </Row>
        )}
      </Section>

      {!!j.vendorOrders?.length && (
        <Section title="Vendor orders">
          {j.vendorOrders.map((v) => (
            <Card key={v.id} label={v.number} onPress={() => router.push({ pathname: '/press/vendor-order', params: { id: v.id } })} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '700', flex: 1 }}>{`${v.number} · ${v.supplierName}`}</Txt>
                <Badge status={v.late ? 'overdue' : 'pending'} label={VENDOR_STATUS_LABELS[v.status]} />
              </Row>
              <Txt v="small">{`${v.work.split(', ').map(tr).join(', ')} · ${num(v.accepted)}/${num(v.qty)} · ${fd(v.returnDue)}`}</Txt>
            </Card>
          ))}
        </Section>
      )}

      {(making || !!j.materials?.length) && (
        <Section title="Paper and materials" action={(work || can('stock.manage')) && live && making ? <Btn small kind="ghost" icon="add" title="Issue" onPress={() => setOpen({ k: 'stock', back: false, itemId: '', qty: '' })} /> : undefined}>
          {j.materials?.length ? (
            <Card>
              {j.materials.map((m) => (
                <KV key={m.itemId} k={m.name} v={`${num(m.qty / 1000)} ${m.unit}${m.cost ? ` · ${fm(m.cost)}` : ''}`} />
              ))}
              {(work || can('stock.manage')) && <Btn small kind="ghost" title="Return unused" onPress={() => setOpen({ k: 'stock', back: true, itemId: j.materials![0].itemId, qty: '' })} />}
            </Card>
          ) : (
            <Txt v="sub">Nothing issued from stock.</Txt>
          )}
        </Section>
      )}

      {(j.status === 'qc' || !!j.inspections?.length || j.status === 'ready' || j.packed > 0) && (
        <Section title="Quality and packing">
          {j.inspections?.map((x) => (
            <Card key={x.id} style={{ gap: 4 }}>
              <KV k={`${x.by} · ${dt(x.at)}`} v={`${num(x.passed)} / ${num(x.checked)}`} />
              {x.rejected > 0 && (
                <Txt v="small">
                  {'Rejected'} {num(x.rejected)}
                  {x.defects ? ` · ${x.defects}` : ''}
                </Txt>
              )}
              <PressImage id={x.fileId} height={140} />
            </Card>
          ))}
          {j.passed > 0 && (
            <Card>
              <KV k="Passed" v={num(j.passed)} />
              <KV k="Packed" v={`${num(j.packed)}${j.packs ? ` · ${j.packs}` : ''}`} />
              <KV k="Delivered" v={num(j.delivered)} />
            </Card>
          )}
          {work && live && (
            <Row style={{ flexWrap: 'wrap' }}>
              {j.status === 'qc' && j.passed < j.qty && !j.shortChoice && <Btn small icon="shield-checkmark-outline" title="Quality check" onPress={() => setOpen({ k: 'qc', passed: String(j.redo || Math.max(0, (made || j.qty) - (j.inspections ?? []).reduce((a, x) => a + x.checked, 0))), rejected: '', checks: [...QC_CHECKS], defects: '', photo: '', from: '' })} />}
              {j.status === 'qc' && !!failed && j.passed < j.qty && !j.shortChoice && <Btn small kind="secondary" title="Quantity is short" onPress={() => setOpen({ k: 'short', choice: 'reprint', reason: '', bornBy: 'press' })} />}
              {j.passed > j.packed && (j.status !== 'qc' || j.passed >= j.qty || !!j.shortChoice) && ['qc', 'ready', 'part_delivered'].includes(j.status) && <Btn small icon="cube-outline" title="Pack" onPress={() => setOpen({ k: 'pack', qty: String(j.passed - j.packed), packs: '1', shelf: j.shelf })} />}
              {j.packed > j.delivered + j.onChallan && <Btn small icon="car-outline" title="Deliver" onPress={() => router.push({ pathname: '/press/order', params: { id: j.orderId } })} />}
            </Row>
          )}
        </Section>
      )}

      {j.cost && (
        <Section title="Cost and profit" action={<Btn small kind="ghost" icon="add" title="Add cost" onPress={() => setOpen({ k: 'cost', kind: 'transport', label: '', amount: '', pay: false })} />}>
          <Card>
            {([['Paper', j.cost.paper], ['Plates', j.cost.plates], ['Machine time', j.cost.machine], ['Vendors', j.cost.vendor], ['Transport', j.cost.transport], ['Reprint', j.cost.reprint], ['Other', j.cost.other]] as [string, number][]).filter((x) => x[1]).map(([k, v]) => (
              <KV key={k} k={k} v={fm(v)} />
            ))}
            <KV k="Cost so far" v={fm(j.cost.total)} bold />
            {!!j.cost.estimated && <KV k="Expected cost" v={fm(j.cost.estimated)} />}
            <KV k="Price" v={fm(j.cost.revenue)} />
            {j.cost.total > 0 && <KV k="Profit so far" v={`${fm(j.cost.gross)} (${j.cost.grossMargin}%)`} />}
            {j.cost.total > 0 && !!j.cost.overhead && <KV k="Profit after overhead" v={`${fm(j.cost.profit)} (${j.cost.margin}%)`} />}
          </Card>
        </Section>
      )}

      <Row style={{ flexWrap: 'wrap' }}>
        {can('invoices.create') && live && <Btn small kind="ghost" icon="create-outline" title="Change quantity or price" onPress={() => setOpen({ k: 'change', qty: String(j.qty), basis: j.basis, rate: j.priceOpen ? '' : j.basis === 'lump' ? moneyToInput(j.rate) : rateText(j.rate), reason: '' })} />}
        {can('invoices.create') && <Btn small kind="ghost" icon="copy-outline" title="Repeat this job" onPress={() => setOpen({ k: 'repeat', dueAt: addDays(todayStr(), 3), qty: String(j.qty), amount: j.amount ? moneyToInput(j.amount) : '' })} />}
        {can('invoices.create') && j.delivered > 0 && <Btn small kind="ghost" icon="alert-circle-outline" title="Complaint" onPress={() => setOpen({ k: 'complaint', text: '', outcome: 'reprint', qty: '', bornBy: 'press' })} />}
        {work && live && <Btn small kind="ghost" icon="pause-circle-outline" title="Put on hold" onPress={() => setOpen({ k: 'hold', reason: '' })} />}
        <Btn small kind="ghost" icon="time-outline" title={history ? 'Hide history' : 'History'} onPress={() => setHistory(!history)} />
      </Row>
      {history && (
        <Card>
          {(j.events ?? []).map((e) => (
            <View key={e.id} style={{ paddingVertical: 3 }}>
              <Txt style={{ fontSize: 14 }}>{e.note || (e.to ? `${e.from ? `${label(e.from)} → ` : ''}${label(e.to)}` : e.kind)}</Txt>
              <Txt v="small">{`${e.by} · ${dt(e.at)}`}</Txt>
            </View>
          ))}
        </Card>
      )}

      {open?.k === 'vendor' && <VendorOrderSheet job={j} supplierId={open.supplierId} price={open.price} askId={open.askId} onClose={close} onDone={d.reload} />}
      {open?.k === 'ask' && <AskSheet job={j} shop={shop()?.tradingName || shop()?.legalName || ''} onClose={close} onGive={(a) => setOpen({ k: 'vendor', supplierId: a.supplierId, price: a.price, askId: a.id })} />}

      <Sheet visible={open?.k === 'art'} title="Add artwork" onClose={close}>
        {open?.k === 'art' && (
          <>
            <Field label="Name" value={open.name} onChangeText={(name) => setOpen({ ...open, name })} />
            <PhotoField value={open.image} onChange={(image) => setOpen({ ...open, image })} label="Add a preview picture" />
            <Field label="Link to the print file" value={open.link} onChangeText={(link) => setOpen({ ...open, link })} autoCapitalize="none" placeholder="https://" hint="Keep big print files in Drive or WeTransfer and paste the link." />
            <Field label="Note" value={open.note} onChangeText={(note) => setOpen({ ...open, note })} multiline />
            <Btn title="Save" loading={act.busy} onPress={() => post('art', { name: open.name, image: open.image, link: open.link, note: open.note }, 'Artwork saved')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'approve'} title={open?.k === 'approve' && open.decision === 'changes' ? 'Changes wanted' : 'Customer approved'} onClose={close}>
        {open?.k === 'approve' && (
          <>
            <Field label="Who answered" value={open.name} onChangeText={(name) => setOpen({ ...open, name })} />
            <Field label={open.decision === 'changes' ? 'What to change' : 'How they approved'} value={open.evidence} onChangeText={(evidence) => setOpen({ ...open, evidence })} placeholder="Phone, counter, WhatsApp" multiline />
            <Btn title="Save" loading={act.busy} onPress={() => (open.art ? act.run(`/press/art/${open.art.id}/decide`, { decision: open.decision, name: open.name, evidence: open.evidence }, { then: close }) : post('approve', { name: open.name, evidence: open.evidence }, 'Approved'))} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'plan'} title="Plan the steps" onClose={close}>
        {open?.k === 'plan' && (
          <>
            {open.steps.map((s, i) => {
              const set = (x: Partial<StepDraft>) => setOpen({ ...open, steps: open.steps.map((y, k) => (k === i ? { ...y, ...x } : y)) });
              const started = j.steps.find((y) => y.id === s.id && y.status !== 'pending');
              const swap = () => { const l = [...open.steps]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; setOpen({ ...open, steps: l }); };
              return (
                <Card key={s.id ?? `n${i}`} style={{ gap: 8 }}>
                  <Row>
                    <Txt style={{ flex: 1, fontWeight: '700' }}>
                      {i + 1}. {processName(s.process)}
                    </Txt>
                    {!started && i > 0 && <IconBtn icon="arrow-up" label="Move up" onPress={swap} />}
                    {!started && <IconBtn icon="trash-outline" label="Remove step" onPress={() => setOpen({ ...open, steps: open.steps.filter((_x, k) => k !== i) })} />}
                  </Row>
                  {!started && (
                    <>
                      <Chips value={s.doneBy} onChange={(doneBy) => set({ doneBy, machineId: null, supplierId: null })} options={[{ value: 'shop', label: 'Our shop' }, { value: 'vendor', label: 'Vendor' }]} />
                      {s.doneBy === 'shop' && machines.length > 0 && <Select label="Machine" value={machines.find((m) => m.id === s.machineId)?.name ?? ''} placeholder="Any" items={machines} getKey={(m) => m.id} getLabel={(m) => m.name} onSelect={(m) => set({ machineId: m.id })} />}
                      {s.doneBy === 'shop' && !!employees.data?.length && <Select label="Worker" value={employees.data.find((e) => e.id === s.workerId)?.name ?? ''} placeholder="Any" items={employees.data.filter((e) => e.status === 'active')} getKey={(e) => e.id} getLabel={(e) => e.name} onSelect={(e) => set({ workerId: e.id })} />}
                      <Chips value={s.unit} onChange={(unit) => set({ unit })} options={[{ value: 'pc', label: 'Count in pieces' }, { value: 'sheet', label: 'Count in sheets' }]} />
                      <DateField label="Date" value={s.plannedDate} onChange={(plannedDate) => set({ plannedDate })} quick={[{ label: 'Today', value: todayStr() }, { label: 'Tomorrow', value: addDays(todayStr(), 1) }]} />
                    </>
                  )}
                </Card>
              );
            })}
            <Select label="Add a step" value="" placeholder="Choose the work" items={PRESS_PROCESSES} getKey={(p) => p.key} getLabel={(p) => p.name} onSelect={(p) => setOpen({ ...open, steps: [...open.steps, { process: p.key, doneBy: 'shop', machineId: null, supplierId: null, workerId: null, plannedDate: '', shift: '', unit: 'pc', note: '' }] })} />
            {approved && <Check label="Ready for production" value={open.ready} onChange={(ready) => setOpen({ ...open, ready })} />}
            <Btn title="Save plan" loading={act.busy} onPress={() => act.run(`/press/jobs/${id}/plan`, { steps: open.steps, ready: open.ready }, { method: 'PUT', ok: 'Plan saved', then: close })} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'finish'} title={open?.k === 'finish' ? processName(open.step.process) : ''} onClose={close}>
        {open?.k === 'finish' && (
          <>
            {open.step.qtyIn > 0 && <Txt v="sub">{`${num(open.step.qtyIn)} `}{'came in'}</Txt>}
            <Row gap={10}>
              <Field style={{ flex: 1 }} label={open.step.unit === 'sheet' ? 'Good sheets' : 'Good'} keyboardType="number-pad" value={open.good} onChangeText={(good) => setOpen({ ...open, good })} autoFocus />
              <Field style={{ flex: 1 }} label={open.step.unit === 'sheet' ? 'Waste sheets' : 'Waste'} keyboardType="number-pad" value={open.waste} onChangeText={(waste) => setOpen({ ...open, waste })} placeholder="0" />
            </Row>
            <Field label="Note" value={open.reason} onChangeText={(reason) => setOpen({ ...open, reason })} />
            {open.step.kind === 'print' && <Check label="First sheet was checked and approved" value={open.firstSheet} onChange={(firstSheet) => setOpen({ ...open, firstSheet })} />}
            <Btn title="Finish this step" disabled={goodQty === null} loading={act.busy} onPress={() => step(open.step, { action: 'finish', good: goodQty, waste: parseCount(open.waste) ?? 0, reason: open.reason, firstSheet: open.firstSheet }, 'Step finished')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'pause'} title="Pause" onClose={close}>
        {open?.k === 'pause' && (
          <>
            <Chips value={open.reason} onChange={(reason) => setOpen({ ...open, reason })} options={PAUSE_REASONS.map((r) => ({ value: r as string, label: r }))} />
            <Btn title="Pause this step" loading={act.busy} onPress={() => step(open.step, { action: 'pause', reason: open.reason }, 'Paused')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'stock'} title={open?.k === 'stock' && open.back ? 'Return unused' : 'Issue from stock'} onClose={close}>
        {open?.k === 'stock' && (
          <>
            <Select label="Paper or material" value={stock.data?.find((m) => m.id === open.itemId)?.name ?? j.materials?.find((m) => m.itemId === open.itemId)?.name ?? ''} placeholder="Choose from stock" items={open.back ? (stock.data ?? []).filter((m) => j.materials?.some((x) => x.itemId === m.id)) : (stock.data ?? [])} getKey={(m) => m.id} getLabel={(m) => m.name} getSub={(m) => `${num(m.onHand / 1000)} ${m.unit}`} onSelect={(m) => setOpen({ ...open, itemId: m.id })} />
            <Field label="Quantity" keyboardType="decimal-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />
            <Btn title="Save" loading={act.busy} onPress={() => post(open.back ? 'return' : 'issue', { itemId: open.itemId, qty: Math.round((parseDec(open.qty) ?? 0) * 1000) }, open.back ? 'Returned to stock' : 'Issued')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'cost'} title="Add cost" onClose={close}>
        {open?.k === 'cost' && (
          <>
            <Chips value={open.kind} onChange={(kind) => setOpen({ ...open, kind })} options={[{ value: 'design', label: 'Design' }, { value: 'transport', label: 'Transport' }, { value: 'labour', label: 'Labour' }, { value: 'other', label: 'Other' }]} />
            <Field label="Note" value={open.label} onChangeText={(label) => setOpen({ ...open, label })} />
            <Field label="Amount" money keyboardType="decimal-pad" value={open.amount} onChangeText={(amount) => setOpen({ ...open, amount })} />
            <Check label="Paid now from cash (also adds an expense)" value={open.pay} onChange={(pay) => setOpen({ ...open, pay })} />
            <Btn title="Save" loading={act.busy} onPress={() => post('costs', { kind: open.kind, label: open.label, amount: parseMoney(open.amount) ?? 0, pay: open.pay }, 'Cost added')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'qc'} title="Quality check" onClose={close}>
        {open?.k === 'qc' && (
          <>
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Passed" keyboardType="number-pad" value={open.passed} onChangeText={(passed) => setOpen({ ...open, passed })} />
              <Field style={{ flex: 1 }} label="Rejected" keyboardType="number-pad" value={open.rejected} onChangeText={(rejected) => setOpen({ ...open, rejected })} placeholder="0" />
            </Row>
            <Txt v="label">Checked and fine</Txt>
            <Many options={QC_CHECKS.map((c) => ({ value: c, label: c }))} value={open.checks} onChange={(checks) => setOpen({ ...open, checks })} />
            <Field label="Faults found" value={open.defects} onChangeText={(defects) => setOpen({ ...open, defects })} multiline />
            <PhotoField value={open.photo} onChange={(photo) => setOpen({ ...open, photo })} />
            {!!parseCount(open.rejected) && <Select label="Send rejected pieces back to" value={processName(j.steps.find((s) => s.id === open.from)?.process ?? '')} placeholder="Do not send back" items={j.steps} getKey={(s) => s.id} getLabel={(s) => processName(s.process)} onSelect={(s) => setOpen({ ...open, from: s.id })} />}
            <Btn
              title="Save check"
              loading={act.busy}
              onPress={() => {
                const [p, r] = [parseCount(open.passed) ?? 0, parseCount(open.rejected) ?? 0];
                post('qc', { checked: p + r, passed: p, rejected: r, checklist: Object.fromEntries(QC_CHECKS.map((c) => [c, open.checks.includes(c)])), defects: open.defects, photo: open.photo, reworkFrom: open.from || null }, 'Check saved');
              }}
            />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'short'} title="Quantity is short" onClose={close}>
        {open?.k === 'short' && (
          <>
            <Chips value={open.choice} onChange={(choice) => setOpen({ ...open, choice })} options={[{ value: 'reprint', label: 'Print the rest' }, { value: 'short', label: 'Deliver short' }, { value: 'invoice', label: 'Deliver short, bill what is made' }]} />
            {open.choice === 'reprint' && <Txt v="label">Who bears the cost</Txt>}
            {open.choice === 'reprint' && <Chips value={open.bornBy} onChange={(bornBy) => setOpen({ ...open, bornBy })} options={BORN as { value: typeof open.bornBy; label: string }[]} />}
            <Field label="Reason" value={open.reason} onChangeText={(reason) => setOpen({ ...open, reason })} multiline />
            <Btn title="Save" loading={act.busy} onPress={() => post('short', { choice: open.choice, reason: open.reason, bornBy: open.bornBy }, 'Saved')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'pack'} title="Pack" onClose={close}>
        {open?.k === 'pack' && (
          <>
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Quantity" keyboardType="number-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />
              <Field style={{ flex: 1 }} label="Packs or boxes" keyboardType="number-pad" value={open.packs} onChangeText={(packs) => setOpen({ ...open, packs })} />
            </Row>
            <Field label="Shelf" value={open.shelf} onChangeText={(shelf) => setOpen({ ...open, shelf })} />
            <Btn title="Save" loading={act.busy} onPress={() => post('pack', { qty: parseCount(open.qty) ?? 0, packs: parseCount(open.packs) || 1, shelf: open.shelf }, 'Packed')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'hold'} title="Put on hold" onClose={close}>
        {open?.k === 'hold' && (
          <>
            <Field label="Reason" value={open.reason} onChangeText={(reason) => setOpen({ ...open, reason })} />
            <Btn title="Put on hold" loading={act.busy} onPress={() => post('hold', { hold: true, reason: open.reason }, 'On hold')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'repeat'} title="Repeat this job" onClose={close}>
        {open?.k === 'repeat' && (
          <>
            <Notice>The specification and approved artwork are copied. Check the price: paper may cost more now.</Notice>
            <Field label="Quantity" keyboardType="number-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />
            <Field label="Price" money keyboardType="decimal-pad" value={open.amount} onChangeText={(amount) => setOpen({ ...open, amount })} />
            <DateField label="Due date" value={open.dueAt} onChange={(dueAt) => setOpen({ ...open, dueAt })} />
            <Btn title="Make new order" loading={act.busy} onPress={() => act.run(`/press/jobs/${id}/repeat`, { dueAt: open.dueAt, qty: parseCount(open.qty) ?? undefined, amount: parseMoney(open.amount) ?? undefined }, { ok: 'Order saved', then: (o) => (close(), router.push({ pathname: '/press/order', params: { id: o.id } })) })} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'change'} title="Change quantity or price" onClose={close}>
        {open?.k === 'change' && (
          <>
            <Field label="Quantity" keyboardType="number-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />
            <Chips value={open.basis} onChange={(basis) => setOpen({ ...open, basis, rate: '' })} options={[...PRICE_BASES].reverse().map((b) => ({ value: b, label: PRICE_BASIS_LABELS[b] }))} />
            <Field label={open.basis === 'lump' ? 'Price for this quantity' : 'Rate'} money keyboardType="decimal-pad" value={open.rate} onChangeText={(rate) => setOpen({ ...open, rate })} />
            <Field label="Reason" value={open.reason} onChangeText={(reason) => setOpen({ ...open, reason })} multiline />
            <Btn
              title="Save"
              loading={act.busy}
              onPress={() => {
                const [qty, rate] = [parseCount(open.qty), open.basis === 'lump' ? parseMoney(open.rate) : parseRate(open.rate)];
                if (!qty || rate === null) return toast('Enter the quantity and the price', 'error');
                act.run(`/press/jobs/${id}`, { qty, basis: open.basis, rate, reason: open.reason, ver: j.ver }, { method: 'PUT', then: close });
              }}
            />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'complaint'} title="Complaint" onClose={close}>
        {open?.k === 'complaint' && (
          <>
            <Field label="What is wrong" value={open.text} onChangeText={(text) => setOpen({ ...open, text })} multiline />
            <Chips value={open.outcome} onChange={(outcome) => setOpen({ ...open, outcome })} options={[{ value: 'reprint', label: 'Reprint' }, { value: 'credit', label: 'Credit' }, { value: 'discount', label: 'Discount' }, { value: 'rejected', label: 'Not accepted' }]} />
            {open.outcome === 'reprint' && <Field label="Quantity to reprint" keyboardType="number-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />}
            {open.outcome === 'reprint' && <Chips value={open.bornBy} onChange={(bornBy) => setOpen({ ...open, bornBy })} options={BORN} />}
            {(open.outcome === 'credit' || open.outcome === 'discount') && <Notice>Write the amount on a credit note from the customer’s bill.</Notice>}
            <Btn title="Save" loading={act.busy} onPress={() => post('complaint', { text: open.text, outcome: open.outcome, qty: parseCount(open.qty) ?? 0, bornBy: open.bornBy }, 'Complaint saved')} />
          </>
        )}
      </Sheet>
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      {act.sheet}
    </Screen>
  );
}
