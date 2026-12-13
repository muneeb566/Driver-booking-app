import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ACTIVE_STATUSES, haversineKm } from '@app/shared';
import { loadUser, requireRole } from '../auth.ts';
import type { Ctx } from '../context.ts';
import { badRequest, notFound } from '../errors.ts';
import { adminAssign, cancelBooking, driverIsBusy, getBookingFor, listBookings } from '../services/bookings.ts';
import { getPricing, setPricing } from '../services/settings.ts';
import { driverProfile } from './driver.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const pricingSchema = z.object({
  baseFarePaise: z.number().int().min(0),
  baseMinutes: z.number().int().min(15).max(720),
  extraPer15MinPaise: z.number().int().min(0),
  nightSurchargePaise: z.number().int().min(0),
  nightStartHour: z.number().int().min(0).max(23),
  nightEndHour: z.number().int().min(0).max(23),
  commissionPct: z.number().min(0).max(100),
  minBookingHours: z.number().min(0.5).max(24),
  maxBookingHours: z.number().min(0.5).max(24),
  matchRadiusKm: z.number().min(0.5).max(50),
  offerTimeoutSec: z.number().int().min(10).max(3600),
});

export function adminRoutes(app: FastifyInstance, ctx: Ctx) {
  const admin = requireRole(ctx, 'admin');

  app.get('/api/admin/stats', { preHandler: admin }, async () => {
    const count = (sql: string) => ctx.db.get<{ n: number }>(sql)!.n;
    const since = Date.now() - 24 * 3600_000;
    return {
      activeBookings: count(`SELECT COUNT(*) AS n FROM bookings WHERE status IN ('requested','driver_assigned','driver_arrived','in_progress')`),
      unassigned: count(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'requested'`),
      awaitingPayment: count(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'completed'`),
      onlineDrivers: count(`SELECT COUNT(*) AS n FROM drivers WHERE is_online = 1 AND status = 'approved'`),
      pendingDrivers: count(`SELECT COUNT(*) AS n FROM drivers WHERE status = 'pending'`),
      paidLast24h: count(`SELECT COUNT(*) AS n FROM bookings WHERE status = 'paid' AND paid_at > ${since}`),
      revenueLast24hPaise: ctx.db.get<{ n: number | null }>(
        `SELECT SUM(commission_paise) AS n FROM bookings WHERE status = 'paid' AND paid_at > ${since}`,
      )!.n ?? 0,
    };
  });

  // ----- bookings -----

  app.get('/api/admin/bookings', { preHandler: admin }, async (req) => {
    const { scope } = z.object({ scope: z.enum(['active', 'all']).default('active') }).parse(req.query);
    if (scope === 'active') {
      const statuses = [...ACTIVE_STATUSES, 'completed'].map((s) => `'${s}'`).join(',');
      return listBookings(ctx, `b.status IN (${statuses})`, {}, req.actor, 200);
    }
    return listBookings(ctx, '1 = 1', {}, req.actor, 200);
  });

  app.get('/api/admin/bookings/:id', { preHandler: admin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const events = ctx.db.all(
      'SELECT status, actor_id AS actorId, actor_role AS actorRole, note, created_at AS createdAt FROM booking_events WHERE booking_id = $id ORDER BY id',
      { id },
    );
    return { booking: getBookingFor(ctx, id, req.actor), events };
  });

  /** Drivers who could take this booking, nearest first (online or not). */
  app.get('/api/admin/bookings/:id/candidates', { preHandler: admin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = getBookingFor(ctx, id, req.actor);
    const col = b.car.transmission === 'automatic' ? 'drives_automatic' : 'drives_manual';
    return ctx.db
      .all<{ user_id: number; name: string | null; phone: string | null; is_online: number; lat: number | null; lng: number | null; location_at: number | null }>(
        `SELECT d.user_id, u.name, u.phone, d.is_online, d.lat, d.lng, d.location_at
         FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.status = 'approved' AND d.${col} = 1`,
      )
      .filter((d) => !driverIsBusy(ctx, d.user_id))
      .map((d) => ({
        id: d.user_id,
        name: d.name,
        phone: d.phone,
        online: !!d.is_online,
        distanceKm: d.lat != null && d.lng != null ? haversineKm(d.lat, d.lng, b.pickupLat, b.pickupLng) : null,
        locationAt: d.location_at,
      }))
      .sort((a, b) => (a.distanceKm ?? 1e9) - (b.distanceKm ?? 1e9));
  });

  app.post('/api/admin/bookings/:id/assign', { preHandler: admin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { driverId } = z.object({ driverId: z.number().int() }).parse(req.body);
    return adminAssign(ctx, req.actor, id, driverId);
  });

  app.post('/api/admin/bookings/:id/cancel', { preHandler: admin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    return cancelBooking(ctx, req.actor, id, reason);
  });

  // ----- drivers -----

  app.get('/api/admin/drivers', { preHandler: admin }, async (req) => {
    const { status } = z
      .object({ status: z.enum(['draft', 'pending', 'approved', 'rejected', 'suspended', 'all']).default('all') })
      .parse(req.query);
    const rows = ctx.db.all<{ user_id: number }>(
      `SELECT user_id FROM drivers ${status === 'all' ? '' : 'WHERE status = $status'} ORDER BY submitted_at DESC, user_id DESC`,
      status === 'all' ? {} : { status },
    );
    return rows.map((r) => ({ user: loadUser(ctx, r.user_id), profile: driverProfile(ctx, r.user_id) }));
  });

  app.get('/api/admin/drivers/:id', { preHandler: admin }, async (req) => {
    const { id } = idParam.parse(req.params);
    if (!ctx.db.get('SELECT 1 FROM drivers WHERE user_id = $id', { id })) throw notFound();
    return { user: loadUser(ctx, id), profile: driverProfile(ctx, id) };
  });

  app.get('/api/admin/documents/:id', { preHandler: admin }, async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const doc = ctx.db.get<{ driver_id: number; file_name: string; mime_type: string }>(
      'SELECT driver_id, file_name, mime_type FROM driver_documents WHERE id = $id',
      { id },
    );
    if (!doc) throw notFound();
    reply.header('content-type', doc.mime_type).header('cache-control', 'private, no-store');
    return reply.send(createReadStream(path.join(ctx.config.dataDir, 'uploads', `driver_${doc.driver_id}`, doc.file_name)));
  });

  app.post('/api/admin/drivers/:id/status', { preHandler: admin }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z
      .object({ status: z.enum(['approved', 'rejected', 'suspended']), note: z.string().trim().max(300).nullish() })
      .parse(req.body);
    if (b.status === 'rejected' && !b.note) throw badRequest('Tell the driver why they were rejected');
    const { changes } = ctx.db.run(
      `UPDATE drivers SET status = $s, review_note = $note, reviewed_at = $now,
         is_online = CASE WHEN $s = 'approved' THEN is_online ELSE 0 END
       WHERE user_id = $id`,
      { s: b.status, note: b.note ?? null, now: Date.now(), id },
    );
    if (!changes) throw notFound();
    ctx.notify.toUser(id, 'driver:status', { status: b.status });
    return { user: loadUser(ctx, id), profile: driverProfile(ctx, id) };
  });

  // ----- pricing -----

  app.get('/api/admin/pricing', { preHandler: admin }, async () => getPricing(ctx.db));

  app.put('/api/admin/pricing', { preHandler: admin }, async (req) => {
    const p = pricingSchema.parse(req.body);
    if (p.minBookingHours > p.maxBookingHours) throw badRequest('Minimum hours must not exceed maximum hours');
    setPricing(ctx.db, p);
    return p;
  });

  // ----- driver payables -----

  app.get('/api/admin/payables', { preHandler: admin }, async () =>
    ctx.db.all(
      `SELECT b.driver_id AS driverId, u.name, u.phone, COUNT(*) AS trips, SUM(b.driver_earning_paise) AS amountPaise,
         MIN(b.paid_at) AS oldestPaidAt
       FROM bookings b JOIN users u ON u.id = b.driver_id
       WHERE b.status = 'paid' AND b.payout_id IS NULL
       GROUP BY b.driver_id ORDER BY amountPaise DESC`,
    ),
  );

  /** Record that a driver was paid (e.g. by UPI/bank transfer) for all their unsettled trips. */
  app.post('/api/admin/payouts', { preHandler: admin }, async (req) => {
    const b = z.object({ driverId: z.number().int(), reference: z.string().trim().min(3).max(100) }).parse(req.body);
    return ctx.db.tx(() => {
      const due = ctx.db.get<{ n: number; paise: number | null }>(
        "SELECT COUNT(*) AS n, SUM(driver_earning_paise) AS paise FROM bookings WHERE driver_id = $d AND status = 'paid' AND payout_id IS NULL",
        { d: b.driverId },
      )!;
      if (!due.n) throw badRequest('Nothing to settle for this driver');
      const { lastId } = ctx.db.run(
        `INSERT INTO payouts (driver_id, amount_paise, booking_count, reference, created_by, created_at)
         VALUES ($d, $amt, $n, $ref, $by, $now)`,
        { d: b.driverId, amt: due.paise, n: due.n, ref: b.reference, by: req.actor.id, now: Date.now() },
      );
      ctx.db.run("UPDATE bookings SET payout_id = $p WHERE driver_id = $d AND status = 'paid' AND payout_id IS NULL", {
        p: lastId,
        d: b.driverId,
      });
      return { id: lastId, amountPaise: due.paise, bookingCount: due.n };
    });
  });
}
