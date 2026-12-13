import { randomInt } from 'node:crypto';
import {
  ACTIVE_STATUSES,
  DRIVER_BUSY_STATUSES,
  canTransition,
  computeFare,
  estimateFare,
  haversineKm,
  isInServiceArea,
  type Booking,
  type BookingStatus,
  type FareBreakdown,
  type PricingConfig,
  type Role,
} from '@app/shared';
import type { Ctx } from '../context.ts';
import type { Params } from '../db.ts';
import { badRequest, conflict, forbidden, notFound, tooMany } from '../errors.ts';
import { getPricing } from './settings.ts';

export interface Actor {
  id: number;
  role: Role;
}

interface BookingRow {
  id: number;
  customer_id: number;
  car_id: number;
  driver_id: number | null;
  status: BookingStatus;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  pickup_notes: string | null;
  estimated_hours: number;
  estimate_paise: number;
  pricing_json: string;
  start_otp: string;
  end_otp: string;
  fare_json: string | null;
  created_at: number;
  assigned_at: number | null;
  arrived_at: number | null;
  started_at: number | null;
  ended_at: number | null;
  paid_at: number | null;
  cancelled_at: number | null;
  cancelled_by: Role | null;
  cancel_reason: string | null;
  rating: number | null;
  feedback: string | null;
  payout_id: number | null;
  car_make: string;
  car_model: string;
  car_reg: string;
  car_transmission: 'manual' | 'automatic';
  car_type: 'hatchback' | 'sedan' | 'suv' | 'luxury';
  customer_name: string | null;
  customer_phone: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  driver_rating_sum: number | null;
  driver_rating_count: number | null;
}

export const BOOKING_SELECT = `
  SELECT b.*,
    c.make AS car_make, c.model AS car_model, c.reg_number AS car_reg,
    c.transmission AS car_transmission, c.car_type AS car_type,
    cu.name AS customer_name, cu.phone AS customer_phone,
    du.name AS driver_name, du.phone AS driver_phone,
    d.rating_sum AS driver_rating_sum, d.rating_count AS driver_rating_count
  FROM bookings b
  JOIN cars c ON c.id = b.car_id
  JOIN users cu ON cu.id = b.customer_id
  LEFT JOIN users du ON du.id = b.driver_id
  LEFT JOIN drivers d ON d.user_id = b.driver_id`;

const OTP_MAX_FAILURES = 5;
const OTP_LOCK_MS = 15 * 60_000;
const DRIVER_LOCATION_FRESH_MS = 10 * 60_000;

// ---------- reading ----------

function rowById(ctx: Ctx, id: number): BookingRow {
  const row = ctx.db.get<BookingRow>(`${BOOKING_SELECT} WHERE b.id = $id`, { id });
  if (!row) throw notFound('Booking not found');
  return row;
}

export function serialize(row: BookingRow, viewer: Actor): Booking {
  const isCustomer = viewer.role === 'customer';
  const isAssignedDriver = viewer.role === 'driver' && row.driver_id === viewer.id;
  const showDriver = row.driver_id != null && viewer.role !== 'driver';
  const showCustomer = viewer.role === 'admin' || isAssignedDriver;
  const booking: Booking = {
    id: row.id,
    status: row.status,
    car: {
      id: row.car_id,
      make: row.car_make,
      model: row.car_model,
      regNumber: row.car_reg,
      transmission: row.car_transmission,
      carType: row.car_type,
    },
    pickupAddress: row.pickup_address,
    pickupLat: row.pickup_lat,
    pickupLng: row.pickup_lng,
    pickupNotes: row.pickup_notes,
    estimatedHours: row.estimated_hours,
    estimatePaise: row.estimate_paise,
    fare: row.fare_json ? (JSON.parse(row.fare_json) as FareBreakdown) : null,
    customer: showCustomer ? { id: row.customer_id, name: row.customer_name, phone: row.customer_phone } : null,
    driver: showDriver
      ? {
          id: row.driver_id!,
          name: row.driver_name,
          phone: row.driver_phone,
          rating: row.driver_rating_count ? row.driver_rating_sum! / row.driver_rating_count : null,
        }
      : null,
    createdAt: row.created_at,
    assignedAt: row.assigned_at,
    arrivedAt: row.arrived_at,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    paidAt: row.paid_at,
    cancelledAt: row.cancelled_at,
    cancelledBy: row.cancelled_by,
    cancelReason: row.cancel_reason,
    rating: row.rating,
    feedback: row.feedback,
    payoutId: row.payout_id,
  };
  // OTPs go only to the customer, who reads them out to the driver at handover.
  if (isCustomer && (row.status === 'driver_assigned' || row.status === 'driver_arrived')) booking.startOtp = row.start_otp;
  if (isCustomer && row.status === 'in_progress') booking.endOtp = row.end_otp;
  return booking;
}

