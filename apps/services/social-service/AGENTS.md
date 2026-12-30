# Social Service (social-service)

Node.js + Express + PostgreSQL backend of **Connect** (community). Port **3003**. Connect and
Services are separate deployables. No code, table or import crosses the two.

No gateway route reaches the service yet. Each page ticket adds its own route.

## Layout

| Path                    | Contents                                                                     |
| ----------------------- | ---------------------------------------------------------------------------- |
| `src/shared/`           | Pool, env, error boundary, introspection and contacts clients, `requireRole` |
| `src/account-erasure/`  | `DELETE /internal/account/:accountId/data`                                   |
| `src/openapi/`          | `/openapi.json`, generated from `@social/contracts`                          |
| `db/migrations/`        | Migrations of schema `connect`                                               |
| `migrate.js`            | Migration entry point. Not in the webpack bundle                             |
| `libs/social-contracts` | Wire contract. See its `AGENTS.md`                                           |

## Rules

- **The service owns schema `connect` only.** `src/schema-boundary.spec.ts` fails when code or a
  migration names another schema.
- **Name the schema in every runtime query** (`connect.members`). The search path of the pool holds
  no schema. In a migration the search path is `connect`.
- **`pgmigrations` is in schema `connect`.** Name a file `<milliseconds>_<name>.js`. A new number
  must be above the highest number in the directory.
- **Use `gen_random_uuid()`.** The `uuid-ossp` functions are in `public`, which a migration does not
  search.
- **A new table with an account id needs a delete** in `src/account-erasure/erase-account.ts`. It
  must stay idempotent.
- **Add each public route to `src/openapi/openapi.ts`.** `openapi.spec.ts` compares the document
  with the live router.
- **An account-service outage is 503, never "signed out".** Handle `kind: 'unavailable'` in each use
  of the introspection client. `requireRole` does this for staff routes.
- **A group is a row in `connect.groups`.** The kinds are `city`, `neighborhood`, `professional` and
  `topic`. A city or neighborhood key is the place key of the listing data and holds `|`. Its row
  starts at the first confirmed join. A professional or topic key is a slug. It must already be a
  row, and an unknown slug is 404 with no call to property-service. A closed group takes no new join
  and no new post. Reads still work. Never add a group in code. Staff add groups and topics through
  `/connect/staff/*` (`src/catalog/`). Each change carries a `revision`, and a stale one gives 409.
  `connect.catalog_audit` is append-only.
- **Hidden content has one rule.** `visibleTo` and `shownToAll` in `src/moderation/visibility.ts`
  decide who reads content under review. Every query of `connect.posts` or `connect.replies` that
  returns text or a count uses them.
- **The phrase list is data.** `src/moderation/phrases/housing-phrases.json` is versioned. Raise
  `version` on each change and add a true match and a false match to `phrase-check.spec.ts`. The
  list holds housing phrases only. It never edits text and it does not catch every violation.
- **`connect.moderation_decisions` is append-only.** A trigger refuses UPDATE and DELETE. Only the
  functions `erase_decisions_of` and `purge_decision_text` pass.
- Wrap an async handler in `asyncRoute`. Express 4 does not await it.

## Database

- The database is `messaging_db` and its owner is `messaging_service_db_user`. Both names come from
  a planned messaging service. Do not rename them. The password is in `postgres-secret`.
- The service reads `SOCIAL_DB_*` and `MESSAGING_SERVICE_DB_USER_PASSWORD`. It never reads
  `DATABASE_URL`, because the root `.env` sets that variable to `property_db`.
- `migrate.js` retries only transient start failures. Replicas that start together wait on one
  advisory lock.

## Commands

```bash
pnpm exec nx test social-service           # Unit tests, no database
pnpm exec nx lint social-service
pnpm exec nx type-check social-service
pnpm exec nx build social-service

# These read .env in this directory (copy .env.example) and need Postgres:
pnpm exec nx run social-service:migrate
pnpm exec nx run social-service:migrate-down
pnpm exec nx serve social-service
pnpm exec nx run social-service:e2e   # SOCIAL_E2E_DISPOSABLE_DB=1 adds the down test
```
