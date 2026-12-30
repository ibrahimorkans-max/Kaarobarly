import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Rounds, TermsFields, readTerms, termsFrom, type TermsDraft } from '@/components/press-vendor';
import { Check, MessageSheet, useAct, useShop } from '@/components/press';
import { Badge, Btn, Card, Chips, DateField, Field, KV, Loader, Notice, Progress, Row, Screen, Section, Sheet, Txt, addDays, dt, fd, fm, todayStr } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { printDoc } from '@/lib/pdf';
import { num, parseCount, showRate, vendorOrderHtml } from '@/lib/press';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, VENDOR_STATUS_LABELS, VENDOR_UNIT_LABELS, moneyToInput, parseMoney, vendorOrderText, type PaymentMethod, type VendorJobOrder } from '@/lib/shared';
import { vendorBadge } from './vendor-orders';

type Open =
  | null
  | { k: 'receive'; qty: string; rejected: string; note: string; close: boolean }
  | { k: 'bill'; amount: string; billNo: string; dueDate: string }
  | { k: 'advance'; amount: string; method: PaymentMethod }
  | { k: 'terms'; terms: TermsDraft; extras: string; deductions: string; deductionNote: string; returnDue: string }
  | { k: 'cancel'; reason: string }
  | { k: 'send'; what: string; qty: string; vehicle: string };

