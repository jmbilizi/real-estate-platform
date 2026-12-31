import { execFile, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createPool } from '../src/shared/db';

/** Runs the real entry point against the database that SOCIAL_DB_* names. */
const migrate = (...args: string[]): string =>
  execFileSync(process.execPath, ['migrate.js', ...args], {
    cwd: join(__dirname, '..'),
    encoding: 'utf8',
  });

jest.setTimeout(120_000);

describe('migrations', () => {
  const pool = createPool();
  afterAll(() => pool.end());

  const hasSchema = async (): Promise<boolean> =>
    (await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = 'connect'")).rows.length === 1;
  const applied = async (): Promise<unknown[]> =>
    (await pool.query('SELECT name, run_on FROM connect.pgmigrations ORDER BY id')).rows;

  it('keeps pgmigrations in schema connect and changes nothing on a second run', async () => {
    migrate();
    const before = await applied();
    expect(before.length).toBeGreaterThan(0);
    migrate('up');
    expect(await applied()).toEqual(before);
  });

  it('applies two concurrent runs without an error', async () => {
    migrate();
    const run = (): Promise<void> =>
      new Promise((resolve, reject) => {
        execFile(
          process.execPath,
          ['migrate.js'],
          { cwd: join(__dirname, '..') },
          (error: Error | null) => (error ? reject(error) : resolve()),
        );
      });
    await expect(Promise.all([run(), run()])).resolves.toBeDefined();
  });

  // A down run deletes data, so it needs an explicit opt-in.
  (process.env.SOCIAL_E2E_DISPOSABLE_DB === '1' ? it : it.skip)(
    'removes the schema on a down run and creates it again',
    async () => {
      while (await hasSchema()) migrate('down');
      migrate();
      expect(await hasSchema()).toBe(true);
    },
  );
});
