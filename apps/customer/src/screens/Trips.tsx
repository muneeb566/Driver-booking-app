import { formatINR, STATUS_LABEL, type Booking } from '@app/shared';
import { formatDateTime, useLoad } from '@app/web';
import { api } from '../api';

export function TripsScreen() {
  const trips = useLoad(() => api.get<Booking[]>('/api/bookings'), []);
  if (!trips.data) return <p className="muted">{trips.error ?? 'Loading…'}</p>;
  if (!trips.data.length) return <p className="muted">No trips yet.</p>;
  return (
    <>
      <h1>Your trips</h1>
      {trips.data.map((b) => (
        <section className="card" key={b.id}>
          <div className="row between">
            <strong>{formatDateTime(b.createdAt)}</strong>
            <span className={`badge ${b.status}`}>{STATUS_LABEL[b.status]}</span>
          </div>
          <p className="muted">
            {b.car.make} {b.car.model} · {b.driver?.name ?? 'No driver'}
          </p>
          <p>{b.pickupAddress}</p>
          {b.fare && <strong>{formatINR(b.fare.totalPaise)}</strong>}
          {b.cancelReason && <small className="muted">{b.cancelReason}</small>}
        </section>
      ))}
    </>
  );
}
