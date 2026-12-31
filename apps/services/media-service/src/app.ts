import express, { type Express } from 'express';
import { NOT_FOUND_BODY } from '@media/contracts';
import { createAccountErasureRouter } from './account-erasure/routes';
import { limitsFromEnv, type UploadLimits } from './shared/config';
import {
  type IntrospectionClient,
  introspectionClientFromEnv,
} from './shared/account-introspection';
import { type Storage, storageFromEnv } from './storage/storage';
import { createReadRouter } from './uploads/read-routes';
import { createUploadsRouter } from './uploads/routes';
import { checkFile } from './checks/check-file';
import { type CheckQueue, createCheckQueue } from './checks/queue';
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
  /** Defaults to `MEDIA_S3_*`. Null means no storage: upload routes answer 503. */
  storage?: Storage | null;
  limits?: UploadLimits;
  /** Defaults to a queue that runs `checkFile`. Tests pass their own to wait for it. */
  checks?: CheckQueue;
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

  const storage = options.storage === undefined ? storageFromEnv() : options.storage;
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

  app.use(createAccountErasureRouter({ pool, storage, internalKey: options.internalKey }));
  const limits = options.limits ?? limitsFromEnv();
  const checks =
    options.checks ??
    createCheckQueue(async (id) => {
      if (storage === null) return;
      await checkFile(
        { pool, storage, maxBytes: limits.maxBytes, maxPixels: limits.maxPixels },
        id,
      );
    });
  app.use(
    createUploadsRouter({
      pool,
      introspection: options.introspection ?? introspectionClientFromEnv(),
      storage,
      limits,
      checks,
    }),
  );
  app.use(createReadRouter({ pool, storage, internalKey: options.internalKey }));

  app.use((_req, res) => {
    res.status(404).json(NOT_FOUND_BODY);
  });
  app.use(errorBoundary);

  return app;
}
