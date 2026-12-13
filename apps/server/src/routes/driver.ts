import { createWriteStream, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DRIVER_DOC_TYPES, type DriverDocType, type DriverProfile, type DriverStatus } from '@app/shared';
import { loadUser, requireRole } from '../auth.ts';
import type { Ctx } from '../context.ts';
import { badRequest, conflict, forbidden } from '../errors.ts';
import {
  acceptOffer,
  declineOffer,
  driverIsBusy,
  endTrip,
  getBookingFor,
  listBookings,
  markArrived,
  offerOpenBookingsToDriver,
  releaseBooking,
  startTrip,
} from '../services/bookings.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const ALLOWED_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

interface DriverRow {
  status: DriverStatus;
  license_number: string | null;
  license_expiry: string | null;
  drives_manual: number;
  drives_automatic: number;
  is_online: number;
  review_note: string | null;
  rating_sum: number;
  rating_count: number;
}

export function driverProfile(ctx: Ctx, driverId: number): DriverProfile {
  const d = ctx.db.get<DriverRow>('SELECT * FROM drivers WHERE user_id = $id', { id: driverId })!;
  const documents = ctx.db
    .all<{ id: number; doc_type: DriverDocType; uploaded_at: number }>(
      'SELECT id, doc_type, uploaded_at FROM driver_documents WHERE driver_id = $id ORDER BY doc_type',
      { id: driverId },
    )
    .map((r) => ({ id: r.id, docType: r.doc_type, uploadedAt: r.uploaded_at }));
  return {
    status: d.status,
    licenseNumber: d.license_number,
    licenseExpiry: d.license_expiry,
    drivesManual: !!d.drives_manual,
    drivesAutomatic: !!d.drives_automatic,
    isOnline: !!d.is_online,
    reviewNote: d.review_note,
    rating: d.rating_count ? d.rating_sum / d.rating_count : null,
    ratingCount: d.rating_count,
    documents,
  };
}

function assertEditable(ctx: Ctx, driverId: number) {
  const status = driverProfile(ctx, driverId).status;
  if (status !== 'draft' && status !== 'rejected') throw conflict('Your profile is under review or already approved');
}

