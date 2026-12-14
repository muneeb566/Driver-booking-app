import { existsSync } from 'node:fs';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../../..');
const envFile = path.join(repoRoot, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const devMode = env.DEV_MODE === 'true';

function required(name: string, devDefault: string): string {
  const value = env[name];
  if (value) return value;
  if (devMode) return devDefault;
  throw new Error(`Missing required environment variable ${name}`);
}

export const config = {
  port: Number(env.PORT ?? 4000),
  host: env.HOST ?? '127.0.0.1',
  /** Relative paths are resolved from the repo root. */
  dataDir: path.resolve(repoRoot, env.DATA_DIR ?? 'data'),
  /** Enables dev login, fake payments and OTPs returned in API responses. Never on in production. */
  devMode,
  jwtSecret: required('JWT_SECRET', 'dev-only-secret-change-me-dev-only-secret'),
  googleClientId: env.GOOGLE_CLIENT_ID || null,
  posthog: env.POSTHOG_KEY ? { key: env.POSTHOG_KEY, host: env.POSTHOG_HOST || 'https://us.i.posthog.com' } : null,
  adminEmails: (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
  razorpay: {
    keyId: env.RAZORPAY_KEY_ID || null,
    keySecret: env.RAZORPAY_KEY_SECRET || null,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || null,
  },
  sms: {
    provider: (env.SMS_PROVIDER ?? 'console') as 'console' | 'msg91',
    msg91AuthKey: env.MSG91_AUTH_KEY || null,
    msg91TemplateId: env.MSG91_TEMPLATE_ID || null,
  },
  corsOrigins: (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
};

export type Config = typeof config;
