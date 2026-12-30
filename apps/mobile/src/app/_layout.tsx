import { DarkTheme, DefaultTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SplashReveal } from '@/components/splash';
import { Sidebar } from '@/components/sidebar';
import { useWide } from '@/components/responsive';
import { NavBar, NavTracker } from '@/components/nav-bar';
import { SyncBanner } from '@/components/sync-ui';
import { Loading } from '@/components/ui';
import { AppProviders, useAuth, useTheme } from '@/lib/app-context';
import { LockProvider } from '@/lib/lock';
import { useLang } from '@/lib/i18n';
import { usePush } from '@/lib/push';

function Navigation() {
  const { user, ready } = useAuth();
  const t = useTheme();
  const wide = useWide();
  // the customer display faces the customer: no menu beside it
  const bare = usePathname() === '/pos/display';
  usePush(!!user);
  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center' }}>
        <Loading />
      </View>
    );
  }
  const base = t.dark ? DarkTheme : DefaultTheme;
  return (
    <ThemeProvider value={{ ...base, colors: { ...base.colors, background: t.bg, card: t.card, text: t.text, border: t.border, primary: t.primary } }}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      {!user && <SyncBanner />}
      <NavTracker />
      <View style={{ flex: 1, flexDirection: 'row' }}>
      {wide && !!user && !bare && <Sidebar />}
      <View style={{ flex: 1 }}>
      <Stack
        screenOptions={{
          header: ({ options }) => <NavBar title={typeof options.title === 'string' ? options.title : undefined} />,
          headerStyle: { backgroundColor: t.card },
          headerTintColor: t.text,
          headerTitleStyle: { fontWeight: '700' },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: t.bg },
        }}>
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="invoice/new" options={{ title: 'Create Invoice' }} />
          <Stack.Screen name="invoice/[id]" options={{ title: 'Invoice' }} />
          <Stack.Screen name="client/[id]" options={{ title: 'Client' }} />
          <Stack.Screen name="client/edit" options={{ title: 'Client' }} />
          <Stack.Screen name="payment/new" options={{ title: 'Record Payment' }} />
          <Stack.Screen name="payment/[id]" options={{ title: 'Receipt' }} />
          <Stack.Screen name="business/edit" options={{ title: 'Business Profile' }} />
          <Stack.Screen name="businesses" options={{ title: 'Business Profiles' }} />
          <Stack.Screen name="services" options={{ title: 'Services & Products' }} />
          <Stack.Screen name="payments" options={{ title: 'Payments & Receipts' }} />
          <Stack.Screen name="installments" options={{ title: 'Installments' }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen name="clients" options={{ title: 'Clients' }} />
          <Stack.Screen name="quotations" options={{ title: 'Quotations' }} />
          <Stack.Screen name="proposals" options={{ title: 'Project proposals' }} />
          <Stack.Screen name="editions" options={{ title: 'Business types' }} />
          <Stack.Screen name="proposal/[id]" options={{ title: 'Proposal' }} />
          <Stack.Screen name="quotation/new" options={{ title: 'New Quotation' }} />
          <Stack.Screen name="quotation/[id]" options={{ title: 'Quotation' }} />
          <Stack.Screen name="recurring/index" options={{ title: 'Recurring Invoices' }} />
          <Stack.Screen name="recurring/new" options={{ title: 'New Recurring Invoice' }} />
          <Stack.Screen name="recurring/[id]" options={{ title: 'Recurring Invoice' }} />
          <Stack.Screen name="reports" options={{ title: 'Reports' }} />
          <Stack.Screen name="accounts" options={{ title: 'Cash & Bank Accounts' }} />
          <Stack.Screen name="cashbook" options={{ title: 'Daily Cashbook' }} />
          <Stack.Screen name="statements" options={{ title: 'Profit & Loss · Cash Flow' }} />
          <Stack.Screen name="rates" options={{ title: 'Exchange Rates' }} />
          <Stack.Screen name="purchase/new" options={{ title: 'New Purchase' }} />
          <Stack.Screen name="purchase/[id]" options={{ title: 'Purchase' }} />
          <Stack.Screen name="payables" options={{ title: 'Unpaid purchases' }} />
          <Stack.Screen name="sync" options={{ title: 'Sync & Offline' }} />
          <Stack.Screen name="setup" options={{ title: 'Set up your business' }} />
          <Stack.Screen name="workspace" options={{ title: 'Business setup' }} />
          <Stack.Screen name="custom-fields" options={{ title: 'Custom fields' }} />
          <Stack.Screen name="buying" options={{ title: 'Buying' }} />
          <Stack.Screen name="suppliers" options={{ title: 'Suppliers' }} />
          <Stack.Screen name="supplier/[id]" options={{ title: 'Supplier' }} />
          <Stack.Screen name="verify" options={{ headerShown: false }} />
          <Stack.Screen name="admin/integrations" options={{ title: 'Integrations' }} />
          <Stack.Screen name="admin/website" options={{ title: 'Website' }} />
          <Stack.Screen name="admin/leads" options={{ title: 'Website leads' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
          <Stack.Screen name="printers" options={{ title: 'Printers' }} />
          <Stack.Screen name="admin/push" options={{ title: 'Push notifications' }} />
          <Stack.Screen name="developer" options={{ title: 'Developers' }} />
          <Stack.Screen name="admin/partners" options={{ title: 'Partners' }} />
          <Stack.Screen name="admin/editions" options={{ title: 'Business types' }} />
          <Stack.Screen name="insights" options={{ title: 'Insights' }} />
          <Stack.Screen name="attendance" options={{ title: 'Attendance' }} />
          <Stack.Screen name="leaderboard" options={{ title: 'Targets & commission' }} />
          <Stack.Screen name="cashiers" options={{ title: 'Cashier performance' }} />
          <Stack.Screen name="activity" options={{ title: 'Activity' }} />
          <Stack.Screen name="tax" options={{ title: 'Tax centre' }} />
          <Stack.Screen name="reconcile" options={{ title: 'Bank reconciliation' }} />
          <Stack.Screen name="profit" options={{ title: 'Profit' }} />
          <Stack.Screen name="restaurant/index" options={{ title: 'Restaurant' }} />
          <Stack.Screen name="restaurant/order" options={{ title: 'Order' }} />
          <Stack.Screen name="restaurant/kitchen" options={{ title: 'Kitchen' }} />
          <Stack.Screen name="appointments" options={{ title: 'Appointments' }} />
          <Stack.Screen name="press/index" options={{ title: 'Printing press' }} />
          <Stack.Screen name="press/jobs" options={{ title: 'Print jobs' }} />
          <Stack.Screen name="press/job" options={{ title: 'Print job' }} />
          <Stack.Screen name="press/orders" options={{ title: 'Print orders' }} />
          <Stack.Screen name="press/order" options={{ title: 'Print order' }} />
          <Stack.Screen name="press/new" options={{ title: 'New print order' }} />
          <Stack.Screen name="press/products" options={{ title: 'Products & prices' }} />
          <Stack.Screen name="press/product" options={{ title: 'Product' }} />
          <Stack.Screen name="press/estimate" options={{ title: 'Estimate a job' }} />
          <Stack.Screen name="press/quotes" options={{ title: 'Quotations' }} />
          <Stack.Screen name="press/quote" options={{ title: 'Quotation' }} />
          <Stack.Screen name="press/vendors" options={{ title: 'Vendors' }} />
          <Stack.Screen name="press/vendor-orders" options={{ title: 'Vendor orders' }} />
          <Stack.Screen name="press/vendor-order" options={{ title: 'Vendor order' }} />
          <Stack.Screen name="press/schedule" options={{ title: 'Work plan' }} />
          <Stack.Screen name="press/challans" options={{ title: 'Deliveries' }} />
          <Stack.Screen name="press/plates" options={{ title: 'Plates & dies' }} />
          <Stack.Screen name="press/approvals" options={{ title: 'Press approvals' }} />
          <Stack.Screen name="press/reports" options={{ title: 'Press reports' }} />
          <Stack.Screen name="press/settings" options={{ title: 'Press settings' }} />
          <Stack.Screen name="tailor/index" options={{ title: 'Tailoring' }} />
          <Stack.Screen name="tailor/measure" options={{ title: 'Measurement Studio' }} />
          <Stack.Screen name="tailor/book" options={{ title: 'Measurement book' }} />
          <Stack.Screen name="tailor/orders" options={{ title: 'Stitching orders' }} />
          <Stack.Screen name="tailor/order" options={{ title: 'Order' }} />
          <Stack.Screen name="tailor/designs" options={{ title: 'Designs' }} />
          <Stack.Screen name="tailor/studio" options={{ title: 'AI Fashion Studio' }} />
          <Stack.Screen name="tailor/calendar" options={{ title: 'Delivery calendar' }} />
          <Stack.Screen name="tailor/settings" options={{ title: 'Tailoring settings' }} />
          <Stack.Screen name="loyalty" options={{ title: 'Loyalty & gift cards' }} />
          <Stack.Screen name="promotions" options={{ title: 'Promotions' }} />
          <Stack.Screen name="shop" options={{ title: 'Online shop' }} />
          <Stack.Screen name="labels/index" options={{ title: 'Print labels' }} />
          <Stack.Screen name="labels/designer" options={{ title: 'Label design' }} />
          <Stack.Screen name="pos/shift" options={{ title: 'Shift report' }} />
          <Stack.Screen name="pos/shifts" options={{ title: 'Shifts' }} />
          <Stack.Screen name="pos/returns" options={{ title: 'Returns' }} />
          <Stack.Screen name="stock/reorder" options={{ title: 'Reorder slip' }} />
          <Stack.Screen name="stock/expiry" options={{ title: 'Expiry' }} />
          <Stack.Screen name="stock/alerts" options={{ title: 'Stock alerts' }} />
          <Stack.Screen name="stock/index" options={{ title: 'Stock' }} />
          <Stack.Screen name="stock/[id]" options={{ title: 'Stock' }} />
          <Stack.Screen name="request/[id]" options={{ title: 'Purchase request' }} />
          <Stack.Screen name="order/[id]" options={{ title: 'Purchase order' }} />
          <Stack.Screen name="receipt/[id]" options={{ title: 'Goods received' }} />
          <Stack.Screen name="cheques" options={{ title: 'Cheques' }} />
          <Stack.Screen name="loans" options={{ title: 'Loans' }} />
          <Stack.Screen name="loan/[id]" options={{ title: 'Loan' }} />
          <Stack.Screen name="budgets" options={{ title: 'Budgets' }} />
          <Stack.Screen name="calendar" options={{ title: 'Bills calendar' }} />
          <Stack.Screen name="forecast" options={{ title: 'Cash forecast · Balance sheet' }} />
          <Stack.Screen name="day-close" options={{ title: 'Day close' }} />
          <Stack.Screen name="collections" options={{ title: 'Collections' }} />
          <Stack.Screen name="team" options={{ title: 'Team' }} />
          <Stack.Screen name="roles" options={{ title: 'Custom roles' }} />
          <Stack.Screen name="growth" options={{ title: 'Customers & growth' }} />
          <Stack.Screen name="branches" options={{ title: 'Branches' }} />
          <Stack.Screen name="pos/rules" options={{ title: 'Counter rules' }} />
          <Stack.Screen name="pos/display" options={{ title: 'Customer display', headerShown: false }} />
          <Stack.Screen name="employees" options={{ title: 'Employees' }} />
          <Stack.Screen name="payroll/index" options={{ title: 'Payroll' }} />
          <Stack.Screen name="payroll/[id]" options={{ title: 'Payroll' }} />
          <Stack.Screen name="claims" options={{ title: 'Expense claims' }} />
          <Stack.Screen name="approvals" options={{ title: 'Approvals' }} />
          <Stack.Screen name="assistant" options={{ title: 'Ask Tijar' }} />
          <Stack.Screen name="quick-entry" options={{ title: 'Quick entry' }} />
          <Stack.Screen name="automation" options={{ title: 'Automation' }} />
          <Stack.Screen name="alerts" options={{ title: 'Alerts' }} />
          <Stack.Screen name="plan" options={{ title: 'Plan & usage' }} />
          <Stack.Screen name="admin/index" options={{ title: 'Tijar SaaS' }} />
          <Stack.Screen name="admin/accounts" options={{ title: 'Accounts & plans' }} />
          <Stack.Screen name="admin/signin" options={{ title: 'Login & sign-up' }} />
          <Stack.Screen name="admin/ai" options={{ title: 'AI service' }} />
        </Stack.Protected>
        <Stack.Protected guard={!user}>
          <Stack.Screen name="login" options={{ headerShown: false }} />
          <Stack.Screen name="signup" options={{ headerShown: false }} />
          <Stack.Screen name="forgot" options={{ headerShown: false }} />
          <Stack.Screen name="social" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade' }} />
        </Stack.Protected>
      </Stack>
      </View>
      </View>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  const [splash, setSplash] = useState(true);
  // changing the app language redraws every screen with the new words
  const lang = useLang();
  return (
    <SafeAreaProvider>
      <AppProviders>
        <LockProvider>
          <Navigation key={lang} />
        </LockProvider>
      </AppProviders>
      {splash && <SplashReveal onDone={() => setSplash(false)} />}
    </SafeAreaProvider>
  );
}
