# media-contracts (`@media/contracts`)

The wire contract of `media-service`: Zod schemas and the types derived from them. The service
validates requests with these schemas and generates `/openapi.json` from them. This is a library.
Nothing serves it.

## Layout

- `src/errors.ts` holds the shared error bodies.
- `src/media-file.ts` holds the file record, the purpose format and the list of states.
- Each feature adds its own file and exports it from `src/index.ts`.

## Rules

- Owner: `media-service`. Root `AGENTS.md` rule 12 governs the name and what belongs here.
- The Nx project name equals the package name. If they differ, `prune-lockfile` drops `zod` from the
  service image lockfile.
- Never add a `tsconfig` `paths` entry. It passes `tsc` and fails in webpack. The `@nx/js:lib`
  generator writes one, so delete it. Consumers declare `"@media/contracts": "workspace:*"`.
- No `pg`, no `express`, no `process.env`, no OpenAPI document.
- A Dockerfile that uses this package must copy its directory. Otherwise the image does not rebuild
  when the contract changes.

## Commands

```bash
pnpm exec nx build @media/contracts
pnpm exec nx test @media/contracts
pnpm exec nx lint @media/contracts
pnpm exec nx type-check @media/contracts
```
