import { useEffect, useState } from 'react';
import {
  ACTIVE_STATUSES,
  DEV_TEST_LOCATION,
  formatINR,
  STATUS_LABEL,
  type Booking,
  type Car,
  type FareBreakdown,
  type PublicConfig,
  type User,
} from '@app/shared';
import {
  Card,
  ErrorText,
  FareTable,
  formatElapsed,
  getPosition,
  openRazorpay,
  OtpDisplay,
  Stars,
  track,
  useAction,
  useLiveEvents,
  useLoad,
  useNow,
} from '@app/web';
import { api } from '../api';

export function HomeScreen({
  token,
  config,
  user,
  goToCars,
}: {
  token: string;
  config: PublicConfig;
  user: User;
  goToCars: () => void;
}) {
  const bookings = useLoad(() => api.get<Booking[]>('/api/bookings'), [], 15000);
  useLiveEvents(token, ['booking:update'], () => bookings.reload());

  if (!bookings.data) return <p className="muted">{bookings.error ?? 'Loading…'}</p>;

  const current = bookings.data.find((b) => ACTIVE_STATUSES.includes(b.status) || b.status === 'completed');
  if (current) return <ActiveBooking booking={current} config={config} user={user} onChange={bookings.reload} />;

  const toRate = bookings.data.find((b) => b.status === 'paid' && b.rating == null && Date.now() - (b.paidAt ?? 0) < 86400_000);
  return (
    <>
      {toRate && <RateCard booking={toRate} onDone={bookings.reload} />}
      <BookForm config={config} onBooked={bookings.reload} goToCars={goToCars} />
    </>
  );
}

function BookForm({ config, onBooked, goToCars }: { config: PublicConfig; onBooked: () => void; goToCars: () => void }) {
  const cars = useLoad(() => api.get<Car[]>('/api/cars'), []);
  const { pricing } = config;
  const hourOptions = [2, 3, 4, 5, 6, 8, 10, 12].filter((h) => h >= pricing.minBookingHours && h <= pricing.maxBookingHours);
  const [carId, setCarId] = useState<number | null>(null);
  const [hours, setHours] = useState(hourOptions[0] ?? pricing.minBookingHours);
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [estimate, setEstimate] = useState<FareBreakdown | null>(null);
  const locate = useAction();
  const submit = useAction();

  useEffect(() => {
    if (cars.data?.length && carId == null) setCarId(cars.data[0].id);
  }, [cars.data, carId]);

  useEffect(() => {
    api.get<FareBreakdown>(`/api/estimate?hours=${hours}`).then(setEstimate, () => setEstimate(null));
  }, [hours]);

  if (!cars.data) return <p className="muted">{cars.error ?? 'Loading…'}</p>;
  if (!cars.data.length) {
    return (
      <Card title="Add your car first" actions={<button className="primary" onClick={goToCars}>Add a car</button>}>
        <p className="muted">We match you with drivers who can handle your car's transmission and type.</p>
      </Card>
    );
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!pos || carId == null) return;
        submit.run(async () => {
          await api.post('/api/bookings', {
            carId,
            pickupAddress: address,
            pickupLat: pos.lat,
            pickupLng: pos.lng,
            pickupNotes: notes || null,
            estimatedHours: hours,
          });
          track('booking_requested', { estimated_hours: hours });
          onBooked();
        });
      }}
    >
      <h1>Book a driver now</h1>

      <label>
        Car
        <select value={carId ?? ''} onChange={(e) => setCarId(Number(e.target.value))}>
          {cars.data.map((c) => (
            <option key={c.id} value={c.id}>
              {c.make} {c.model} · {c.regNumber} · {c.transmission}
            </option>
          ))}
        </select>
      </label>

      <div className="stack" style={{ gap: '0.4rem' }}>
        <strong style={{ fontSize: '0.9rem' }}>Pickup location</strong>
        {pos ? (
          <small className="muted">
            📍 Location captured ({pos.lat.toFixed(5)}, {pos.lng.toFixed(5)}){' '}
            <button type="button" className="link" onClick={() => locate.run(async () => setPos(await getPosition()))}>
              Refresh
            </button>
          </small>
        ) : (
          <button type="button" onClick={() => locate.run(async () => setPos(await getPosition()))} disabled={locate.busy}>
            {locate.busy ? 'Getting location…' : '📍 Use my current location'}
          </button>
        )}
        {config.devMode && (
          <button type="button" className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setPos(DEV_TEST_LOCATION)}>
            Dev mode: use test location (Koramangala)
          </button>
        )}
        <ErrorText error={locate.error} />
      </div>

      <label>
        Address / landmark
        <textarea
          rows={2}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Flat, building, street, area"
          minLength={5}
          required
        />
      </label>

      <label>
        Note for driver (optional)
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Car is in basement B2" />
      </label>

      <div className="stack" style={{ gap: '0.4rem' }}>
        <strong style={{ fontSize: '0.9rem' }}>How long do you need the driver?</strong>
        <div className="chips">
          {hourOptions.map((h) => (
            <button type="button" key={h} className={h === hours ? 'active small' : 'small'} onClick={() => setHours(h)}>
              {h} hrs
            </button>
          ))}
        </div>
      </div>

      {estimate && (
        <div>
          <div className="row between">
            <span>Estimated fare</span>
            <strong>{formatINR(estimate.totalPaise)}</strong>
          </div>
          <small className="muted">
            {formatINR(pricing.baseFarePaise)} for the first {pricing.baseMinutes / 60} hrs, then {formatINR(pricing.extraPer15MinPaise)} per
            15 min. You pay for the actual trip time when it ends.
            {estimate.nightSurchargePaise > 0 && ` Includes ${formatINR(estimate.nightSurchargePaise)} night charge.`}
          </small>
        </div>
      )}

      <ErrorText error={submit.error} />
      <button className="primary big" disabled={submit.busy || !pos || carId == null}>
        {submit.busy ? 'Booking…' : 'Book driver'}
      </button>
      {!pos && <small className="muted">Share your location so we can find drivers near you.</small>}
    </form>
  );
}

