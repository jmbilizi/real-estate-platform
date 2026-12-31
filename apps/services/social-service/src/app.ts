import express, { type Express } from 'express';
import { NOT_FOUND_BODY } from '@social/contracts';
import { createAccountErasureRouter } from './account-erasure/routes';
import { createRepliesRouter } from './replies/routes';
import { createRepliesStore, type RepliesStore } from './replies/store';
import { createHomeFeedRouter } from './feed/routes';
import { createHomeFeedStore, type HomeFeedStore } from './feed/store';
import { createPostsRouter } from './posts/routes';
import { createPostsStore, type PostsStore } from './posts/store';
import { createDecisionsStore, type DecisionsStore } from './moderation/decisions';
import { createCatalogRouter } from './catalog/routes';
import { type CatalogStore, createCatalogStore } from './catalog/store';
import { createStaffRouter } from './moderation/staff-routes';
import { createModerationRouter } from './moderation/routes';
import { createReportsStore, type ReportsStore } from './moderation/reports';
import { createGroupsRouter } from './groups/routes';
import { createGroupsStore, type GroupsStore } from './groups/store';
import { createTopicsRouter } from './topics/routes';
import { createTopicsStore, type TopicsStore } from './topics/store';
import { createMembersRouter } from './members/routes';
import { createMembersStore, type MembersStore } from './members/store';
import { toOpenApiDocument } from './openapi/openapi';
import { type PlaceDirectory, placeDirectoryFromEnv } from './places/property-places';
import { type ContactsClient, contactsClientFromEnv } from './shared/account-contacts';
import {
  type IntrospectionClient,
  introspectionClientFromEnv,
} from './shared/account-introspection';
import type { Queryable } from './shared/db';
import { envInt } from './shared/env';
import { errorBoundary } from './shared/error-boundary';

export interface CreateAppOptions {
  pool: Queryable;
  /** The key for `/internal/*`. Defaults to `ACCOUNT_SERVICE_INTERNAL_KEY`. */
  internalKey?: () => string | undefined;
  readyTimeoutMs?: number;
  /** Each client defaults to the one that the environment configures. */
  introspection?: IntrospectionClient;
  contacts?: ContactsClient;
  places?: PlaceDirectory;
  membersStore?: MembersStore;
  postsStore?: PostsStore;
  homeFeedStore?: HomeFeedStore;
  repliesStore?: RepliesStore;
  reportsStore?: ReportsStore;
  decisionsStore?: DecisionsStore;
  catalogStore?: CatalogStore;
  groupsStore?: GroupsStore;
  topicsStore?: TopicsStore;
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
  const readyTimeoutMs = options.readyTimeoutMs ?? envInt('SOCIAL_DB_READY_TIMEOUT_MS', 2000);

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

  const groupsStore = options.groupsStore ?? createGroupsStore(pool);
  const topicsStore = options.topicsStore ?? createTopicsStore(pool);
  const places = options.places ?? placeDirectoryFromEnv();
  app.use(createGroupsRouter({ store: groupsStore, topics: topicsStore, places }));
  app.use(createTopicsRouter({ store: topicsStore }));
  app.use(
    createMembersRouter({
      store: options.membersStore ?? createMembersStore(pool),
      groups: groupsStore,
      places,
      introspection: options.introspection ?? introspectionClientFromEnv(),
      contacts: options.contacts ?? contactsClientFromEnv(),
    }),
  );

  const postsStore = options.postsStore ?? createPostsStore(pool);
  app.use(
    createRepliesRouter({
      store: options.repliesStore ?? createRepliesStore(pool),
      posts: postsStore,
      introspection: options.introspection ?? introspectionClientFromEnv(),
    }),
  );
  app.use(
    createPostsRouter({
      store: postsStore,
      topics: topicsStore,
      places,
      introspection: options.introspection ?? introspectionClientFromEnv(),
    }),
  );

  app.use(
    createHomeFeedRouter({
      store: options.homeFeedStore ?? createHomeFeedStore(pool),
      introspection: options.introspection ?? introspectionClientFromEnv(),
    }),
  );

  app.use(
    createModerationRouter({
      reports: options.reportsStore ?? createReportsStore(pool),
      introspection: options.introspection ?? introspectionClientFromEnv(),
    }),
  );

  app.use(
    createStaffRouter({
      decisions: options.decisionsStore ?? createDecisionsStore(pool),
      introspection: options.introspection ?? introspectionClientFromEnv(),
    }),
  );
  app.use(
    createCatalogRouter({
      store: options.catalogStore ?? createCatalogStore(pool),
      introspection: options.introspection ?? introspectionClientFromEnv(),
    }),
  );

  app.use((_req, res) => {
    res.status(404).json(NOT_FOUND_BODY);
  });
  app.use(errorBoundary);

  return app;
}
