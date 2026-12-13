import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { Ctx } from '../context.ts';
import { badRequest, tooMany } from '../errors.ts';

const TTL_MS = 5 * 60_000;
const RESEND_MS = 30_000;
const MAX_ATTEMPTS = 5;

type Purpose = 'driver_login' | 'verify_phone';

function hash(ctx: Ctx, code: string) {
  return createHmac('sha256', ctx.config.jwtSecret).update(code).digest('hex');
}

/** Sends a 6-digit OTP. Returns the code only in dev mode, so local testing needs no SMS. */
export async function sendOtp(ctx: Ctx, purpose: Purpose, phone: string): Promise<string | undefined> {
  const key = `${purpose}:${phone}`;
  const now = Date.now();
  const existing = ctx.db.get<{ sent_at: number }>('SELECT sent_at FROM otp_codes WHERE key = $key', { key });
  if (existing && now - existing.sent_at < RESEND_MS) {
    throw tooMany('Please wait a few seconds before requesting another OTP');
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  ctx.db.run(
    `INSERT INTO otp_codes (key, code_hash, expires_at, attempts, sent_at) VALUES ($key, $hash, $exp, 0, $now)
     ON CONFLICT (key) DO UPDATE SET code_hash = $hash, expires_at = $exp, attempts = 0, sent_at = $now`,
    { key, hash: hash(ctx, code), exp: now + TTL_MS, now },
  );
  await ctx.sms.sendOtp(phone, code);
  return ctx.config.devMode ? code : undefined;
}

export function verifyOtp(ctx: Ctx, purpose: Purpose, phone: string, code: string): void {
  const key = `${purpose}:${phone}`;
  const row = ctx.db.get<{ code_hash: string; expires_at: number; attempts: number }>(
    'SELECT code_hash, expires_at, attempts FROM otp_codes WHERE key = $key',
    { key },
  );
  if (!row || row.expires_at < Date.now()) throw badRequest('OTP expired. Please request a new one.');
  if (row.attempts >= MAX_ATTEMPTS) throw tooMany('Too many wrong attempts. Please request a new OTP.');
  const ok = timingSafeEqual(Buffer.from(hash(ctx, code)), Buffer.from(row.code_hash));
  if (!ok) {
    ctx.db.run('UPDATE otp_codes SET attempts = attempts + 1 WHERE key = $key', { key });
    throw badRequest('Incorrect OTP');
  }
  ctx.db.run('DELETE FROM otp_codes WHERE key = $key', { key });
}
