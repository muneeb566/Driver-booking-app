import type { FastifyReply, FastifyRequest } from 'fastify';
import { jwtVerify, SignJWT } from 'jose';
import type { Role, User } from '@app/shared';
import type { Ctx } from './context.ts';
import { forbidden, unauthorized } from './errors.ts';
import type { Actor } from './services/bookings.ts';

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor;
  }
}

const key = (ctx: Ctx) => new TextEncoder().encode(ctx.config.jwtSecret);

export async function signToken(ctx: Ctx, actor: Actor): Promise<string> {
  return new SignJWT({ role: actor.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(actor.id))
    .setIssuedAt()
    .setExpirationTime('30d')
    .sign(key(ctx));
}

export async function verifyToken(ctx: Ctx, token: string): Promise<Actor> {
  try {
    const { payload } = await jwtVerify(token, key(ctx), { algorithms: ['HS256'] });
    return { id: Number(payload.sub), role: payload.role as Role };
  } catch {
    throw unauthorized('Session expired. Please sign in again.');
  }
}

/** preHandler factory: requires a valid token for one of the given roles. */
export function requireRole(ctx: Ctx, ...roles: Role[]) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    // Browsers send the session in X-Session-Token so the Authorization header stays free
    // for HTTP basic auth in front of a test server. Bearer tokens are accepted too.
    const header = req.headers.authorization;
    const sessionHeader = req.headers['x-session-token'];
    const token =
      (typeof sessionHeader === 'string' && sessionHeader) || (header?.startsWith('Bearer ') ? header.slice(7) : null);
    if (!token) throw unauthorized();
    const actor = await verifyToken(ctx, token);
    if (!roles.includes(actor.role)) throw forbidden();
    const exists = ctx.db.get('SELECT 1 FROM users WHERE id = $id AND role = $role', { id: actor.id, role: actor.role });
    if (!exists) throw unauthorized();
    req.actor = actor;
  };
}

interface UserRow {
  id: number;
  role: Role;
  name: string | null;
  email: string | null;
  phone: string | null;
  phone_verified_at: number | null;
}

export function loadUser(ctx: Ctx, id: number): User {
  const u = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = $id', { id })!;
  return { id: u.id, role: u.role, name: u.name, email: u.email, phone: u.phone, phoneVerified: !!u.phone_verified_at };
}
