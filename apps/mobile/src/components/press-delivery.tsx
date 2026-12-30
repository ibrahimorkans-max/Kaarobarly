import { useState } from 'react';
import { View } from 'react-native';
import { Check, PhotoField, PressImage, useAct, useShop } from '@/components/press';
import { Badge, Btn, Card, Chips, Field, Row, Sheet, Txt, fd } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { printDoc } from '@/lib/pdf';
import { challanHtml, num, parseCount } from '@/lib/press';
import { CHALLAN_STATUS_LABELS, DELIVERY_METHODS, DELIVERY_METHOD_LABELS, parseMoney, type DeliveryMethod, type PressChallan, type PressOrder } from '@/lib/shared';

const BADGE = { prepared: 'pending', dispatched: 'partially_paid', delivered: 'paid', failed: 'overdue', returned: 'cancelled' } as const;

/** Send packed goods: never more than what is packed and not already on a challan. */
export function ChallanSheet({ order, onClose, onDone }: { order: PressOrder; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const jobs = order.jobs.filter((j) => j.status !== 'cancelled' && j.packed > j.delivered + j.onChallan);
  const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(jobs.map((j) => [j.id, String(j.packed - j.delivered - j.onChallan)])));
  const [f, setF] = useState({ method: 'pickup' as DeliveryMethod, address: '', vehicle: '', tracking: '', freight: '', note: '' });
  const act = useAct(onDone);
  const away = f.method !== 'pickup';
  function save() {
    const lines = jobs.map((j) => ({ jobId: j.id, qty: parseCount(qty[j.id] ?? '') ?? 0, packs: 0 })).filter((l) => l.qty > 0);
    if (!lines.length) return toast('Enter the quantity', 'error');
    act.run('/press/challans', { orderId: order.id, lines, ...f, freight: parseMoney(f.freight) ?? 0 }, { ok: 'Challan made', then: onClose });
  }
  return (
    <Sheet visible title="New delivery" onClose={onClose}>
      {jobs.map((j) => (
        <Field key={j.id} label={`${j.number} · ${j.title}`} keyboardType="number-pad" value={qty[j.id] ?? ''} onChangeText={(v) => setQty({ ...qty, [j.id]: v })} />
      ))}
      <Chips value={f.method} onChange={(method) => setF({ ...f, method })} options={DELIVERY_METHODS.map((m) => ({ value: m, label: DELIVERY_METHOD_LABELS[m] }))} />
      {away && <Field label="Address" value={f.address} onChangeText={(address) => setF({ ...f, address })} placeholder="The customer’s own address" multiline />}
      {away && (
        <Row gap={10}>
          <Field style={{ flex: 1 }} label="Vehicle or rider" value={f.vehicle} onChangeText={(vehicle) => setF({ ...f, vehicle })} />
          <Field style={{ flex: 1 }} label="Tracking number" value={f.tracking} onChangeText={(tracking) => setF({ ...f, tracking })} />
        </Row>
      )}
      {away && can('press.costs') && <Field label="Transport cost to us" money keyboardType="decimal-pad" value={f.freight} onChangeText={(freight) => setF({ ...f, freight })} placeholder="0" />}
      <Field label="Note" value={f.note} onChangeText={(note) => setF({ ...f, note })} />
      <Btn title="Make challan" loading={act.busy} onPress={save} />
      {act.sheet}
    </Sheet>
  );
}

