import Ionicons from '@expo/vector-icons/Ionicons';
import { router, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, ScrollView, Text, View, type ViewStyle } from 'react-native';
import { useAuth, useTheme } from '@/lib/app-context';
import { tr } from '@/lib/i18n';
import type { ModuleKey, TermKey } from '@/lib/shared';
import { floorLogin } from '@/lib/press';
import { local } from '@/lib/storage';
import { useWorkspace } from '@/lib/workspace';
import { AnimatedMark } from './animated-mark';
import { softInset, softShadow, useNavStyle } from './styles-kit';
import { TypeSwitcher } from './type-switcher';
import { Wordmark } from './logo';
import type { IconName } from './ui';

type Item = { icon: IconName; title: string; href: string; mod?: ModuleKey; admin?: boolean };
type Group = { title: string; items: Item[] };

/** Every page, grouped the way a desktop business app reads, in this business's own words. */
function groups(t: (k: TermKey) => string): Group[] {
  return [
    {
      title: 'Sell',
      items: [
        { icon: 'grid-outline', title: 'Home', href: '/' },
        { icon: 'scan-outline', title: 'POS counter', href: '/pos', mod: 'pos' },
        { icon: 'restaurant-outline', title: 'Restaurant', href: '/restaurant', mod: 'restaurant' },
        { icon: 'cut-outline', title: 'Tailoring', href: '/tailor', mod: 'tailoring' },
        { icon: 'list-outline', title: 'Stitching orders', href: '/tailor/orders', mod: 'tailoring' },
        { icon: 'body-outline', title: 'Measurements', href: '/tailor/book', mod: 'tailoring' },
        { icon: 'color-palette-outline', title: 'Designs', href: '/tailor/designs', mod: 'tailoring' },
        { icon: 'sparkles-outline', title: 'AI Fashion Studio', href: '/tailor/studio', mod: 'tailoring' },
        { icon: 'print-outline', title: 'Printing press', href: '/press', mod: 'press' },
        { icon: 'receipt-outline', title: 'Print orders', href: '/press/orders', mod: 'press' },
        { icon: 'layers-outline', title: 'Print jobs', href: '/press/jobs', mod: 'press' },
        { icon: 'reader-outline', title: 'Press quotations', href: '/press/quotes', mod: 'press' },
        { icon: 'today-outline', title: 'Work plan', href: '/press/schedule', mod: 'press' },
        { icon: 'color-fill-outline', title: 'Products & prices', href: '/press/products', mod: 'press' },
        { icon: 'document-text-outline', title: t('invoices'), href: '/invoices' },
        { icon: 'document-outline', title: t('quotations'), href: '/quotations', mod: 'quotations' },
        { icon: 'briefcase-outline', title: 'Proposals', href: '/proposals', mod: 'quotations' },
        { icon: 'people-outline', title: t('clients'), href: '/clients' },
        { icon: 'megaphone-outline', title: 'Growth', href: '/growth' },
        { icon: 'cash-outline', title: 'Payments', href: '/payments', mod: 'payments' },
        { icon: 'alarm-outline', title: 'Collections', href: '/collections' },
        { icon: 'repeat-outline', title: 'Recurring', href: '/recurring', mod: 'recurring' },
        { icon: 'pricetags-outline', title: t('items'), href: '/services' },
      ],
    },
    {
      title: 'Buy & stock',
      items: [
        { icon: 'bag-handle-outline', title: t('purchases'), href: '/purchases', mod: 'purchases' },
        { icon: 'time-outline', title: 'Unpaid purchases', href: '/payables', mod: 'purchases' },
        { icon: 'cart-outline', title: 'Buying', href: '/buying', mod: 'purchases' },
        { icon: 'storefront-outline', title: t('suppliers'), href: '/suppliers', mod: 'purchases' },
        { icon: 'cube-outline', title: 'Stock', href: '/stock', mod: 'inventory' },
        { icon: 'git-network-outline', title: 'Branches', href: '/branches', mod: 'inventory' },
      ],
    },
    {
      title: 'Money',
      items: [
        { icon: 'stats-chart-outline', title: 'Finance', href: '/finance', mod: 'finance' },
        { icon: 'wallet-outline', title: 'Accounts', href: '/accounts', mod: 'accounts' },
        { icon: 'book-outline', title: 'Cashbook', href: '/cashbook', mod: 'accounts' },
        { icon: 'card-outline', title: 'Cheques', href: '/cheques', mod: 'cheques' },
        { icon: 'git-compare-outline', title: 'Loans', href: '/loans', mod: 'loans' },
        { icon: 'pie-chart-outline', title: 'Budgets', href: '/budgets', mod: 'budgets' },
        { icon: 'lock-closed-outline', title: 'Day close', href: '/day-close', mod: 'dayClose' },
      ],
    },
    {
      title: 'Reports',
      items: [
        { icon: 'trending-up-outline', title: 'Profit & Loss', href: '/statements', mod: 'reports' },
        { icon: 'bar-chart-outline', title: 'Reports', href: '/reports', mod: 'reports' },
        { icon: 'analytics-outline', title: 'Forecast', href: '/forecast', mod: 'reports' },
        { icon: 'notifications-outline', title: 'Alerts', href: '/alerts' },
        { icon: 'calendar-number-outline', title: 'Calendar', href: '/calendar' },
      ],
    },
    {
      title: 'Team',
      items: [
        { icon: 'calculator-outline', title: 'Payroll', href: '/payroll', mod: 'payroll' },
        { icon: 'receipt-outline', title: 'Claims', href: '/claims', mod: 'expenseClaims' },
        { icon: 'checkmark-done-circle-outline', title: 'Approvals', href: '/approvals' },
      ],
    },
    {
      title: 'Setup',
      items: [
        { icon: 'business-outline', title: 'Businesses', href: '/businesses' },
        { icon: 'options-outline', title: 'Business setup', href: '/workspace' },
        { icon: 'layers-outline', title: 'Business types', href: '/editions' },
        { icon: 'settings-outline', title: 'Settings', href: '/settings' },
        { icon: 'apps-outline', title: 'All tools', href: '/more' },
        { icon: 'shield-checkmark-outline', title: 'Tijar SaaS', href: '/admin', admin: true },
      ],
    },
  ];
}

