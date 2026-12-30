import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Rounds } from '@/components/press-vendor';
import { MessageSheet, useAct, useShop } from '@/components/press';
import { Badge, Btn, Card, Chips, Field, KV, Loader, Notice, Row, Screen, Section, Sheet, Txt, fd, fm } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { printDoc, sharePdf } from '@/lib/pdf';
import { num, pressMessage, quoteHtml } from '@/lib/press';
import { QUOTE_STATUS_LABELS, VERDICT_LABELS, specText, type PressQuote, type PressSettings, type PriceVerdict } from '@/lib/shared';
import { QUOTE_BADGE } from './quotes';

/** One quotation: send it, bargain on it, and turn it into an order. */
export default function PressQuoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { can } = useAuth();
  const d = useApi<PressQuote>(`/press/quotes/${id}`);
  const settings = useApi<PressSettings>('/press/settings');
  const shop = useShop();
  const act = useAct(d.reload);
  const [msg, setMsg] = useState<{ phone: string; text: string } | null>(null);
  const [reject, setReject] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<number, number>>({});
  const [offer, setOffer] = useState<{ verdict: PriceVerdict; profit?: number; margin?: number } | null>(null);
  const x = d.data;
  const lang = settings.data?.docLang ?? 'en';
  const sell = can('invoices.create');
  const open = x?.status === 'draft' || x?.status === 'sent';
  const status = (body: object, ok: string, then?: (r: any) => void) => act.run(`/press/quotes/${id}/status`, body, { ok, then });
  const makeOrder = () => router.push({ pathname: '/press/new', params: { fromQuote: id } });
  const print = async (share: boolean) => {
    if (!x) return;
    try {
      const html = quoteHtml(x, shop(x.businessId), lang);
      await (share ? sharePdf(html, 'A4', x.number) : printDoc(html, 'A4'));
    } catch (e: any) {
      toast(e.message, 'error');
    }
  };
  return (
    <Screen onRefresh={d.reload}>
      <Stack.Screen options={{ title: x?.number ?? 'Quotation' }} />
      <Loader loading={d.loading && !x} error={x ? '' : d.error} onRetry={d.reload}>
        {x && (
          <>
            <Card>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt v="h" style={{ flex: 1 }}>
                  {x.clientName}
                </Txt>
                <Badge status={QUOTE_BADGE[x.status]} label={QUOTE_STATUS_LABELS[x.status]} />
              </Row>
              <KV k="Revision" v={String(x.revision)} />
              <KV k="Valid until" v={fd(x.validUntil)} />
              {!!x.lostReason && <Notice kind="warn">{x.lostReason}</Notice>}
              {open && x.verdict !== 'ok' && !x.approved && <Notice kind={x.verdict === 'below' ? 'danger' : 'warn'}>{x.verdict === 'below' ? 'This price is below cost. The owner must approve it.' : 'This price needs a manager’s approval.'}</Notice>}
            </Card>
            {x.items.map((i, k) => (
              <Card key={k} style={{ gap: 6 }}>
                <Txt style={{ fontWeight: '800' }}>
                  {i.title}
                  {i.variant ? ` · ${i.variant}` : ''}
                </Txt>
                <Txt v="small">{specText(i.spec)}</Txt>
                {i.options.length > 1 && open ? (
                  <Chips value={String(chosen[k] ?? i.chosen)} onChange={(v) => setChosen({ ...chosen, [k]: Number(v) })} options={i.options.map((o, n) => ({ value: String(n), label: `${num(o.qty)} = ${fm(o.amount, x)}` }))} />
                ) : (
                  <KV k={num(i.options[i.chosen].qty)} v={fm(i.options[i.chosen].amount, x)} />
                )}
                {i.extras.map((e, n) => (
                  <KV key={n} k={e.label} v={fm(e.amount, x)} />
                ))}
              </Card>
            ))}
            <Card>
              {!!x.discount && <KV k="Discount" v={`−${fm(x.discount, x)}`} />}
              <KV k="Total" v={fm(x.total, x)} bold />
              {!!x.cost && x.profit !== undefined && <KV k="Our cost" v={fm(x.cost, x)} />}
              {!!x.cost && x.profit !== undefined && <KV k="Profit" v={`${fm(x.profit, x)} (${x.margin}%)`} />}
            </Card>
            <Row style={{ flexWrap: 'wrap' }}>
              <Btn small kind="secondary" icon="print-outline" title="Print" onPress={() => print(false)} />
              <Btn small kind="secondary" icon="share-outline" title="Share PDF" onPress={() => print(true)} />
              {sell && open && (
                <Btn
                  small
                  icon="logo-whatsapp"
                  title="Send"
                  loading={act.busy}
                  onPress={() => {
                    const text = pressMessage('quote', lang, { name: x.clientName, number: x.number, total: fm(x.total, x), date: x.validUntil }, shop(x.businessId));
                    x.status === 'sent' ? setMsg({ phone: x.clientPhone, text }) : status({ status: 'sent' }, 'Marked as sent', () => setMsg({ phone: x.clientPhone, text }));
                  }}
                />
              )}
              {sell && x.status === 'accepted' && !x.orderId && <Btn small title="Make order" onPress={makeOrder} />}
              {x.orderId && <Btn small title="Open order" onPress={() => router.push({ pathname: '/press/order', params: { id: x.orderId! } })} />}
            </Row>
            {sell && open && (
              <Row>
                <Btn style={{ flex: 1 }} kind="secondary" title="Rejected" onPress={() => setReject('')} />
                <Btn style={{ flex: 2 }} title="Accepted: make order" loading={act.busy} onPress={() => status({ status: 'accepted', chosen: x.items.map((i, k) => chosen[k] ?? i.chosen) }, 'Quotation accepted', (r) => !r?.approval && makeOrder())} />
              </Row>
            )}
            {sell && x.status !== 'accepted' && x.status !== 'replaced' && <Btn small kind="ghost" icon="create-outline" title="Revise this quotation" onPress={() => router.push({ pathname: '/press/new', params: { quoteId: x.id } })} />}
            {x.status !== 'replaced' && (
              <Section title="Bargaining">
                <Card>
                  {offer && (
                    <Notice kind={offer.verdict === 'ok' ? 'success' : offer.verdict === 'below' ? 'danger' : 'warn'}>
                      {VERDICT_LABELS[offer.verdict]}
                      {offer.profit !== undefined ? ` · ${fm(offer.profit, x)} (${offer.margin}%)` : ''}
                    </Notice>
                  )}
                  <Rounds rounds={x.rounds} themLabel="Customer’s price" busy={act.busy} onAdd={sell && open ? (b, done) => act.run(`/press/quotes/${id}/offers`, b, { then: (r) => (setOffer(r), done()) }) : undefined} />
                  {!!x.rounds.length && open && <Txt v="small">To agree on a new price, revise the quotation.</Txt>}
                </Card>
              </Section>
            )}
            {x.revisions.length > 1 && (
              <Section title="Earlier versions">
                {x.revisions.filter((r) => r.id !== x.id).map((r) => (
                  <Card key={r.id} label={`Revision ${r.revision}`} onPress={() => router.push({ pathname: '/press/quote', params: { id: r.id } })}>
                    <KV k={`#${r.revision}`} v={fm(r.total, x)} />
                  </Card>
                ))}
              </Section>
            )}
          </>
        )}
      </Loader>
      <Sheet visible={reject !== null} title="Why was it rejected?" onClose={() => setReject(null)}>
        <Field label="Reason" value={reject ?? ''} onChangeText={setReject} placeholder="Price too high" />
        <Btn title="Save" loading={act.busy} onPress={() => status({ status: 'rejected', reason: reject ?? '' }, 'Saved', () => setReject(null))} />
      </Sheet>
      <MessageSheet msg={msg} onClose={() => setMsg(null)} />
      {act.sheet}
    </Screen>
  );
}
