import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useAct } from '@/components/press';
import { Btn, Card, Empty, Field, Loader, Notice, Row, Screen, Txt, dt, fm } from '@/components/ui';
import { useApi } from '@/lib/api';
import { tr } from '@/lib/i18n';
import { PENDING_LABELS, PRESS_APPROVAL_LABELS, type PressApproval } from '@/lib/shared';

/** Low prices, credit, early dispatch, reprints and vendor bills waiting for a manager. */
export default function PressApprovals() {
  const list = useApi<PressApproval[]>('/press/approvals');
  const act = useAct(list.reload);
  const [note, setNote] = useState<Record<string, string>>({});
  const decide = (a: PressApproval, approve: boolean) => act.run(`/press/approvals/${a.id}/decide`, { approve, note: note[a.id] ?? '' }, { ok: approve ? 'Approved' : 'Refused' });
  return (
    <Screen onRefresh={list.reload}>
      <Stack.Screen options={{ title: 'Press approvals' }} />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {!list.data?.length && <Empty icon="checkmark-done-circle-outline" title="Nothing waiting" />}
        {list.data?.map((a) => (
          <Card key={a.id}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt style={{ fontWeight: '800', flex: 1 }}>{PRESS_APPROVAL_LABELS[a.kind]}</Txt>
              {a.amount > 0 && <Txt style={{ fontWeight: '800' }}>{fm(a.amount)}</Txt>}
            </Row>
            <Txt>{a.title}</Txt>
            {a.why.length > 0 && <Notice kind="warn">{a.why.map((w) => tr(PENDING_LABELS[w] ?? w)).join(', ')}</Notice>}
            {!!a.reason && <Txt v="sub">{a.reason}</Txt>}
            <Txt v="small">{`${a.askedBy} · ${dt(a.createdAt)}`}</Txt>
            {a.ownerOnly && <Txt v="small">Only the owner can approve this.</Txt>}
            <Field label="Note" value={note[a.id] ?? ''} onChangeText={(v) => setNote({ ...note, [a.id]: v })} />
            <Row style={{ flexWrap: 'wrap' }}>
              <Btn small title="Approve" loading={act.busy} onPress={() => decide(a, true)} />
              <Btn small kind="danger" title="Refuse" onPress={() => decide(a, false)} />
              {a.orderId && <Btn small kind="ghost" title="Open order" onPress={() => router.push({ pathname: '/press/order', params: { id: a.orderId! } })} />}
              {a.kind === 'quote' && <Btn small kind="ghost" title="Open quotation" onPress={() => router.push({ pathname: '/press/quote', params: { id: a.refId } })} />}
            </Row>
          </Card>
        ))}
      </Loader>
      {act.sheet}
    </Screen>
  );
}
