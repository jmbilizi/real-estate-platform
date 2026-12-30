import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The service shares its database with other services. It owns schema `connect` only. This scan
 * fails when code or a migration names any other schema, so a later move to its own database
 * is a data move.
 */
const OWN_SCHEMA = 'connect';

/** Returns every schema name that the source uses, in lower case. */
function schemasNamed(source: string): string[] {
  const names: string[] = [];
  const collect = (pattern: RegExp): void => {
    for (const match of source.matchAll(pattern)) names.push((match[1] ?? '').toLowerCase());
  };
  // `FROM x.t`, `JOIN "x"."t"`, `REFERENCES x."t"`, `INTO x.${TABLE}`, `TABLE x.t`.
  collect(/\b(?:from|join|into|update|table|references)\s+"?([a-z_][a-z0-9_]*)"?\."?[a-z_$]/gi);
  // `{ schema: 'x' }`, `createSchema('x')`, `schema = 'x'`.
  collect(/\bschema['"]?\s*[:=]\s*['"`]([a-z_][a-z0-9_]*)['"`]/gi);
  collect(/\bcreateSchema\(\s*['"`]([a-z_][a-z0-9_]*)['"`]/gi);
  // `CREATE SCHEMA x`, `ON SCHEMA x`, `search_path TO x`.
  collect(
    /\b(?:create|drop|alter|on)\s+schema\s+(?:if\s+(?:not\s+)?exists\s+)?"?([a-z_][a-z0-9_]*)\b/gi,
  );
  collect(/\bsearch_path\s*(?:to|=)\s*"?([a-z_][a-z0-9_]*)\b/gi);
  return names;
}

const foreignSchemas = (source: string): string[] =>
  schemasNamed(source).filter((name) => name !== OWN_SCHEMA);

const projectRoot = join(__dirname, '..');

function sources(directory: string): { file: string; source: string }[] {
  return readdirSync(join(projectRoot, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|js|sql)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => path !== __filename)
    .map((path) => ({ file: relative(projectRoot, path), source: readFileSync(path, 'utf8') }));
}

describe('schema boundary', () => {
  it.each(['src', 'db'])('no file in %s names a schema other than connect', (directory) => {
    expect(sources(directory).length).toBeGreaterThan(0);
    const offenders = sources(directory)
      .filter(({ source }) => foreignSchemas(source).length > 0)
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it.each([
    'SELECT * FROM account.users',
    'JOIN "services"."profiles" p ON true',
    'REFERENCES public."users"',
    "pgm.createTable({ schema: 'property', name: 'posts' })",
    'SELECT 1 FROM SERVICES.profiles',
    'INSERT INTO services.${TABLE}',
    "pgm.createSchema('services')",
    'SET search_path TO services',
    'GRANT USAGE ON SCHEMA services TO x',
    'CREATE SCHEMA IF NOT EXISTS services',
  ])('detects %s', (source) => {
    expect(foreignSchemas(source).length).toBeGreaterThan(0);
  });

  it.each([
    'SELECT * FROM connect.posts',
    'JOIN "connect"."posts" p ON true',
    "pgm.createSchema('connect', { ifNotExists: true })",
    'LEFT JOIN connect.members m ON m.account_id = p.author_id',
    'await client.connect()',
    'pool.connect.bind(pool)',
    'They connect. Then stop.',
  ])('ignores %s', (source) => {
    expect(foreignSchemas(source)).toEqual([]);
  });
});