/** Work given to one vendor: agree, send, receive back, and post the bill as a purchase. */
export default function VendorOrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { can } = useAuth();
  const d = useApi<VendorJobOrder>(`/press/vendor-orders/${id}`);
  const shop = useShop();
  const act = useAct(d.reload);
  const [open, setOpen] = useState<Open>(null);
  const [msg, setMsg] = useState<{ phone: string; text: string } | null>(null);
  const v = d.data;
  const close = () => setOpen(null);
  const post = (path: string, body: object, ok?: string) => act.run(`/press/vendor-orders/${id}/${path}`, body, { ok, then: close });
  const manage = can('press.vendors');
  const rates = manage || can('press.costs');
  const running = !!v && ['sent', 'accepted', 'progress', 'part_received'].includes(v.status);
  const shopName = shop()?.tradingName || shop()?.legalName || '';
  return (
    <Screen onRefresh={d.reload}>
      <Stack.Screen options={{ title: v?.number ?? 'Vendor order' }} />
      <Loader loading={d.loading && !v} error={v ? '' : d.error} onRetry={d.reload}>
        {v && (
          <>
            <Card>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt v="h" style={{ flex: 1 }}>
                  {v.supplierName}
                </Txt>
                <Badge status={vendorBadge(v)} label={VENDOR_STATUS_LABELS[v.status]} />
              </Row>
              <Txt>{`${v.work} · ${v.title}`}</Txt>
              <Txt v="small">{v.specLine}</Txt>
              <KV k="Quantity" v={num(v.qty)} />
              <KV k="Return by" v={fd(v.returnDue)} />
              {v.late && <Notice kind="danger">This work is late.</Notice>}
              {!!v.instructions && <Txt v="sub">{v.instructions}</Txt>}
              <Progress value={v.accepted} total={v.qty} word="received" />
              {v.rejected > 0 && <KV k="Rejected" v={num(v.rejected)} />}
              <Btn small kind="ghost" icon="layers-outline" title="Open job" onPress={() => router.push({ pathname: '/press/job', params: { id: v.jobId } })} />
            </Card>
            {rates && (
              <Card>
                <KV k={VENDOR_UNIT_LABELS[v.unit]} v={v.unit === 'job' ? fm(v.rate) : showRate(v.rate)} />
                <KV k="Agreed" v={fm(v.agreed)} />
                {!!v.extras && <KV k="Extra" v={fm(v.extras)} />}
                {!!v.deductions && <KV k="Deducted" v={`−${fm(v.deductions)}`} />}
                <KV k="Payable now" v={fm(v.amount)} bold />
                {!!v.advance && <KV k="Advance paid" v={fm(v.advance)} />}
                {!!v.purchaseId && <KV k="Still owed" v={fm(v.owed)} bold />}
                <Row style={{ flexWrap: 'wrap' }}>
                  {v.purchaseId && can('invoices.view') && <Btn small kind="secondary" title="Open bill" onPress={() => router.push({ pathname: '/purchase/[id]', params: { id: v.purchaseId! } })} />}
                  {!v.purchaseId && can('finance.manage') && ['part_received', 'received'].includes(v.status) && <Btn small title="Post vendor’s bill" onPress={() => setOpen({ k: 'bill', amount: moneyToInput(v.amount), billNo: '', dueDate: addDays(todayStr(), 7) })} />}
                  {!v.purchaseId && can('finance.manage') && running && <Btn small kind="secondary" title="Pay advance" onPress={() => setOpen({ k: 'advance', amount: '', method: 'cash' })} />}
                  {!v.purchaseId && manage && !['cancelled', 'refused'].includes(v.status) && <Btn small kind="ghost" title="Change rate or deduct" onPress={() => setOpen({ k: 'terms', terms: termsFrom(v), extras: v.extras ? moneyToInput(v.extras) : '', deductions: v.deductions ? moneyToInput(v.deductions) : '', deductionNote: v.deductionNote, returnDue: v.returnDue })} />}
                </Row>
              </Card>
            )}
            <Row style={{ flexWrap: 'wrap' }}>
              {manage && <Btn small kind="secondary" icon="logo-whatsapp" title="Send" onPress={() => { const go = () => setMsg({ phone: v.supplierPhone, text: vendorOrderText(v, shopName) }); v.status === 'draft' ? act.run(`/press/vendor-orders/${id}/status`, { status: 'sent' }, { ok: 'Marked as sent', then: go }) : go(); }} />}
              <Btn small kind="secondary" icon="print-outline" title="Print" onPress={() => void printDoc(vendorOrderHtml(v, shop()), 'A5').catch((e) => toast(e.message, 'error'))} />
              {manage && v.status === 'sent' && <Btn small title="Vendor accepted" loading={act.busy} onPress={() => post('status', { status: 'accepted' }, 'Accepted')} />}
              {manage && v.status === 'accepted' && <Btn small title="Work started" loading={act.busy} onPress={() => post('status', { status: 'progress' }, 'Saved')} />}
              {running && <Btn small icon="download-outline" title="Receive goods" onPress={() => setOpen({ k: 'receive', qty: String(Math.max(0, v.qty - v.accepted)), rejected: '', note: '', close: false })} />}
              {running && can('press.operate') && <Btn small kind="ghost" icon="arrow-up-outline" title="Send paper or plates" onPress={() => setOpen({ k: 'send', what: 'Paper', qty: '', vehicle: '' })} />}
              {manage && !v.purchaseId && v.received === 0 && !['cancelled', 'refused'].includes(v.status) && <Btn small kind="ghost" title="Cancel" onPress={() => setOpen({ k: 'cancel', reason: '' })} />}
            </Row>
            {v.receipts.length > 0 && (
              <Section title="Received">
                {v.receipts.map((r, i) => (
                  <Card key={i}>
                    <KV k={`${dt(r.at)} · ${r.by}`} v={num(r.qty)} />
                    {(r.rejected > 0 || !!r.note) && (
                      <Txt v="small">
                        {r.rejected ? 'Rejected' : ''} {r.rejected || ''} {r.note}
                      </Txt>
                    )}
                  </Card>
                ))}
              </Section>
            )}
            {rates && (
              <Section title="Bargaining">
                <Card>
                  <Rounds rounds={v.rounds} themLabel="Vendor’s price" busy={act.busy} onAdd={manage && !v.purchaseId ? (b, done) => act.run(`/press/vendor-orders/${id}/offers`, b, { then: done }) : undefined} />
                </Card>
              </Section>
            )}
          </>
        )}
      </Loader>
      <Sheet visible={open?.k === 'receive'} title="Receive goods" onClose={close}>
        {open?.k === 'receive' && (
          <>
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Quantity that came" keyboardType="number-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />
              <Field style={{ flex: 1 }} label="Of these, rejected" keyboardType="number-pad" value={open.rejected} onChangeText={(rejected) => setOpen({ ...open, rejected })} placeholder="0" />
            </Row>
            <Field label="Note" value={open.note} onChangeText={(note) => setOpen({ ...open, note })} />
            <Check label="Nothing more will come" value={open.close} onChange={(c) => setOpen({ ...open, close: c })} />
            <Btn title="Save" loading={act.busy} onPress={() => post('receive', { qty: parseCount(open.qty) ?? 0, rejected: parseCount(open.rejected) ?? 0, note: open.note, close: open.close }, 'Goods received')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'bill'} title="Post vendor’s bill" onClose={close}>
        {open?.k === 'bill' && (
          <>
            <Notice>This makes a purchase in the vendor’s account. Pay it from Purchases.</Notice>
            <Field label="Bill amount" money keyboardType="decimal-pad" value={open.amount} onChangeText={(amount) => setOpen({ ...open, amount })} />
            <Field label="Bill number" value={open.billNo} onChangeText={(billNo) => setOpen({ ...open, billNo })} />
            <DateField label="Pay by" value={open.dueDate} onChange={(dueDate) => setOpen({ ...open, dueDate })} />
            <Btn title="Post bill" loading={act.busy} onPress={() => post('bill', { amount: parseMoney(open.amount) ?? 0, billNo: open.billNo, dueDate: open.dueDate }, 'Bill posted')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'advance'} title="Pay advance" onClose={close}>
        {open?.k === 'advance' && (
          <>
            <Field label="Amount" money keyboardType="decimal-pad" value={open.amount} onChangeText={(amount) => setOpen({ ...open, amount })} />
            <Chips value={open.method} onChange={(method) => setOpen({ ...open, method })} options={PAYMENT_METHODS.filter((m) => m !== 'cheque').map((m) => ({ value: m, label: PAYMENT_METHOD_LABELS[m] }))} />
            <Btn title="Save" loading={act.busy} onPress={() => post('advance', { amount: parseMoney(open.amount) ?? 0, method: open.method }, 'Advance saved')} />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'terms'} title="Change rate or deduct" onClose={close}>
        {open?.k === 'terms' && (
          <>
            <TermsFields t={open.terms} set={(terms) => setOpen({ ...open, terms })} />
            <Row gap={10}>
              <Field style={{ flex: 1 }} label="Extra" money keyboardType="decimal-pad" value={open.extras} onChangeText={(extras) => setOpen({ ...open, extras })} placeholder="0" />
              <Field style={{ flex: 1 }} label="Deduct" money keyboardType="decimal-pad" value={open.deductions} onChangeText={(deductions) => setOpen({ ...open, deductions })} placeholder="0" />
            </Row>
            <Field label="Why deducted" value={open.deductionNote} onChangeText={(deductionNote) => setOpen({ ...open, deductionNote })} />
            <DateField label="Return by" value={open.returnDue} onChange={(returnDue) => setOpen({ ...open, returnDue })} />
            <Btn
              title="Save"
              loading={act.busy}
              onPress={() => {
                const t = readTerms(open.terms);
                if (!t) return toast('Enter the agreed rate', 'error');
                act.run(`/press/vendor-orders/${id}`, { ...t, extras: parseMoney(open.extras) ?? 0, deductions: parseMoney(open.deductions) ?? 0, deductionNote: open.deductionNote, returnDue: open.returnDue }, { method: 'PUT', then: close });
              }}
            />
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'cancel'} title="Cancel" onClose={close}>
        {open?.k === 'cancel' && (
          <>
            <Field label="Reason" value={open.reason} onChangeText={(reason) => setOpen({ ...open, reason })} />
            <Row>
              {v?.status === 'sent' && <Btn style={{ flex: 1 }} kind="secondary" title="Vendor refused" onPress={() => post('status', { status: 'refused', note: open.reason }, 'Saved')} />}
              <Btn style={{ flex: 1 }} kind="danger" title="Cancel this order" loading={act.busy} onPress={() => post('status', { status: 'cancelled', note: open.reason }, 'Cancelled')} />
            </Row>
          </>
        )}
      </Sheet>
      <Sheet visible={open?.k === 'send'} title="Send paper or plates" onClose={close}>
        {open?.k === 'send' && (
          <>
            <Field label="Goods" value={open.what} onChangeText={(what) => setOpen({ ...open, what })} />
            <Field label="Quantity" keyboardType="number-pad" value={open.qty} onChangeText={(qty) => setOpen({ ...open, qty })} />
            <Field label="Vehicle or rider" value={open.vehicle} onChangeText={(vehicle) => setOpen({ ...open, vehicle })} />
            <Btn title="Make challan" loading={act.busy} onPress={() => act.run('/press/challans', { vendorOrderId: id, lines: [{ title: open.what, qty: parseCount(open.qty) ?? 0, packs: 0 }], method: 'rider', vehicle: open.vehicle }, { ok: 'Challan made', then: () => (close(), router.push('/press/challans')) })} />
          </>
        )}
      </Sheet>
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      {act.sheet}
    </Screen>
  );
}
