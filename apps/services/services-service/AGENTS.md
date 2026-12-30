# Services Service (services-service)

Node.js + Express + PostgreSQL backend of the **Services** pillar (professional marketplace). Port
**3004**. It owns the schema `services` in `messaging_db`.

The service is not deployed yet. It has no Dockerfile, and no gateway route reaches it. #1121 adds
the image and the deploy wiring, switched off.

## Layout

| Path                      | Contents                                               |
| ------------------------- | ------------------------------------------------------ |
| `src/profiles/`           | Owner routes `/profiles/me` (#1078)                    |
| `src/staff/`              | Staff review routes `/staff/profiles/*` (#1123)        |
| `src/account-erasure/`    | `DELETE /internal/account/:accountId/data`             |
| `src/erase-account.ts`    | Deletes the rows of one account from schema `services` |
| `src/shared/`             | Pool, environment helpers, error boundary              |
| `src/openapi/`            | `/openapi.json`, generated from `@services/contracts`  |
| `db/migrations/`          | Migrations of schema `services`                        |
| `migrate.js`              | Migration entry point. Not in the webpack bundle       |
| `libs/services-contracts` | Wire contract. See its `AGENTS.md`                     |

## Rules

- **Own schema only.** No code or migration names another schema. `src/schema-boundary.spec.ts`
  fails when one does.
- **Name the schema in every runtime query** (`services.profiles`). The search path of the pool
  holds no schema.
- **The `pgmigrations` table is in schema `services`.** Another service can keep its own table in
  its own schema of the same database. `migrate.js` passes its own advisory lock key (`LOCK_ID`),
  because the default key of node-pg-migrate is the same for every service. Name a file
  `<milliseconds>_<name>.js`. A new number must be above the highest number in `db/migrations/`.
- **Use `gen_random_uuid()`.** The `uuid-ossp` functions are in `public`, which a migration does not
  search.
- **A new table with an account id needs a delete** in `src/erase-account.ts`. It must stay
  idempotent.
- **Add each public route to `src/openapi/openapi.ts`.** `openapi.spec.ts` compares the document
  with the live router.
- **An account-service outage is 503, never "signed out".** Handle `kind: 'unavailable'` in each use
  of the introspection client. `requireRole` does this for staff routes.
- **A profile is locked while `submitted`.** The owner edits it after the staff decision. A
  published profile goes back to `submitted` when the business name, about text, license or website
  changes. `published` holds the public copy, and `draft` holds the working copy.
- **`services.profile_decisions` is append-only.** A trigger refuses UPDATE, DELETE and TRUNCATE.
  Only the erase transaction of `src/erase-account.ts` sets `services.erasing` to pass.
- **A request holds personal text.** `services.service_requests` has the name, email, address and
  brief of one consumer. Never log it. Never copy it into `service_request_events`, which is
  append-only like the decisions table. The caller and the email come from the token, never from the
  body. `src/requests/repository.ts` holds the limits under advisory locks and the one-open rule in
  the unique index `service_requests_one_open`. Set `SERVICES_REQUESTS_PER_ACCOUNT_PER_DAY` (10) and
  `SERVICES_REQUESTS_PER_PROFESSIONAL_PER_DAY` (30) to change the limits.
- Wrap an async handler in `asyncRoute`. Express 4 does not await it.

## Database

- The database is `messaging_db` and its owner is `messaging_service_db_user`. Both names come from
  a planned messaging service. Do not rename them. The password is in `postgres-secret`.
- The service reads `SERVICES_DB_*` and `MESSAGING_SERVICE_DB_USER_PASSWORD`. It never reads
  `DATABASE_URL`, because the root `.env` sets that variable to `property_db`.
- `migrate.js` retries only transient start failures. Replicas that start together wait on one
  advisory lock.

## Commands

```bash
pnpm exec nx test services-service           # Unit tests, no database
pnpm exec nx lint services-service
pnpm exec nx type-check services-service
pnpm exec nx build services-service

# These read .env in this directory (copy .env.example) and need Postgres:
pnpm exec nx run services-service:migrate
pnpm exec nx run services-service:migrate-down
pnpm exec nx serve services-service
pnpm exec nx run services-service:e2e   # SERVICES_E2E_DISPOSABLE_DB=1 adds the down test
```
