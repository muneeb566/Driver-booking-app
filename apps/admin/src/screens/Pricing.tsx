import { useEffect, useState } from 'react';
import { estimateFare, formatINR, type PricingConfig } from '@app/shared';
import { Card, ErrorText, useAction, useLoad } from '@app/web';
import { api } from '../api';

type Field = { key: keyof PricingConfig; label: string; rupees?: boolean; step?: number };

const FIELDS: Field[] = [
  { key: 'baseFarePaise', label: 'Base fare (₹)', rupees: true },
  { key: 'baseMinutes', label: 'Base fare covers (minutes)' },
  { key: 'extraPer15MinPaise', label: 'Each extra 15 min (₹)', rupees: true },
  { key: 'nightSurchargePaise', label: 'Night surcharge (₹)', rupees: true },
  { key: 'nightStartHour', label: 'Night starts (hour, IST)' },
  { key: 'nightEndHour', label: 'Night ends (hour, IST)' },
  { key: 'commissionPct', label: 'Platform commission (%)', step: 0.5 },
  { key: 'minBookingHours', label: 'Minimum booking (hours)', step: 0.5 },
  { key: 'maxBookingHours', label: 'Maximum booking (hours)', step: 0.5 },
  { key: 'matchRadiusKm', label: 'Driver search radius (km)', step: 0.5 },
  { key: 'offerTimeoutSec', label: 'Alert ops if unaccepted after (sec)' },
];

export function PricingScreen({ onSaved }: { onSaved: () => void }) {
  const pricing = useLoad(() => api.get<PricingConfig>('/api/admin/pricing'), []);
  const [form, setForm] = useState<PricingConfig | null>(null);
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  useEffect(() => setForm(pricing.data), [pricing.data]);
  if (!form) return <p className="muted">{pricing.error ?? 'Loading…'}</p>;

  // Example fares at 2pm IST today.
  const noon = new Date();
  noon.setUTCHours(8, 30, 0, 0);
  const examples = [2, 4, 8].map((h) => ({ h, fare: estimateFare(form, noon.getTime(), h) }));

  return (
    <div className="grid" style={{ gridTemplateColumns: 'minmax(300px, 1fr) minmax(260px, 1fr)', alignItems: 'start' }}>
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(false);
          run(async () => {
            await api.put('/api/admin/pricing', form);
            setSaved(true);
            onSaved();
          });
        }}
      >
        <h2>Pricing (Bengaluru)</h2>
        <small className="muted">Changes apply to new bookings only. Existing bookings keep the price they were booked at.</small>
        {FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            <input
              type="number"
              min={0}
              step={f.rupees ? 1 : (f.step ?? 1)}
              value={f.rupees ? form[f.key] / 100 : form[f.key]}
              onChange={(e) => {
                const v = Number(e.target.value);
                setForm({ ...form, [f.key]: f.rupees ? Math.round(v * 100) : v });
              }}
              required
            />
          </label>
        ))}
        <ErrorText error={error} />
        {saved && <p style={{ color: 'var(--brand)' }}>Saved.</p>}
        <button className="primary" disabled={busy}>
          Save pricing
        </button>
      </form>
      <Card title="Example fares (daytime)">
        <table className="data">
          <thead>
            <tr>
              <th>Hours</th>
              <th>Customer pays</th>
              <th>Driver gets</th>
              <th>We keep</th>
            </tr>
          </thead>
          <tbody>
            {examples.map(({ h, fare }) => (
              <tr key={h}>
                <td>{h}</td>
                <td>{formatINR(fare.totalPaise)}</td>
                <td>{formatINR(fare.driverEarningPaise)}</td>
                <td>{formatINR(fare.commissionPaise)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
