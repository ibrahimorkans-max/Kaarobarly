import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Btn, Card, Empty, Field, IconBtn, Loader, Row, Screen, SearchBar, Section, Select, Sheet, Txt, fd } from '@/components/ui';
import { api, useApi } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { parseQty, qtyToString, type BranchStock, type StockTransfer } from '@/lib/shared';

interface Branches {
  branches: { id: string; name: string }[];
  items: BranchStock[];
}

/** One product list for every branch (the central catalogue); stock is counted per branch and moved by transfer. */
export default function BranchesScreen() {
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const stock = useApi<Branches>('/branches/stock');
  const transfers = useApi<StockTransfer[]>('/branches/transfers');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<{ fromId: string; toId: string; lines: { itemId: string; name: string; qty: string }[]; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const branches = stock.data?.branches ?? [];
  const items = (stock.data?.items ?? []).filter((i) => !q.trim() || i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const nameOf = (id: string) => branches.find((b) => b.id === id)?.name ?? '';
  const reload = () => {
    stock.reload();
    transfers.reload();
  };

  async function send() {
    if (!form) return;
    const lines = form.lines.map((l) => ({ itemId: l.itemId, qty: parseQty(l.qty) ?? 0 })).filter((l) => l.qty > 0);
    if (!lines.length) return toast('Add items and quantities', 'error');
    setBusy(true);
    try {
      const t = await api<StockTransfer>('/branches/transfers', { body: { fromId: form.fromId, toId: form.toId, lines, note: form.note.trim() } });
      toast(`${t.number}: ${t.lines.length} items sent to ${t.toName}`);
      setForm(null);
      reload();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen onRefresh={reload}>
      <Stack.Screen options={{ title: 'Branches' }} />
      <Loader loading={stock.loading && !stock.data} error={stock.data ? '' : stock.error} onRetry={reload}>
        {branches.length < 2 ? (
          <Empty icon="git-network-outline" title="One branch so far" hint="Add another business profile (Businesses) for each branch. Products are shared by all branches; stock is counted per branch." />
        ) : (
          <>
            {can('stock.manage') && (
              <Btn icon="swap-horizontal-outline" title="Send stock to a branch" onPress={() => setForm({ fromId: branches[0].id, toId: branches[1].id, lines: [], note: '' })} />
            )}
            <Section title="Stock by branch">
              <SearchBar value={q} onChange={setQ} placeholder="Find an item" />
              <ScrollView horizontal>
                <View style={{ gap: 4, minWidth: '100%' as any }}>
                  <Row gap={6}>
                    <Txt v="label" style={{ width: 150 }}>
                      Item
                    </Txt>
                    {branches.map((b) => (
                      <Txt key={b.id} v="label" style={{ width: 90, textAlign: 'right' }} numberOfLines={1}>
                        {b.name}
                      </Txt>
                    ))}
                    <Txt v="label" style={{ width: 80, textAlign: 'right' }}>
                      Total
                    </Txt>
                  </Row>
                  {items.map((i) => (
                    <Row key={i.itemId} gap={6} style={{ paddingVertical: 4, borderTopWidth: 1, borderColor: th.border }}>
                      <Txt style={{ width: 150 }} numberOfLines={1}>
                        {i.name}
                      </Txt>
                      {branches.map((b) => {
                        const n = i.byBranch[b.id] ?? 0;
                        return (
                          <Txt key={b.id} style={{ width: 90, textAlign: 'right', color: n <= 0 ? th.danger : th.text }}>
                            {qtyToString(n)}
                          </Txt>
                        );
                      })}
                      <Txt style={{ width: 80, textAlign: 'right', fontWeight: '700' }}>{qtyToString(i.total)}</Txt>
                    </Row>
                  ))}
                </View>
              </ScrollView>
              <Txt v="small">Sales and purchases count against the branch that made them. Stock from before branches belongs to {branches[0]?.name}.</Txt>
            </Section>
          </>
        )}
      </Loader>
      {!!transfers.data?.length && (
        <Section title="Transfers">
          {transfers.data.map((t) => (
            <Card key={t.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '700' }}>
                  {t.number} · {t.fromName} → {t.toName}
                </Txt>
                <Txt v="small">{fd(t.date)}</Txt>
              </Row>
              <Txt v="small">
                {t.lines.map((l) => `${qtyToString(l.qty)} × ${l.name}`).join(', ')}
                {t.note ? ` · ${t.note}` : ''} · {t.byName}
              </Txt>
            </Card>
          ))}
        </Section>
      )}
      <Sheet visible={!!form} title="Send stock" onClose={() => setForm(null)}>
        {form && (
          <>
            <Row gap={10}>
              <View style={{ flex: 1 }}>
                <Select label="From" placeholder="Branch" value={nameOf(form.fromId)} items={branches} getKey={(b) => b.id} getLabel={(b) => b.name} onSelect={(b) => setForm({ ...form, fromId: b.id })} />
              </View>
              <View style={{ flex: 1 }}>
                <Select label="To" placeholder="Branch" value={nameOf(form.toId)} items={branches.filter((b) => b.id !== form.fromId)} getKey={(b) => b.id} getLabel={(b) => b.name} onSelect={(b) => setForm({ ...form, toId: b.id })} />
              </View>
            </Row>
            <Select<BranchStock>
              label="Add an item"
              placeholder="Choose an item"
              value=""
              items={(stock.data?.items ?? []).filter((i) => (i.byBranch[form.fromId] ?? 0) > 0 && !form.lines.some((l) => l.itemId === i.itemId))}
              getKey={(i) => i.itemId}
              getLabel={(i) => i.name}
              getSub={(i) => `${qtyToString(i.byBranch[form.fromId] ?? 0)} at ${nameOf(form.fromId)}`}
              onSelect={(i) => setForm({ ...form, lines: [...form.lines, { itemId: i.itemId, name: i.name, qty: '1' }] })}
            />
            {form.lines.map((l, k) => (
              <Row key={l.itemId} gap={8}>
                <Txt style={{ flex: 1 }}>{l.name}</Txt>
                <Field style={{ width: 90 }} label="Qty" keyboardType="decimal-pad" value={l.qty} onChangeText={(v) => setForm({ ...form, lines: form.lines.map((x, j) => (j === k ? { ...x, qty: v } : x)) })} />
                <IconBtn icon="trash-outline" label={`Remove ${l.name}`} onPress={() => setForm({ ...form, lines: form.lines.filter((_, j) => j !== k) })} />
              </Row>
            ))}
            <Field label="Note" value={form.note} onChangeText={(v) => setForm({ ...form, note: v })} placeholder="Weekend stock" />
            <Btn icon="swap-horizontal-outline" title="Send" onPress={send} loading={busy} disabled={!form.lines.length || form.fromId === form.toId} />
          </>
        )}
      </Sheet>
    </Screen>
  );
}
