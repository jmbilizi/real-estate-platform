import { createApp } from './app';
import { createPool } from './shared/db';

const port = Number(process.env.PORT ?? 3003);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid PORT "${process.env.PORT}": use an integer from 0 to 65535.`);
}

const server = createApp({ pool: createPool() }).listen(port, () => {
  console.info(`engagement-service listening on port ${port}`);
});

// A listener on 'error' stops Node from exiting, so exit here when the port is not available.
server.on('error', (error) => {
  console.error(`engagement-service cannot listen on port ${port}:`, error);
  process.exit(1);
});

// #755: finish the open requests, for at most 10 s of the pod's 30 s grace period.
process.once('SIGTERM', () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 10_000).unref();
});
