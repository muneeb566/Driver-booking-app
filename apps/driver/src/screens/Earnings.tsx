import { formatINR } from '@app/shared';
import { Card, formatDateTime, useLoad } from '@app/web';
import { api } from '../api';

interface Earnings {
  todayPaise: number;
  todayTrips: number;
  unsettledPaise: number;
  unsettledTrips: number;
  lifetimePaise: number;
  lifetimeTrips: number;
  payouts: { id: number; amountPaise: number; bookingCount: number; reference: string | null; createdAt: number }[];
}

export function EarningsScreen() {
  const e = useLoad(() => api.get<Earnings>('/api/driver/earnings'), []);
  if (!e.data) return <p className="muted">{e.error ?? 'Loading…'}</p>;
  const d = e.data;
  return (
    <>
      <h1>Earnings</h1>
      <div className="grid">
        <Card>
          <small className="muted">Today</small>
          <div className="stat">{formatINR(d.todayPaise)}</div>
          <small>{d.todayTrips} trips</small>
        </Card>
        <Card>
          <small className="muted">To be paid to you</small>
          <div className="stat">{formatINR(d.unsettledPaise)}</div>
          <small>{d.unsettledTrips} trips</small>
        </Card>
      </div>
      <Card title="Payouts">
        {d.payouts.length ? (
          <table className="data">
            <tbody>
              {d.payouts.map((p) => (
                <tr key={p.id}>
                  <td>{formatDateTime(p.createdAt)}</td>
                  <td>{p.bookingCount} trips</td>
                  <td>
                    <strong>{formatINR(p.amountPaise)}</strong>
                    {p.reference && <div className="muted">Ref {p.reference}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">No payouts yet. Earnings are settled weekly.</p>
        )}
      </Card>
      <p className="muted">
        Lifetime: {formatINR(d.lifetimePaise)} over {d.lifetimeTrips} trips
      </p>
    </>
  );
}
