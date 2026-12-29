# Engagement Service (engagement-service)

Node.js + Express + PostgreSQL backend of two product pillars: **Services** (professional
marketplace) and **Connect** (community). Port **3003**. One deployable serves both, so they share
one pod set, one credential and one failure domain. The schema split keeps a later separation to a
data move.

No gateway route reaches the service yet. #1078 (Services) and #1084 (Connect) each add their own
route file.

## Layout

| Path                        | Contents                                                          |
| --------------------------- | ----------------------------------------------------------------- |
| `src/services/`             | Services code. Uses schema `services` only                        |
| `src/connect/`              | Connect code. Uses schema `connect` only                          |
| `src/shared/`               | Introspection and contacts clients, `requireRole`, error boundary |
| `src/account-erasure/`      | `DELETE /internal/account/:accountId/data`                        |
| `src/openapi/`              | `/openapi.json`, generated from `@engagement/contracts`           |
| `db/services/migrations/`   | Services migrations                                               |
| `db/connect/migrations/`    | Connect migrations                                                |
| `migrate.js`                | Migration entry point. Not in the webpack bundle                  |
| `libs/engagement-contracts` | Wire contract. See its `AGENTS.md`                                |

## Rules

- **Nothing crosses the two schemas**: no table, view, foreign key or query.
  `src/schema-boundary.spec.ts` fails when a file names the schema or imports the code of the other
  pillar.
- **Name the schema in every runtime query** (`services.profiles`). The search path of the pool
  holds neither schema. In a migration the search path is the schema of the lineage.
- **Each lineage has its own `pgmigrations` table and its own numbers.** Name a file
  `<milliseconds>_<name>.js`. A new number must be above the highest number in its own directory.
- **Use `gen_random_uuid()`.** The `uuid-ossp` functions are in `public`, which a migration does not
  search.
- **An account-service outage is 503, never "signed out".** Handle `kind: 'unavailable'` in each use
  of the introspection client. `requireRole` does this for staff routes.
- **A new table with an account id needs a delete** in `src/services/erase-account.ts` or
  `src/connect/erase-account.ts`. Both must stay idempotent.
- **Add each public route to `src/openapi/openapi.ts`.** `openapi.spec.ts` compares the document
  with the live router.
- Wrap an async handler in `asyncRoute`. Express 4 does not await it.

## Database

- The database is `messaging_db` and its owner is `messaging_service_db_user`. Both names come from
  a planned messaging service. Do not rename them. The password is in `postgres-secret`.
- The service reads `ENGAGEMENT_DB_*` and `MESSAGING_SERVICE_DB_USER_PASSWORD`. It never reads
  `DATABASE_URL`, because the root `.env` sets that variable to `property_db`.
- `migrate.js` retries only transient start failures. Replicas that start together wait on one
  advisory lock.
- A call to property-service needs `app: engagement-service` in its NetworkPolicy.

## Commands

```bash
pnpm exec nx test engagement-service           # Unit tests, no database
pnpm exec nx lint engagement-service
pnpm exec nx type-check engagement-service
pnpm exec nx build engagement-service

# These read .env in this directory (copy .env.example) and need Postgres:
pnpm exec nx run engagement-service:migrate
pnpm exec nx run engagement-service:migrate-down services   # or connect
pnpm exec nx serve engagement-service
pnpm exec nx run engagement-service:e2e   # ENGAGEMENT_E2E_DISPOSABLE_DB=1 adds the down test
```
