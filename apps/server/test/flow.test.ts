import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { computeFare, DEFAULT_PRICING, type Booking } from '@app/shared';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { Db } from '../src/db.ts';

const BLR = { lat: 12.9352, lng: 77.6245 }; // Koramangala
const dataDir = mkdtempSync(path.join(tmpdir(), 'driver-booking-test-'));

const config: Config = {
  port: 0,
  host: '127.0.0.1',
  dataDir,
  devMode: true,
  jwtSecret: 'test-secret-test-secret-test-secret',
  googleClientId: null,
  posthog: null,
  adminEmails: ['ops@example.com'],
  razorpay: { keyId: null, keySecret: null, webhookSecret: 'whsec_test' },
  sms: { provider: 'console', msg91AuthKey: null, msg91TemplateId: null },
  corsOrigins: [],
};

const { app } = await buildApp({ config, db: new Db(':memory:'), sms: { sendOtp: async () => {} }, logger: false });

async function call<T = any>(method: string, url: string, token?: string, body?: unknown, expect = 200): Promise<T> {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: token ? { 'x-session-token': token } : {},
    ...(body !== undefined ? { payload: body as object } : {}),
  });
  assert.equal(res.statusCode, expect, `${method} ${url} -> ${res.statusCode}: ${res.body}`);
  return res.json() as T;
}

async function upload(token: string, docType: string) {
  const boundary = '----test' + Date.now();
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${docType}.png"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const res = await app.inject({
    method: 'POST',
    url: `/api/driver/documents/${docType}`,
    headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload,
  });
  assert.equal(res.statusCode, 200, res.body);
}

async function signUpDriver(phone: string, name: string, adminToken: string): Promise<string> {
  const { token } = await call('POST', '/api/auth/dev-login', undefined, { role: 'driver', email: `${phone}@example.com`, name });
  const { devCode } = await call('POST', '/api/me/phone/otp', token, { phone });
  await call('POST', '/api/me/phone/verify', token, { phone, code: devCode });
  await call('PUT', '/api/driver/profile', token, {
    name,
    licenseNumber: 'KA0120200012345',
    licenseExpiry: '2035-01-01',
    drivesManual: true,
    drivesAutomatic: false,
  });
  for (const t of ['license_front', 'license_back', 'id_proof', 'photo']) await upload(token, t);
  await call('POST', '/api/driver/submit', token);
  const me = await call('GET', '/api/me', token);
  await call('POST', `/api/admin/drivers/${me.user.id}/status`, adminToken, { status: 'approved' });
  await call('POST', '/api/driver/online', token, { online: true, lat: BLR.lat + 0.01, lng: BLR.lng });
  return token;
}

