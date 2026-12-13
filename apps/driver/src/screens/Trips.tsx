import { formatINR, STATUS_LABEL, type Booking } from '@app/shared';
import { formatDateTime, formatDuration, useLoad } from '@app/web';
import { api } from '../api';

export function TripsScreen() {
  const trips = useLoad(() => api.get<Booking[]>('/api/driver/bookings'), []);
  if (!trips.data) return <p className="muted">{trips.error ?? 'Loading…'}</p>;
  if (!trips.data.length) return <p className="muted">No trips yet.</p>;
  return (
    <>
      <h1>Trips</h1>
      {trips.data.map((b) => (
        <section className="card" key={b.id}>
          <div className="row between">
            <strong>{formatDateTime(b.startedAt ?? b.createdAt)}</strong>
            <span className={`badge ${b.status}`}>{STATUS_LABEL[b.status]}</span>
          </div>
          <p className="muted">{b.pickupAddress}</p>
          {b.fare && (
            <div className="row between">
              <span>{formatDuration(b.fare.durationMinutes)}</span>
              <strong>{formatINR(b.fare.driverEarningPaise)}</strong>
            </div>
          )}
          {b.rating != null && <small>Rated ★ {b.rating}</small>}
        </section>
      ))}
    </>
  );
}
