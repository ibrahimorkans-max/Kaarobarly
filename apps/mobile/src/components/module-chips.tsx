import Ionicons from '@expo/vector-icons/Ionicons';
import { Text, View } from 'react-native';
import { useTheme } from '@/lib/app-context';
import { MODULE_INFO, MODULE_SHORT, presetModules, type BusinessType, type ModuleKey } from '@/lib/shared';
import type { IconName } from './ui';

/** The modules a business type comes with (or a given list), as small chips. */
export function ModuleChips({ type, modules, max, active }: { type?: BusinessType; modules?: ModuleKey[]; max?: number; active?: boolean }) {
  const th = useTheme();
  const list = modules ?? (type ? presetModules(type) : []);
  const shown = max ? list.slice(0, max) : list;
  const more = list.length - shown.length;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
      {shown.map((m) => (
        <View
          key={m}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: 999,
            backgroundColor: active ? th.primarySoft : th.input,
          }}>
          <Ionicons name={MODULE_INFO[m].icon as IconName} size={11} color={active ? th.primary : th.sub} />
          <Text style={{ fontSize: 11, fontWeight: '600', color: active ? th.primary : th.sub }}>{MODULE_SHORT[m]}</Text>
        </View>
      ))}
      {more > 0 && <Text style={{ fontSize: 11, fontWeight: '700', color: th.sub, alignSelf: 'center' }}>+{more} more</Text>}
    </View>
  );
}
