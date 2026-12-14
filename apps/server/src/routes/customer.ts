import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CAR_TYPES, estimateFare, SERVICE_AREA, type Car, type PublicConfig } from '@app/shared';
import { requireRole } from '../auth.ts';
import type { Ctx } from '../context.ts';
import { notFound } from '../errors.ts';
import {
  cancelBooking,
  createBooking,
  getBookingFor,
  listBookings,
  rateBooking,
} from '../services/bookings.ts';
import { createOrder, devCompletePayment, verifyCheckout } from '../services/payments.ts';
import { getPricing } from '../services/settings.ts';

const idParam = z.object({ id: z.coerce.number().int().positive() });

interface CarRow {
  id: number;
  make: string;
  model: string;
  reg_number: string;
  transmission: Car['transmission'];
  car_type: Car['carType'];
}
const toCar = (r: CarRow): Car => ({
  id: r.id,
  make: r.make,
  model: r.model,
  regNumber: r.reg_number,
  transmission: r.transmission,
  carType: r.car_type,
});

export function customerRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get('/api/config', async (): Promise<PublicConfig> => ({
    googleClientId: ctx.config.googleClientId,
    posthog: ctx.config.posthog,
    razorpayKeyId: ctx.config.razorpay.keyId,
    devMode: ctx.config.devMode,
    serviceArea: SERVICE_AREA,
    pricing: getPricing(ctx.db),
  }));

  app.get('/api/estimate', async (req) => {
    const { hours } = z.object({ hours: z.coerce.number().positive().max(24) }).parse(req.query);
    return estimateFare(getPricing(ctx.db), Date.now(), hours);
  });

  const customer = requireRole(ctx, 'customer');
  const anyUser = requireRole(ctx, 'customer', 'driver', 'admin');

  app.get('/api/cars', { preHandler: customer }, async (req) =>
    ctx.db
      .all<CarRow>('SELECT * FROM cars WHERE user_id = $u AND deleted_at IS NULL ORDER BY id', { u: req.actor.id })
      .map(toCar),
  );

  app.post('/api/cars', { preHandler: customer }, async (req) => {
    const b = z
      .object({
        make: z.string().trim().min(1).max(40),
        model: z.string().trim().min(1).max(40),
        regNumber: z
          .string()
          .trim()
          .toUpperCase()
          .transform((s) => s.replace(/[\s-]/g, ''))
          .pipe(z.string().regex(/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$|^\d{2}BH\d{4}[A-Z]{1,2}$/, 'Enter a valid registration number')),
        transmission: z.enum(['manual', 'automatic']),
        carType: z.enum(CAR_TYPES as [string, ...string[]]),
      })
      .parse(req.body);
    const { lastId } = ctx.db.run(
      `INSERT INTO cars (user_id, make, model, reg_number, transmission, car_type, created_at)
       VALUES ($u, $make, $model, $reg, $t, $ct, $now)`,
      { u: req.actor.id, make: b.make, model: b.model, reg: b.regNumber, t: b.transmission, ct: b.carType, now: Date.now() },
    );
    return toCar(ctx.db.get<CarRow>('SELECT * FROM cars WHERE id = $id', { id: lastId })!);
  });

  app.delete('/api/cars/:id', { preHandler: customer }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { changes } = ctx.db.run('UPDATE cars SET deleted_at = $now WHERE id = $id AND user_id = $u AND deleted_at IS NULL', {
      id,
      u: req.actor.id,
      now: Date.now(),
    });
    if (!changes) throw notFound();
    return { ok: true };
  });

  app.post('/api/bookings', { preHandler: customer }, async (req) => {
    const b = z
      .object({
        carId: z.number().int(),
        pickupAddress: z.string().trim().min(5).max(300),
        pickupLat: z.number().min(-90).max(90),
        pickupLng: z.number().min(-180).max(180),
        pickupNotes: z.string().trim().max(300).nullish(),
        estimatedHours: z.number().multipleOf(0.5),
      })
      .parse(req.body);
    return createBooking(ctx, req.actor, b);
  });

  app.get('/api/bookings', { preHandler: customer }, async (req) =>
    listBookings(ctx, 'b.customer_id = $u', { u: req.actor.id }, req.actor),
  );

  app.get('/api/bookings/:id', { preHandler: anyUser }, async (req) => {
    const { id } = idParam.parse(req.params);
    return getBookingFor(ctx, id, req.actor);
  });

  app.post('/api/bookings/:id/cancel', { preHandler: customer }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { reason } = z.object({ reason: z.string().trim().max(200).default('Cancelled by customer') }).parse(req.body ?? {});
    return cancelBooking(ctx, req.actor, id, reason);
  });

  app.post('/api/bookings/:id/rate', { preHandler: customer }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z
      .object({ rating: z.number().int().min(1).max(5), feedback: z.string().trim().max(500).nullish() })
      .parse(req.body);
    rateBooking(ctx, req.actor, id, b.rating, b.feedback ?? null);
    return getBookingFor(ctx, id, req.actor);
  });

  app.post('/api/bookings/:id/payment/order', { preHandler: customer }, async (req) => {
    const { id } = idParam.parse(req.params);
    return createOrder(ctx, req.actor, id);
  });

  app.post('/api/bookings/:id/payment/verify', { preHandler: customer }, async (req) => {
    const { id } = idParam.parse(req.params);
    const b = z
      .object({ razorpay_order_id: z.string(), razorpay_payment_id: z.string(), razorpay_signature: z.string() })
      .parse(req.body);
    verifyCheckout(ctx, req.actor, id, b);
    return getBookingFor(ctx, id, req.actor);
  });

  app.post('/api/bookings/:id/payment/dev-complete', { preHandler: customer }, async (req) => {
    const { id } = idParam.parse(req.params);
    const { orderId } = z.object({ orderId: z.string() }).parse(req.body);
    devCompletePayment(ctx, req.actor, id, orderId);
    return getBookingFor(ctx, id, req.actor);
  });
}
