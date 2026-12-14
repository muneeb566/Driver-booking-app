import { useState } from 'react';
import type { PublicConfig, User } from '@app/shared';
import { GoogleSignIn, PhoneOtpForm, useAnalytics, useLoad, useToken } from '@app/web';
import { api } from './api';
import { AccountScreen } from './screens/Account';
import { CarsScreen } from './screens/Cars';
import { HomeScreen } from './screens/Home';
import { TripsScreen } from './screens/Trips';

type Tab = 'home' | 'trips' | 'cars' | 'account';

export function App() {
  const token = useToken(api);
  const config = useLoad(() => api.get<PublicConfig>('/api/config'), []);
  const me = useLoad(async () => (token ? (await api.get<{ user: User }>('/api/me')).user : null), [token]);
  const [tab, setTab] = useState<Tab>('home');
  useAnalytics('customer', config.data, token ? me.data : null);

  if (!config.data) {
    return <div className="center">{config.error ? <p className="error">{config.error}</p> : <p className="muted">Loading…</p>}</div>;
  }

  if (!token) {
    return (
      <div className="app">
        <div className="center">
          <h1>Your car. Our driver.</h1>
          <p className="muted">Book a verified driver by the hour, anywhere in {config.data.serviceArea.name}.</p>
          <GoogleSignIn api={api} role="customer" config={config.data} />
        </div>
      </div>
    );
  }

  if (!me.data) return <div className="center muted">{me.error ?? 'Loading…'}</div>;

  if (!me.data.phoneVerified) {
    return (
      <div className="app">
        <div className="card stack">
          <h1>Verify your mobile number</h1>
          <p className="muted">Your driver will call you on this number.</p>
          <PhoneOtpForm
            onSend={(phone) => api.post('/api/me/phone/otp', { phone })}
            onVerify={async (phone, code) => {
              await api.post('/api/me/phone/verify', { phone, code });
              await me.reload();
            }}
          />
        </div>
        <button className="link" onClick={() => api.setToken(null)}>
          Sign out
        </button>
      </div>
    );
  }

  return (
    <>
      <header className="top">
        <h1>Driver Booking</h1>
      </header>
      <main className="app">
        {tab === 'home' && <HomeScreen token={token} config={config.data} user={me.data} goToCars={() => setTab('cars')} />}
        {tab === 'trips' && <TripsScreen />}
        {tab === 'cars' && <CarsScreen />}
        {tab === 'account' && <AccountScreen user={me.data} onChange={me.reload} />}
      </main>
      <nav className="tabs">
        {(
          [
            ['home', 'Book'],
            ['trips', 'Trips'],
            ['cars', 'My cars'],
            ['account', 'Account'],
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
