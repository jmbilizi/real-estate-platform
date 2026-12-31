import { createApp } from './app';
import { createFileChecks, startRequeue } from './checks/check-file';
import { cleanupConfigFromEnv, startCleanup } from './cleanup/cleanup';
import { limitsFromEnv } from './shared/config';
import { createPool } from './shared/db';
import { envInt } from './shared/env';
import { storageFromEnv } from './storage/storage';

const port = Number(process.env.PORT ?? 3005);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid PORT "${process.env.PORT}": use an integer from 0 to 65535.`);
}

const pool = createPool();
const storage = storageFromEnv();
const stopCleanup = startCleanup({ pool, storage }, cleanupConfigFromEnv());
const limits = limitsFromEnv();
const checks = createFileChecks(pool, storage, limits);
const stopRequeue = startRequeue(pool, checks, envInt('MEDIA_CHECK_RETRY_SECONDS', 300));

const server = createApp({ pool, storage, limits, checks }).listen(port, () => {
  console.info(`media-service listening on port ${port}`);
});

// A listener on 'error' stops Node from exiting, so exit here when the port is not available.
server.on('error', (error) => {
  console.error(`media-service cannot listen on port ${port}:`, error);
  process.exit(1);
});

// #755: finish the open requests, for at most 10 s of the pod's 30 s grace period.
process.once('SIGTERM', () => {
  stopCleanup();
  stopRequeue();
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 10_000).unref();
});
