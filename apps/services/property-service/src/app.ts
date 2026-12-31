import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import {
  INTERNAL_ERROR_BODY,
  MAP_PIN_CAP_DEFAULT,
  STAFF_LEAD_AGING_HOURS_DEFAULT,
} from '@cribstop/property-contracts';
import { toOpenApiDocument } from './openapi/openapi';
import { createAnalyticsPool, getPool } from './db/pool';
import { createGalleryLoader, type GalleryLoader } from './listings/gallery-loader';
import { createAccountErasureRouter } from './account-erasure/routes';
import { createListingsRouter } from './listings/routes';
import { createHomeFeedRouter } from './home-feed/routes';
import { createAddressLoader } from './listings/address-loader';
import type { AddressFetcher } from './listings/property-page';
import type { ReadPool } from './listings/repository';
import { createBrightSyncAdminRouter } from './admin/bright-sync-routes';
import type { SyncQueryable } from './jobs/bright-sync/store';
import { createAnalyticsRouter } from './analytics/routes';
import type { AnalyticsSink } from './analytics/sink';
import { createInquiriesRouter } from './inquiries/routes';
import { createBuyerRequestsRouter } from './inquiries/buyer-requests-routes';
import { createBuyerMessagesRouter } from './inquiries/buyer-messages-routes';
import { createHomePlansRouter } from './home-plans/routes';
import { createLookingForRouter } from './looking-for/routes';
import { createSavedStateReader } from './saved/identity';
import { createSavedHomesRouter } from './saved/routes';
import { createStaffRouter } from './staff/routes';
import { createStaffLeadsRouter } from './staff/leads-routes';
import { createStaffAgentsRouter } from './staff/agents-routes';
import { createAgentLeadsRouter } from './agent/agent-leads-routes';
import { type AgentRoleChecker, createHttpAgentRoleChecker } from './staff/agent-role-check';
import type { TransactionalPool } from './inquiries/lead-status-write';
import type { Queryable } from './inquiries/write';
import {
  createHttpIntrospectionClient,
  type IntrospectionClient,
} from './inquiries/account-introspection';
import { type ContactsClient, createHttpContactsClient } from './inquiries/account-contacts';
import { createRateLimiter, type RateLimiter } from './inquiries/rate-limit';

/**
 * The published OpenAPI document, generated ONCE at module load from the `@cribstop/property-contracts` schemas (`./openapi/openapi.ts`).
 * It is a pure function of the schemas, so there is nothing to recompute per request.
 *
 * Generated, never hand-written. Express emits no OpenAPI of its own, and the tempting fix — an
 * `openapi.yaml` beside the routes — is a second source of truth that drifts from the request parser
 * silently. Deriving it from the same Zod schemas the routes validate against means the document
 * cannot describe a parameter the service does not accept, or omit one it does.
 */
const OPEN_API_DOCUMENT = toOpenApiDocument();

/** account-service's internal introspection endpoint (#86). In-cluster DNS, identical across
 *  every environment, so it lives here as a default rather than in a per-env overlay. */
const DEFAULT_ACCOUNT_SERVICE_INTROSPECT_URL =
  'http://account-service-svc:8080/internal/account/introspect';
const DEFAULT_ACCOUNT_SERVICE_INTROSPECT_TIMEOUT_MS = 2000;
/** account-service's internal contacts endpoint (#689, #691). A short timeout: a list page waits on it. */
const DEFAULT_ACCOUNT_SERVICE_CONTACTS_URL =
  'http://account-service-svc:8080/internal/account/contacts';
const DEFAULT_ACCOUNT_SERVICE_CONTACTS_TIMEOUT_MS = 1500;

/** `/health/ready`'s own timeout on `SELECT 1` (#388), independent of the pool's statement_timeout,
 *  so a hung connection acquisition (not just a slow query) still fails the probe promptly. */
const DEFAULT_DB_READY_TIMEOUT_MS = 2000;

const DEFAULT_INQUIRY_RATE_LIMIT_PER_IP_MAX = 5;
const DEFAULT_INQUIRY_RATE_LIMIT_PER_IP_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_INQUIRY_RATE_LIMIT_PER_LISTING_MAX = 20;
const DEFAULT_INQUIRY_RATE_LIMIT_PER_LISTING_WINDOW_MS = 60 * 60 * 1000;

/**
 * The 4xx status an http-errors-shaped error (body-parser's included) already carries, or `null`
 * for anything else. `status`/`statusCode` are the two property names http-errors uses across
 * versions; body-parser's own errors (`entity.parse.failed`, `entity.too.large`) set `status`.
 */
function getClientErrorStatus(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) {
    return null;
  }
  const candidate = error as { status?: unknown; statusCode?: unknown };
  const status = candidate.status ?? candidate.statusCode;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** `LEAD_AGING_HOURS` as a whole number from 1 to one year. Anything else falls back to the default. */
function agingHoursFromEnv(): number {
  const hours = Math.floor(envInt('LEAD_AGING_HOURS', STAFF_LEAD_AGING_HOURS_DEFAULT));
  return hours >= 1 && hours <= 8760 ? hours : STAFF_LEAD_AGING_HOURS_DEFAULT;
}

