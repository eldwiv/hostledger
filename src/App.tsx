import { useEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AuthGate } from './auth/AuthGate';
import { AppShell } from './components/AppShell';
import { useEffectiveTheme } from './components/theme';
import { DataProvider, useData } from './data/DataContext';
import { Bookings } from './pages/Bookings';
import { Charges } from './pages/Charges';
import { Cleaners } from './pages/Cleaners';
import { Dashboard } from './pages/Dashboard';
import { Insights } from './pages/Insights';
import { GoHome, NotFound } from './pages/NotFound';
import { Properties } from './pages/Properties';
import { RecurringCharges } from './pages/RecurringCharges';
import { Settings } from './pages/Settings';
import { Invoices } from './pages/Invoices';
import { InvoiceEditor } from './pages/InvoiceEditor';
import { InvoiceDetail } from './pages/InvoiceDetail';
import { Statement } from './pages/Statement';
import { SyncedBookings } from './pages/SyncedBookings';
import { Taxes } from './pages/Taxes';

const TITLES: Record<string, string> = {
  '/app': 'Dashboard',
  '/app/insights': 'Insights',
  '/app/properties': 'Properties',
  '/app/bookings': 'Bookings',
  '/app/synced': 'Synced bookings',
  '/app/cleaners': 'Cleaners',
  '/app/charges': 'Charges',
  '/app/invoices': 'Invoices',
  '/app/invoices/new': 'New invoice',
  '/app/recurring': 'Recurring charges',
  '/app/taxes': 'Taxes',
  '/app/settings': 'Settings',
};

function RouteEffects() {
  const { pathname } = useLocation();
  const { db } = useData();
  useEffectiveTheme(db?.settings.theme ?? 'system');
  useEffect(() => {
    const key = pathname.replace(/\/$/, '') || '/';
    const t = TITLES[key] ?? (/\/statement$/.test(key) ? 'Statement' : /^\/app\/invoices\//.test(key) ? 'Invoice' : undefined);
    document.title = t ? `${t} · HostLedger` : 'Not found · HostLedger';
    if (pathname.startsWith('/app')) document.getElementById('main')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <AuthGate>
      <DataProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
          <RouteEffects />
          <Routes>
            <Route path="/" element={<GoHome />} />
            <Route path="/app" element={<AppShell />}>
              <Route index element={<Dashboard />} />
              <Route path="insights" element={<Insights />} />
              <Route path="properties" element={<Properties />} />
              <Route path="properties/:id/statement" element={<Statement />} />
              <Route path="bookings" element={<Bookings />} />
              <Route path="synced" element={<SyncedBookings />} />
              <Route path="cleaners" element={<Cleaners />} />
              <Route path="charges" element={<Charges />} />
              <Route path="invoices" element={<Invoices />} />
              <Route path="invoices/new" element={<InvoiceEditor />} />
              <Route path="invoices/:id/edit" element={<InvoiceEditor />} />
              <Route path="invoices/:id" element={<InvoiceDetail />} />
              <Route path="recurring" element={<RecurringCharges />} />
              <Route path="taxes" element={<Taxes />} />
              <Route path="settings" element={<Settings />} />
              <Route path="*" element={<NotFound />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </DataProvider>
    </AuthGate>
  );
}
