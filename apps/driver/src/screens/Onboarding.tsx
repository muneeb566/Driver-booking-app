import { useState } from 'react';
import { DRIVER_DOC_TYPES, type DriverDocType } from '@app/shared';
import { Card, ErrorText, track, useAction } from '@app/web';
import { api } from '../api';
import type { Me } from '../App';

const DOC_LABEL: Record<DriverDocType, string> = {
  license_front: 'Driving licence (front)',
  license_back: 'Driving licence (back)',
  id_proof: 'Aadhaar or other ID proof',
  photo: 'Your photo (selfie)',
};

export function OnboardingScreen({ me, onChange }: { me: Me; onChange: () => void }) {
  const { user, driver } = me;
  const [form, setForm] = useState({
    name: user.name ?? '',
    licenseNumber: driver.licenseNumber ?? '',
    licenseExpiry: driver.licenseExpiry ?? '',
    drivesManual: driver.drivesManual,
    drivesAutomatic: driver.drivesAutomatic,
  });
  const save = useAction();
  const upload = useAction();
  const submit = useAction();
  const uploaded = new Set(driver.documents.map((d) => d.docType));
  const profileSaved = !!driver.licenseNumber;
  const ready = profileSaved && DRIVER_DOC_TYPES.every((t) => uploaded.has(t));

  return (
    <>
      <h1>Complete your profile</h1>
      {driver.status === 'rejected' && (
        <div className="card alert">
          <strong>Your application needs changes</strong>
          <p>{driver.reviewNote}</p>
        </div>
      )}

      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          save.run(async () => (await api.put('/api/driver/profile', form), onChange()));
        }}
      >
        <h2>1. Your details {profileSaved && '✓'}</h2>
        <label>
          Full name (as on licence)
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </label>
        <label>
          Driving licence number
          <input
            value={form.licenseNumber}
            onChange={(e) => setForm({ ...form, licenseNumber: e.target.value.toUpperCase() })}
            placeholder="KA0120200012345"
            required
          />
        </label>
        <label>
          Licence valid until
          <input type="date" value={form.licenseExpiry} onChange={(e) => setForm({ ...form, licenseExpiry: e.target.value })} required />
        </label>
        <strong style={{ fontSize: '0.9rem' }}>I can drive</strong>
        <label className="check">
          <input type="checkbox" checked={form.drivesManual} onChange={(e) => setForm({ ...form, drivesManual: e.target.checked })} />
          Manual cars
        </label>
        <label className="check">
          <input type="checkbox" checked={form.drivesAutomatic} onChange={(e) => setForm({ ...form, drivesAutomatic: e.target.checked })} />
          Automatic cars
        </label>
        <ErrorText error={save.error} />
        <button className="primary" disabled={save.busy}>
          Save details
        </button>
      </form>

      <Card title="2. Upload documents">
        <div className="stack">
          {DRIVER_DOC_TYPES.map((type) => (
            <label key={type}>
              <span>
                {DOC_LABEL[type]} {uploaded.has(type) && '✓'}
              </span>
              <input
                type="file"
                accept="image/*,application/pdf"
                capture={type === 'photo' ? 'user' : undefined}
                disabled={upload.busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const data = new FormData();
                  data.append('file', file);
                  upload.run(async () => (await api.post(`/api/driver/documents/${type}`, data), onChange()));
                  e.target.value = '';
                }}
              />
            </label>
          ))}
          {upload.busy && <small className="muted">Uploading…</small>}
          <ErrorText error={upload.error} />
        </div>
      </Card>

      <Card title="3. Submit for review">
        <p className="muted">Our team verifies every driver before they can take trips. This usually takes 1–2 days.</p>
        <ErrorText error={submit.error} />
        <button
          className="primary big"
          disabled={!ready || submit.busy}
          onClick={() => submit.run(async () => (await api.post('/api/driver/submit'), track('driver_profile_submitted'), onChange()))}
        >
          Submit
        </button>
      </Card>
    </>
  );
}
