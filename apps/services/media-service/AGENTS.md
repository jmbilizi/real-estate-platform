# Media Service (media-service)

Node.js + Express + PostgreSQL backend of **media** (photos and other files for Homes, Services and
Connect). Port **3005**. One `media.media_files` table serves every pillar. A purpose names the
pillar. No other service reads this table.

No Dockerfile and no gateway route exist. No upload route is reachable from outside until #1221 has
its clean-up step and #1220 and the gateway ticket land.

## Storage and caller

- `storageFromEnv()` reads `MEDIA_STORAGE_BUCKET`, `MEDIA_STORAGE_ACCESS_KEY_ID`,
  `MEDIA_STORAGE_SECRET_ACCESS_KEY` and optional `MEDIA_STORAGE_ENDPOINT`, `MEDIA_STORAGE_REGION`,
  `MEDIA_STORAGE_FORCE_PATH_STYLE`. With none set the service starts, `/health` answers 200 and an
  upload request answers 503.
- Limits are configuration: `MEDIA_MAX_UPLOAD_BYTES`, `MEDIA_UPLOAD_LINK_TTL_SECONDS`,
  `MEDIA_MAX_OPEN_UPLOADS`, `MEDIA_MAX_FILES_PER_ACCOUNT`, `MEDIA_ALLOWED_PURPOSES`.
- `requireAccount` asks account-service who the caller is. A file of another owner answers 404.
- The check decodes with sharp. The pixel limit depends on the real type (see Memory). One check
  runs at a time. Copies are WebP at 320, 800 and 1600 px with no metadata. Only copies are served.
  The upload is deleted after the check.
- **Delete the object, then the row.** The row holds the storage key. `sweepDeleting` retries three
  times and leaves the row `deleting` when storage fails. The next sweep, or a repeat erasure call,
  finishes it. The erasure route loops until no row is left, or answers 503 while a file remains, so
  account-service retries. A row that fails goes to the back of the queue (`last_cleanup_attempt`).
- The timer (`startCleanup`) queues uploads older than `MEDIA_UNFINISHED_UPLOAD_SECONDS` (24 h) and
  rejected files older than `MEDIA_REJECTED_RETENTION_SECONDS` (1 h).
  `MEDIA_CLEANUP_INTERVAL_SECONDS` sets the period.
- **A check claims the row first** (`check_claimed_at`, `check_attempts`, a 300 s lease), in one
  statement, so two replicas never check one file together. No transaction is open during the work.
  The fourth claim rejects the file as `check_failed` without a decode, so a photo that crashes the
  process is not retried for ever. A decode error rejects as `not_an_image`. Any other error throws,
  and the retry handles it.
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

## Memory

Measured on 2026-12-31 on macOS (x86_64, Node 20, sharp 0.34.5) with `/usr/bin/time -l`. The test
process ran `processImage` once per file in a fresh process. It had an idle peak of 116 MB. The
built service has an idle RSS of 87 MB. The files hold blocky noise (8 px blocks) and are all under
15 MB. "Added" is the peak minus 116 MB.

| Type                 | Megapixels               | Peak (MB)                   | Added (MB)                  |
| -------------------- | ------------------------ | --------------------------- | --------------------------- |
| JPEG baseline        | 24.5 / 36 / 50           | 132 / 126 / 130             | 16 / 10 / 14                |
| JPEG progressive     | 24.5 / 36 / 50           | 190 / 225 / 272             | 74 / 109 / 156              |
| PNG                  | 24.5 / 36 / 50 / 64      | 123 / 130 / 139 / 149       | 7 to 33                     |
| PNG interlaced, RGBA | 10 / 15 / 24.5 / 36 / 50 | 223 / 250 / 287 / 330 / 400 | 107 / 134 / 171 / 214 / 284 |
| WebP                 | 24.5 / 36 / 50 / 64      | 197 / 151 / 158 / 151       | 81 / 35 / 42 / 35           |

A baseline JPEG is shrunk while libvips reads it. A progressive JPEG and an interlaced PNG need the
whole image in memory. So the defaults are: JPEG 50 MP, progressive JPEG 36 MP, PNG 50 MP,
interlaced PNG 10 MP, WebP 50 MP (`MEDIA_MAX_PIXELS_*`). A 24 MP phone photo (5712 x 4284) is a
baseline JPEG and passes.

Worst accepted file at the defaults: service idle 87 MB + input 15 MB + added 109 MB (progressive
JPEG, 36 MP) = about 211 MB. An interlaced PNG of 10 MP gives about 209 MB. A 256 Mi limit holds
with about 45 MB of margin. This is a process measurement on macOS, not a pod measurement. If #1220
wants more margin, set the limit to 384 Mi. Not measured: 16-bit PNG, and the memory of other
requests that run during a check.

## Storage lifecycle rule (needed)

The bucket needs a lifecycle rule that deletes objects under `uploads/` after 1 day (#1218). The
rule is required before the service is switched on, because the erasure promise depends on it. A PUT
with a link that is still valid (up to 10 minutes) can store the original file, with its GPS data,
after the check or after an erasure. No row points to that object, so the service cannot find it.
