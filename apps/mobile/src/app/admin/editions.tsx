import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Badge, Btn, Card, Chips, Empty, Field, Loader, Row, Screen, Section, Sheet, Txt, type IconName } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { BUSINESS_TYPES, PRESETS, type BusinessType, type TypeRequest } from '@/lib/shared';

type Prices = Record<BusinessType, number>;
const rs = (n: number) => `Rs. ${n.toLocaleString('en-PK')}`;
const STATUS: Record<TypeRequest['status'], string> = { open: 'pending', approved: 'paid', rejected: 'cancelled' };

/** SaaS owner: monthly add-on price per business type, and the accounts asking to change or add a type. */
export default function AdminEditionsScreen() {
  const th = useTheme();
  const toast = useToast();
  const { user } = useAuth();
  const data = useApi<{ prices: Prices; requests: TypeRequest[] }>(user?.isPlatformAdmin ? '/platform/editions' : null);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const [deciding, setDeciding] = useState<TypeRequest | null>(null);
  const [price, setPrice] = useState('');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (data.data) setPrices(Object.fromEntries(BUSINESS_TYPES.map((t) => [t, data.data!.prices[t] ? String(data.data!.prices[t]) : ''])));
  }, [data.data]);

  async function savePrices() {
    setBusy('prices');
    try {
      const body = Object.fromEntries(BUSINESS_TYPES.map((t) => [t, Number(prices[t] || 0)]));
      await api('/platform/editions/prices', { method: 'PUT', body: { prices: body } });
      toast('Prices saved');
      data.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }
  async function decide(approve: boolean) {
    if (!deciding) return;
    setBusy(approve ? 'approve' : 'reject');
    try {
      await api(`/platform/editions/requests/${deciding.id}/decide`, { body: { approve, reply: reply.trim(), ...(approve ? { price: Number(price || 0) } : {}) } });
      toast(approve ? `${PRESETS[deciding.businessType].name} unlocked for ${deciding.tenantName}` : 'Request turned down');
      setDeciding(null);
      data.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy('');
    }
  }

  if (!user?.isPlatformAdmin) return <Screen>{null}</Screen>;
  const list = (data.data?.requests ?? []).filter((r) => filter === 'all' || r.status === 'open');
  const open = (data.data?.requests ?? []).filter((r) => r.status === 'open').length;

  return (
    <Screen onRefresh={data.reload}>
      <Loader loading={data.loading && !data.data} error={data.data ? '' : data.error} onRetry={data.reload}>
        <Section title={`Requests${open ? ` · ${open} waiting` : ''}`}>
          <Chips<'open' | 'all'> value={filter} onChange={setFilter} options={[{ value: 'open', label: 'Waiting' }, { value: 'all', label: 'All' }]} />
          {!list.length && <Empty icon="checkmark-done-outline" title={filter === 'open' ? 'Nothing waiting' : 'No requests yet'} hint="Accounts ask from Business setup → Business types." />}
          {list.map((r) => (
            <Card key={r.id} style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '800', flex: 1 }}>{r.tenantName}</Txt>
                <Badge status={STATUS[r.status]} label={r.status === 'open' ? 'Waiting' : r.status === 'approved' ? 'Approved' : 'Turned down'} />
              </Row>
              <Row>
                <Ionicons name={PRESETS[r.fromType].icon as IconName} size={16} color={th.sub} />
                <Txt v="small">{PRESETS[r.fromType].name}</Txt>
                <Ionicons name={r.kind === 'add' ? 'add' : 'arrow-forward'} size={16} color={th.primary} />
                <Ionicons name={PRESETS[r.businessType].icon as IconName} size={16} color={th.primary} />
                <Txt style={{ fontWeight: '700' }}>{PRESETS[r.businessType].name}</Txt>
              </Row>
              <Txt v="small">
                {r.kind === 'add' ? 'Add a type' : 'Change type'} · {r.byName}
                {r.phone ? ` · ${r.phone}` : ''} · {r.createdAt.slice(0, 10)}
                {r.status === 'approved' ? ` · ${rs(r.price)} / month` : ''}
              </Txt>
              {!!r.note && <Txt>“{r.note}”</Txt>}
              {r.status === 'open' && (
                <Btn
                  small
                  icon="shield-checkmark-outline"
                  title="Decide"
                  onPress={() => {
                    setDeciding(r);
                    setPrice(String(r.kind === 'add' ? (data.data?.prices[r.businessType] ?? 0) : 0));
                    setReply('');
                  }}
                />
              )}
            </Card>
          ))}
        </Section>

        <Section title="Monthly add-on price per type">
          <Card style={{ gap: 10 }}>
            <Txt v="small">What an account pays each month for an extra business type. Leave empty for free. You can set a different price when approving.</Txt>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              {BUSINESS_TYPES.filter((t) => t !== 'other').map((t) => (
                <Field key={t} style={{ width: '47%', flexGrow: 1 }} label={PRESETS[t].name} value={prices[t] ?? ''} onChangeText={(v) => setPrices({ ...prices, [t]: v.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="0" />
              ))}
            </View>
            <Btn icon="save-outline" title="Save prices" onPress={savePrices} loading={busy === 'prices'} />
          </Card>
        </Section>
      </Loader>

      <Sheet visible={!!deciding} title={deciding ? `${deciding.tenantName}: ${deciding.kind === 'add' ? 'add' : 'change to'} ${PRESETS[deciding.businessType].name}` : ''} onClose={() => setDeciding(null)}>
        <View style={{ gap: 12 }}>
          <Txt v="small">{deciding?.kind === 'add' ? 'Approving adds this type to the account. They switch between types from the top of the menu.' : 'Approving replaces the type in use. Records stay; modules and wording change to the new type.'}</Txt>
          <Field label="Monthly add-on price (Rs.)" value={price} onChangeText={(v) => setPrice(v.replace(/\D/g, ''))} keyboardType="number-pad" />
          <Field label="Reply to the account (optional)" value={reply} onChangeText={setReply} multiline />
          <Row gap={10}>
            <Btn style={{ flex: 1 }} icon="checkmark" title="Approve" onPress={() => decide(true)} loading={busy === 'approve'} />
            <Btn style={{ flex: 1 }} kind="secondary" icon="close" title="Turn down" onPress={() => decide(false)} loading={busy === 'reject'} />
          </Row>
        </View>
      </Sheet>
    </Screen>
  );
}