after(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

describe('pricing', () => {
  const at = (h: number, m = 0) => Date.UTC(2026, 0, 10, h, m) - 5.5 * 3600_000; // IST wall clock
  test('base fare covers the first two hours', () => {
    const f = computeFare(DEFAULT_PRICING, at(10), at(11, 20));
    assert.equal(f.billedMinutes, 120);
    assert.equal(f.totalPaise, DEFAULT_PRICING.baseFarePaise);
  });
  test('extra time is billed in started 15-minute blocks', () => {
    const f = computeFare(DEFAULT_PRICING, at(10), at(12, 16)); // 2h16m -> 2h30m billed
    assert.equal(f.extraMinutes, 30);
    assert.equal(f.totalPaise, DEFAULT_PRICING.baseFarePaise + 2 * DEFAULT_PRICING.extraPer15MinPaise);
    assert.equal(f.commissionPaise + f.driverEarningPaise, f.totalPaise);
  });
  test('night surcharge applies when the trip crosses 10pm IST', () => {
    assert.equal(computeFare(DEFAULT_PRICING, at(19), at(21, 55)).nightSurchargePaise, 0);
    assert.equal(computeFare(DEFAULT_PRICING, at(20), at(22, 30)).nightSurchargePaise, DEFAULT_PRICING.nightSurchargePaise);
  });
});

describe('booking flow', () => {
  let admin: string, customer: string, driverA: string, driverB: string, carId: number, booking: Booking;

  before(async () => {
    admin = (await call('POST', '/api/auth/dev-login', undefined, { role: 'admin', email: 'ops@example.com', name: 'Ops' })).token;
    driverA = await signUpDriver('9876500001', 'Ravi Kumar', admin);
    driverB = await signUpDriver('9876500002', 'Suresh N', admin);
    customer = (await call('POST', '/api/auth/dev-login', undefined, { role: 'customer', email: 'c@example.com', name: 'Asha' })).token;
  });

  test('non-admin emails cannot use the ops dashboard', async () => {
    await call('POST', '/api/auth/dev-login', undefined, { role: 'admin', email: 'random@example.com', name: 'X' }, 403);
  });

  test('customer must verify phone and add a car before booking', async () => {
    const car = await call('POST', '/api/cars', customer, {
      make: 'Maruti',
      model: 'Swift',
      regNumber: 'ka 01 ab 1234',
      transmission: 'manual',
      carType: 'hatchback',
    });
    assert.equal(car.regNumber, 'KA01AB1234');
    carId = car.id;
    const body = { carId, pickupAddress: '80 Feet Road, Koramangala', pickupLat: BLR.lat, pickupLng: BLR.lng, estimatedHours: 3 };
    await call('POST', '/api/bookings', customer, body, 400);
    const { devCode } = await call('POST', '/api/me/phone/otp', customer, { phone: '9988776655' });
    await call('POST', '/api/me/phone/verify', customer, { phone: '9988776655', code: '000000' === devCode ? '111111' : '000000' }, 400);
    await call('POST', '/api/me/phone/verify', customer, { phone: '9988776655', code: devCode });
  });

  test('bookings outside Bengaluru are refused', async () => {
    await call('POST', '/api/bookings', customer, { carId, pickupAddress: 'Chennai Central', pickupLat: 13.08, pickupLng: 80.27, estimatedHours: 3 }, 400);
  });

  test('booking is offered to nearby drivers and only one can accept', async () => {
    booking = await call('POST', '/api/bookings', customer, {
      carId,
      pickupAddress: '80 Feet Road, Koramangala',
      pickupLat: BLR.lat,
      pickupLng: BLR.lng,
      estimatedHours: 3,
    });
    assert.equal(booking.status, 'requested');
    assert.equal(booking.startOtp, undefined);

    const offersA = await call<Booking[]>('GET', '/api/driver/offers', driverA);
    const offersB = await call<Booking[]>('GET', '/api/driver/offers', driverB);
    assert.deepEqual([offersA.length, offersB.length], [1, 1]);
    assert.equal(offersA[0].customer, null, 'customer details hidden until accepted');

    await call('POST', '/api/bookings', customer, { carId, pickupAddress: 'Somewhere else', pickupLat: BLR.lat, pickupLng: BLR.lng, estimatedHours: 2 }, 409);

    const accepted = await call<Booking>('POST', `/api/driver/offers/${booking.id}/accept`, driverA);
    assert.equal(accepted.status, 'driver_assigned');
    assert.equal(accepted.customer?.phone, '+919988776655');
    await call('POST', `/api/driver/offers/${booking.id}/accept`, driverB, undefined, 409);
    assert.equal((await call<Booking[]>('GET', '/api/driver/offers', driverB)).length, 0);
  });

  test('trip starts and ends only with the OTPs shown to the customer', async () => {
    const seen = await call<Booking>('GET', `/api/bookings/${booking.id}`, customer);
    assert.match(seen.startOtp!, /^\d{4}$/);
    const driverView = await call<Booking>('GET', `/api/driver/bookings/${booking.id}`, driverA);
    assert.equal(driverView.startOtp, undefined, 'driver never receives OTPs');

    await call('POST', `/api/driver/bookings/${booking.id}/start`, driverA, { otp: seen.startOtp }, 409); // not arrived yet
    await call('POST', `/api/driver/bookings/${booking.id}/arrived`, driverA);
    const wrong = seen.startOtp === '1234' ? '4321' : '1234';
    await call('POST', `/api/driver/bookings/${booking.id}/start`, driverA, { otp: wrong }, 400);
    await call('POST', `/api/driver/bookings/${booking.id}/start`, driverB, { otp: seen.startOtp }, 404);
    const started = await call<Booking>('POST', `/api/driver/bookings/${booking.id}/start`, driverA, { otp: seen.startOtp });
    assert.equal(started.status, 'in_progress');

    const during = await call<Booking>('GET', `/api/bookings/${booking.id}`, customer);
    assert.equal(during.startOtp, undefined);
    assert.match(during.endOtp!, /^\d{4}$/);
    await call('POST', `/api/bookings/${booking.id}/cancel`, customer, {}, 409); // can't cancel mid-trip

    const ended = await call<Booking>('POST', `/api/driver/bookings/${booking.id}/end`, driverA, { otp: during.endOtp });
    assert.equal(ended.status, 'completed');
    assert.equal(ended.fare!.totalPaise, DEFAULT_PRICING.baseFarePaise + (ended.fare!.nightSurchargePaise ?? 0));
  });

  test('customer cannot book again until the trip is paid', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/bookings',
      headers: { authorization: `Bearer ${customer}` },
      payload: { carId, pickupAddress: '80 Feet Road, Koramangala', pickupLat: BLR.lat, pickupLng: BLR.lng, estimatedHours: 2 },
    });
    assert.equal(r.statusCode, 409);
    assert.match(r.json().error, /pay/i);
  });

  test('payment marks the booking paid; webhook is idempotent and signature-checked', async () => {
    const order = await call('POST', `/api/bookings/${booking.id}/payment/order`, customer);
    assert.equal(order.fake, true);

    const raw = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: order.orderId, status: 'captured' } } },
    });
    const bad = await app.inject({
      method: 'POST',
      url: '/api/webhooks/razorpay',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'nope' },
      payload: raw,
    });
    assert.equal(bad.statusCode, 400);
    const sig = createHmac('sha256', 'whsec_test').update(raw).digest('hex');
    for (let i = 0; i < 2; i++) {
      const ok = await app.inject({
        method: 'POST',
        url: '/api/webhooks/razorpay',
        headers: { 'content-type': 'application/json', 'x-razorpay-signature': sig },
        payload: raw,
      });
      assert.equal(ok.statusCode, 200, ok.body);
    }
    const paid = await call<Booking>('GET', `/api/bookings/${booking.id}`, customer);
    assert.equal(paid.status, 'paid');
    await call('POST', `/api/bookings/${booking.id}/payment/order`, customer, undefined, 409);
  });

  test('rating updates the driver; ops records the payout', async () => {
    await call('POST', `/api/bookings/${booking.id}/rate`, customer, { rating: 5, feedback: 'Smooth' });
    await call('POST', `/api/bookings/${booking.id}/rate`, customer, { rating: 1 }, 409);
    const meA = await call('GET', '/api/me', driverA);
    assert.equal(meA.driver.rating, 5);

    const payables = await call<any[]>('GET', '/api/admin/payables', admin);
    assert.equal(payables.length, 1);
    const paidTrip = await call<Booking>('GET', `/api/bookings/${booking.id}`, customer);
    assert.equal(payables[0].trips, 1);
    assert.equal(payables[0].amountPaise, paidTrip.fare!.driverEarningPaise);
    await call('POST', '/api/admin/payouts', admin, { driverId: payables[0].driverId, reference: 'UPI-123456' });
    assert.equal((await call<any[]>('GET', '/api/admin/payables', admin)).length, 0);
    const earnings = await call('GET', '/api/driver/earnings', driverA);
    assert.equal(earnings.unsettledPaise, 0);
    assert.equal(earnings.payouts.length, 1);
  });

  test('driver release puts the booking back in the pool for other drivers; ops can assign', async () => {
    const b = await call<Booking>('POST', '/api/bookings', customer, {
      carId,
      pickupAddress: '80 Feet Road, Koramangala',
      pickupLat: BLR.lat,
      pickupLng: BLR.lng,
      estimatedHours: 2,
    });
    await call('POST', `/api/driver/offers/${b.id}/accept`, driverA);
    await call('POST', `/api/driver/bookings/${b.id}/release`, driverA, { reason: 'Vehicle breakdown' });
    assert.equal((await call<Booking[]>('GET', '/api/driver/offers', driverA)).length, 0, 'not re-offered to the same driver');
    assert.equal((await call<Booking[]>('GET', '/api/driver/offers', driverB)).length, 1);

    const meA = await call('GET', '/api/me', driverA);
    const assigned = await call<Booking>('POST', `/api/admin/bookings/${b.id}/assign`, admin, { driverId: meA.user.id });
    assert.equal(assigned.status, 'driver_assigned');
    assert.equal((await call<Booking[]>('GET', '/api/driver/offers', driverB)).length, 0, 'offer withdrawn');

    const cancelled = await call<Booking>('POST', `/api/bookings/${b.id}/cancel`, customer, { reason: 'Plans changed' });
    assert.equal(cancelled.status, 'cancelled');
  });

  test('drivers cannot reach customer or admin endpoints', async () => {
    await call('GET', '/api/cars', driverA, undefined, 403);
    await call('GET', '/api/admin/stats', driverA, undefined, 403);
    await call('GET', '/api/admin/stats', undefined, undefined, 401);
  });
});
