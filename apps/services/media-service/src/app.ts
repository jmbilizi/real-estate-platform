import express, { type Express } from 'express';
import { NOT_FOUND_BODY } from '@media/contracts';
import { createAccountErasureRouter } from './account-erasure/routes';
import { limitsFromEnv, type UploadLimits } from './shared/config';
import {
  type IntrospectionClient,
  introspectionClientFromEnv,
} from './shared/account-introspection';
import { type Storage, storageFromEnv } from './storage/storage';
import { createUploadsRouter } from './uploads/routes';
import { toOpenApiDocument } from './openapi/openapi';
import type { Queryable } from './shared/db';
import { envInt } from './shared/env';
import { errorBoundary } from './shared/error-boundary';

export interface CreateAppOptions {
  pool: Queryable;
  /** The key for `/internal/*`. Defaults to `ACCOUNT_SERVICE_INTERNAL_KEY`. */
  internalKey?: () => string | undefined;
  readyTimeoutMs?: number;
  introspection?: IntrospectionClient;
  /** Defaults to `MEDIA_STORAGE_*`. Null means no storage: upload routes answer 503. */
  storage?: Storage | null;
  limits?: UploadLimits;
}

const OPEN_API_DOCUMENT = toOpenApiDocument();

/** Rejects after `timeoutMs`, so a hung connection fails the probe too. */
async function checkDatabase(pool: Queryable, timeoutMs: number): Promise<void> {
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
  const readyTimeoutMs = options.readyTimeoutMs ?? envInt('MEDIA_DB_READY_TIMEOUT_MS', 2000);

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

  app.use(createAccountErasureRouter({ pool, internalKey: options.internalKey }));
  app.use(
    createUploadsRouter({
      pool,
      introspection: options.introspection ?? introspectionClientFromEnv(),
      storage: options.storage === undefined ? storageFromEnv() : options.storage,
      limits: options.limits ?? limitsFromEnv(),
    }),
  );

  app.use((_req, res) => {
    res.status(404).json(NOT_FOUND_BODY);
  });
  app.use(errorBoundary);

  return app;
}
