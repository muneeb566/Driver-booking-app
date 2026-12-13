import { useState } from 'react';
import { formatINR, STATUS_LABEL, type Booking, type PublicConfig } from '@app/shared';
import { ErrorText, formatDateTime, useAction, useLiveEvents, useLoad, useNow } from '@app/web';
import { api } from '../api';

interface Stats {
  activeBookings: number;
  unassigned: number;
  awaitingPayment: number;
  onlineDrivers: number;
  pendingDrivers: number;
  paidLast24h: number;
  revenueLast24hPaise: number;
}

interface Candidate {
  id: number;
  name: string | null;
  phone: string | null;
  online: boolean;
  distanceKm: number | null;
}

export function LiveScreen({ token, config }: { token: string; config: PublicConfig }) {
  const stats = useLoad(() => api.get<Stats>('/api/admin/stats'), [], 30000);
  const bookings = useLoad(() => api.get<Booking[]>('/api/admin/bookings?scope=active'), [], 15000);
  useLiveEvents(token, ['booking:update', 'driver:submitted'], () => (bookings.reload(), stats.reload()));
  const now = useNow(5000);

  const s = stats.data;
  return (
    <>
      {s && (
        <div className="grid" style={{ marginBottom: '1rem' }}>
          <Stat label="Unassigned" value={s.unassigned} alert={s.unassigned > 0} />
          <Stat label="Active trips" value={s.activeBookings} />
          <Stat label="Awaiting payment" value={s.awaitingPayment} />
          <Stat label="Drivers online" value={s.onlineDrivers} />
          <Stat label="Drivers to review" value={s.pendingDrivers} alert={s.pendingDrivers > 0} />
          <Stat label="Paid trips (24h)" value={s.paidLast24h} />
          <Stat label="Commission (24h)" value={formatINR(s.revenueLast24hPaise)} />
        </div>
      )}

      <h2>Active bookings</h2>
      <ErrorText error={bookings.error} />
      {bookings.data && !bookings.data.length && <p className="muted">Nothing active right now.</p>}
      {bookings.data?.map((b) => {
        const stuck = b.status === 'requested' && now - b.createdAt > config.pricing.offerTimeoutSec * 1000;
        return <LiveBooking key={b.id} booking={b} stuck={stuck} onChange={() => (bookings.reload(), stats.reload())} />;
      })}
    </>
  );
}

function Stat({ label, value, alert }: { label: string; value: number | string; alert?: boolean }) {
  return (
    <div className={`card ${alert ? 'alert' : ''}`} style={{ marginBottom: 0 }}>
      <small className="muted">{label}</small>
      <div className="stat">{value}</div>
    </div>
  );
}

function LiveBooking({ booking: b, stuck, onChange }: { booking: Booking; stuck: boolean; onChange: () => void }) {
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const { busy, error, run } = useAction();

  return (
    <section className={`card ${stuck ? 'alert' : ''}`}>
      <div className="row between">
        <div className="row">
          <strong>#{b.id}</strong>
          <span className={`badge ${b.status}`}>{STATUS_LABEL[b.status]}</span>
          {stuck && <strong style={{ color: 'var(--warn)' }}>No driver accepted. Assign manually.</strong>}
        </div>
        <small className="muted">{formatDateTime(b.createdAt)}</small>
      </div>
      <div className="grid" style={{ marginTop: '0.5rem' }}>
        <div>
          <small className="muted">Customer</small>
          <div>
            {b.customer?.name} · <a href={`tel:${b.customer?.phone}`}>{b.customer?.phone}</a>
          </div>
        </div>
        <div>
          <small className="muted">Driver</small>
          <div>{b.driver ? <>{b.driver.name} · <a href={`tel:${b.driver.phone}`}>{b.driver.phone}</a></> : '—'}</div>
        </div>
        <div>
          <small className="muted">Car</small>
          <div>
            {b.car.make} {b.car.model} · {b.car.transmission} · {b.car.regNumber}
          </div>
        </div>
        <div>
          <small className="muted">Pickup</small>
          <div>
            <a href={`https://www.google.com/maps?q=${b.pickupLat},${b.pickupLng}`} target="_blank" rel="noreferrer">
              {b.pickupAddress}
            </a>
          </div>
        </div>
        <div>
          <small className="muted">{b.fare ? 'Fare' : `Estimate (${b.estimatedHours}h)`}</small>
          <div>{formatINR(b.fare?.totalPaise ?? b.estimatePaise)}</div>
        </div>
      </div>

      {candidates && (
        <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Driver</th>
                <th>Distance</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr key={c.id}>
                  <td>
                    {c.name} · {c.phone}
                  </td>
                  <td>{c.distanceKm != null ? `${c.distanceKm.toFixed(1)} km` : 'unknown'}</td>
                  <td>{c.online ? 'online' : 'offline'}</td>
                  <td>
                    <button
                      className="small primary"
                      disabled={busy}
                      onClick={() => run(async () => (await api.post(`/api/admin/bookings/${b.id}/assign`, { driverId: c.id }), onChange()))}
                    >
                      Assign
                    </button>
                  </td>
                </tr>
              ))}
              {!candidates.length && (
                <tr>
                  <td colSpan={4} className="muted">
                    No free approved drivers can drive a {b.car.transmission} car.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <ErrorText error={error} />
      <div className="actions">
        {b.status === 'requested' && (
          <button
            className="small"
            disabled={busy}
            onClick={() => run(async () => setCandidates(await api.get<Candidate[]>(`/api/admin/bookings/${b.id}/candidates`)))}
          >
            {candidates ? 'Refresh drivers' : 'Assign driver'}
          </button>
        )}
        {['requested', 'driver_assigned', 'driver_arrived'].includes(b.status) && (
          <button
            className="small danger"
            disabled={busy}
            onClick={() => {
              const reason = prompt('Reason for cancelling (the customer will see this)');
              if (reason && reason.trim().length >= 3)
                run(async () => (await api.post(`/api/admin/bookings/${b.id}/cancel`, { reason }), onChange()));
            }}
          >
            Cancel booking
          </button>
        )}
      </div>
    </section>
  );
}

