# engagement-contracts (`@engagement/contracts`)

The wire contract of `engagement-service`: Zod schemas and the types derived from them. The service
validates requests with these schemas and generates `/openapi.json` from them. This is a library.
Nothing serves it.

## Layout

- `src/errors.ts` holds the shared error bodies.
- `src/services/index.ts` holds the Services contracts. `src/connect/index.ts` holds the Connect
  contracts. Each lane edits its own directory only. The package root exports both, so one name
  cannot exist in both.

## Rules

- Owner: `engagement-service`. Root `AGENTS.md` rule 12 governs the name and what belongs here.
- The Nx project name equals the package name. If they differ, `prune-lockfile` drops `zod` from the
  service image lockfile.
- Never add a `tsconfig` `paths` entry. It passes `tsc` and fails in webpack. The `@nx/js:lib`
  generator writes one, so delete it. Consumers declare `"@engagement/contracts": "workspace:*"`.
- No `pg`, no `express`, no `process.env`, no OpenAPI document.
- A Dockerfile that uses this package must copy its directory. Otherwise the image does not rebuild
  when the contract changes.

## Commands

```bash
pnpm exec nx build @engagement/contracts
pnpm exec nx test @engagement/contracts
pnpm exec nx lint @engagement/contracts
pnpm exec nx type-check @engagement/contracts
```