export function getBookingFor(ctx: Ctx, id: number, viewer: Actor): Booking {
  const row = rowById(ctx, id);
  if (viewer.role === 'customer' && row.customer_id !== viewer.id) throw notFound('Booking not found');
  if (viewer.role === 'driver' && row.driver_id !== viewer.id && !hasPendingOffer(ctx, id, viewer.id)) {
    throw notFound('Booking not found');
  }
  return serialize(row, viewer);
}

export function listBookings(ctx: Ctx, where: string, params: Params, viewer: Actor, limit = 50): Booking[] {
  return ctx.db
    .all<BookingRow>(`${BOOKING_SELECT} WHERE ${where} ORDER BY b.id DESC LIMIT ${limit}`, params)
    .map((r) => serialize(r, viewer));
}

function hasPendingOffer(ctx: Ctx, bookingId: number, driverId: number) {
  return !!ctx.db.get(
    "SELECT 1 FROM booking_offers WHERE booking_id = $b AND driver_id = $d AND response = 'pending'",
    { b: bookingId, d: driverId },
  );
}

// ---------- state changes ----------

function inList(prefix: string, values: string[], params: Params): string {
  return values
    .map((v, i) => {
      params[`${prefix}${i}`] = v;
      return `$${prefix}${i}`;
    })
    .join(', ');
}

/**
 * Atomically moves a booking from one of `from` to `to`. Fails with 409 if the booking
 * is no longer in an allowed state (e.g. another driver accepted first).
 */
function transition(
  ctx: Ctx,
  id: number,
  from: BookingStatus[],
  to: BookingStatus,
  actor: Actor | null,
  opts: { patch?: Params; driverId?: number; note?: string; conflictMessage?: string } = {},
) {
  for (const f of from) if (!canTransition(f, to)) throw new Error(`Invalid transition ${f} -> ${to}`);
  const params: Params = { id, to, ...(opts.patch ?? {}) };
  const sets = ['status = $to', ...Object.keys(opts.patch ?? {}).map((k) => `${k} = $${k}`)];
  let where = `id = $id AND status IN (${inList('from', from, params)})`;
  if (opts.driverId != null) {
    where += ' AND driver_id = $actorDriver';
    params.actorDriver = opts.driverId;
  }
  const { changes } = ctx.db.run(`UPDATE bookings SET ${sets.join(', ')} WHERE ${where}`, params);
  if (changes === 0) throw conflict(opts.conflictMessage ?? 'This booking has changed. Please refresh.');
  logEvent(ctx, id, to, actor, opts.note);
}

function logEvent(ctx: Ctx, bookingId: number, status: string, actor: Actor | null, note?: string) {
  ctx.db.run(
    `INSERT INTO booking_events (booking_id, status, actor_id, actor_role, note, created_at)
     VALUES ($b, $s, $aid, $arole, $note, $now)`,
    { b: bookingId, s: status, aid: actor?.id ?? null, arole: actor?.role ?? null, note: note ?? null, now: Date.now() },
  );
}

