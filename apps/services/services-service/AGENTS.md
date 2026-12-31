# Services Service (services-service)

Node.js + Express + PostgreSQL backend of the **Services** pillar (professional marketplace). Port
**3004**. It owns the schema `services` in `messaging_db`.

The service is not deployed yet. It has no Dockerfile, and no gateway route reaches it. #1121 adds
the image and the deploy wiring, switched off.

## Layout

| Path                        | Contents                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/account-erasure/`      | `DELETE /internal/account/:accountId/data`                                                                             |
| `src/erase-account.ts`      | Deletes the rows of one account from schema `services`                                                                 |
| `src/shared/`               | Pool, environment helpers, error boundary                                                                              |
| `src/categories/`           | The category catalog: public read, staff writes                                                                        |
| `src/providers/`            | Owner routes `/services/providers/me` with credentials, staff routes `/services/staff/providers` (#1078, #1216, #1123) |
| `src/listings/`             | Owner routes `/services/listings/me`: a service and its offerings (#1225)                                              |
| `src/providers/decision.ts` | The rules a staff decision on a provider and on a service shares                                                       |
| `src/openapi/`              | `/openapi.json`, generated from `@services/contracts`                                                                  |
| `db/migrations/`            | Migrations of schema `services`                                                                                        |
| `migrate.js`                | Migration entry point. Not in the webpack bundle                                                                       |
| `libs/services-contracts`   | Wire contract. See its `AGENTS.md`                                                                                     |

## Rules

- **Categories are data, not code.** Nothing in code names a category. The migration holds the first
  rows, and staff change them through the API. A category is closed, never deleted. A slug never
  changes. `@services/contracts` holds the shapes and the four engagement models only.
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
- **A provider has a working copy and an approved copy.** `draft` and the `draft` category rows are
  the working copy. `published` and the `published` category rows are the public copy. Only
  `publishApproved` writes the public copy, and only staff approval calls it. An edit of an approved
  provider that changes the content goes back to `pending_review`. The approved copy stays public. A
  provider keeps a category that staff close later.
- Wrap an async handler in `asyncRoute`. Express 4 does not await it.

- **Search order is `daily_rotation`, and its sort cost grows with the matches.** Add a stored daily
  rank when one category and place has more than about 20,000 matches. `VISIBLE` in
  `src/search/visible.ts` is the one rule for a public service. `OPEN_FOR_CONSUMERS` in
  `src/categories/repository.ts` is the one rule for an open category, and a closed parent closes
  its children.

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
