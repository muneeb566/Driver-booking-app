import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Ctx } from '../context.ts';
import { badRequest, conflict, HttpError, notFound } from '../errors.ts';
import { markPaid, type Actor } from './bookings.ts';

function safeEqualHex(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function payableBooking(ctx: Ctx, customer: Actor, bookingId: number) {
  const b = ctx.db.get<{ customer_id: number; status: string; total_paise: number }>(
    'SELECT customer_id, status, total_paise FROM bookings WHERE id = $id',
    { id: bookingId },
  );
  if (!b || b.customer_id !== customer.id) throw notFound('Booking not found');
  if (b.status === 'paid') throw conflict('This trip is already paid');
  if (b.status !== 'completed') throw conflict('This trip has not ended yet');
  return b;
}

export interface CheckoutOrder {
  orderId: string;
  amountPaise: number;
  keyId: string | null;
  /** True when Razorpay keys are not configured and DEV_MODE is on. */
  fake: boolean;
}

export async function createOrder(ctx: Ctx, customer: Actor, bookingId: number): Promise<CheckoutOrder> {
  const b = payableBooking(ctx, customer, bookingId);
  const { keyId, keySecret } = ctx.config.razorpay;
  let orderId: string;
  if (keyId && keySecret) {
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64'),
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        amount: b.total_paise,
        currency: 'INR',
        receipt: `booking_${bookingId}`,
        notes: { booking_id: String(bookingId) },
      }),
    });
    if (!res.ok) throw new HttpError(502, `Could not start payment (${res.status})`);
    orderId = ((await res.json()) as { id: string }).id;
  } else if (ctx.config.devMode) {
    orderId = `order_dev_${bookingId}_${Date.now()}`;
  } else {
    throw new HttpError(503, 'Payments are not configured');
  }
  const now = Date.now();
  ctx.db.run(
    `INSERT INTO payments (booking_id, razorpay_order_id, amount_paise, status, created_at, updated_at)
     VALUES ($b, $o, $a, 'created', $now, $now)`,
    { b: bookingId, o: orderId, a: b.total_paise, now },
  );
  return { orderId, amountPaise: b.total_paise, keyId, fake: !keyId };
}

function capture(ctx: Ctx, orderId: string, paymentId: string): number | null {
  const p = ctx.db.get<{ booking_id: number; amount_paise: number }>(
    'SELECT booking_id, amount_paise FROM payments WHERE razorpay_order_id = $o',
    { o: orderId },
  );
  if (!p) return null;
  ctx.db.tx(() => {
    ctx.db.run(
      "UPDATE payments SET status = 'captured', razorpay_payment_id = $pid, updated_at = $now WHERE razorpay_order_id = $o",
      { o: orderId, pid: paymentId, now: Date.now() },
    );
    markPaid(ctx, p.booking_id);
  });
  return p.booking_id;
}

/** Called by the customer app with the values Razorpay Checkout hands back on success. */
export function verifyCheckout(
  ctx: Ctx,
  customer: Actor,
  bookingId: number,
  body: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string },
) {
  const secret = ctx.config.razorpay.keySecret;
  if (!secret) throw new HttpError(503, 'Payments are not configured');
  const expected = createHmac('sha256', secret)
    .update(`${body.razorpay_order_id}|${body.razorpay_payment_id}`)
    .digest('hex');
  if (!safeEqualHex(expected, body.razorpay_signature)) throw badRequest('Payment verification failed');
  const owner = ctx.db.get<{ customer_id: number; booking_id: number }>(
    `SELECT b.customer_id, p.booking_id FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE p.razorpay_order_id = $o`,
    { o: body.razorpay_order_id },
  );
  if (!owner || owner.customer_id !== customer.id || owner.booking_id !== bookingId) throw notFound('Payment not found');
  capture(ctx, body.razorpay_order_id, body.razorpay_payment_id);
}

/** Dev-only stand-in for Razorpay, so the full flow can be tested locally. */
export function devCompletePayment(ctx: Ctx, customer: Actor, bookingId: number, orderId: string) {
  if (!ctx.config.devMode || ctx.config.razorpay.keyId) throw notFound();
  payableBooking(ctx, customer, bookingId);
  capture(ctx, orderId, `pay_dev_${Date.now()}`);
}

/** Razorpay webhook: the source of truth if the customer closes the app before the callback. */
export function handleWebhook(ctx: Ctx, rawBody: string, signature: string | undefined): void {
  const secret = ctx.config.razorpay.webhookSecret;
  if (!secret) throw new HttpError(503, 'Webhook secret not configured');
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  if (!signature || !safeEqualHex(expected, signature)) throw badRequest('Invalid signature');
  const event = JSON.parse(rawBody) as {
    event: string;
    payload: { payment?: { entity: { id: string; order_id: string; status: string } } };
  };
  const payment = event.payload.payment?.entity;
  if (!payment) return;
  if (event.event === 'payment.captured' || event.event === 'order.paid') {
    capture(ctx, payment.order_id, payment.id);
  } else if (event.event === 'payment.failed') {
    ctx.db.run(
      "UPDATE payments SET status = 'failed', razorpay_payment_id = $pid, updated_at = $now WHERE razorpay_order_id = $o AND status = 'created'",
      { o: payment.order_id, pid: payment.id, now: Date.now() },
    );
  }
}
