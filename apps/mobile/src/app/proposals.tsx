import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Badge, Btn, Card, Chips, Empty, Loader, Row, Screen, Sheet, Txt, fd, fm } from '@/components/ui';
import { useApi } from '@/lib/api';
import { useAuth, useTheme } from '@/lib/app-context';
import { PROPOSAL_STATUSES, PROPOSAL_STATUS_LABELS, PROPOSAL_TEMPLATES, type Proposal, type ProposalStatus } from '@/lib/shared';

const BADGE: Record<ProposalStatus, string> = { draft: 'draft', sent: 'sent', accepted: 'paid', rejected: 'rejected' };

/** Project proposals: requirements, priced features and milestones for a client to accept. */
export default function Proposals() {
  const th = useTheme();
  const { can } = useAuth();
  const [status, setStatus] = useState<'' | ProposalStatus>('');
  const { data, loading, error, reload, refreshing } = useApi<Proposal[]>(`/proposals${status ? `?status=${status}` : ''}`);
  const [pick, setPick] = useState(false);
  const start = (template?: string) => {
    setPick(false);
    router.push({ pathname: '/proposal/[id]', params: { id: 'new', ...(template ? { template } : {}) } });
  };
  const won = (data ?? []).filter((p) => p.status === 'accepted').reduce((a, p) => a + p.total, 0);
  const open = (data ?? []).filter((p) => p.status === 'sent').reduce((a, p) => a + p.total, 0);

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <Stack.Screen options={{ title: 'Project proposals' }} />
      <Txt v="sub">Send a client the requirements, every feature with its price, and the payment milestones. When they accept, the milestone invoices are made for you.</Txt>
      {can('invoices.create') && <Btn icon="add" title="New proposal" onPress={() => setPick(true)} />}
      {!!data?.length && (
        <Row gap={10}>
          <Card style={{ flex: 1 }}>
            <Txt v="small">Waiting for answer</Txt>
            <Txt style={{ fontWeight: '800', fontSize: 18 }}>{fm(open, data[0])}</Txt>
          </Card>
          <Card style={{ flex: 1 }}>
            <Txt v="small">Won</Txt>
            <Txt style={{ fontWeight: '800', fontSize: 18, color: th.success }}>{fm(won, data[0])}</Txt>
          </Card>
        </Row>
      )}
      <Chips<'' | ProposalStatus> value={status} onChange={setStatus} options={[{ value: '', label: 'All' }, ...PROPOSAL_STATUSES.map((s) => ({ value: s, label: PROPOSAL_STATUS_LABELS[s] }))]} />
      <Loader loading={loading && !data} error={data ? '' : error} onRetry={reload}>
        {data && !data.length && <Empty icon="document-attach-outline" title="No proposals yet" hint="Start from a template like Business website or Mobile app, then change anything." />}
        {data?.map((p) => (
          <Card key={p.id} onPress={() => router.push({ pathname: '/proposal/[id]', params: { id: p.id } })} label={`${p.number} ${p.title}`}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Txt style={{ fontWeight: '800' }}>{p.title}</Txt>
                <Txt v="small">
                  {p.number} · {p.clientName} · {fd(p.issueDate)}
                </Txt>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Txt style={{ fontWeight: '800' }}>{fm(p.total, p)}</Txt>
                <Badge status={BADGE[p.status]} label={PROPOSAL_STATUS_LABELS[p.status]} />
              </View>
            </Row>
          </Card>
        ))}
      </Loader>

      <Sheet visible={pick} title="Start from" onClose={() => setPick(false)}>
        {PROPOSAL_TEMPLATES.map((t) => (
          <Pressable key={t.id} accessibilityRole="button" onPress={() => start(t.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: th.border }}>
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: th.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={t.id === 'app' ? 'phone-portrait-outline' : t.id === 'branding' ? 'color-palette-outline' : t.id === 'social' ? 'megaphone-outline' : t.id === 'ecommerce' ? 'cart-outline' : 'globe-outline'} size={20} color={th.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Txt style={{ fontWeight: '700' }}>{t.name}</Txt>
              <Txt v="small" numberOfLines={1}>
                {t.sections.reduce((a, s) => a + s.features.length, 0)} features · {t.milestones.length} milestones
              </Txt>
            </View>
            <Ionicons name="chevron-forward" size={18} color={th.sub} />
          </Pressable>
        ))}
        <Btn kind="secondary" icon="document-outline" title="Blank proposal" onPress={() => start()} />
      </Sheet>
    </Screen>
  );
}
