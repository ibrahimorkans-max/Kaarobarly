import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';
import { Btn, Card, Field, Loader, Notice, Row, Screen, Section, Txt, confirm, fm } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { moneyToInput, parseMoney, type PosLimits, type Role } from '@/lib/shared';

type Limits = PosLimits & { mine: { discountBp: number; refundMax: number }; hasPin: boolean };
const EDITABLE: Role[] = ['manager', 'accountant', 'staff'];
const LABEL: Record<Role, string> = { owner: 'Owner', manager: 'Manager', accountant: 'Accountant', staff: 'Cashier / staff', viewer: 'Viewer' };

/** Counter rules: how much each role may discount and refund alone, and the manager approval PIN. */
export default function CounterRules() {
  const toast = useToast();
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<Limits>('/pos/limits');
  const [disc, setDisc] = useState<Record<string, string>>({});
  const [refund, setRefund] = useState<Record<string, string>>({});
  const [reason, setReason] = useState(false);
  const [belowCost, setBelowCost] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = can('businesses.manage');

  useEffect(() => {
    if (!data) return;
    setDisc(Object.fromEntries(EDITABLE.map((r) => [r, String(data.discountBp[r] / 100)])));
    setRefund(Object.fromEntries(EDITABLE.map((r) => [r, data.refundMax[r] ? moneyToInput(data.refundMax[r]) : ''])));
    setReason(data.requireReason);
    setBelowCost(data.blockBelowCost);
  }, [data]);

  async function save() {
    const discountBp: Partial<Record<Role, number>> = {};
    const refundMax: Partial<Record<Role, number>> = {};
    for (const r of EDITABLE) {
      const d = Number(disc[r]);
      if (!Number.isFinite(d) || d < 0 || d > 100) return toast(`${LABEL[r]}: discount must be 0 to 100%`, 'error');
      discountBp[r] = Math.round(d * 100);
      const v = refund[r]?.trim() ? parseMoney(refund[r]) : 0;
      if (v === null || v < 0) return toast(`${LABEL[r]}: refund limit is not a valid amount`, 'error');
      refundMax[r] = v;
    }
    setBusy(true);
    try {
      await api('/pos/limits', { method: 'PUT', body: { discountBp, refundMax, requireReason: reason, blockBelowCost: belowCost } });
      toast('Counter rules saved');
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function savePin() {
    if (!/^\d{4,8}$/.test(pin)) return toast('Use 4 to 8 digits', 'error');
    setBusy(true);
    try {
      await api('/pos/approval-pin', { method: 'PUT', body: { pin } });
      setPin('');
      toast('Approval PIN set');
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function clearPin() {
    if (!(await confirm('Remove your approval PIN?', 'You will not be able to approve at a cashier’s counter until you set one again.', 'Remove'))) return;
    await api('/pos/approval-pin', { method: 'DELETE' }).then(() => (toast('PIN removed'), reload()), (e: any) => toast(e.message, 'error'));
  }

  return (
    <Screen onRefresh={reload}>
      <Stack.Screen options={{ title: 'Counter rules' }} />
      <Loader loading={loading && !data} error={data ? '' : error} onRetry={reload}>
        {data && (
          <>
            <Card style={{ gap: 4 }}>
              <Txt style={{ fontWeight: '700' }}>Your limits</Txt>
              <Txt v="small">
                Discount up to {data.mine.discountBp / 100}% · refunds {data.mine.refundMax ? `up to ${fm(data.mine.refundMax)}` : 'without limit'}. Over these, a manager enters their PIN.
              </Txt>
            </Card>
            <Section title="What each role may do alone">
              {!owner && <Notice>Only the owner can change these.</Notice>}
              {EDITABLE.map((r) => (
                <Card key={r} style={{ gap: 6 }}>
                  <Txt style={{ fontWeight: '700' }}>{LABEL[r]}</Txt>
                  <Row gap={10} style={{ alignItems: 'flex-start' }}>
                    <Field style={{ flex: 1 }} label="Most discount (%)" keyboardType="decimal-pad" editable={owner} value={disc[r] ?? ''} onChangeText={(v) => setDisc({ ...disc, [r]: v })} />
                    <Field style={{ flex: 1 }} label="Most refund" money placeholder="No limit" editable={owner} value={refund[r] ?? ''} onChangeText={(v) => setRefund({ ...refund, [r]: v })} />
                  </Row>
                </Card>
              ))}
              <Txt v="small">The owner has no limits. Custom roles can set their own in Team → Roles.</Txt>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: '600' }}>Ask for a reason on every discount</Txt>
                  <Txt v="small">Damaged, loyal customer, staff… prints on the bill notes</Txt>
                </View>
                <Switch accessibilityLabel="Ask for a discount reason" disabled={!owner} value={reason} onValueChange={setReason} />
              </Row>
              <Row style={{ justifyContent: 'space-between' }}>
                <View style={{ flex: 1 }}>
                  <Txt style={{ fontWeight: '600' }}>Stop sales below cost</Txt>
                  <Txt v="small">A manager must approve selling an item under its cost price</Txt>
                </View>
                <Switch accessibilityLabel="Stop sales below cost" disabled={!owner} value={belowCost} onValueChange={setBelowCost} />
              </Row>
              {owner && <Btn title="Save rules" onPress={save} loading={busy} />}
            </Section>
            {can('pos.manage') && (
              <Section title="My approval PIN">
                <Txt v="small">{data.hasPin ? 'Your PIN is set. Enter it on a cashier’s screen to approve a discount, refund, void or udhaar over the limit.' : 'Set a PIN so you can approve at a cashier’s counter without signing them out.'}</Txt>
                <Field label={data.hasPin ? 'New PIN' : 'PIN (4 to 8 digits)'} value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" secureTextEntry />
                <Row gap={10}>
                  <Btn style={{ flex: 1 }} icon="key-outline" title={data.hasPin ? 'Change PIN' : 'Set PIN'} onPress={savePin} loading={busy} disabled={pin.length < 4} />
                  {data.hasPin && <Btn style={{ flex: 1 }} kind="secondary" title="Remove PIN" onPress={clearPin} />}
                </Row>
              </Section>
            )}
            {can('users.manage') && <Btn kind="ghost" icon="people-outline" title="Custom roles" onPress={() => router.push('/roles')} />}
          </>
        )}
      </Loader>
    </Screen>
  );
}
