import { useEffect, useState } from 'react';
import type { DriverProfile, DriverStatus, User } from '@app/shared';
import { Card, ErrorText, formatDateTime, Stars, useAction, useLoad } from '@app/web';
import { api } from '../api';

interface DriverEntry {
  user: User;
  profile: DriverProfile;
}

const FILTERS: (DriverStatus | 'all')[] = ['pending', 'approved', 'rejected', 'suspended', 'draft', 'all'];

export function DriversScreen() {
  const [filter, setFilter] = useState<DriverStatus | 'all'>('pending');
  const drivers = useLoad(() => api.get<DriverEntry[]>(`/api/admin/drivers?status=${filter}`), [filter]);
  const [selected, setSelected] = useState<number | null>(null);

  return (
    <>
      <div className="chips" style={{ marginBottom: '1rem' }}>
        {FILTERS.map((f) => (
          <button key={f} className={`small ${f === filter ? 'active' : ''}`} onClick={() => (setFilter(f), setSelected(null))}>
            {f}
          </button>
        ))}
      </div>
      <ErrorText error={drivers.error} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) 2fr', gap: '1rem', alignItems: 'start' }}>
        <div>
          {drivers.data?.map((d) => (
            <section
              key={d.user.id}
              className={`card ${selected === d.user.id ? 'highlight' : ''}`}
              style={{ cursor: 'pointer' }}
              onClick={() => setSelected(d.user.id)}
            >
              <div className="row between">
                <strong>{d.user.name ?? 'Unnamed'}</strong>
                <span className={`badge ${d.profile.status}`}>{d.profile.status}</span>
              </div>
              <small className="muted">
                {d.user.phone} · {d.profile.isOnline ? 'online' : 'offline'}
              </small>
            </section>
          ))}
          {drivers.data && !drivers.data.length && <p className="muted">No drivers here.</p>}
        </div>
        {selected && <DriverDetail id={selected} onChange={drivers.reload} />}
      </div>
    </>
  );
}

function DriverDetail({ id, onChange }: { id: number; onChange: () => void }) {
  const d = useLoad(() => api.get<DriverEntry>(`/api/admin/drivers/${id}`), [id]);
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();

  const setStatus = (status: 'approved' | 'rejected' | 'suspended') =>
    run(async () => {
      await api.post(`/api/admin/drivers/${id}/status`, { status, note: note || null });
      setNote('');
      await d.reload();
      onChange();
    });

  if (!d.data) return <p className="muted">{d.error ?? 'Loading…'}</p>;
  const { user, profile } = d.data;
  const licenceExpired = profile.licenseExpiry ? new Date(profile.licenseExpiry) < new Date() : false;

  return (
    <Card title={user.name ?? 'Unnamed driver'}>
      <table className="data">
        <tbody>
          <tr>
            <th>Phone</th>
            <td>{user.phone}</td>
          </tr>
          <tr>
            <th>Licence</th>
            <td>
              {profile.licenseNumber} · valid until {profile.licenseExpiry}
              {licenceExpired && <strong className="error"> (EXPIRED)</strong>}
            </td>
          </tr>
          <tr>
            <th>Drives</th>
            <td>{[profile.drivesManual && 'manual', profile.drivesAutomatic && 'automatic'].filter(Boolean).join(', ')}</td>
          </tr>
          <tr>
            <th>Rating</th>
            <td>
              <Stars value={profile.rating} /> ({profile.ratingCount})
            </td>
          </tr>
          <tr>
            <th>Status</th>
            <td>
              <span className={`badge ${profile.status}`}>{profile.status}</span> {profile.reviewNote}
            </td>
          </tr>
        </tbody>
      </table>

      <h3 style={{ marginTop: '1rem' }}>Documents</h3>
      <div className="grid">
        {profile.documents.map((doc) => (
          <DocumentView key={doc.id} id={doc.id} label={`${doc.docType} · ${formatDateTime(doc.uploadedAt)}`} />
        ))}
        {!profile.documents.length && <p className="muted">No documents uploaded.</p>}
      </div>

      <div className="stack" style={{ marginTop: '1rem' }}>
        <label>
          Note to driver (required when rejecting)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Licence photo is blurry" />
        </label>
        <ErrorText error={error} />
        <div className="actions">
          {profile.status !== 'approved' && (
            <button className="primary" disabled={busy} onClick={() => setStatus('approved')}>
              Approve
            </button>
          )}
          {profile.status === 'pending' && (
            <button className="danger" disabled={busy} onClick={() => setStatus('rejected')}>
              Reject
            </button>
          )}
          {profile.status === 'approved' && (
            <button className="danger" disabled={busy} onClick={() => confirm('Suspend this driver?') && setStatus('suspended')}>
              Suspend
            </button>
          )}
        </div>
      </div>
    </Card>
  );
}

function DocumentView({ id, label }: { id: number; label: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [type, setType] = useState('');
  useEffect(() => {
    let revoked: string | null = null;
    api.blobUrl(`/api/admin/documents/${id}`).then(
      async (u) => {
        revoked = u;
        setType((await fetch(u).then((r) => r.blob())).type);
        setUrl(u);
      },
      () => setUrl(null),
    );
    return () => {
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [id]);
  return (
    <div>
      <small className="muted">{label}</small>
      {url ? (
        type === 'application/pdf' ? (
          <p>
            <a href={url} target="_blank" rel="noreferrer">
              Open PDF
            </a>
          </p>
        ) : (
          <a href={url} target="_blank" rel="noreferrer">
            <img className="doc-thumb" src={url} alt={label} />
          </a>
        )
      ) : (
        <p className="muted">Loading…</p>
      )}
    </div>
  );
}
