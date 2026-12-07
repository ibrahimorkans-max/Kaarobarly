import { Stack } from 'expo-router';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { Btn, Card, Chips, Empty, Field, Loader, Row, Screen, Sheet, Txt, confirm, fm } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useToast } from '@/lib/app-context';
import { PERMISSION_LABELS, ROLE_PERMISSIONS, moneyToInput, parseMoney, type CustomRole, type Permission } from '@/lib/shared';

type Base = 'manager' | 'accountant' | 'staff' | 'viewer';
const BASES: { value: Base; label: string }[] = [
  { value: 'staff', label: 'Staff' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'manager', label: 'Manager' },
  { value: 'viewer', label: 'Viewer' },
];
// the owner keeps these; a custom role never gets them
const OWNER_ONLY: Permission[] = ['users.manage', 'businesses.manage'];
const ALL = (Object.keys(PERMISSION_LABELS) as Permission[]).filter((p) => !OWNER_ONLY.includes(p));

interface Form {
  id?: string;
  name: string;
  baseRole: Base;
  permissions: Permission[];
  discount: string;
  refund: string;
}

/** Custom roles: a named set of permissions and counter limits, e.g. "Senior cashier". */
export default function Roles() {
  const toast = useToast();
  const { can } = useAuth();
  const { data, loading, error, reload, refreshing } = useApi<CustomRole[]>('/roles');
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Form>) => setForm((f) => f && { ...f, ...p });

  const fresh = (base: Base = 'staff'): Form => ({ name: '', baseRole: base, permissions: ROLE_PERMISSIONS[base].filter((p) => !OWNER_ONLY.includes(p)), discount: '', refund: '' });

  async function save() {
    if (!form) return;
    const d = form.discount.trim() ? Number(form.discount) : null;
    if (d !== null && (!Number.isFinite(d) || d < 0 || d > 100)) return toast('Discount must be 0 to 100%', 'error');
    const r = form.refund.trim() ? parseMoney(form.refund) : null;
    if (form.refund.trim() && (r === null || r < 0)) return toast('Refund limit is not a valid amount', 'error');
    setBusy(true);
    try {
      const body = { name: form.name.trim(), baseRole: form.baseRole, permissions: form.permissions, discountLimitBp: d === null ? null : Math.round(d * 100), refundMax: r };
      await api(form.id ? `/roles/${form.id}` : '/roles', { method: form.id ? 'PUT' : 'POST', body });
      toast('Role saved. People with it get the change when they next sign in.');
      setForm(null);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!form?.id || !(await confirm(`Delete ${form.name}?`, 'People with this role go back to its base role.', 'Delete'))) return;
    await api(`/roles/${form.id}`, { method: 'DELETE' }).then(() => (setForm(null), reload()), (e: any) => toast(e.message, 'error'));
  }

  if (!can('users.manage'))
    return (
      <Screen>
        <Empty icon="lock-closed-outline" title="Owner only" hint="Ask the account owner to set up roles." />
      </Screen>
    );

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <Stack.Screen options={{ title: 'Custom roles' }} />
      <Btn icon="add" title="New role" onPress={() => setForm(fresh())} />
      <Loader loading={loading && !data} error={data ? '' : error} onRetry={reload}>
        {!data?.length && <Empty icon="shield-outline" title="No custom roles yet" hint="Make one when the built-in roles do too much or too little, e.g. a cashier who may also refund." />}
        {(data ?? []).map((r) => (
          <Card
            key={r.id}
            label={`Role ${r.name}`}
            onPress={() => setForm({ id: r.id, name: r.name, baseRole: r.baseRole as Base, permissions: r.permissions, discount: r.discountLimitBp === null ? '' : String(r.discountLimitBp / 100), refund: r.refundMax === null ? '' : moneyToInput(r.refundMax) })}
          >
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Txt style={{ fontWeight: '700' }}>{r.name}</Txt>
                <Txt v="small">
                  {r.permissions.length} permissions · based on {r.baseRole}
                  {r.discountLimitBp !== null ? ` · discount ≤ ${r.discountLimitBp / 100}%` : ''}
                  {r.refundMax !== null ? ` · refund ≤ ${r.refundMax ? fm(r.refundMax) : 'no limit'}` : ''}
                </Txt>
              </View>
              <Txt v="small">{r.users ?? 0} people</Txt>
            </Row>
          </Card>
        ))}
      </Loader>
      <Sheet visible={!!form} title={form?.id ? 'Edit role' : 'New role'} onClose={() => setForm(null)}>
        {form && (
          <>
            <Field label="Name" value={form.name} onChangeText={(v) => set({ name: v })} placeholder="Senior cashier" />
            <Txt v="label">Starts from</Txt>
            <Chips value={form.baseRole} onChange={(v) => set({ baseRole: v, ...(form.id ? {} : { permissions: fresh(v).permissions }) })} options={BASES} />
            <Row gap={10} style={{ alignItems: 'flex-start' }}>
              <Field style={{ flex: 1 }} label="Most discount (%)" keyboardType="decimal-pad" placeholder="As base role" value={form.discount} onChangeText={(v) => set({ discount: v })} />
              <Field style={{ flex: 1 }} label="Most refund" money placeholder="As base role" value={form.refund} onChangeText={(v) => set({ refund: v })} hint="0 = no limit" />
            </Row>
            <Txt v="label">May</Txt>
            {ALL.map((p) => (
              <Row key={p} style={{ justifyContent: 'space-between' }}>
                <Txt style={{ flex: 1 }}>{PERMISSION_LABELS[p]}</Txt>
                <Switch
                  accessibilityLabel={PERMISSION_LABELS[p]}
                  value={form.permissions.includes(p)}
                  onValueChange={(on) => set({ permissions: on ? [...form.permissions, p] : form.permissions.filter((x) => x !== p) })}
                />
              </Row>
            ))}
            <Txt v="small">Managing the team and business profiles always stays with the owner.</Txt>
            <Btn title="Save role" onPress={save} loading={busy} disabled={form.name.trim().length < 2} />
            {form.id && <Btn kind="danger" title="Delete role" onPress={remove} />}
          </>
        )}
      </Sheet>
    </Screen>
  );
}