/** Builds the real introspection client from configuration (#131). */
function defaultIntrospectionClient(): IntrospectionClient {
  return createHttpIntrospectionClient({
    url: process.env.ACCOUNT_SERVICE_INTROSPECT_URL ?? DEFAULT_ACCOUNT_SERVICE_INTROSPECT_URL,
    timeoutMs: envInt(
      'ACCOUNT_SERVICE_INTROSPECT_TIMEOUT_MS',
      DEFAULT_ACCOUNT_SERVICE_INTROSPECT_TIMEOUT_MS,
    ),
  });
}

/** Builds the real contacts client (#691). */
function defaultContactsClient(): ContactsClient {
  return createHttpContactsClient({
    url: process.env.ACCOUNT_SERVICE_CONTACTS_URL ?? DEFAULT_ACCOUNT_SERVICE_CONTACTS_URL,
    timeoutMs: envInt(
      'ACCOUNT_SERVICE_CONTACTS_TIMEOUT_MS',
      DEFAULT_ACCOUNT_SERVICE_CONTACTS_TIMEOUT_MS,
    ),
  });
}

/** Builds the real Agent-role check (#634). It reaches the same account-service as introspection. */
function defaultAgentRoleChecker(): AgentRoleChecker {
  const introspectUrl =
    process.env.ACCOUNT_SERVICE_INTROSPECT_URL ?? DEFAULT_ACCOUNT_SERVICE_INTROSPECT_URL;
  return createHttpAgentRoleChecker({
    baseUrl: new URL(introspectUrl).origin,
    timeoutMs: envInt(
      'ACCOUNT_SERVICE_INTROSPECT_TIMEOUT_MS',
      DEFAULT_ACCOUNT_SERVICE_INTROSPECT_TIMEOUT_MS,
    ),
  });
}

/** Builds the real rate limiter from configuration (#131). Limits are configuration, per the
 *  ticket's own acceptance criterion, so they are env-driven rather than constants. */
function defaultRateLimiter(): RateLimiter {
  return createRateLimiter({
    perIpMax: envInt('INQUIRY_RATE_LIMIT_PER_IP_MAX', DEFAULT_INQUIRY_RATE_LIMIT_PER_IP_MAX),
    perIpWindowMs: envInt(
      'INQUIRY_RATE_LIMIT_PER_IP_WINDOW_MS',
      DEFAULT_INQUIRY_RATE_LIMIT_PER_IP_WINDOW_MS,
    ),
    perListingMax: envInt(
      'INQUIRY_RATE_LIMIT_PER_LISTING_MAX',
      DEFAULT_INQUIRY_RATE_LIMIT_PER_LISTING_MAX,
    ),
    perListingWindowMs: envInt(
      'INQUIRY_RATE_LIMIT_PER_LISTING_WINDOW_MS',
      DEFAULT_INQUIRY_RATE_LIMIT_PER_LISTING_WINDOW_MS,
    ),
  });
}

export interface CreateAppOptions {
  /**
   * Injected so tests can exercise every route against a fake, with no socket and no database.
   * Defaults to the real pool, and `getPool()` is called lazily — inside `createApp`, not at module
   * load — so importing this module never demands `DATABASE_URL`.
   */
  pool?: ReadPool;
  /** Injected so tests can exercise the inquiry endpoint without a real account-service (#131). */
  introspection?: IntrospectionClient;
  /** Injected so tests can exercise the agent directory without account-service (#634). */
  agentRoles?: AgentRoleChecker;
  /** Injected so tests can exercise the lead dashboards without account-service (#691). */
  contacts?: ContactsClient;
  /** Injected so tests can exercise rate limiting deterministically (#131). */
  rateLimiter?: RateLimiter;
  /**
   * The listing-detail gallery fetch (`listings/gallery-loader.ts`). Defaults to a real loader
   * only when the pool is real too, so a test with a fake pool never reaches Bright.
   */
  galleryLoader?: GalleryLoader;
  addressFetcher?: AddressFetcher;
  /** Most pins one map response carries (#546). Env: MAP_PIN_CAP. */
  mapPinCap?: number;
  /** Overrides `ANALYTICS_ENABLED` (#725). */
  analyticsEnabled?: () => boolean;
  /** Overrides the analytics sinks (#824). The first is the system of record. */
  analyticsSinks?: AnalyticsSink[];
  /** The admin sync token (#338). Defaults to reading BRIGHT_ADMIN_TOKEN per request. */
  adminToken?: () => string | undefined;
  /** The internal key for `/internal/*` (#803). Defaults to reading ACCOUNT_SERVICE_INTERNAL_KEY. */
  internalKey?: () => string | undefined;
}

