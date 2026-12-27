// apps/api/src/server.ts

import { env } from './config/env.js';
import { buildApp } from './app.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';

async function main() {
  const app = buildApp();

  const shutdown = async () => {
    stopScheduler();
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: env.API_HOST, port: env.API_PORT });
  startScheduler(app.log);
  app.log.info(`GAS Backend API running at http://${env.API_HOST}:${env.API_PORT}/api/v1`);
}

main().catch((err) => {
  console.error('[GAS API] Fatal startup error:', err);
  process.exit(1);
});
