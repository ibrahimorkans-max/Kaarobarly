import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Btn, Card, Empty, Loader, Row, Screen, SearchBar, Txt, fd } from '@/components/ui';
import { useApi } from '@/lib/api';
import { FIELD_BY_KEY, garmentOf, showMeasure, type MeasurementProfile, type TailorSettings } from '@/lib/shared';

/** The digital measurement book: every customer's measurements, searchable by name, phone or the code on a printed card. */
export default function MeasurementBookScreen() {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const code = /^TIJAR-M:(.+)$/i.exec(debounced.trim())?.[1];
  useEffect(() => {
    if (code) router.replace({ pathname: '/tailor/measure', params: { id: code } });
  }, [code]);
  const list = useApi<MeasurementProfile[]>(`/tailor/measurements?q=${encodeURIComponent(code ? '' : debounced)}`);
  const settings = useApi<TailorSettings>('/tailor/settings');
  const custom = settings.data?.garments ?? [];

  const byClient = new Map<string, MeasurementProfile[]>();
  for (const p of list.data ?? []) byClient.set(p.clientId, [...(byClient.get(p.clientId) ?? []), p]);

  return (
    <Screen onRefresh={list.reload} footer={<Btn icon="add" title="Take measurements" onPress={() => router.push('/tailor/measure')} />}>
      <Stack.Screen options={{ title: 'Measurement book' }} />
      <SearchBar value={q} onChange={setQ} placeholder="Customer name, phone or card code" />
      <Loader loading={list.loading && !list.data} error={list.data ? '' : list.error} onRetry={list.reload}>
        {byClient.size === 0 ? (
          <Empty icon="body-outline" title={debounced ? 'No match' : 'No measurements yet'} hint="Take a customer's measurements on the body diagram; they are kept for every next order." />
        ) : (
          [...byClient.values()].map((ps) => (
            <Card key={ps[0].clientId} style={{ gap: 8 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Txt style={{ fontWeight: '800', fontSize: 16, flex: 1 }}>{ps[0].clientName}</Txt>
                <Btn small kind="ghost" icon="add" title="Garment" onPress={() => router.push({ pathname: '/tailor/measure', params: { clientId: ps[0].clientId } })} />
              </Row>
              {ps.map((p) => {
                const g = garmentOf(p.garment, custom);
                const top = g.fields.filter((k) => p.values[k]).slice(0, 4);
                return (
                  <Card key={p.id} onPress={() => router.push({ pathname: '/tailor/measure', params: { id: p.id } })} label={`${g.name} measurements`} style={{ gap: 2, paddingVertical: 10 }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <Txt style={{ fontWeight: '700' }}>
                        {g.name}
                        {p.name ? ` · ${p.name}` : ''}
                      </Txt>
                      <Txt v="small">{fd(p.updatedAt.slice(0, 10))}</Txt>
                    </Row>
                    <View>
                      <Txt v="small">{top.map((k) => `${FIELD_BY_KEY[k]?.label ?? k} ${showMeasure(p.values[k], p.unit)}`).join(' · ') || 'No values yet'}</Txt>
                    </View>
                  </Card>
                );
              })}
            </Card>
          ))
        )}
      </Loader>
    </Screen>
  );
}