export function ChallanCard({ c, onDone }: { c: PressChallan; onDone: () => void }) {
  const toast = useToast();
  const shop = useShop();
  const { can } = useAuth();
  const act = useAct(onDone);
  const order = useApi<PressOrder>(c.kind === 'delivery' && c.orderId && c.status === 'prepared' ? `/press/orders/${c.orderId}` : null);
  const [hand, setHand] = useState<null | { receiver: string; receiverPhone: string; cash: string; proof: string }>(null);
  const [bad, setBad] = useState<null | { status: 'failed' | 'returned'; reason: string }>(null);
  const [cod, setCod] = useState(false);
  const open = c.status === 'prepared' || c.status === 'dispatched' || c.status === 'failed';
  const mark = (body: object, ok: string, then?: () => void) => act.run(`/press/challans/${c.id}/status`, body, { ok, then });
  return (
    <Card style={{ gap: 6 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt style={{ fontWeight: '800', flex: 1 }}>{`${c.number} · ${c.party}`}</Txt>
        <Badge status={BADGE[c.status]} label={CHALLAN_STATUS_LABELS[c.status]} />
      </Row>
      {c.lines.map((l, i) => (
        <Txt key={i} v="small">
          {`${l.title} · ${num(l.qty)}`}
          {l.back ? ` · ${num(l.back)} ` : ''}
          {l.back ? 'came back' : ''}
        </Txt>
      ))}
      <Txt v="small">
        {DELIVERY_METHOD_LABELS[c.method]}
        {c.vehicle ? ` · ${c.vehicle}` : ''}
        {c.receiver ? ` · ${c.receiver}` : ''} · {fd((c.receivedAt || c.createdAt).slice(0, 10))}
      </Txt>
      {!!c.note && <Txt v="small">{c.note}</Txt>}
      {c.proofId && <PressImage id={c.proofId} height={140} />}
      <Row style={{ flexWrap: 'wrap' }}>
        <Btn small kind="secondary" icon="print-outline" title="Print" onPress={() => void printDoc(challanHtml(c, shop(order.data?.businessId)), 'A5').catch((e) => toast(e.message, 'error'))} />
        {can('press.operate') && c.kind === 'delivery' && open && (
          <>
            {c.status !== 'dispatched' && c.method !== 'pickup' && <Btn small title="Sent out" loading={act.busy} onPress={() => mark({ status: 'dispatched', cod }, 'Sent out')} />}
            {c.status !== 'failed' && <Btn small icon="checkmark" title="Delivered" onPress={() => setHand({ receiver: '', receiverPhone: '', cash: '', proof: '' })} />}
            {c.status === 'dispatched' && <Btn small kind="ghost" title="Not delivered" onPress={() => setBad({ status: 'failed', reason: '' })} />}
            <Btn small kind="ghost" title="Back to shop" onPress={() => setBad({ status: 'returned', reason: '' })} />
          </>
        )}
        {can('press.operate') && c.kind === 'outward' && c.status === 'dispatched' && <Btn small title="Everything came back" loading={act.busy} onPress={() => mark({ status: 'returned' }, 'Saved')} />}
      </Row>
      {can('press.operate') && c.status === 'prepared' && c.method === 'rider' && <Check label="Rider collects the cash on delivery" value={cod} onChange={setCod} />}
      <Sheet visible={!!hand} title="Delivered" onClose={() => setHand(null)}>
        {hand && (
          <View style={{ gap: 12 }}>
            <Field label="Received by" value={hand.receiver} onChangeText={(receiver) => setHand({ ...hand, receiver })} />
            <Field label="Phone" value={hand.receiverPhone} onChangeText={(receiverPhone) => setHand({ ...hand, receiverPhone })} keyboardType="phone-pad" />
            <Field label="Cash collected" money keyboardType="decimal-pad" value={hand.cash} onChangeText={(cash) => setHand({ ...hand, cash })} placeholder="0" hint="Recorded as a payment on this order." />
            <PhotoField value={hand.proof} onChange={(proof) => setHand({ ...hand, proof })} label="Photo of the signed challan" />
            <Btn title="Save" loading={act.busy} onPress={() => (hand.cash.trim() && parseMoney(hand.cash) === null ? toast('The cash is not a valid amount', 'error') : mark({ status: 'delivered', cod, ...hand, cash: parseMoney(hand.cash) ?? 0 }, 'Delivered', () => setHand(null)))} />
          </View>
        )}
      </Sheet>
      <Sheet visible={!!bad} title={bad?.status === 'failed' ? 'Not delivered' : 'Back to shop'} onClose={() => setBad(null)}>
        {bad && (
          <>
            <Field label="Reason" value={bad.reason} onChangeText={(reason) => setBad({ ...bad, reason })} />
            <Btn title="Save" loading={act.busy} onPress={() => mark({ status: bad.status, reason: bad.reason }, 'Saved', () => setBad(null))} />
          </>
        )}
      </Sheet>
      {act.sheet}
    </Card>
  );
}
