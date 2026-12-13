import path from 'node:path';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import { Server as SocketServer } from 'socket.io';
import { ZodError } from 'zod';
import { verifyToken } from './auth.ts';
import type { Config } from './config.ts';
import type { Ctx, Notifier } from './context.ts';
import { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { adminRoutes } from './routes/admin.ts';
import { authRoutes } from './routes/auth.ts';
import { customerRoutes } from './routes/customer.ts';
import { driverRoutes } from './routes/driver.ts';
import { handleWebhook } from './services/payments.ts';
import { createSmsSender, type SmsSender } from './services/sms.ts';

export interface BuildOptions {
  config: Config;
  db?: Db;
  sms?: SmsSender;
  logger?: boolean;
}

export async function buildApp(opts: BuildOptions) {
  const { config } = opts;
  const app = Fastify({ logger: opts.logger ?? true, trustProxy: true, bodyLimit: 1024 * 1024 });

  let io: SocketServer | null = null;
  const notify: Notifier = {
    toUser: (userId, event, data) => io?.to(`user:${userId}`).emit(event, data),
    toAdmins: (event, data) => io?.to('admins').emit(event, data),
  };

  const ctx: Ctx = {
    config,
    db: opts.db ?? new Db(path.join(config.dataDir, 'app.db')),
    notify,
    sms: opts.sms ?? createSmsSender(config),
  };

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({ error: err.issues[0]?.message ?? 'Invalid input', issues: err.issues });
    }
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong. Please try again.' });
  });

  await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

  app.get('/api/health', async () => ({ ok: true }));
  authRoutes(app, ctx);
  customerRoutes(app, ctx);
  driverRoutes(app, ctx);
  adminRoutes(app, ctx);

  // Razorpay signs the exact raw bytes, so this route keeps the body as a string.
  await app.register(async (scope) => {
    scope.removeContentTypeParser('application/json');
    scope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    scope.post('/api/webhooks/razorpay', async (req) => {
      handleWebhook(ctx, req.body as string, req.headers['x-razorpay-signature'] as string | undefined);
      return { ok: true };
    });
  });

  app.addHook('onReady', async () => {
    io = new SocketServer(app.server, { path: '/socket.io', serveClient: false });
    io.use(async (socket, next) => {
      try {
        socket.data.actor = await verifyToken(ctx, String(socket.handshake.auth?.token ?? ''));
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });
    io.on('connection', (socket) => {
      const actor = socket.data.actor as { id: number; role: string };
      socket.join(`user:${actor.id}`);
      if (actor.role === 'admin') socket.join('admins');
    });
  });
  app.addHook('onClose', async () => {
    io?.close();
  });

  return { app, ctx };
}