/** Tells everyone involved in a booking to refetch it. */
export function broadcast(ctx: Ctx, id: number) {
  const row = ctx.db.get<{ customer_id: number; driver_id: number | null; status: string }>(
    'SELECT customer_id, driver_id, status FROM bookings WHERE id = $id',
    { id },
  );
  if (!row) return;
  const payload = { bookingId: id, status: row.status };
  ctx.notify.toUser(row.customer_id, 'booking:update', payload);
  if (row.driver_id) ctx.notify.toUser(row.driver_id, 'booking:update', payload);
  ctx.notify.toAdmins('booking:update', payload);
}

function generateOtps(): [string, string] {
  const start = String(randomInt(1000, 10000));
  let end = String(randomInt(1000, 10000));
  while (end === start) end = String(randomInt(1000, 10000));
  return [start, end];
}

export interface CreateBookingInput {
  carId: number;
  pickupAddress: string;
  pickupLat: number;
  pickupLng: number;
  pickupNotes?: string | null;
  estimatedHours: number;
}

export function createBooking(ctx: Ctx, customer: Actor, input: CreateBookingInput): Booking {
  const id = ctx.db.tx(() => {
    const user = ctx.db.get<{ phone_verified_at: number | null }>(
      'SELECT phone_verified_at FROM users WHERE id = $id',
      { id: customer.id },
    );
    if (!user?.phone_verified_at) throw badRequest('Please verify your phone number first');

    const car = ctx.db.get('SELECT id FROM cars WHERE id = $id AND user_id = $u AND deleted_at IS NULL', {
      id: input.carId,
      u: customer.id,
    });
    if (!car) throw badRequest('Please choose one of your cars');

    const params: Params = { u: customer.id };
    const open = ctx.db.get<{ status: string }>(
      `SELECT status FROM bookings WHERE customer_id = $u AND status IN (${inList('s', [...ACTIVE_STATUSES, 'completed'], params)}) LIMIT 1`,
      params,
    );
    if (open?.status === 'completed') throw conflict('Please pay for your previous trip before booking again');
    if (open) throw conflict('You already have a booking in progress');

    if (!isInServiceArea(input.pickupLat, input.pickupLng)) {
      throw badRequest('Sorry, we only serve Bengaluru right now');
    }
    const pricing = getPricing(ctx.db);
    if (input.estimatedHours < pricing.minBookingHours || input.estimatedHours > pricing.maxBookingHours) {
      throw badRequest(`Bookings must be between ${pricing.minBookingHours} and ${pricing.maxBookingHours} hours`);
    }

    const now = Date.now();
    const [startOtp, endOtp] = generateOtps();
    const { lastId } = ctx.db.run(
      `INSERT INTO bookings (customer_id, car_id, status, pickup_address, pickup_lat, pickup_lng, pickup_notes,
         estimated_hours, estimate_paise, pricing_json, start_otp, end_otp, created_at)
       VALUES ($u, $car, 'requested', $addr, $lat, $lng, $notes, $hours, $est, $pricing, $so, $eo, $now)`,
      {
        u: customer.id,
        car: input.carId,
        addr: input.pickupAddress,
        lat: input.pickupLat,
        lng: input.pickupLng,
        notes: input.pickupNotes ?? null,
        hours: input.estimatedHours,
        est: estimateFare(pricing, now, input.estimatedHours).totalPaise,
        pricing: JSON.stringify(pricing),
        so: startOtp,
        eo: endOtp,
        now,
      },
    );
    logEvent(ctx, lastId, 'requested', customer);
    return lastId;
  });
  offerBooking(ctx, id);
  broadcast(ctx, id);
  return getBookingFor(ctx, id, customer);
}

// ---------- matching ----------

interface CandidateRow {
  user_id: number;
  lat: number;
  lng: number;
}

function eligibleDriversQuery(extraWhere: string) {
  return `
    SELECT d.user_id, d.lat, d.lng FROM drivers d
    WHERE d.status = 'approved' AND d.is_online = 1 AND d.location_at > $since
      AND (CASE WHEN $transmission = 'automatic' THEN d.drives_automatic ELSE d.drives_manual END) = 1
      AND NOT EXISTS (SELECT 1 FROM bookings x WHERE x.driver_id = d.user_id
                      AND x.status IN ('driver_assigned', 'driver_arrived', 'in_progress'))
      AND NOT EXISTS (SELECT 1 FROM booking_offers o WHERE o.booking_id = $bookingId
                      AND o.driver_id = d.user_id AND o.response = 'declined')
      ${extraWhere}`;
}