export function driverRoutes(app: FastifyInstance, ctx: Ctx) {
  const driver = requireRole(ctx, 'driver');

  // ----- onboarding -----

  app.put('/api/driver/profile', { preHandler: driver }, async (req) => {
    const b = z
      .object({
        name: z.string().trim().min(2).max(80),
        licenseNumber: z.string().trim().toUpperCase().min(8).max(20),
        licenseExpiry: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        drivesManual: z.boolean(),
        drivesAutomatic: z.boolean(),
      })
      .refine((v) => v.drivesManual || v.drivesAutomatic, 'Select at least one transmission type')
      .parse(req.body);
    assertEditable(ctx, req.actor.id);
    ctx.db.tx(() => {
      ctx.db.run('UPDATE users SET name = $name WHERE id = $id', { name: b.name, id: req.actor.id });
      ctx.db.run(
        `UPDATE drivers SET license_number = $ln, license_expiry = $le, drives_manual = $m, drives_automatic = $a
         WHERE user_id = $id`,
        { ln: b.licenseNumber, le: b.licenseExpiry, m: b.drivesManual ? 1 : 0, a: b.drivesAutomatic ? 1 : 0, id: req.actor.id },
      );
    });
    return driverProfile(ctx, req.actor.id);
  });

  app.post('/api/driver/documents/:docType', { preHandler: driver }, async (req) => {
    const { docType } = z.object({ docType: z.enum(DRIVER_DOC_TYPES) }).parse(req.params);
    assertEditable(ctx, req.actor.id);
    const file = await req.file();
    if (!file) throw badRequest('No file uploaded');
    const ext = ALLOWED_MIME[file.mimetype];
    if (!ext) throw badRequest('Upload a JPG, PNG, WEBP or PDF');
    const dir = path.join(ctx.config.dataDir, 'uploads', `driver_${req.actor.id}`);
    mkdirSync(dir, { recursive: true });
    const fileName = `${docType}-${Date.now()}.${ext}`;
    await pipeline(file.file, createWriteStream(path.join(dir, fileName)));
    if (file.file.truncated) {
      rmSync(path.join(dir, fileName), { force: true });
      throw badRequest('File is too large (max 5 MB)');
    }
    const old = ctx.db.get<{ file_name: string }>(
      'SELECT file_name FROM driver_documents WHERE driver_id = $d AND doc_type = $t',
      { d: req.actor.id, t: docType },
    );
    ctx.db.run(
      `INSERT INTO driver_documents (driver_id, doc_type, file_name, mime_type, uploaded_at) VALUES ($d, $t, $f, $m, $now)
       ON CONFLICT (driver_id, doc_type) DO UPDATE SET file_name = $f, mime_type = $m, uploaded_at = $now`,
      { d: req.actor.id, t: docType, f: fileName, m: file.mimetype, now: Date.now() },
    );
    if (old) rmSync(path.join(dir, old.file_name), { force: true });
    return driverProfile(ctx, req.actor.id);
  });

  app.post('/api/driver/submit', { preHandler: driver }, async (req) => {
    assertEditable(ctx, req.actor.id);
    const p = driverProfile(ctx, req.actor.id);
    if (!loadUser(ctx, req.actor.id).phoneVerified) throw badRequest('Verify your phone number first');
    if (!p.licenseNumber) throw badRequest('Fill in your profile first');
    const missing = DRIVER_DOC_TYPES.filter((t) => !p.documents.some((d) => d.docType === t));
    if (missing.length) throw badRequest(`Missing documents: ${missing.join(', ')}`);
    ctx.db.run("UPDATE drivers SET status = 'pending', submitted_at = $now WHERE user_id = $id", {
      now: Date.now(),
      id: req.actor.id,
    });
    ctx.notify.toAdmins('driver:submitted', { driverId: req.actor.id });
    return driverProfile(ctx, req.actor.id);
  });

  // ----- availability -----

  const location = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

  app.post('/api/driver/online', { preHandler: driver }, async (req) => {
    const b = z.object({ online: z.boolean() }).and(location.partial()).parse(req.body);
    if (b.online) {
      if (driverProfile(ctx, req.actor.id).status !== 'approved') throw forbidden('Your profile is not approved yet');
      if (b.lat == null || b.lng == null) throw badRequest('Location is required to go online');
    }
    ctx.db.run(
      `UPDATE drivers SET is_online = $on, lat = COALESCE($lat, lat), lng = COALESCE($lng, lng),
         location_at = CASE WHEN $lat IS NULL THEN location_at ELSE $now END
       WHERE user_id = $id`,
      { on: b.online ? 1 : 0, lat: b.lat ?? null, lng: b.lng ?? null, now: Date.now(), id: req.actor.id },
    );
    if (b.online) offerOpenBookingsToDriver(ctx, req.actor.id);
    return driverProfile(ctx, req.actor.id);
  });

  app.post('/api/driver/location', { preHandler: driver }, async (req) => {
    const b = location.parse(req.body);
    ctx.db.run('UPDATE drivers SET lat = $lat, lng = $lng, location_at = $now WHERE user_id = $id', {
      ...b,
      now: Date.now(),
      id: req.actor.id,
    });
    offerOpenBookingsToDriver(ctx, req.actor.id);
    return { ok: true };
  });

  // ----- requests -----

  app.get('/api/driver/offers', { preHandler: driver }, async (req) => {
    const p = driverProfile(ctx, req.actor.id);
    if (!p.isOnline || driverIsBusy(ctx, req.actor.id)) return [];
    return listBookings(
      ctx,
      `b.status = 'requested' AND EXISTS (SELECT 1 FROM booking_offers o WHERE o.booking_id = b.id
         AND o.driver_id = $d AND o.response = 'pending')`,
      { d: req.actor.id },
      req.actor,
    );
  });

  app.post('/api/driver/offers/:id/accept', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    return acceptOffer(ctx, req.actor, id);
  });

  app.post('/api/driver/offers/:id/decline', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    declineOffer(ctx, req.actor, id);
    return { ok: true };
  });

  // ----- trips -----

  app.get('/api/driver/bookings', { preHandler: driver }, async (req) =>
    listBookings(ctx, 'b.driver_id = $d', { d: req.actor.id }, req.actor, 100),
  );

  app.post('/api/driver/bookings/:id/arrived', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    return markArrived(ctx, req.actor, id);
  });

  const otpBody = z.object({ otp: z.string().regex(/^\d{4}$/, 'Enter the 4-digit OTP') });

  app.post('/api/driver/bookings/:id/start', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    return startTrip(ctx, req.actor, id, otpBody.parse(req.body).otp);
  });

  app.post('/api/driver/bookings/:id/end', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    return endTrip(ctx, req.actor, id, otpBody.parse(req.body).otp);
  });

  app.post('/api/driver/bookings/:id/release', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().min(3).max(200) }).parse(req.body);
    releaseBooking(ctx, req.actor, id, reason);
    return { ok: true };
  });

  app.get('/api/driver/earnings', { preHandler: driver }, async (req) => {
    const sum = (where: string) =>
      ctx.db.get<{ trips: number; paise: number | null }>(
        `SELECT COUNT(*) AS trips, SUM(driver_earning_paise) AS paise FROM bookings
         WHERE driver_id = $d AND status = 'paid' AND ${where}`,
        { d: req.actor.id },
      )!;
    const startOfDayIST = (() => {
      const ist = new Date(Date.now() + 5.5 * 3600_000);
      ist.setUTCHours(0, 0, 0, 0);
      return ist.getTime() - 5.5 * 3600_000;
    })();
    const today = ctx.db.get<{ trips: number; paise: number | null }>(
      `SELECT COUNT(*) AS trips, SUM(driver_earning_paise) AS paise FROM bookings
       WHERE driver_id = $d AND status = 'paid' AND ended_at >= $since`,
      { d: req.actor.id, since: startOfDayIST },
    )!;
    const payouts = ctx.db.all<{ id: number; amount_paise: number; booking_count: number; reference: string | null; created_at: number }>(
      'SELECT id, amount_paise, booking_count, reference, created_at FROM payouts WHERE driver_id = $d ORDER BY id DESC LIMIT 20',
      { d: req.actor.id },
    );
    const unsettled = sum('payout_id IS NULL');
    const total = sum('1 = 1');
    return {
      todayPaise: today.paise ?? 0,
      todayTrips: today.trips,
      unsettledPaise: unsettled.paise ?? 0,
      unsettledTrips: unsettled.trips,
      lifetimePaise: total.paise ?? 0,
      lifetimeTrips: total.trips,
      payouts: payouts.map((p) => ({
        id: p.id,
        amountPaise: p.amount_paise,
        bookingCount: p.booking_count,
        reference: p.reference,
        createdAt: p.created_at,
      })),
    };
  });

  // Lets the driver see a booking they've been offered or assigned.
  app.get('/api/driver/bookings/:id', { preHandler: driver }, async (req) => {
    const { id } = idParam.parse(req.params);
    return getBookingFor(ctx, id, req.actor);
  });
}
