import { useEffect, useRef, useState } from 'react';
import {
  DEV_TEST_LOCATION,
  DRIVER_BUSY_STATUSES,
  formatINR,
  haversineKm,
  mapsDirectionsUrl,
  STATUS_LABEL,
  type Booking,
  type PublicConfig,
} from '@app/shared';
import { Card, ErrorText, FareTable, formatElapsed, getPosition, track, useAction, useLiveEvents, useLoad, useNow } from '@app/web';
import { api } from '../api';
import type { Me } from '../App';

const LOCATION_INTERVAL_MS = 30_000;

export function HomeScreen({ token, me, config, onProfileChange }: { token: string; me: Me; config: PublicConfig; onProfileChange: () => void }) {
  const online = me.driver.isOnline;
  const bookings = useLoad(() => api.get<Booking[]>('/api/driver/bookings'), [], 20000);
  const offers = useLoad(() => (online ? api.get<Booking[]>('/api/driver/offers') : Promise.resolve([])), [online], 15000);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [justEnded, setJustEnded] = useState<Booking | null>(null);
  const toggle = useAction();
  // Dev only: pretend to be in Koramangala so you can test from anywhere.
  const [testLocation, setTestLocation] = useState(config.devMode && localStorage.getItem('devTestLocation') !== 'off');
  const useTest = config.devMode && testLocation;

  useLiveEvents(token, ['offer:new', 'offer:gone', 'booking:update'], (event) => {
    if (event === 'offer:new') navigator.vibrate?.([300, 150, 300]);
    offers.reload();
    bookings.reload();
  });

  // While online, report location every 30s so we can match nearby requests.
  // A PWA can only do this while the app is open; the native app will do it in the background.
  const lastSent = useRef(0);
  useEffect(() => {
    if (!online) return;
    if (useTest) {
      setPosition(DEV_TEST_LOCATION);
      const send = () => api.post('/api/driver/location', DEV_TEST_LOCATION).catch(() => {});
      send();
      const t = setInterval(send, LOCATION_INTERVAL_MS);
      return () => clearInterval(t);
    }
    if (!navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const pos = { lat: p.coords.latitude, lng: p.coords.longitude };
        setPosition(pos);
        if (Date.now() - lastSent.current > LOCATION_INTERVAL_MS) {
          lastSent.current = Date.now();
          api.post('/api/driver/location', pos).catch(() => {});
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 15000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [online, useTest]);

  const active = bookings.data?.find((b) => DRIVER_BUSY_STATUSES.includes(b.status));

  const setOnline = (next: boolean) =>
    toggle.run(async () => {
      const loc = next ? (useTest ? DEV_TEST_LOCATION : await getPosition()) : {};
      await api.post('/api/driver/online', { online: next, ...loc });
      track(next ? 'driver_went_online' : 'driver_went_offline');
      onProfileChange();
    });

  return (
    <>
      <button className={`toggle ${online ? 'on' : 'off'}`} disabled={toggle.busy} onClick={() => setOnline(!online)}>
        <span>{online ? "You're online" : "You're offline"}</span>
        <span>{toggle.busy ? '…' : online ? 'Go offline' : 'Go online'}</span>
      </button>
      <ErrorText error={toggle.error} />
      {config.devMode && (
        <label className="check" style={{ margin: '0.5rem 0' }}>
          <input
            type="checkbox"
            checked={testLocation}
            onChange={(e) => {
              setTestLocation(e.target.checked);
              localStorage.setItem('devTestLocation', e.target.checked ? 'on' : 'off');
            }}
          />
          Dev mode: use test location (Koramangala)
        </label>
      )}
      {online && !active && (
        <small className="muted">Keep this app open while you're online. You'll get requests within {config.pricing.matchRadiusKm} km.</small>
      )}

      <div style={{ height: '1rem' }} />

      {justEnded && (
        <Card title="Trip ended" actions={<button onClick={() => setJustEnded(null)}>Done</button>}>
          {justEnded.fare && <FareTable fare={justEnded.fare} showSplit />}
          <p className="muted">The customer pays in their app. Your earnings are settled weekly.</p>
        </Card>
      )}

      {active ? (
        <ActiveTrip booking={active} onChange={bookings.reload} onEnded={setJustEnded} />
      ) : (
        online &&
        (offers.data?.length ? (
          offers.data.map((b) => (
            <Offer key={b.id} booking={b} config={config} position={position} onChange={() => (offers.reload(), bookings.reload())} />
          ))
        ) : (
          <p className="muted pulse" style={{ textAlign: 'center' }}>
            Waiting for requests…
          </p>
        ))
      )}
    </>
  );
}

function Offer({
  booking: b,
  config,
  position,
  onChange,
}: {
  booking: Booking;
  config: PublicConfig;
  position: { lat: number; lng: number } | null;
  onChange: () => void;
}) {
  const { busy, error, run } = useAction();
  const earning = Math.round(b.estimatePaise * (1 - config.pricing.commissionPct / 100));
  const distance = position ? haversineKm(position.lat, position.lng, b.pickupLat, b.pickupLng) : null;
  return (
    <section className="card highlight">
      <div className="row between">
        <h2>New request</h2>
        {distance != null && <strong>{distance.toFixed(1)} km away</strong>}
      </div>
      <p>{b.pickupAddress}</p>
      <p className="muted">
        {b.car.make} {b.car.model} · <strong>{b.car.transmission}</strong> · {b.car.carType}
      </p>
      <div className="row between">
        <span>{b.estimatedHours} hrs (estimated)</span>
        <strong>~{formatINR(earning)} for you</strong>
      </div>
      <ErrorText error={error} />
      <div className="actions">
        <button className="primary" style={{ flex: 2 }} disabled={busy} onClick={() => run(async () => (await api.post(`/api/driver/offers/${b.id}/accept`), track('offer_accepted', { booking_id: b.id }), onChange()))}>
          Accept
        </button>
        <button style={{ flex: 1 }} disabled={busy} onClick={() => run(async () => (await api.post(`/api/driver/offers/${b.id}/decline`), track('offer_declined', { booking_id: b.id }), onChange()))}>
          Decline
        </button>
      </div>
    </section>
  );
}

function ActiveTrip({ booking: b, onChange, onEnded }: { booking: Booking; onChange: () => void; onEnded: (b: Booking) => void }) {
  const [otp, setOtp] = useState('');
  const now = useNow();
  const { busy, error, run } = useAction();

  const act = (path: string, body?: unknown, after?: (b: Booking) => void) =>
    run(async () => {
      const updated = await api.post<Booking>(`/api/driver/bookings/${b.id}/${path}`, body);
      setOtp('');
      track(`trip_${path}`, { booking_id: b.id });
      after?.(updated);
      onChange();
    });

  return (
    <section className="card highlight">
      <div className="row between">
        <h2>{STATUS_LABEL[b.status]}</h2>
        <span className="muted">#{b.id}</span>
      </div>
      <p>
        <strong>{b.customer?.name ?? 'Customer'}</strong>
      </p>
      <p>{b.pickupAddress}</p>
      {b.pickupNotes && <p className="muted">Note: {b.pickupNotes}</p>}
      <p className="muted">
        {b.car.make} {b.car.model} · {b.car.regNumber} · {b.car.transmission}
      </p>

      <div className="actions">
        {b.customer?.phone && (
          <a href={`tel:${b.customer.phone}`}>
            <button>Call customer</button>
          </a>
        )}
        {b.status === 'driver_assigned' && (
          <a href={mapsDirectionsUrl(b.pickupLat, b.pickupLng)} target="_blank" rel="noreferrer">
            <button>Navigate</button>
          </a>
        )}
      </div>

      {b.status === 'driver_assigned' && (
        <button className="primary big" style={{ marginTop: '1rem' }} disabled={busy} onClick={() => act('arrived')}>
          I've arrived
        </button>
      )}

      {b.status === 'in_progress' && b.startedAt && <div className="timer" style={{ margin: '1rem 0' }}>{formatElapsed(b.startedAt, now)}</div>}

      {(b.status === 'driver_arrived' || b.status === 'in_progress') && (
        <form
          className="stack"
          style={{ marginTop: '1rem' }}
          onSubmit={(e) => {
            e.preventDefault();
            if (b.status === 'driver_arrived') act('start', { otp });
            else act('end', { otp }, onEnded);
          }}
        >
          <label>
            {b.status === 'driver_arrived' ? 'Ask the customer for the start OTP' : 'Ask the customer for the end OTP'}
            <input
              className="otp-input"
              inputMode="numeric"
              maxLength={4}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              required
            />
          </label>
          <button className="primary big" disabled={busy || otp.length !== 4}>
            {b.status === 'driver_arrived' ? 'Start trip' : 'End trip'}
          </button>
        </form>
      )}

      <ErrorText error={error} />

      {(b.status === 'driver_assigned' || b.status === 'driver_arrived') && (
        <div className="actions">
          <button
            className="danger small"
            disabled={busy}
            onClick={() => {
              const reason = prompt('Why can’t you take this trip?');
              if (reason && reason.trim().length >= 3) act('release', { reason });
            }}
          >
            Can't do this trip
          </button>
        </div>
      )}
    </section>
  );
}