function createOffers(ctx: Ctx, bookingId: number, driverIds: number[]) {
  const now = Date.now();
  for (const driverId of driverIds) {
    const { changes } = ctx.db.run(
      `INSERT INTO booking_offers (booking_id, driver_id, created_at) VALUES ($b, $d, $now)
       ON CONFLICT (booking_id, driver_id) DO UPDATE SET response = 'pending', created_at = $now
       WHERE response = 'withdrawn'`,
      { b: bookingId, d: driverId, now },
    );
    if (changes > 0) ctx.notify.toUser(driverId, 'offer:new', { bookingId });
  }
}

/** Offers a requested booking to every eligible driver near the pickup point. */
export function offerBooking(ctx: Ctx, bookingId: number): number[] {
  const b = ctx.db.get<{ status: string; pickup_lat: number; pickup_lng: number; pricing_json: string; transmission: string }>(
    `SELECT b.status, b.pickup_lat, b.pickup_lng, b.pricing_json, c.transmission
     FROM bookings b JOIN cars c ON c.id = b.car_id WHERE b.id = $id`,
    { id: bookingId },
  );
  if (!b || b.status !== 'requested') return [];
  const radius = (JSON.parse(b.pricing_json) as PricingConfig).matchRadiusKm;
  const ids = ctx.db
    .all<CandidateRow>(eligibleDriversQuery(''), {
      since: Date.now() - DRIVER_LOCATION_FRESH_MS,
      transmission: b.transmission,
      bookingId,
    })
    .filter((d) => haversineKm(d.lat, d.lng, b.pickup_lat, b.pickup_lng) <= radius)
    .map((d) => d.user_id);
  createOffers(ctx, bookingId, ids);
  return ids;
}

/** When a driver comes online or moves, offer them any open requests nearby. */
export function offerOpenBookingsToDriver(ctx: Ctx, driverId: number) {
  const open = ctx.db.all<{ id: number; pickup_lat: number; pickup_lng: number; pricing_json: string; transmission: string }>(
    `SELECT b.id, b.pickup_lat, b.pickup_lng, b.pricing_json, c.transmission
     FROM bookings b JOIN cars c ON c.id = b.car_id WHERE b.status = 'requested'`,
  );
  for (const b of open) {
    const me = ctx.db.get<CandidateRow>(eligibleDriversQuery('AND d.user_id = $driverId'), {
      since: Date.now() - DRIVER_LOCATION_FRESH_MS,
      transmission: b.transmission,
      bookingId: b.id,
      driverId,
    });
    const radius = (JSON.parse(b.pricing_json) as PricingConfig).matchRadiusKm;
    if (me && haversineKm(me.lat, me.lng, b.pickup_lat, b.pickup_lng) <= radius) createOffers(ctx, b.id, [driverId]);
  }
}

function withdrawOtherOffers(ctx: Ctx, bookingId: number, exceptDriverId: number | null) {
  const others = ctx.db.all<{ driver_id: number }>(
    "SELECT driver_id FROM booking_offers WHERE booking_id = $b AND response = 'pending' AND driver_id IS NOT $d",
    { b: bookingId, d: exceptDriverId },
  );
  ctx.db.run(
    "UPDATE booking_offers SET response = 'withdrawn', responded_at = $now WHERE booking_id = $b AND response = 'pending' AND driver_id IS NOT $d",
    { b: bookingId, d: exceptDriverId, now: Date.now() },
  );
  for (const o of others) ctx.notify.toUser(o.driver_id, 'offer:gone', { bookingId });
}

export function driverIsBusy(ctx: Ctx, driverId: number): boolean {
  const params: Params = { d: driverId };
  return !!ctx.db.get(
    `SELECT 1 FROM bookings WHERE driver_id = $d AND status IN (${inList('s', DRIVER_BUSY_STATUSES, params)})`,
    params,
  );
}

