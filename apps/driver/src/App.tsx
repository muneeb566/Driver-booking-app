import { useState } from 'react';
import type { DriverProfile, PublicConfig, User } from '@app/shared';
import { PhoneOtpForm, useLiveEvents, useLoad, useToken } from '@app/web';
import { api } from './api';
import { EarningsScreen } from './screens/Earnings';
import { HomeScreen } from './screens/Home';
import { OnboardingScreen } from './screens/Onboarding';
import { TripsScreen } from './screens/Trips';

type Tab = 'home' | 'trips' | 'earnings';
export interface Me {
  user: User;
  driver: DriverProfile;
}

export function App() {
  const token = useToken(api);
  const config = useLoad(() => api.get<PublicConfig>('/api/config'), []);
  const me = useLoad(async () => (token ? api.get<Me>('/api/me') : null), [token]);
  const [tab, setTab] = useState<Tab>('home');
  useLiveEvents(token, ['driver:status'], () => me.reload());

  if (!token) {
    return (
      <div className="app">
        <div className="center">
          <h1>Drive with us</h1>
          <p className="muted">Sign in with your mobile number to start earning.</p>
          <div className="card" style={{ width: '100%', textAlign: 'left' }}>
            <PhoneOtpForm
              submitLabel="Sign in"
              onSend={(phone) => api.post('/api/auth/driver/otp', { phone })}
              onVerify={async (phone, code) => {
                const r = await api.post<{ token: string }>('/api/auth/driver/verify', { phone, code });
                api.setToken(r.token);
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  if (!me.data || !config.data) return <div className="center muted">{me.error ?? config.error ?? 'Loading…'}</div>;
  const { driver } = me.data;

  const signOut = (
    <button className="small" onClick={() => api.setToken(null)}>
      Sign out
    </button>
  );

  if (driver.status !== 'approved') {
    return (
      <>
        <header className="top">
          <h1>Partner</h1>
          {signOut}
        </header>
        <main className="app" style={{ paddingBottom: '2rem' }}>
          {driver.status === 'pending' && (
            <div className="center">
              <h1>Profile under review</h1>
              <p className="muted">We're checking your documents. We'll notify you here once you're approved.</p>
            </div>
          )}
          {driver.status === 'suspended' && (
            <div className="center">
              <h1>Account suspended</h1>
              <p className="muted">{driver.reviewNote ?? 'Please contact support.'}</p>
            </div>
          )}
          {(driver.status === 'draft' || driver.status === 'rejected') && <OnboardingScreen me={me.data} onChange={me.reload} />}
        </main>
      </>
    );
  }

  return (
    <>
      <header className="top">
        <h1>{me.data.user.name ?? 'Partner'}</h1>
        {signOut}
      </header>
      <main className="app">
        {tab === 'home' && <HomeScreen token={token} me={me.data} config={config.data} onProfileChange={me.reload} />}
        {tab === 'trips' && <TripsScreen />}
        {tab === 'earnings' && <EarningsScreen />}
      </main>
      <nav className="tabs">
        {(
          [
            ['home', 'Home'],
            ['trips', 'Trips'],
            ['earnings', 'Earnings'],
          ] as const
        ).map(([key, label]) => (
          <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>
            {label}
          </button>
        ))}
      </nav>
    </>
  );
}
