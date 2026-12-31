# Media Service (media-service)

Node.js + Express + PostgreSQL backend of **media** (photos and other files for Homes, Services and
Connect). Port **3005**. One `media.media_files` table serves every pillar. A purpose names the
pillar. No other service reads this table.

No Dockerfile and no gateway route exist. No upload route is reachable from outside until #1221 has
its clean-up step and #1220 and the gateway ticket land.

## Storage and caller

- `storageFromEnv()` reads `MEDIA_S3_BUCKET`, `MEDIA_S3_ACCESS_KEY_ID`, `MEDIA_S3_SECRET_ACCESS_KEY`
  and optional `MEDIA_S3_ENDPOINT`, `MEDIA_S3_REGION`, `MEDIA_S3_FORCE_PATH_STYLE`. With none set
  the service starts, `/health` answers 200 and an upload request answers 503.
- Limits are configuration: `MEDIA_MAX_UPLOAD_BYTES`, `MEDIA_UPLOAD_LINK_TTL_SECONDS`,
  `MEDIA_MAX_OPEN_UPLOADS`, `MEDIA_MAX_FILES_PER_ACCOUNT`, `MEDIA_ALLOWED_PURPOSES`.
- `requireAccount` asks account-service who the caller is. A file of another owner answers 404.
- The check decodes with sharp (`MEDIA_MAX_PIXELS`, default 24 million, refuses a larger image
  before the decode). One check runs at a time. Copies are WebP at 320, 800 and 1600 px with no
  metadata. Only copies are served. The upload is deleted after the check.
- **Delete the object, then the row.** The row holds the storage key. `sweepDeleting` retries three
  times and leaves the row `deleting` when storage fails. The next sweep, or a repeat erasure call,
  finishes it. The erasure route answers 503 while a file remains, so account-service retries.
- The timer (`startCleanup`) queues uploads older than `MEDIA_UNFINISHED_UPLOAD_SECONDS` (24 h) and
  rejected files older than `MEDIA_REJECTED_RETENTION_SECONDS` (1 h).
  `MEDIA_CLEANUP_INTERVAL_SECONDS` sets the period.
- A virus scan, when added, goes in `src/checks/scan.ts`. PRD 9 asks for one. The first version has
  none.
- `GET /media/:id/:size` is the media address. It redirects a `ready` file to a link of 60 seconds.
- `sharp` needs a glibc image: Debian slim works, Alpine does not (root `AGENTS.md`).
- Tests use `tests/support/fake-s3.ts`, an in-memory S3 stand-in. It needs no container.

## Layout

| Path                   | Contents                                           |
| ---------------------- | -------------------------------------------------- |
| `src/shared/`          | Pool, env helpers, error boundary                  |
| `src/account-erasure/` | `DELETE /internal/account/:accountId/data`         |
| `src/openapi/`         | `/openapi.json`, generated from `@media/contracts` |
| `db/migrations/`       | Migrations of schema `media`                       |
| `migrate.js`           | Migration entry point. Not in the webpack bundle   |
| `libs/media-contracts` | Wire contract. See its `AGENTS.md`                 |

## Rules

- **The service owns schema `media` only.** `src/schema-boundary.spec.ts` fails when code or a
  migration names another schema.
- **Name the schema in every runtime query** (`media.media_files`). The search path of the pool
  holds no schema. In a migration the search path is `media`.
- **`pgmigrations` is in schema `media`.** Name a file `<milliseconds>_<name>.js`. A new number must
  be above the highest number in the directory.
- **Use `gen_random_uuid()`.** The `uuid-ossp` functions are in `public`, which a migration does not
  search.
- **Erasure marks rows `deleting` and never deletes them.** The row holds the storage key. A later
  step deletes the stored file, then the row. A new table with an account id needs the same care in
  `src/account-erasure/erase-account.ts`. It must stay idempotent.
- **`purpose` and `state` are text with a format check, not enums.** A new purpose is a contract
  change only. Add the state or purpose to `@media/contracts`, not to a migration.
- **The advisory lock key is `LOCK_ID` in `migrate.js`.** It comes from the schema and table name,
  so it never collides with another service in `messaging_db`.
- **Add each public route to `src/openapi/openapi.ts`.** `openapi.spec.ts` compares the document
  with the live router.
- Wrap an async handler in `asyncRoute`. Express 4 does not await it.

## Database

- The database is `messaging_db` and its owner is `messaging_service_db_user`. Both names come from
  a planned messaging service. Do not rename them. The password is in `postgres-secret`.
- The service reads `MEDIA_DB_*` and `MESSAGING_SERVICE_DB_USER_PASSWORD`. It never reads
  `DATABASE_URL`, because the root `.env` sets that variable to `property_db`.
- `migrate.js` retries only transient start failures. Replicas that start together wait on one
  advisory lock.

## Commands

```bash
pnpm exec nx test media-service           # Unit tests, no database
pnpm exec nx lint media-service
pnpm exec nx type-check media-service
pnpm exec nx build media-service

# These read .env in this directory (copy .env.example) and need Postgres:
pnpm exec nx run media-service:migrate
pnpm exec nx run media-service:migrate-down
pnpm exec nx serve media-service
pnpm exec nx run media-service:e2e   # MEDIA_E2E_DISPOSABLE_DB=1 adds the down test
```
