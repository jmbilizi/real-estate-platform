# services-contracts (`@services/contracts`)

The wire contract of `services-service`: Zod schemas and the types derived from them. The service
validates requests with these schemas and generates `/openapi.json` from them. This is a library.
Nothing serves it.

## Layout

- `src/errors.ts` holds the shared error bodies.
- `src/index.ts` exports every contract.

## Rules

- Owner: `services-service`. Root `AGENTS.md` rule 12 governs the name and what belongs here.
- The Nx project name equals the package name. If they differ, `prune-lockfile` drops `zod` from the
  service image lockfile.
- Never add a `tsconfig` `paths` entry. It passes `tsc` and fails in webpack. The `@nx/js:lib`
  generator writes one, so delete it. Consumers declare `"@services/contracts": "workspace:*"`.
- No `pg`, no `express`, no `process.env`, no OpenAPI document.
- A Dockerfile that uses this package must copy its directory. Otherwise the image does not rebuild
  when the contract changes.

## Commands

```bash
pnpm exec nx build @services/contracts
pnpm exec nx test @services/contracts
pnpm exec nx lint @services/contracts
pnpm exec nx type-check @services/contracts
```
