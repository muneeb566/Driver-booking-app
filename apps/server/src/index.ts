import { buildApp } from './app.ts';
import { config } from './config.ts';

const { app } = await buildApp({ config });

if (config.devMode) {
  app.log.warn('DEV_MODE is on: dev login, fake payments and on-screen OTPs are enabled. Never use this in production.');
}

await app.listen({ port: config.port, host: config.host });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