/** What a press login without prices may open. */
const FLOOR_PAGES = ['/', '/press', '/press/jobs', '/press/schedule', '/stock', '/claims', '/settings', '/more'];
const COLLAPSED_KEY = 'tijar.sidebarCollapsed';

/** The desktop sidebar: logo, a "new invoice" button, every page in groups, and who is signed in. */
export function Sidebar() {
  const th = useTheme();
  const pathname = usePathname();
  const { user, can } = useAuth();
  const { t, on } = useWorkspace();
  const floor = floorLogin(can);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    local.get<boolean>(COLLAPSED_KEY).then((v) => setCollapsed(!!v)).catch(() => {});
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      void local.set(COLLAPSED_KEY, !c).catch(() => {});
      return !c;
    });
  };
  // the tailoring and press homes have their own pages listed beside them, so they light up only on themselves
  const active = (href: string) => (href === '/' || href === '/tailor' || href === '/press' ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));
  const width = collapsed ? 76 : 248;
  // the sidebar follows the bottom-bar style chosen in Settings (or matching the Home dashboard)
  const [, look] = useNavStyle();
  const glass = look === 'glass';
  const fg = glass ? '#fff' : th.text;
  const sub = glass ? 'rgba(255,255,255,0.74)' : th.sub;
  const line = glass ? 'rgba(255,255,255,0.25)' : th.border;
  const accent = glass ? '#fff' : look === 'floating' ? th.onPrimary : th.primary;
  const activeBg = glass ? 'rgba(255,255,255,0.22)' : look === 'floating' ? th.primary : look === 'neumorph' ? th.bg : th.primarySoft;
  const hoverBg = glass ? 'rgba(255,255,255,0.12)' : th.neutralSoft;
  const activeExtra: ViewStyle = look === 'neumorph' ? ({ boxShadow: softInset(th) } as ViewStyle) : look === 'floating' ? ({ boxShadow: '0 6px 14px rgba(15,138,111,0.3)' } as ViewStyle) : {};

  return (
    <Panel look={look} width={width}>
      <View style={{ height: 62, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: collapsed ? 0 : 18, justifyContent: collapsed ? 'center' : 'flex-start' }}>
        <Pressable accessibilityRole="link" accessibilityLabel="Tijar home" onPress={() => router.navigate('/')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <AnimatedMark size={32} />
          {!collapsed && <Wordmark height={18} onDark={th.dark || glass} />}
        </Pressable>
      </View>

      <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
        <TypeSwitcher compact={collapsed} />
      </View>

      {can('invoices.create') && (
        <View style={{ paddingHorizontal: collapsed ? 14 : 14, paddingBottom: 10 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`New ${t('invoice')}`}
            onPress={() => router.navigate('/invoice/new')}
            style={({ pressed, hovered }: any) => ({
              height: 44,
              borderRadius: 14,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              backgroundColor: glass ? '#fff' : th.primary,
              opacity: pressed ? 0.85 : 1,
              transform: [{ translateY: hovered ? -1 : 0 }],
              boxShadow: look === 'neumorph' ? softShadow(th, 5) : '0 6px 16px rgba(15,138,111,0.3)',
            }) as any}>
            <Ionicons name="add" size={20} color={glass ? '#6D5DFC' : th.onPrimary} />
            {!collapsed && <Text style={{ color: glass ? '#6D5DFC' : th.onPrimary, fontWeight: '800', fontSize: 15 }}>{tr(`New ${t('invoice')}`)}</Text>}
          </Pressable>
        </View>
      )}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 10, paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
        {groups(t).map((g) => {
          const items = g.items.filter((i) => (!i.mod || on(i.mod)) && (!i.admin || user?.isPlatformAdmin) && (!floor || (FLOOR_PAGES.includes(i.href) && (i.href !== '/stock' || can('stock.manage')))));
          if (!items.length) return null;
          return (
            <View key={g.title} style={{ marginTop: 10 }}>
              {collapsed ? (
                <View style={{ height: 1, backgroundColor: line, marginHorizontal: 12, marginBottom: 6 }} />
              ) : (
                <Text style={{ color: sub, fontSize: 11, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', paddingHorizontal: 12, marginBottom: 4 }}>{tr(g.title)}</Text>
              )}
              {items.map((i) => {
                const on = active(i.href);
                return (
                  <Pressable
                    key={i.href}
                    accessibilityRole="link"
                    accessibilityLabel={i.title}
                    accessibilityState={{ selected: on }}
                    onPress={() => router.navigate(i.href as never)}
                    style={({ hovered }: any) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      height: 40,
                      borderRadius: look === 'classic' ? 12 : 14,
                      paddingHorizontal: 12,
                      marginVertical: look === 'classic' ? 0 : 1,
                      justifyContent: collapsed ? 'center' : 'flex-start',
                      backgroundColor: on ? activeBg : hovered ? hoverBg : 'transparent',
                      ...(on ? activeExtra : {}),
                    }) as any}>
                    {on && look === 'classic' && <View style={{ position: 'absolute', left: 0, top: 9, bottom: 9, width: 3, borderRadius: 2, backgroundColor: th.primary }} />}
                    <Ionicons name={(on ? i.icon.replace('-outline', '') : i.icon) as IconName} size={19} color={on ? accent : sub} />
                    {!collapsed && (
                      <Text numberOfLines={1} style={{ flex: 1, color: on ? accent : fg, fontWeight: on ? '800' : '600', fontSize: 14 }}>
                        {tr(i.title)}
                      </Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          );
        })}
      </ScrollView>

      <View style={{ borderTopWidth: 1, borderTopColor: line, padding: 10, gap: 6 }}>
        {!collapsed && user && (
          <Pressable accessibilityRole="link" onPress={() => router.navigate('/plan')} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 6 }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: th.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: th.onPrimary, fontWeight: '900' }}>{(user.name || '?').trim().charAt(0).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: fg, fontWeight: '700', fontSize: 13 }}>{user.name}</Text>
              <Text numberOfLines={1} style={{ color: sub, fontSize: 12 }}>{user.tenantName}</Text>
            </View>
          </Pressable>
        )}
        <Pressable accessibilityRole="button" accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onPress={toggle} style={{ height: 34, borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: collapsed ? 'center' : 'flex-start', gap: 8, paddingHorizontal: 10 }}>
          <Ionicons name={collapsed ? 'chevron-forward' : 'chevron-back'} size={18} color={sub} />
          {!collapsed && <Text style={{ color: sub, fontWeight: '600', fontSize: 13 }}>{tr('Collapse')}</Text>}
        </Pressable>
      </View>
    </Panel>
  );
}

/** The sidebar's frame: a plain edge for Classic, a floating rounded panel for the others. */
function Panel({ look, width, children }: { look: string; width: number; children: React.ReactNode }) {
  const th = useTheme();
  if (look === 'classic') return <View style={{ width, backgroundColor: th.card, borderRightWidth: 1, borderRightColor: th.border }}>{children}</View>;
  const box: ViewStyle = { flex: 1, borderRadius: 24, overflow: 'hidden' };
  return (
    <View style={{ width: width + 14, paddingVertical: 12, paddingLeft: 12, paddingRight: 2, backgroundColor: th.bg }}>
      {look === 'glass' ? (
        <View style={[{ flex: 1, borderRadius: 24 }, { boxShadow: '0 12px 30px rgba(109,93,252,0.35)' } as ViewStyle]}>
          <LinearGradient colors={['#6D5DFC', '#A855F7', '#EC4899']} start={{ x: 0, y: 0 }} end={{ x: 0.4, y: 1 }} style={[box, { borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)' }]}>
            <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, height: '40%', backgroundColor: 'rgba(255,255,255,0.10)' }} />
            {children}
          </LinearGradient>
        </View>
      ) : look === 'neumorph' ? (
        <View style={[box, { backgroundColor: th.bg, overflow: 'visible', boxShadow: softShadow(th, 7) } as ViewStyle]}>{children}</View>
      ) : (
        <View
          style={[
            box,
            {
              backgroundColor: th.card,
              borderWidth: look === 'dock' ? 1 : 0,
              borderColor: th.border,
              boxShadow: th.dark ? '0 10px 30px rgba(0,0,0,0.6)' : look === 'dock' ? '0 10px 30px rgba(16,32,80,0.12)' : '0 8px 24px rgba(16,32,80,0.18)',
            } as ViewStyle,
          ]}>
          {children}
        </View>
      )}
    </View>
  );
}
