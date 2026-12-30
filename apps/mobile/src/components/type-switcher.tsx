import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { useAuth, useTheme, useToast } from '@/lib/app-context';
import { MODULES, MODULE_INFO, PRESETS, workspaceFromPreset, type BusinessType, type Workspace } from '@/lib/shared';
import { setWorkspace, useWorkspace } from '@/lib/workspace';
import { ModuleChips } from './module-chips';
import { Sheet, Txt, type IconName } from './ui';
import { TijarSpinner } from './tijar-loader';

/**
 * The business type in use, and a switch to the account's other types (each keeps its own
 * modules, wording and fields). Hidden when the account has only one type.
 */
export function TypeSwitcher({ compact }: { compact?: boolean }) {
  const th = useTheme();
  const toast = useToast();
  const { can } = useAuth();
  const { ws } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<BusinessType | null>(null);
  if (!ws.configured || ws.types.length < 2) return null;
  const cur = PRESETS[ws.businessType];

  async function pick(type: BusinessType) {
    if (type === ws.businessType) return setOpen(false);
    setBusy(type);
    try {
      setWorkspace(await api<Workspace>('/workspace/switch', { body: { businessType: type } }));
      setOpen(false);
      toast(`Switched to ${PRESETS[type].name}`);
      router.navigate('/');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Business type: ${cur.name}. Switch`}
        onPress={() => setOpen(true)}
        style={({ pressed, hovered }: any) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          height: compact ? 36 : 44,
          paddingHorizontal: compact ? 10 : 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: th.border,
          backgroundColor: pressed || hovered ? th.primarySoft : th.bg,
          justifyContent: compact ? 'center' : 'flex-start',
        })}>
        <Ionicons name={cur.icon as IconName} size={18} color={th.primary} />
        {!compact && (
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: th.sub, fontSize: 10.5, fontWeight: '700', letterSpacing: 0.4 }}>
              BUSINESS
            </Text>
            <Text numberOfLines={1} style={{ color: th.text, fontSize: 14, fontWeight: '800' }}>
              {cur.name}
            </Text>
          </View>
        )}
        <Ionicons name="swap-vertical" size={16} color={th.sub} />
      </Pressable>
      <Sheet visible={open} title="Switch business" onClose={() => setOpen(false)}>
        <View style={{ gap: 8 }}>
          {ws.types.map((type) => {
            const p = PRESETS[type];
            const on = type === ws.businessType;
            return (
              <Pressable
                key={type}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={p.name}
                disabled={!!busy || !can('businesses.manage')}
                onPress={() => pick(type)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  padding: 14,
                  borderRadius: 14,
                  borderWidth: 1.5,
                  borderColor: on ? th.primary : th.border,
                  backgroundColor: on || pressed ? th.primarySoft : th.card,
                })}>
                <Ionicons name={p.icon as IconName} size={22} color={on ? th.primary : th.sub} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Txt style={{ fontWeight: '800' }}>{p.name}</Txt>
                  <Txt v="small">{on ? 'In use now' : 'Switch: its modules turn on by themselves'}</Txt>
                  <ModuleChips modules={MODULES.filter((m) => !MODULE_INFO[m].core && (on ? ws.modules[m] : (ws.editions[type]?.modules ?? workspaceFromPreset(type).modules)[m]))} max={6} active={on} />
                </View>
                {busy === type ? <TijarSpinner size={22} color={th.primary} /> : on ? <Ionicons name="checkmark-circle" size={22} color={th.primary} /> : null}
              </Pressable>
            );
          })}
          {!can('businesses.manage') && <Txt v="small">Only the owner or a manager can switch.</Txt>}
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setOpen(false);
              router.push('/editions');
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, justifyContent: 'center' }}>
            <Ionicons name="add-circle-outline" size={18} color={th.primary} />
            <Txt color={th.primary} style={{ fontWeight: '700' }}>
              Add another business type
            </Txt>
          </Pressable>
        </View>
      </Sheet>
    </>
  );
}
