import { useState } from 'react';
import type { User } from '@app/shared';
import { Card, ErrorText, useAction } from '@app/web';
import { api } from '../api';

export function AccountScreen({ user, onChange }: { user: User; onChange: () => void }) {
  const [name, setName] = useState(user.name ?? '');
  const { busy, error, run } = useAction();
  return (
    <>
      <h1>Account</h1>
      <Card>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => (await api.patch('/api/me', { name }), onChange()));
          }}
        >
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          <p className="muted">
            {user.email}
            <br />
            {user.phone}
          </p>
          <ErrorText error={error} />
          <button className="primary" disabled={busy || name === user.name}>
            Save
          </button>
        </form>
      </Card>
      <button className="danger" onClick={() => api.setToken(null)}>
        Sign out
      </button>
    </>
  );
}
