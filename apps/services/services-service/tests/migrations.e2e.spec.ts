import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createPool } from '../src/shared/db';

/** Runs the real entry point against the database that SERVICES_DB_* names. */
const migrate = (...args: string[]): string =>
  execFileSync(process.execPath, ['migrate.js', ...args], {
    cwd: join(__dirname, '..'),
    encoding: 'utf8',
  });

describe('migrations', () => {
  const pool = createPool();
  afterAll(() => pool.end());

  const hasSchema = async (): Promise<boolean> =>
    (await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = 'services'")).rows.length === 1;
  const applied = async (): Promise<unknown[]> =>
    (await pool.query('SELECT name, run_on FROM services.pgmigrations ORDER BY id')).rows;

  it('keeps pgmigrations in the services schema and changes nothing on a second run', async () => {
    migrate();
    const before = await applied();
    expect(before.length).toBeGreaterThan(0);
    migrate('up');
    expect(await applied()).toEqual(before);
  });

  // A down run deletes data, so it needs an explicit opt-in.
  (process.env.SERVICES_E2E_DISPOSABLE_DB === '1' ? it : it.skip)(
    'removes the schema on a down run and creates it again',
    async () => {
      while (await hasSchema()) migrate('down');
      migrate();
      expect(await hasSchema()).toBe(true);
    },
  );
});
