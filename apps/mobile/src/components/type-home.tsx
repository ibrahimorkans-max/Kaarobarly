import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useAuth, useTheme } from '@/lib/app-context';
import { PRESETS, type BusinessType, type ModuleKey, type TermKey } from '@/lib/shared';
import { useWorkspace } from '@/lib/workspace';
import type { IconName } from './ui';

type Action = { icon: IconName; title: (t: (k: TermKey) => string) => string; href: string; mod?: ModuleKey; perm?: string };

const A = {
  newInvoice: { icon: 'add-circle-outline', title: (t) => `New ${t('invoice').toLowerCase()}`, href: '/invoice/new', perm: 'invoices.create' },
  invoices: { icon: 'document-text-outline', title: (t) => t('invoices'), href: '/invoices' },
  clients: { icon: 'people-outline', title: (t) => t('clients'), href: '/clients' },
  items: { icon: 'pricetags-outline', title: (t) => t('items'), href: '/services' },
  pos: { icon: 'scan-outline', title: () => 'New sale (POS)', href: '/pos', mod: 'pos' },
  stock: { icon: 'cube-outline', title: () => 'Stock', href: '/stock', mod: 'inventory' },
  purchases: { icon: 'bag-handle-outline', title: (t) => t('purchases'), href: '/purchases', mod: 'purchases' },
  dayClose: { icon: 'lock-closed-outline', title: () => 'Day close', href: '/day-close', mod: 'dayClose' },
  collections: { icon: 'alarm-outline', title: () => 'Collections', href: '/collections' },
  cheques: { icon: 'card-outline', title: () => 'Cheques', href: '/cheques', mod: 'cheques' },
  quotations: { icon: 'document-outline', title: (t) => t('quotations'), href: '/quotations', mod: 'quotations' },
  proposals: { icon: 'briefcase-outline', title: () => 'Proposals', href: '/proposals', mod: 'quotations' },
  recurring: { icon: 'repeat-outline', title: () => 'Recurring', href: '/recurring', mod: 'recurring' },
  installments: { icon: 'calendar-number-outline', title: () => 'Installments', href: '/installments', mod: 'installments' },
  appointments: { icon: 'calendar-outline', title: () => 'Appointments', href: '/appointments', mod: 'appointments' },
  restaurant: { icon: 'restaurant-outline', title: () => 'Tables & orders', href: '/restaurant', mod: 'restaurant' },
  kitchen: { icon: 'flame-outline', title: () => 'Kitchen screen', href: '/restaurant/kitchen', mod: 'restaurant' },
  finance: { icon: 'stats-chart-outline', title: () => 'Money in / out', href: '/finance', mod: 'finance' },
  payroll: { icon: 'people-circle-outline', title: () => 'Payroll', href: '/payroll', mod: 'payroll' },
  tailor: { icon: 'cut-outline', title: () => 'Tailoring', href: '/tailor', mod: 'tailoring' },
  press: { icon: 'print-outline', title: () => 'Printing press', href: '/press', mod: 'press' },
} satisfies Record<string, Action>;

/** The shortcuts each kind of business starts its day with. */
const TYPE_ACTIONS: Record<BusinessType, Action[]> = {
  services: [A.newInvoice, A.appointments, A.quotations, A.clients, A.recurring, A.collections],
  retail: [A.pos, A.newInvoice, A.items, A.stock, A.purchases, A.dayClose],
  wholesale: [A.newInvoice, A.collections, A.stock, A.purchases, A.cheques, A.quotations],
  manufacturing: [A.newInvoice, A.stock, A.purchases, A.items, A.quotations, A.payroll],
  restaurant: [A.restaurant, A.kitchen, A.pos, A.items, A.stock, A.dayClose],
  clinic: [A.appointments, A.newInvoice, A.clients, A.pos, A.stock, A.dayClose],
  construction: [A.quotations, A.newInvoice, A.purchases, A.installments, A.cheques, A.payroll],
  transport: [A.newInvoice, A.recurring, A.clients, A.finance, A.cheques, A.payroll],
  education: [A.newInvoice, A.recurring, A.clients, A.installments, A.collections, A.payroll],
  rental: [A.recurring, A.newInvoice, A.clients, A.installments, A.collections, A.cheques],
  freelancer: [A.proposals, A.quotations, A.newInvoice, A.recurring, A.clients, A.collections],
  tailor: [A.tailor],
  press: [A.press],
  other: [A.newInvoice, A.invoices, A.clients, A.items, A.collections, A.finance],
};

/** The main action of the big "+" button for this kind of business. */
export function primaryAction(type: BusinessType, on: (m: ModuleKey) => boolean): { href: string; label: string } {
  if (type === 'tailor' && on('tailoring')) return { href: '/tailor/order', label: 'New stitching order' };
  if (type === 'press' && on('press')) return { href: '/press/new', label: 'New print order' };
  if (type === 'restaurant' && on('restaurant')) return { href: '/restaurant', label: 'New table or order' };
  if ((type === 'retail' || type === 'clinic') && on('pos')) return { href: '/pos', label: 'New sale' };
  return { href: '/invoice/new', label: 'Create invoice' };
}

/** A row of big shortcut tiles for the business type in use (modules that are off are left out). */
export function TypeShortcuts() {
  const th = useTheme();
  const { can } = useAuth();
  const { ws, t, on } = useWorkspace();
  if (!ws.configured) return null;
  const list = TYPE_ACTIONS[ws.businessType].filter((a) => (!a.mod || on(a.mod)) && (!a.perm || can(a.perm as never)));
  // a module switched on outside its usual type still gets a shortcut
  const extra = [on('tailoring') && ws.businessType !== 'tailor' && A.tailor, on('press') && ws.businessType !== 'press' && A.press, on('restaurant') && ws.businessType !== 'restaurant' && A.restaurant].filter(Boolean) as Action[];
  const all = [...list, ...extra.filter((x) => !list.includes(x))].slice(0, 8);
  if (!all.length) return null;
  const p = PRESETS[ws.businessType];
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons name={p.icon as IconName} size={15} color={th.primary} />
        <Text style={{ color: th.sub, fontSize: 12, fontWeight: '800', letterSpacing: 0.4 }}>{p.name.toUpperCase()}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {all.map((a, i) => (
          <Pressable
            key={a.href}
            accessibilityRole="button"
            accessibilityLabel={a.title(t)}
            onPress={() => router.push(a.href as never)}
            style={({ pressed }) => ({
              flexBasis: '30%',
              flexGrow: 1,
              minHeight: 74,
              padding: 10,
              gap: 6,
              borderRadius: 16,
              backgroundColor: i === 0 ? th.primary : th.card,
              borderWidth: i === 0 ? 0 : 1,
              borderColor: th.border,
              opacity: pressed ? 0.8 : 1,
              justifyContent: 'space-between',
            })}>
            <Ionicons name={a.icon} size={22} color={i === 0 ? '#fff' : th.primary} />
            <Text numberOfLines={2} style={{ color: i === 0 ? '#fff' : th.text, fontSize: 13, fontWeight: '700' }}>
              {a.title(t)}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
