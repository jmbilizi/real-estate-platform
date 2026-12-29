import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Services and Connect share one database but no table, view, foreign key or query. This scan
 * keeps a later split of the two schemas a data move.
 */
type Schema = 'services' | 'connect';
const SCHEMAS: readonly Schema[] = ['services', 'connect'];

function namesSchema(source: string, schema: Schema): boolean {
  return [
    // `connect.posts`, `"connect"."posts"`, `connect.${TABLE}`. Not `client.connect.x`, not prose.
    `(?<![.\\w])"?${schema}"?\\."?[a-z_$]`,
    // A quoted name on its own: `{ schema: 'connect' }`, `createSchema('connect')`, a constant.
    `['"\`]${schema}['"\`]`,
    `schema\\s+(if\\s+(not\\s+)?exists\\s+)?"?${schema}\\b`,
    `search_path[^;]*\\b${schema}\\b`,
  ].some((pattern) => new RegExp(pattern, 'i').test(source));
}

/** An import of the code of the other pillar runs its queries. */
const importsPillar = (source: string, schema: Schema): boolean =>
  new RegExp(`['"][./]+/${schema}(/|['"])`).test(source);

const projectRoot = join(__dirname, '..');

function sources(directory: string): { file: string; source: string }[] {
  return readdirSync(join(projectRoot, directory), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|js|sql)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => path !== __filename)
    .map((path) => ({ file: relative(projectRoot, path), source: readFileSync(path, 'utf8') }));
}

const offenders = (directory: string, forbidden: Schema): string[] =>
  sources(directory)
    .filter(({ source }) => namesSchema(source, forbidden) || importsPillar(source, forbidden))
    .map(({ file }) => file);

describe('schema boundary', () => {
  it.each([
    ['services', 'connect'],
    ['connect', 'services'],
  ] as const)('no file of %s names the %s schema', (own, other) => {
    expect(sources(join('src', own)).length).toBeGreaterThan(0);
    expect(sources(join('db', own)).length).toBeGreaterThan(0);
    expect(offenders(join('src', own), other)).toEqual([]);
    expect(offenders(join('db', own), other)).toEqual([]);
  });

  it('no other file names both schemas', () => {
    const both = sources('src')
      .filter(({ source }) => SCHEMAS.every((schema) => namesSchema(source, schema)))
      .map(({ file }) => file);
    expect(both).toEqual([]);
  });

  it.each([
    'SELECT * FROM connect.posts',
    'JOIN "connect"."posts" p ON true',
    'REFERENCES connect."posts"',
    "pgm.createTable({ schema: 'connect', name: 'posts' })",
    'SELECT 1 FROM CONNECT.posts',
    'SELECT * FROM connect.${TABLE}',
    "const SCHEMA = 'connect';",
    "pgm.createSchema('connect')",
    'SET search_path TO connect',
    'GRANT USAGE ON SCHEMA connect TO x',
  ])('detects %s', (source) => {
    expect(namesSchema(source, 'connect')).toBe(true);
  });

  it('detects an import of the other pillar', () => {
    expect(importsPillar("import { postsOf } from '../connect/posts';", 'connect')).toBe(true);
    expect(importsPillar("import { postsOf } from './posts';", 'connect')).toBe(false);
  });

  it.each(['await client.connect()', 'pool.connect.bind(pool)', 'They connect. Then stop.'])(
    'ignores %s',
    (source) => {
      expect(namesSchema(source, 'connect')).toBe(false);
    },
  );
});
