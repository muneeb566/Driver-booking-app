import type { FastifyInstance } from 'fastify';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { normalizeIndianPhone, type Role } from '@app/shared';
import { loadUser, requireRole, signToken } from '../auth.ts';
import type { Ctx } from '../context.ts';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../errors.ts';
import { sendOtp, verifyOtp } from '../services/otp.ts';
import { driverProfile } from './driver.ts';

const phoneSchema = z.string().transform((v, c) => {
  const p = normalizeIndianPhone(v);
  if (!p) c.addIssue({ code: 'custom', message: 'Enter a valid 10-digit Indian mobile number' });
  return p ?? '';
});

function findOrCreateGoogleUser(ctx: Ctx, role: 'customer' | 'admin', sub: string, email: string, name: string | null) {
  if (role === 'admin' && !ctx.config.adminEmails.includes(email.toLowerCase())) {
    throw forbidden('This Google account is not an admin');
  }
  const existing = ctx.db.get<{ id: number }>('SELECT id FROM users WHERE google_sub = $sub AND role = $role', { sub, role });
  if (existing) {
    ctx.db.run('UPDATE users SET email = $email WHERE id = $id', { email, id: existing.id });
    return existing.id;
  }
  return ctx.db.run(
    'INSERT INTO users (role, name, email, google_sub, created_at) VALUES ($role, $name, $email, $sub, $now)',
    { role, name, email, sub, now: Date.now() },
  ).lastId;
}

async function session(ctx: Ctx, id: number, role: Role) {
  return { token: await signToken(ctx, { id, role }), user: loadUser(ctx, id) };
}

export function authRoutes(app: FastifyInstance, ctx: Ctx) {
  const google = ctx.config.googleClientId ? new OAuth2Client(ctx.config.googleClientId) : null;

  app.post('/api/auth/google', async (req) => {
    const body = z.object({ credential: z.string(), role: z.enum(['customer', 'admin']) }).parse(req.body);
    if (!google) throw new HttpError(503, 'Google sign-in is not configured');
    const ticket = await google
      .verifyIdToken({ idToken: body.credential, audience: ctx.config.googleClientId! })
      .catch(() => {
        throw badRequest('Google sign-in failed');
      });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email || !p.email_verified) throw badRequest('Your Google email is not verified');
    const id = findOrCreateGoogleUser(ctx, body.role, p.sub, p.email, p.name ?? null);
    return session(ctx, id, body.role);
  });

  // Local development only: skips Google so you can test without OAuth credentials.
  app.post('/api/auth/dev-login', async (req) => {
    if (!ctx.config.devMode) throw notFound();
    const body = z
      .object({ role: z.enum(['customer', 'admin']), email: z.string().email(), name: z.string().min(1) })
      .parse(req.body);
    const id = findOrCreateGoogleUser(ctx, body.role, `dev:${body.email}`, body.email, body.name);
    return session(ctx, id, body.role);
  });

  // Drivers sign in with phone + OTP.
  app.post('/api/auth/driver/otp', async (req) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    const devCode = await sendOtp(ctx, 'driver_login', phone);
    return { sent: true, devCode };
  });

  app.post('/api/auth/driver/verify', async (req) => {
    const { phone, code } = z.object({ phone: phoneSchema, code: z.string().length(6) }).parse(req.body);
    verifyOtp(ctx, 'driver_login', phone, code);
    const id = ctx.db.tx(() => {
      const existing = ctx.db.get<{ id: number }>(
        "SELECT id FROM users WHERE phone = $phone AND role = 'driver' AND phone_verified_at IS NOT NULL",
        { phone },
      );
      if (existing) return existing.id;
      const now = Date.now();
      const { lastId } = ctx.db.run(
        "INSERT INTO users (role, phone, phone_verified_at, created_at) VALUES ('driver', $phone, $now, $now)",
        { phone, now },
      );
      ctx.db.run('INSERT INTO drivers (user_id) VALUES ($id)', { id: lastId });
      return lastId;
    });
    return session(ctx, id, 'driver');
  });

  const anyUser = requireRole(ctx, 'customer', 'driver', 'admin');

  app.get('/api/me', { preHandler: anyUser }, async (req) => {
    const user = loadUser(ctx, req.actor.id);
    return { user, driver: user.role === 'driver' ? driverProfile(ctx, user.id) : null };
  });

  app.patch('/api/me', { preHandler: anyUser }, async (req) => {
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    ctx.db.run('UPDATE users SET name = $name WHERE id = $id', { name, id: req.actor.id });
    return { user: loadUser(ctx, req.actor.id) };
  });

  // Customers (who sign in with Google) verify a phone number before their first booking.
  const customer = requireRole(ctx, 'customer');

  app.post('/api/me/phone/otp', { preHandler: customer }, async (req) => {
    const { phone } = z.object({ phone: phoneSchema }).parse(req.body);
    const devCode = await sendOtp(ctx, 'verify_phone', phone);
    return { sent: true, devCode };
  });

  app.post('/api/me/phone/verify', { preHandler: customer }, async (req) => {
    const { phone, code } = z.object({ phone: phoneSchema, code: z.string().length(6) }).parse(req.body);
    verifyOtp(ctx, 'verify_phone', phone, code);
    const taken = ctx.db.get(
      "SELECT 1 FROM users WHERE phone = $phone AND role = 'customer' AND phone_verified_at IS NOT NULL AND id != $id",
      { phone, id: req.actor.id },
    );
    if (taken) throw conflict('This number is linked to another account');
    ctx.db.run('UPDATE users SET phone = $phone, phone_verified_at = $now WHERE id = $id', {
      phone,
      now: Date.now(),
      id: req.actor.id,
    });
    return { user: loadUser(ctx, req.actor.id) };
  });
}