/**
 * Builds the Express app without starting the HTTP listener, so tests can exercise routes via
 * supertest without opening a real socket.
 *
 * This service's HTTP surface is the **Property API** (`property-service` owns
 * Communities → Properties → Units → Listings). `listings` is the resource, hence the `/listings/*`
 * paths — a service name is not a resource name.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  const pool = options.pool ?? (getPool() as unknown as ReadPool);
  const introspection = options.introspection ?? defaultIntrospectionClient();
  const contacts = options.contacts ?? defaultContactsClient();
  const rateLimiter = options.rateLimiter ?? defaultRateLimiter();

  // Only the inquiry endpoint takes a body; every other route in this service is a GET. A small
  // cap is a cheap defence against an oversized payload — the schema's own field-length limits
  // are the real bound, this just stops a very large body from being parsed at all.
  app.use(express.json({ limit: '32kb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  /**
   * Readiness (#388): does the pool actually reach Postgres, not just "is the process up". The
   * `readinessProbe` points here so Kubernetes stops routing traffic to a pod that cannot serve a
   * query, without restarting it — a DB outage must not turn into a crash-loop, which is why
   * `/health` (liveness, above) stays a pure process check.
   */
  app.get('/health/ready', (_req, res) => {
    const timeoutMs = envInt('PROPERTY_DB_READY_TIMEOUT_MS', DEFAULT_DB_READY_TIMEOUT_MS);
    const timeout = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('readiness check timed out')), timeoutMs);
    });
    Promise.race([pool.query('SELECT 1'), timeout])
      .then(() => {
        res.status(200).json({ status: 'ok' });
      })
      .catch((error: unknown) => {
        console.error('Readiness check failed:', error);
        res.status(503).json({ status: 'unavailable' });
      });
  });

  /**
   * The spec URL the gateway's `MMLib.SwaggerForOcelot` fetches — see the `SwaggerEndPoints` entry in
   * `apps/api-gateway/Configuration/Routes/property-service-routes.json`. Served on the service's own
   * port; it is not a consumer endpoint routed through the gateway.
   */
  app.get('/openapi.json', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').status(200).json(OPEN_API_DOCUMENT);
  });

  const galleryLoader =
    options.galleryLoader ?? (options.pool === undefined ? createGalleryLoader() : undefined);
  const addressFetcher =
    options.addressFetcher ?? (options.pool === undefined ? createAddressLoader() : undefined);
  app.use(
    createListingsRouter(
      pool,
      galleryLoader,
      addressFetcher,
      options.mapPinCap ?? envInt('MAP_PIN_CAP', MAP_PIN_CAP_DEFAULT),
      createSavedStateReader(pool, introspection),
    ),
  );
  app.use(createHomeFeedRouter(pool));
  app.use(createSavedHomesRouter({ pool, introspection }));
  app.use(createLookingForRouter({ pool, introspection }));
  app.use(createHomePlansRouter({ pool, introspection }));
  app.use(createAccountErasureRouter({ pool, internalKey: options.internalKey }));
  app.use(
    createAnalyticsRouter({
      pool: options.pool === undefined ? (createAnalyticsPool() as unknown as ReadPool) : pool,
      enabled: options.analyticsEnabled,
      sinks: options.analyticsSinks,
      introspection,
    }),
  );
  app.use(createInquiriesRouter({ pool, introspection, rateLimiter }));
  app.use(createBuyerRequestsRouter({ pool, introspection, contacts }));
  app.use(
    createBuyerMessagesRouter({
      pool: pool as unknown as Queryable & TransactionalPool,
      introspection,
    }),
  );
  app.use(createStaffRouter({ introspection }));
  app.use(
    createStaffLeadsRouter({
      pool: pool as unknown as Queryable & TransactionalPool,
      introspection,
      agingHours: agingHoursFromEnv(),
      contacts,
    }),
  );
  app.use(
    createStaffAgentsRouter({
      pool: pool as unknown as Queryable,
      introspection,
      agentRoles: options.agentRoles ?? defaultAgentRoleChecker(),
    }),
  );
  app.use(
    createAgentLeadsRouter({
      pool: pool as unknown as Queryable & TransactionalPool,
      introspection,
      contacts,
    }),
  );
  app.use(createBrightSyncAdminRouter(pool as unknown as SyncQueryable, options.adminToken));

  /**
   * The error boundary. Handlers forward rejections here via the `asyncRoute` wrapper in
   * `listings/routes.ts`, because Express 4 does not await handlers and an unforwarded rejection leaves
   * the request hanging until the client times out — which reads as a gateway 504 and sends whoever
   * debugs it to the wrong layer.
   *
   * The body is deliberately opaque. A `pg` error message can name tables, columns and constraint
   * text, and these are public unauthenticated endpoints; the detail belongs in the log, not the
   * response.
   *
   * `express.json()` (added above, for the inquiry endpoint) throws its own error — malformed
   * JSON, a body over the 32kb cap — BEFORE any route runs, carrying an http-errors `status` in
   * the 4xx range. That is a caller fault, not a server fault; reporting it as 500 would both
   * contradict this endpoint's documented 400 response and miscount a client error as a server
   * one in monitoring.
   */
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const clientErrorStatus = getClientErrorStatus(error);
    if (clientErrorStatus !== null) {
      res.status(clientErrorStatus).json({
        error: { code: 'invalid_request', message: 'Malformed or oversized request body.' },
      });
      return;
    }
    console.error('Unhandled error while serving the Property API:', error);
    res.status(500).json(INTERNAL_ERROR_BODY);
  });

  return app;
}
