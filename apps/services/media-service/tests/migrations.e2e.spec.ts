import { execFile, execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { eraseAccount } from '../src/account-erasure/erase-account';
import { createPool } from '../src/shared/db';

/** Runs the real entry point against the database that MEDIA_DB_* names. */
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
    (await pool.query("SELECT 1 FROM pg_namespace WHERE nspname = 'media'")).rows.length === 1;
  const applied = async (): Promise<unknown[]> =>
    (await pool.query('SELECT name, run_on FROM media.pgmigrations ORDER BY id')).rows;

  it('keeps pgmigrations in schema media and changes nothing on a second run', async () => {
    migrate();
    const before = await applied();
    expect(before.length).toBeGreaterThan(0);
    migrate('up');
    expect(await applied()).toEqual(before);
  });

  it('creates media_files, allows a new purpose and rejects a bad name', async () => {
    migrate();
    const owner = '0190a000-0000-7000-8000-0000000000e1';
    const insert = (purpose: string, key: string): Promise<unknown> =>
      pool.query(
        `INSERT INTO media.media_files (owner_account_id, purpose, content_type, size_bytes, storage_key)
         VALUES ($1, $2, 'image/jpeg', 10, $3)`,
        [owner, purpose, key],
      );
    try {
      await insert('homes_listing_photo', `e2e/${owner}/a`);
      await insert('some_new_pillar_purpose', `e2e/${owner}/b`);
      await expect(insert('Bad Purpose', `e2e/${owner}/c`)).rejects.toThrow();

      expect(await eraseAccount(pool, owner)).toBe(2);
      expect(await eraseAccount(pool, owner)).toBe(0);
      const { rows } = await pool.query(
        'SELECT state, storage_key FROM media.media_files WHERE owner_account_id = $1',
        [owner],
      );
      expect(rows).toHaveLength(2);
      expect(rows.map((row) => (row as { state: string }).state)).toEqual(['deleting', 'deleting']);
    } finally {
      await pool.query('DELETE FROM media.media_files WHERE owner_account_id = $1', [owner]);
    }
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
  (process.env.MEDIA_E2E_DISPOSABLE_DB === '1' ? it : it.skip)(
    'removes the schema on a down run and creates it again',
    async () => {
      while (await hasSchema()) migrate('down');
      migrate();
      expect(await hasSchema()).toBe(true);
    },
  );
});
