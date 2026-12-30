import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The service shares `messaging_db` with other services. Each service owns one schema. No code or
 * migration of this service names another schema.
 */
const OWN_SCHEMA = 'services';

/** A schema name that follows a SQL keyword, or one that a call or an option passes. */
const QUALIFIED =
  /\b(?:from|join|into|update|table|references|truncate)\s+(?:only\s+)?(?:if\s+(?:not\s+)?exists\s+)?"?([a-z_][a-z0-9_]*)"?\s*\.\s*"?[a-z_$]/gi;
const SCHEMA_KEYWORD =
  /\b(?:create|drop|alter|on)\s+schema\s+(?:if\s+(?:not\s+)?exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi;
const SCHEMA_OPTION = /\bschema\s*:\s*['"`]([a-z_][a-z0-9_]*)['"`]/gi;
const SCHEMA_CALL = /\b(?:create|drop)Schema\(\s*['"`]([a-z_][a-z0-9_]*)['"`]/gi;
const SEARCH_PATH = /search_path\s*(?:=|to)\s*([^;'"`]+)/gi;
/** Names of other services' schemas and of the default schema, in any quoting. */
const FOREIGN_NAMES = ['public', 'account', 'property', 'messaging'];

/** Words that follow `schema` in prose or in a SQL keyword, not a schema name. */
const NOT_A_NAME = new Set(['if', 'not', 'exists', 'name', 'of', 'in', 'is', 'to', 'and', 'the']);

function schemasNamed(source: string): string[] {
  const found = new Set<string>();
  for (const pattern of [QUALIFIED, SCHEMA_KEYWORD, SCHEMA_OPTION, SCHEMA_CALL]) {
    for (const match of source.matchAll(pattern)) {
      const name = (match[1] ?? '').toLowerCase();
      if (!NOT_A_NAME.has(name)) found.add(name);
    }
  }
  for (const match of source.matchAll(SEARCH_PATH)) {
    for (const part of (match[1] ?? '').split(',')) {
      const name = part.replace(/["\s]/g, '').toLowerCase();
      if (name) found.add(name);
    }
  }
  for (const name of FOREIGN_NAMES) {
    if (new RegExp(`['"\`]${name}['"\`]`, 'i').test(source)) found.add(name);
  }
  return [...found];
}

const projectRoot = join(__dirname, '..');

function sources(directory: string): { file: string; source: string }[] {
  return readdirSync(join(projectRoot, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|js|sql)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => path !== __filename)
    .map((path) => ({ file: relative(projectRoot, path), source: readFileSync(path, 'utf8') }));
}

describe('schema boundary', () => {
  it.each(['src', 'db'])('no file of %s names a schema other than services', (directory) => {
    const files = sources(directory);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files
      .map(({ file, source }) => ({
        file,
        foreign: schemasNamed(source).filter((name) => name !== OWN_SCHEMA),
      }))
      .filter(({ foreign }) => foreign.length > 0);
    expect(offenders).toEqual([]);
  });

  it.each([
    ['SELECT * FROM other.posts', 'other'],
    ['JOIN "other"."posts" p ON true', 'other'],
    ['REFERENCES public."accounts"(id)', 'public'],
    ["pgm.createTable({ schema: 'property', name: 'posts' })", 'property'],
    ['SELECT 1 FROM OTHER.posts', 'other'],
    ["pgm.createSchema('other')", 'other'],
    ['SET search_path TO services, public', 'public'],
    ['GRANT USAGE ON SCHEMA other TO x', 'other'],
    ["const SCHEMA = 'messaging';", 'messaging'],
  ])('detects %s', (source, name) => {
    expect(schemasNamed(source)).toContain(name);
  });

  it.each([
    'SELECT * FROM services.profiles',
    'await client.connect()',
    "pgm.createSchema('services', { ifNotExists: true });",
    'The schema of this service.',
  ])('accepts %s', (source) => {
    expect(schemasNamed(source).filter((name) => name !== OWN_SCHEMA)).toEqual([]);
  });
});
