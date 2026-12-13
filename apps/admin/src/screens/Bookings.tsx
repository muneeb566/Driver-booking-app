import { Fragment, useState } from 'react';
import { formatINR, STATUS_LABEL, type Booking } from '@app/shared';
import { Card, formatDateTime, formatDuration, useLoad } from '@app/web';
import { api } from '../api';

interface Event {
  status: string;
  actorRole: string | null;
  actorId: number | null;
  note: string | null;
  createdAt: number;
}

export function BookingsScreen() {
  const bookings = useLoad(() => api.get<Booking[]>('/api/admin/bookings?scope=all'), []);
  const [open, setOpen] = useState<number | null>(null);
  if (!bookings.data) return <p className="muted">{bookings.error ?? 'Loading…'}</p>;
  return (
    <div className="table-wrap card">
      <table className="data">
        <thead>
          <tr>
            <th>#</th>
            <th>Created</th>
            <th>Status</th>
            <th>Customer</th>
            <th>Driver</th>
            <th>Duration</th>
            <th>Total</th>
            <th>Commission</th>
            <th>Rating</th>
          </tr>
        </thead>
        <tbody>
          {bookings.data.map((b) => (
            <Fragment key={b.id}>
              <tr onClick={() => setOpen(open === b.id ? null : b.id)} style={{ cursor: 'pointer' }}>
                <td>{b.id}</td>
                <td>{formatDateTime(b.createdAt)}</td>
                <td>
                  <span className={`badge ${b.status}`}>{STATUS_LABEL[b.status]}</span>
                </td>
                <td>{b.customer?.name}</td>
                <td>{b.driver?.name ?? '—'}</td>
                <td>{b.fare ? formatDuration(b.fare.durationMinutes) : '—'}</td>
                <td>{b.fare ? formatINR(b.fare.totalPaise) : '—'}</td>
                <td>{b.fare ? formatINR(b.fare.commissionPaise) : '—'}</td>
                <td>{b.rating ? `★ ${b.rating}` : '—'}</td>
              </tr>
              {open === b.id && (
                <tr>
                  <td colSpan={9}>
                    <Timeline id={b.id} booking={b} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Timeline({ id, booking }: { id: number; booking: Booking }) {
  const detail = useLoad(() => api.get<{ events: Event[] }>(`/api/admin/bookings/${id}`), [id]);
  return (
    <Card>
      <p>
        {booking.pickupAddress} · {booking.car.make} {booking.car.model} ({booking.car.transmission})
      </p>
      {booking.feedback && <p>Feedback: “{booking.feedback}”</p>}
      {booking.cancelReason && <p>Cancelled by {booking.cancelledBy}: {booking.cancelReason}</p>}
      <ul>
        {detail.data?.events.map((e, i) => (
          <li key={i}>
            {formatDateTime(e.createdAt)}: <strong>{e.status}</strong> {e.actorRole && `by ${e.actorRole} #${e.actorId}`}
            {e.note && ` (${e.note})`}
          </li>
        ))}
      </ul>
    </Card>
  );
}