function assertDriverApproved(ctx: Ctx, driverId: number) {
  const d = ctx.db.get<{ status: string }>('SELECT status FROM drivers WHERE user_id = $d', { d: driverId });
  if (d?.status !== 'approved') throw forbidden('Driver is not approved');
}

export function acceptOffer(ctx: Ctx, driver: Actor, bookingId: number): Booking {
  ctx.db.tx(() => {
    assertDriverApproved(ctx, driver.id);
    if (driverIsBusy(ctx, driver.id)) throw conflict('Finish your current trip first');
    if (!hasPendingOffer(ctx, bookingId, driver.id)) throw conflict('This request is no longer available');
    transition(ctx, bookingId, ['requested'], 'driver_assigned', driver, {
      patch: { driver_id: driver.id, assigned_at: Date.now() },
      conflictMessage: 'Another driver accepted this request',
    });
    ctx.db.run(
      "UPDATE booking_offers SET response = 'accepted', responded_at = $now WHERE booking_id = $b AND driver_id = $d",
      { b: bookingId, d: driver.id, now: Date.now() },
    );
    withdrawOtherOffers(ctx, bookingId, driver.id);
  });
  broadcast(ctx, bookingId);
  return getBookingFor(ctx, bookingId, driver);
}

export function declineOffer(ctx: Ctx, driver: Actor, bookingId: number) {
  ctx.db.run(
    "UPDATE booking_offers SET response = 'declined', responded_at = $now WHERE booking_id = $b AND driver_id = $d AND response = 'pending'",
    { b: bookingId, d: driver.id, now: Date.now() },
  );
}

export function adminAssign(ctx: Ctx, admin: Actor, bookingId: number, driverId: number): Booking {
  ctx.db.tx(() => {
    assertDriverApproved(ctx, driverId);
    if (driverIsBusy(ctx, driverId)) throw conflict('That driver is on another trip');
    transition(ctx, bookingId, ['requested'], 'driver_assigned', admin, {
      patch: { driver_id: driverId, assigned_at: Date.now() },
      note: `assigned driver ${driverId}`,
    });
    withdrawOtherOffers(ctx, bookingId, null);
  });
  broadcast(ctx, bookingId);
  return getBookingFor(ctx, bookingId, admin);
}

// ---------- trip lifecycle (driver) ----------

export function markArrived(ctx: Ctx, driver: Actor, bookingId: number): Booking {
  transition(ctx, bookingId, ['driver_assigned'], 'driver_arrived', driver, {
    driverId: driver.id,
    patch: { arrived_at: Date.now() },
  });
  broadcast(ctx, bookingId);
  return getBookingFor(ctx, bookingId, driver);
}

function checkTripOtp(ctx: Ctx, row: BookingRow, driver: Actor, otp: string, expected: string) {
  const failures = ctx.db.get<{ n: number }>(
    "SELECT COUNT(*) AS n FROM booking_events WHERE booking_id = $b AND status = 'otp_failed' AND created_at > $since",
    { b: row.id, since: Date.now() - OTP_LOCK_MS },
  )!.n;
  if (failures >= OTP_MAX_FAILURES) throw tooMany('Too many wrong OTPs. Please contact support.');
  if (otp.trim() !== expected) {
    logEvent(ctx, row.id, 'otp_failed', driver);
    throw badRequest('Incorrect OTP. Ask the customer to check their app.');
  }
}

export function startTrip(ctx: Ctx, driver: Actor, bookingId: number, otp: string): Booking {
  const row = rowById(ctx, bookingId);
  if (row.driver_id !== driver.id) throw notFound('Booking not found');
  checkTripOtp(ctx, row, driver, otp, row.start_otp);
  transition(ctx, bookingId, ['driver_arrived'], 'in_progress', driver, {
    driverId: driver.id,
    patch: { started_at: Date.now() },
  });
  broadcast(ctx, bookingId);
  return getBookingFor(ctx, bookingId, driver);
}

