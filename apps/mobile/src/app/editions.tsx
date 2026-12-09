import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, View } from 'react-native';
import { useEffect, useState } from 'react';
import { TypeSwitcher } from '@/components/type-switcher';
import { Badge, Btn, Card, Chips, Field, Loader, Notice, Row, Screen, Section, Txt, confirm, type IconName } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { ModuleChips } from '@/components/module-chips';
import { BUSINESS_TYPES, PRESETS, typeLocked, type BusinessType, type TypeRequest, type TypeRequestKind } from '@/lib/shared';
import { useWorkspace } from '@/lib/workspace';

interface Editions {
  businessType: BusinessType;
  types: BusinessType[];
  prices: Record<BusinessType, number>;
  requests: TypeRequest[];
}

const rs = (n: number) => `Rs. ${n.toLocaleString('en-PK')}`;
const STATUS: Record<TypeRequest['status'], { badge: string; label: string }> = {
  open: { badge: 'pending', label: 'Waiting for Tijar' },
  approved: { badge: 'paid', label: 'Approved' },
  rejected: { badge: 'cancelled', label: 'Not approved' },
};

/**
 * Business types on this account. The type is fixed once chosen; changing it or adding another
 * one goes to Tijar for approval, with the monthly add-on price shown up front.
 */
export default function EditionsScreen() {
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const { ws, reload } = useWorkspace();
  const data = useApi<Editions>('/editions');
  const [kind, setKind] = useState<TypeRequestKind>('add');
  const [type, setType] = useState<BusinessType | null>(null);
  const [note, setNote] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const d = data.data;
  // an approval changes the workspace on the server: pick it up when this screen loads
  useEffect(() => {
    if (d) void reload();
  }, [d, reload]);
  const canAsk = can('businesses.manage');
  const choices = BUSINESS_TYPES.filter((t) => t !== 'other' && (kind === 'change' ? t !== ws.businessType : !ws.types.includes(t)));
  const openFor = (t: BusinessType) => d?.requests.some((r) => r.status === 'open' && r.businessType === t);

  async function send() {
    if (!type) return toast('Choose the business type', 'error');
    setBusy(true);
    try {
      await api('/editions/requests', { body: { kind, businessType: type, note: note.trim(), phone: phone.trim() } });
      toast('Request sent. Tijar will reply soon.');
      setType(null);
      setNote('');
      data.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function cancel(r: TypeRequest) {
    if (!(await confirm('Cancel this request?', `${PRESETS[r.businessType].name} will not be added.`, 'Cancel request'))) return;
    await api(`/editions/requests/${r.id}`, { method: 'DELETE' }).then(data.reload).catch((e) => toast(e.message, 'error'));
  }

  return (
    <Screen>
      <Loader loading={data.loading} error={data.error} onRetry={data.reload}>
        <Section title="On your account">
          <Card style={{ gap: 10 }}>
            {ws.types.map((t) => (
              <Row key={t}>
                <Ionicons name={PRESETS[t].icon as IconName} size={22} color={t === ws.businessType ? th.primary : th.sub} />
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: '800' }}>{PRESETS[t].name}</Txt>
                  <Txt v="small">{t === ws.businessType ? 'In use now' : 'Ready: switch from the top of the menu'}</Txt>
                </View>
                {t === ws.businessType && <Badge status="paid" label="Active" />}
              </Row>
            ))}
            <TypeSwitcher />
            {typeLocked(ws) && <Txt v="small">Your business type is fixed so your records stay consistent. Ask Tijar below to change it, or to add another kind of business with its own modules, wording and fields.</Txt>}
          </Card>
        </Section>

        {canAsk && typeLocked(ws) && (
          <Section title="Ask Tijar">
            <Card style={{ gap: 12 }}>
              <Chips<TypeRequestKind>
                value={kind}
                onChange={(k) => {
                  setKind(k);
                  setType(null);
                }}
                options={[
                  { value: 'add', label: 'Add another type' },
                  { value: 'change', label: 'Change my type' },
                ]}
              />
              <Txt v="small">{kind === 'add' ? 'Keep what you have and add another kind of business. Switch between them any time.' : `Replace ${PRESETS[ws.businessType].name}. Your records stay; modules and wording change to the new type.`}</Txt>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {choices.map((t) => {
                  const p = PRESETS[t];
                  const on = type === t;
                  const price = d?.prices[t] ?? 0;
                  return (
                    <Pressable
                      key={t}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on, disabled: openFor(t) }}
                      accessibilityLabel={p.name}
                      disabled={openFor(t)}
                      onPress={() => setType(t)}
                      style={({ pressed }) => ({
                        width: '47%',
                        flexGrow: 1,
                        padding: 12,
                        gap: 4,
                        borderRadius: 14,
                        borderWidth: 1.5,
                        borderColor: on ? th.primary : th.border,
                        backgroundColor: on || pressed ? th.primarySoft : th.card,
                        opacity: openFor(t) ? 0.5 : 1,
                      })}>
                      <Ionicons name={p.icon as IconName} size={20} color={on ? th.primary : th.sub} />
                      <Txt style={{ fontWeight: '800' }}>{p.name}</Txt>
                      <Txt v="small">{openFor(t) ? 'Already asked' : kind === 'add' ? (price ? `+ ${rs(price)} / month` : 'Price on request') : p.hint}</Txt>
                      <ModuleChips type={t} max={on ? undefined : 4} active={on} />
                    </Pressable>
                  );
                })}
              </View>
              <Field label="Anything Tijar should know" value={note} onChangeText={setNote} multiline placeholder="e.g. We opened a cafe next to our shop" />
              <Field label="Phone for a call back" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
              <Btn icon="paper-plane-outline" title="Send request" onPress={send} loading={busy} disabled={!type} />
            </Card>
          </Section>
        )}
        {!typeLocked(ws) && <Notice>Choose your business type in Business setup first.</Notice>}

        {!!d?.requests.length && (
          <Section title="Your requests">
            {d.requests.map((r) => (
              <Card key={r.id} style={{ gap: 6 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Txt style={{ fontWeight: '800', flex: 1 }}>
                    {r.kind === 'add' ? 'Add' : 'Change to'} {PRESETS[r.businessType].name}
                  </Txt>
                  <Badge status={STATUS[r.status].badge} label={STATUS[r.status].label} />
                </Row>
                <Txt v="small">
                  Asked by {r.byName} · {r.createdAt.slice(0, 10)}
                  {r.status === 'approved' && r.price ? ` · ${rs(r.price)} / month` : ''}
                </Txt>
                {!!r.reply && <Txt v="small">Tijar: {r.reply}</Txt>}
                {r.status === 'open' && canAsk && <Btn small kind="ghost" title="Cancel request" onPress={() => cancel(r)} />}
              </Card>
            ))}
          </Section>
        )}
      </Loader>
    </Screen>
  );
}