function ActiveBooking({ booking: b, config, user, onChange }: { booking: Booking; config: PublicConfig; user: User; onChange: () => void }) {
  const now = useNow();
  const action = useAction();
  const cancellable = b.status === 'requested' || b.status === 'driver_assigned' || b.status === 'driver_arrived';
  const slow = b.status === 'requested' && now - b.createdAt > config.pricing.offerTimeoutSec * 1000;

  const pay = () =>
    action.run(async () => {
      const order = await api.post<{ orderId: string; amountPaise: number; keyId: string | null; fake: boolean }>(
        `/api/bookings/${b.id}/payment/order`,
      );
      if (order.fake) {
        await api.post(`/api/bookings/${b.id}/payment/dev-complete`, { orderId: order.orderId });
      } else {
        const result = await openRazorpay({
          keyId: order.keyId!,
          orderId: order.orderId,
          amountPaise: order.amountPaise,
          description: `Trip #${b.id}`,
          prefill: { name: user.name ?? undefined, email: user.email ?? undefined, contact: user.phone ?? undefined },
        });
        await api.post(`/api/bookings/${b.id}/payment/verify`, result);
      }
      track('payment_completed', { booking_id: b.id, amount_inr: order.amountPaise / 100, simulated: order.fake });
      onChange();
    });

  return (
    <div>
      <Card>
        <div className="row between">
          <h1 className={b.status === 'requested' ? 'pulse' : ''}>{STATUS_LABEL[b.status]}</h1>
          <span className="muted">#{b.id}</span>
        </div>
        <p className="muted">
          {b.car.make} {b.car.model} · {b.car.regNumber}
        </p>
        <p>{b.pickupAddress}</p>

        {b.status === 'requested' && (
          <p className="muted">
            {slow
              ? 'Drivers nearby are busy. Our team has been alerted and will assign a driver shortly.'
              : 'Sending your request to drivers nearby…'}
          </p>
        )}

        {b.driver && (
          <div className="card" style={{ marginTop: '0.75rem' }}>
            <div className="row between">
              <div>
                <strong>{b.driver.name ?? 'Your driver'}</strong>
                <div>
                  <Stars value={b.driver.rating} />
                </div>
              </div>
              {b.driver.phone && b.status !== 'completed' && (
                <a href={`tel:${b.driver.phone}`}>
                  <button className="primary">Call</button>
                </a>
              )}
            </div>
          </div>
        )}

        {b.startOtp && <OtpDisplay label="Share this OTP with your driver to start the trip" otp={b.startOtp} />}

        {b.status === 'in_progress' && b.startedAt && (
          <>
            <p className="muted" style={{ textAlign: 'center', marginTop: '0.75rem' }}>
              Trip time
            </p>
            <div className="timer">{formatElapsed(b.startedAt, now)}</div>
          </>
        )}
        {b.endOtp && <OtpDisplay label="Share this OTP with your driver to end the trip" otp={b.endOtp} />}

        {b.status === 'completed' && b.fare && (
          <>
            <FareTable fare={b.fare} />
            <ErrorText error={action.error} />
            <button className="primary big" style={{ marginTop: '0.75rem' }} onClick={pay} disabled={action.busy}>
              {action.busy ? 'Processing…' : `Pay ${formatINR(b.fare.totalPaise)}`}
            </button>
            {config.devMode && !config.razorpayKeyId && <small className="muted">Dev mode: payment is simulated.</small>}
          </>
        )}

        {cancellable && (
          <div className="actions">
            <button
              className="danger"
              disabled={action.busy}
              onClick={() => {
                if (confirm('Cancel this booking?')) action.run(async () => (await api.post(`/api/bookings/${b.id}/cancel`, {}), onChange()));
              }}
            >
              Cancel booking
            </button>
          </div>
        )}
        {b.status !== 'completed' && <ErrorText error={action.error} />}
      </Card>
    </div>
  );
}

function RateCard({ booking, onDone }: { booking: Booking; onDone: () => void }) {
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Card title={`How was your trip with ${booking.driver?.name ?? 'your driver'}?`}>
      <div className="chips" style={{ fontSize: '1.6rem' }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} className={n <= rating ? 'active' : ''} onClick={() => setRating(n)} aria-label={`${n} stars`}>
            ★
          </button>
        ))}
      </div>
      {rating > 0 && (
        <div className="stack" style={{ marginTop: '0.75rem' }}>
          <textarea rows={2} placeholder="Anything we should know? (optional)" value={feedback} onChange={(e) => setFeedback(e.target.value)} />
          <ErrorText error={error} />
          <button
            className="primary"
            disabled={busy}
            onClick={() => run(async () => (await api.post(`/api/bookings/${booking.id}/rate`, { rating, feedback: feedback || null }), onDone()))}
          >
            Submit
          </button>
        </div>
      )}
    </Card>
  );
}
