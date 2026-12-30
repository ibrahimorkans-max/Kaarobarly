import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { ChallanCard, ChallanSheet } from '@/components/press-delivery';
import { Check, JobRow, MessageSheet, useAct, useShop } from '@/components/press';
import { Badge, Btn, Card, Chips, DateField, Field, KV, Loader, Notice, Progress, Row, Screen, Section, Sheet, Txt, fd, fm, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { printDoc, sharePdf } from '@/lib/pdf';
import { orderSlip, orderVars, pressMessage } from '@/lib/press';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, PENDING_LABELS, moneyToInput, parseMoney, type PaymentMethod, type PressMessage, type PressOrder, type PressSettings } from '@/lib/shared';

const requestId = () => `press-pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

/** One order: its jobs, money, deliveries and documents. */
export default function PressOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { can } = useAuth();
  const d = useApi<PressOrder>(`/press/orders/${id}`);
  const settings = useApi<PressSettings>('/press/settings');
  const shop = useShop();
  const act = useAct(d.reload);
  const [msg, setMsg] = useState<{ phone: string; text: string } | null>(null);
  const [pay, setPay] = useState<null | { amount: string; method: PaymentMethod; reference: string; number: string; bank: string; date: string }>(null);
  const [edit, setEdit] = useState<null | { dueAt: string; urgent: boolean; discount: string; poNo: string; notes: string; reason: string }>(null);
  const [cancel, setCancel] = useState<null | { reason: string; charge: string }>(null);
  const [send, setSend] = useState(false);
  const request = useRef(requestId());
  const o = d.data;
  const lang = settings.data?.docLang ?? 'en';
  const say = (kind: PressMessage) => o && setMsg({ phone: o.clientPhone, text: pressMessage(kind, lang, orderVars(o), shop(o.businessId)) });
  const print = async (share: boolean) => {
    if (!o) return;
    try {
      const html = orderSlip(o, shop(o.businessId), lang);
      await (share ? sharePdf(html, 'A5', o.number) : printDoc(html, 'A5'));
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  function savePay() {
    if (!pay || !o) return;
    const amount = parseMoney(pay.amount);
    if (!amount) return toast('Enter the amount', 'error');
    act.run(`/press/orders/${o.id}/pay`, { amount, method: pay.method, reference: pay.reference, clientRequestId: request.current, ...(pay.method === 'cheque' ? { cheque: { number: pay.number, bank: pay.bank, date: pay.date } } : {}) }, {
      ok: 'Payment recorded', then: () => (setPay(null), (request.current = requestId())),
    });
  }
  const live = o?.jobs.filter((j) => j.status !== 'cancelled') ?? [];
  const canSend = live.some((j) => j.packed > j.delivered + j.onChallan);
  const newlyDelivered = live.some((j) => j.delivered > 0 && j.delivered < j.target);

  return (
    <Screen onRefresh={d.reload}>
      <Stack.Screen options={{ title: o?.number ?? 'Print order' }} />
      <Loader loading={d.loading && !o} error={o ? '' : d.error} onRetry={d.reload}>
        {o && (
          <>
            <Card>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt v="h" style={{ flex: 1 }}>
                  {o.clientName}
                </Txt>
                {o.status !== 'open' && <Badge status={o.status === 'pending' ? 'pending' : 'cancelled'} label={o.status === 'pending' ? 'Waiting for approval' : 'Cancelled'} />}
              </Row>
              <KV k="Due" v={`${o.priority === 'urgent' ? '⚡ ' : ''}${fd(o.dueAt)}`} />
              {!!o.poNo && <KV k="PO number" v={o.poNo} />}
              {!!o.notes && <Txt v="sub">{o.notes}</Txt>}
              {o.status === 'pending' && <Notice kind="warn">{o.pendingWhy.map((w) => PENDING_LABELS[w] ?? w).join(', ')}</Notice>}
              {o.status === 'pending' && can('approvals.decide') && <Btn small title="Open approvals" onPress={() => router.push('/press/approvals')} />}
            </Card>
            {can('invoices.view') && (
              <Card>
                {o.priceOpen ? (
                  <Notice kind="warn">Price to be agreed. Open the job to set it before billing.</Notice>
                ) : (
                  <>
                    {!!o.discount && <KV k="Discount" v={`−${fm(o.discount, o)}`} />}
                    {o.charges.map((c, i) => (
                      <KV key={i} k={c.label} v={fm(c.amount, o)} />
                    ))}
                    {!!o.tax && <KV k="Tax" v={fm(o.tax, o)} />}
                    <KV k="Total" v={fm(o.total, o)} />
                    <KV k="Paid" v={fm(o.paid, o)} />
                    <KV k="Balance" v={fm(o.balance, o)} bold />
                    <Progress value={o.paid} total={o.total} />
                  </>
                )}
                <Row style={{ flexWrap: 'wrap' }}>
                  {o.status === 'open' && can('payments.record') && (o.balance > 0 || o.priceOpen) && <Btn small icon="cash-outline" title="Receive payment" onPress={() => setPay({ amount: o.balance ? moneyToInput(o.balance) : '', method: 'cash', reference: '', number: '', bank: '', date: todayStr() })} />}
                  {o.status === 'open' && can('invoices.finalize') && !o.priceOpen && o.invoiced < o.total && <Btn small kind="secondary" icon="document-text-outline" title="Make the bill" loading={act.busy} onPress={() => act.run('/press/bills', { orderIds: [o.id] }, { ok: 'Bill made' })} />}
                  {o.status === 'open' && can('invoices.finalize') && !o.priceOpen && newlyDelivered && <Btn small kind="secondary" title="Bill only what was delivered" onPress={() => act.run('/press/bills', { orderIds: [o.id], mode: 'delivered' }, { ok: 'Bill made' })} />}
                </Row>
              </Card>
            )}
            <Row style={{ flexWrap: 'wrap' }}>
              {can('invoices.view') && <Btn small kind="secondary" icon="print-outline" title="Order slip" onPress={() => print(false)} />}
              {can('invoices.view') && <Btn small kind="secondary" icon="share-outline" title="Share PDF" onPress={() => print(true)} />}
              {can('invoices.view') && !o.priceOpen && <Btn small kind="secondary" icon="logo-whatsapp" title="Confirmation" onPress={() => say('confirmed')} />}
              {live.some((j) => j.status === 'ready') && <Btn small kind="secondary" icon="logo-whatsapp" title="Order is ready" onPress={() => say('ready')} />}
              {o.balance > 0 && can('invoices.view') && <Btn small kind="secondary" icon="logo-whatsapp" title="Ask for payment" onPress={() => say('payment')} />}
            </Row>
            <Section title="Jobs">{o.jobs.map((j) => <JobRow key={j.id} j={j} />)}</Section>
            <Section title="Deliveries" action={canSend && can('press.operate') ? <Btn small icon="cube-outline" title="New delivery" onPress={() => setSend(true)} /> : undefined}>
              {o.challans.length ? o.challans.map((c) => <ChallanCard key={c.id} c={c} onDone={d.reload} />) : <Txt v="sub">Nothing sent yet. Pack a finished job first.</Txt>}
            </Section>
            {o.invoices.length > 0 && (
              <Section title="Bills">
                {o.invoices.map((i) => (
                  <Card key={i.id} label={i.number} onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: i.id } })}>
                    <KV k={i.number} v={fm(i.total, o)} />
                  </Card>
                ))}
              </Section>
            )}
            {o.payments.length > 0 && (
              <Section title="Payments">
                {o.payments.map((x) => (
                  <Card key={x.id} label={x.number} onPress={() => router.push({ pathname: '/payment/[id]', params: { id: x.id } })}>
                    <KV k={`${fd(x.date)} · ${PAYMENT_METHOD_LABELS[x.method as PaymentMethod] ?? x.method}`} v={fm(x.amount, o)} />
                    {x.status === 'rejected' && <Badge status="rejected" />}
                  </Card>
                ))}
              </Section>
            )}
            {o.status !== 'cancelled' && can('invoices.create') && (
              <Row style={{ flexWrap: 'wrap' }}>
                <Btn small kind="ghost" icon="create-outline" title="Change order" onPress={() => setEdit({ dueAt: o.dueAt, urgent: o.priority === 'urgent', discount: o.discount ? moneyToInput(o.discount) : '', poNo: o.poNo, notes: o.notes, reason: '' })} />
                {!o.invoices.length && <Btn small kind="danger" icon="close-circle-outline" title="Cancel order" onPress={() => setCancel({ reason: '', charge: '' })} />}
              </Row>
            )}
            {send && <ChallanSheet order={o} onClose={() => setSend(false)} onDone={d.reload} />}
          </>
        )}
      </Loader>
      <Sheet visible={!!pay} title="Receive payment" onClose={() => setPay(null)}>
        {pay && (
          <>
            <Field label="Amount" money keyboardType="decimal-pad" value={pay.amount} onChangeText={(amount) => setPay({ ...pay, amount })} />
            <Chips value={pay.method} onChange={(method) => setPay({ ...pay, method })} options={PAYMENT_METHODS.map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
            {pay.method === 'cheque' ? (
              <>
                <Field label="Cheque number" value={pay.number} onChangeText={(number) => setPay({ ...pay, number })} />
                <Field label="Bank" value={pay.bank} onChangeText={(bank) => setPay({ ...pay, bank })} />
                <DateField label="Cheque date" value={pay.date} onChange={(date) => setPay({ ...pay, date })} />
                {pay.date > todayStr() && <Notice>A post-dated cheque counts when it clears. Find it under Cheques.</Notice>}
              </>
            ) : (
              <Field label="Reference" value={pay.reference} onChangeText={(reference) => setPay({ ...pay, reference })} />
            )}
            <Btn title="Save payment" loading={act.busy} onPress={savePay} />
          </>
        )}
      </Sheet>
      <Sheet visible={!!edit} title="Change order" onClose={() => setEdit(null)}>
        {edit && o && (
          <>
            <DateField label="Due date" value={edit.dueAt} onChange={(dueAt) => setEdit({ ...edit, dueAt })} />
            <Check label="Urgent" value={edit.urgent} onChange={(urgent) => setEdit({ ...edit, urgent })} />
            {!o.invoices.length && <Field label="Discount" money keyboardType="decimal-pad" value={edit.discount} onChangeText={(discount) => setEdit({ ...edit, discount })} />}
            <Field label="Customer’s PO number" value={edit.poNo} onChangeText={(poNo) => setEdit({ ...edit, poNo })} />
            <Field label="Notes" value={edit.notes} onChangeText={(notes) => setEdit({ ...edit, notes })} multiline />
            <Field label="Reason" value={edit.reason} onChangeText={(reason) => setEdit({ ...edit, reason })} />
            <Btn
              title="Save"
              loading={act.busy}
              onPress={() => {
                const discount = edit.discount.trim() ? parseMoney(edit.discount) : 0;
                if (discount === null) return toast('The discount is not a valid amount', 'error');
                act.run(`/press/orders/${o.id}`, { dueAt: edit.dueAt, priority: edit.urgent ? 'urgent' : 'normal', poNo: edit.poNo, notes: edit.notes, reason: edit.reason, ver: o.ver, ...(discount !== o.discount ? { discount } : {}) }, { method: 'PUT', then: () => setEdit(null) });
              }}
            />
          </>
        )}
      </Sheet>
      <Sheet visible={!!cancel} title="Cancel order" onClose={() => setCancel(null)}>
        {cancel && o && (
          <>
            <Field label="Reason" value={cancel.reason} onChangeText={(reason) => setCancel({ ...cancel, reason })} multiline />
            <Field label="Charge for work already done" money keyboardType="decimal-pad" value={cancel.charge} onChangeText={(charge) => setCancel({ ...cancel, charge })} placeholder="0" hint="The rest of the advance stays as the customer’s credit." />
            <Btn kind="danger" title="Cancel this order" loading={act.busy} onPress={() => act.run(`/press/orders/${o.id}/cancel`, { reason: cancel.reason, charge: parseMoney(cancel.charge) ?? 0 }, { ok: 'Order cancelled', then: () => setCancel(null) })} />
          </>
        )}
      </Sheet>
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      {act.sheet}
    </Screen>
  );
}
