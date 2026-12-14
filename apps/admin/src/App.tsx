import { useState } from 'react';
import type { PublicConfig, User } from '@app/shared';
import { GoogleSignIn, useAnalytics, useLoad, useToken } from '@app/web';
import { api } from './api';
import { BookingsScreen } from './screens/Bookings';
import { DriversScreen } from './screens/Drivers';
import { LiveScreen } from './screens/Live';
import { PayablesScreen } from './screens/Payables';
import { PricingScreen } from './screens/Pricing';

const TABS = [
  ['live', 'Live'],
  ['drivers', 'Drivers'],
  ['bookings', 'All bookings'],
  ['payables', 'Driver payables'],
  ['pricing', 'Pricing'],
] as const;
type Tab = (typeof TABS)[number][0];

export function App() {
  const token = useToken(api);
  const config = useLoad(() => api.get<PublicConfig>('/api/config'), []);
  const me = useLoad(async () => (token ? (await api.get<{ user: User }>('/api/me')).user : null), [token]);
  const [tab, setTab] = useState<Tab>('live');
  useAnalytics('admin', config.data, token ? me.data : null);

  if (!config.data) return <div className="center muted">{config.error ?? 'Loading…'}</div>;

  if (!token) {
    return (
      <div className="app">
        <div className="center">
          <h1>Ops dashboard</h1>
          <p className="muted">Sign in with an admin Google account.</p>
          <GoogleSignIn api={api} role="admin" config={config.data} />
        </div>
      </div>
    );
  }

  return (
    <>
      <header className="top">
        <h1>Ops · {config.data.serviceArea.name}</h1>
        <div className="row">
          <span>{me.data?.name}</span>
          <button className="small" onClick={() => api.setToken(null)}>
            Sign out
          </button>
        </div>
      </header>
      <main className="app wide">
        <nav className="side">
          {TABS.map(([key, label]) => (
            <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </nav>
        {tab === 'live' && <LiveScreen token={token} config={config.data} />}
        {tab === 'drivers' && <DriversScreen />}
        {tab === 'bookings' && <BookingsScreen />}
        {tab === 'payables' && <PayablesScreen />}
        {tab === 'pricing' && <PricingScreen onSaved={config.reload} />}
      </main>
    </>
  );
}