export function endTrip(ctx: Ctx, driver: Actor, bookingId: number, otp: string): Booking {
  const row = rowById(ctx, bookingId);
  if (row.driver_id !== driver.id) throw notFound('Booking not found');
  checkTripOtp(ctx, row, driver, otp, row.end_otp);
  const endedAt = Date.now();
  const fare = computeFare(JSON.parse(row.pricing_json) as PricingConfig, row.started_at!, endedAt);
  transition(ctx, bookingId, ['in_progress'], 'completed', driver, {
    driverId: driver.id,
    patch: {
      ended_at: endedAt,
      fare_json: JSON.stringify(fare),
      total_paise: fare.totalPaise,
      commission_paise: fare.commissionPaise,
      driver_earning_paise: fare.driverEarningPaise,
    },
  });
  broadcast(ctx, bookingId);
  return getBookingFor(ctx, bookingId, driver);
}

/** Driver backs out before the trip starts: the booking goes back to the pool. */
export function releaseBooking(ctx: Ctx, driver: Actor, bookingId: number, reason: string) {
  ctx.db.tx(() => {
    transition(ctx, bookingId, ['driver_assigned', 'driver_arrived'], 'requested', driver, {
      driverId: driver.id,
      patch: { driver_id: null, assigned_at: null, arrived_at: null },
      note: `driver released: ${reason}`,
    });
    // Mark as declined so this driver isn't offered the same booking again.
    ctx.db.run(
      `INSERT INTO booking_offers (booking_id, driver_id, created_at, response, responded_at)
       VALUES ($b, $d, $now, 'declined', $now)
       ON CONFLICT (booking_id, driver_id) DO UPDATE SET response = 'declined', responded_at = $now`,
      { b: bookingId, d: driver.id, now: Date.now() },
    );
  });
  ctx.notify.toUser(driver.id, 'booking:update', { bookingId, status: 'requested' });
  offerBooking(ctx, bookingId);
  broadcast(ctx, bookingId);
}

// ---------- cancel, pay, rate ----------

export function cancelBooking(ctx: Ctx, actor: Actor, bookingId: number, reason: string): Booking {
  const row = rowById(ctx, bookingId);
  if (actor.role === 'customer' && row.customer_id !== actor.id) throw notFound('Booking not found');
  if (actor.role === 'driver') throw forbidden();
  ctx.db.tx(() => {
    transition(ctx, bookingId, ['requested', 'driver_assigned', 'driver_arrived'], 'cancelled', actor, {
      patch: { cancelled_at: Date.now(), cancelled_by: actor.role, cancel_reason: reason },
      conflictMessage: 'This booking can no longer be cancelled',
    });
    withdrawOtherOffers(ctx, bookingId, null);
  });
  broadcast(ctx, bookingId);
  return getBookingFor(ctx, bookingId, actor);
}

/** Idempotent: safe to call from both the checkout callback and the webhook. */
export function markPaid(ctx: Ctx, bookingId: number): boolean {
  const { changes } = ctx.db.run(
    "UPDATE bookings SET status = 'paid', paid_at = $now WHERE id = $id AND status = 'completed'",
    { id: bookingId, now: Date.now() },
  );
  if (changes > 0) {
    logEvent(ctx, bookingId, 'paid', null);
    broadcast(ctx, bookingId);
  }
  return changes > 0;
}

export function rateBooking(ctx: Ctx, customer: Actor, bookingId: number, rating: number, feedback: string | null) {
  ctx.db.tx(() => {
    const row = rowById(ctx, bookingId);
    if (row.customer_id !== customer.id) throw notFound('Booking not found');
    if (row.status !== 'paid') throw conflict('You can rate the trip after payment');
    if (row.rating != null) throw conflict('You have already rated this trip');
    ctx.db.run('UPDATE bookings SET rating = $r, feedback = $f WHERE id = $id', { r: rating, f: feedback, id: bookingId });
    ctx.db.run('UPDATE drivers SET rating_sum = rating_sum + $r, rating_count = rating_count + 1 WHERE user_id = $d', {
      r: rating,
      d: row.driver_id,
    });
  });
}
