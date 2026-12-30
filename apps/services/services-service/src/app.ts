import express, { type Express } from 'express';
import { NOT_FOUND_BODY } from '@services/contracts';
import { createAccountErasureRouter } from './account-erasure/routes';
import { toOpenApiDocument } from './openapi/openapi';
import { createPublicRouter } from './public/routes';
import { createStaffRouter } from './staff/routes';
import { createProfileRouter } from './profiles/routes';
import { limitsFromEnv, type RequestLimits } from './requests/limits';
import { createRequestRouter } from './requests/routes';
import {
  type IntrospectionClient,
  introspectionClientFromEnv,
} from './shared/account-introspection';
import type { Database } from './shared/db';
import { envInt } from './shared/env';
import { errorBoundary } from './shared/error-boundary';

export interface CreateAppOptions {
  pool: Database;
  /** Defaults to the account-service client. */
  introspection?: IntrospectionClient;
  /** The key for `/internal/*`. Defaults to `ACCOUNT_SERVICE_INTERNAL_KEY`. */
  internalKey?: () => string | undefined;
  readyTimeoutMs?: number;
  /** Defaults to the environment, then to the safe numbers. */
  requestLimits?: RequestLimits;
}

const OPEN_API_DOCUMENT = toOpenApiDocument();

/** Rejects after `timeoutMs`, so a hung connection fails the probe too. */
async function checkDatabase(pool: Database, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Readiness check timed out.')), timeoutMs);
  });
  try {
    await Promise.race([pool.query('SELECT 1'), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Builds the app without a listener, so tests need no socket. */
export function createApp(options: CreateAppOptions): Express {
  const app = express();
  const { pool } = options;
  const readyTimeoutMs = options.readyTimeoutMs ?? envInt('SERVICES_DB_READY_TIMEOUT_MS', 2000);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  // Liveness: the process only. A database outage must not restart the pod.
  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.get('/health/ready', (_req, res) => {
    checkDatabase(pool, readyTimeoutMs)
      .then(() => res.status(200).json({ status: 'ok' }))
      .catch((error: unknown) => {
        console.error('Readiness check failed:', error);
        res.status(503).json({ status: 'unavailable' });
      });
  });

  app.get('/openapi.json', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').status(200).json(OPEN_API_DOCUMENT);
  });

  const introspection = options.introspection ?? introspectionClientFromEnv();
  app.use(createProfileRouter({ pool, introspection }));
  app.use(createStaffRouter({ pool, introspection }));
  app.use(
    createRequestRouter({ pool, introspection, limits: options.requestLimits ?? limitsFromEnv() }),
  );
  app.use(createPublicRouter({ pool }));
  app.use(createAccountErasureRouter({ pool, internalKey: options.internalKey }));

  app.use((_req, res) => {
    res.status(404).json(NOT_FOUND_BODY);
  });
  app.use(errorBoundary);

  return app;
}
