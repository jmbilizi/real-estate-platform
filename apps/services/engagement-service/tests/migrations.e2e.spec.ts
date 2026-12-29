import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createPool } from '../src/shared/db';

/** Runs the real entry point against the database that ENGAGEMENT_DB_* names. */
const migrate = (...args: string[]): string =>
  execFileSync(process.execPath, ['migrate.js', ...args], {
    cwd: join(__dirname, '..'),
    encoding: 'utf8',
  });

describe('migration lineages', () => {
  const pool = createPool();
  afterAll(() => pool.end());

  const schemas = async (): Promise<string[]> =>
    (
      await pool.query<{ nspname: string }>(
        "SELECT nspname FROM pg_namespace WHERE nspname IN ('services', 'connect') ORDER BY 1",
      )
    ).rows.map((row) => row.nspname);
  const applied = async (schema: string): Promise<unknown[]> =>
    (await pool.query(`SELECT name, run_on FROM "${schema}".pgmigrations ORDER BY id`)).rows;

  it('keeps one pgmigrations table per schema and changes nothing on a second run', async () => {
    migrate();
    const before = [await applied('services'), await applied('connect')];
    expect(before.every((rows) => rows.length > 0)).toBe(true);
    migrate('up');
    expect([await applied('services'), await applied('connect')]).toEqual(before);
    expect(await schemas()).toEqual(['connect', 'services']);
  });

  // A down run deletes data, so it needs an explicit opt-in.
  (process.env.ENGAGEMENT_E2E_DISPOSABLE_DB === '1' ? it : it.skip)(
    'removes one lineage on a down run and creates it again',
    async () => {
      while ((await schemas()).includes('services')) migrate('down', 'services');
      expect(await schemas()).toEqual(['connect']);
      migrate();
      expect(await schemas()).toEqual(['connect', 'services']);
    },
  );
});
