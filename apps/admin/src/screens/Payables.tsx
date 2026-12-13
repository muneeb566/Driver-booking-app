import { formatINR } from '@app/shared';
import { ErrorText, formatDateTime, useAction, useLoad } from '@app/web';
import { api } from '../api';

interface Payable {
  driverId: number;
  name: string | null;
  phone: string | null;
  trips: number;
  amountPaise: number;
  oldestPaidAt: number;
}

export function PayablesScreen() {
  const payables = useLoad(() => api.get<Payable[]>('/api/admin/payables'), []);
  const { busy, error, run } = useAction();
  if (!payables.data) return <p className="muted">{payables.error ?? 'Loading…'}</p>;
  const total = payables.data.reduce((s, p) => s + p.amountPaise, 0);
  return (
    <>
      <p className="muted">
        Driver earnings from paid trips that haven't been settled yet. Pay the driver (UPI or bank transfer), then record the payout here
        with the transaction reference.
      </p>
      <div className="card table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Driver</th>
              <th>Trips</th>
              <th>Oldest unpaid trip</th>
              <th>Amount due</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {payables.data.map((p) => (
              <tr key={p.driverId}>
                <td>
                  {p.name} · {p.phone}
                </td>
                <td>{p.trips}</td>
                <td>{formatDateTime(p.oldestPaidAt)}</td>
                <td>
                  <strong>{formatINR(p.amountPaise)}</strong>
                </td>
                <td>
                  <button
                    className="small primary"
                    disabled={busy}
                    onClick={() => {
                      const reference = prompt(`UPI / bank reference for ${formatINR(p.amountPaise)} paid to ${p.name}`);
                      if (reference && reference.trim().length >= 3)
                        run(async () => (await api.post('/api/admin/payouts', { driverId: p.driverId, reference }), payables.reload()));
                    }}
                  >
                    Mark paid
                  </button>
                </td>
              </tr>
            ))}
            {!payables.data.length && (
              <tr>
                <td colSpan={5} className="muted">
                  All settled.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p style={{ marginTop: '0.75rem' }}>
          Total due: <strong>{formatINR(total)}</strong>
        </p>
        <ErrorText error={error} />
      </div>
    </>
  );
}
