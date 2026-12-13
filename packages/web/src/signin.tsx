import { useState } from 'react';
import type { PublicConfig, User } from '@app/shared';
import type { Api } from './api';
import { ErrorText, GoogleButton } from './components';
import { useAction } from './hooks';

const DEV_DEFAULTS = {
  customer: { email: 'customer@example.com', name: 'Test Customer' },
  driver: { email: 'driver@example.com', name: 'Test Driver' },
  admin: { email: 'admin@example.com', name: 'Ops Admin' },
};

/** Google sign-in for customers, drivers and admins, with a dev-only fallback when DEV_MODE is on. */
export function GoogleSignIn({ api, role, config }: { api: Api; role: 'customer' | 'driver' | 'admin'; config: PublicConfig }) {
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState(DEV_DEFAULTS[role].email);
  const [name, setName] = useState(DEV_DEFAULTS[role].name);

  const signIn = (path: string, body: unknown) =>
    run(async () => {
      const r = await api.post<{ token: string; user: User }>(path, body);
      api.setToken(r.token);
    });

  return (
    <div className="stack" style={{ alignItems: 'center' }}>
      {config.googleClientId ? (
        <GoogleButton clientId={config.googleClientId} onCredential={(credential) => signIn('/api/auth/google', { credential, role })} />
      ) : (
        !config.devMode && <p className="error">Google sign-in is not configured on the server.</p>
      )}
      {config.devMode && (
        <form
          className="card stack"
          style={{ width: '100%', maxWidth: 360, textAlign: 'left' }}
          onSubmit={(e) => {
            e.preventDefault();
            signIn('/api/auth/dev-login', { role, email, name });
          }}
        >
          <strong>Dev login</strong>
          <small className="muted">Only shown when the server runs with DEV_MODE=true.</small>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="primary" disabled={busy}>
            Sign in
          </button>
        </form>
      )}
      <ErrorText error={error} />
    </div>
  );
}
