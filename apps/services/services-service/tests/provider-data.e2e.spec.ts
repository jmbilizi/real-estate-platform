import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

const KEY = 'k'.repeat(40);
const ACCOUNT = '0190a000-0000-7000-8000-0000000000e1';

describe('provider tables on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, internalKey: () => KEY }));
  const erase = (): request.Test =>
    api.delete(`/internal/account/${ACCOUNT}/data`).set('X-Internal-Key', KEY);
  const draft = JSON.stringify({ businessName: 'A', about: 'B', languages: [], servicePlaces: [] });

  beforeEach(async () => {
    await erase();
  });
  afterAll(async () => {
    await erase();
    await pool.end();
  });

  const insertProvider = async (): Promise<string> =>
    (
      (
        await pool.query(
          'INSERT INTO services.service_providers (account_id, draft) VALUES ($1, $2) RETURNING id',
          [ACCOUNT, draft],
        )
      ).rows[0] as { id: string }
    ).id;

  it('refuses a second provider for one account, an unknown status and a public provider with no approved copy', async () => {
    await insertProvider();
    await expect(insertProvider()).rejects.toThrow(/duplicate key/);
    await expect(
      pool.query("UPDATE services.service_providers SET status = 'live' WHERE account_id = $1", [
        ACCOUNT,
      ]),
    ).rejects.toThrow(/check constraint/);
    await expect(
      pool.query('UPDATE services.service_providers SET is_public = true WHERE account_id = $1', [
        ACCOUNT,
      ]),
    ).rejects.toThrow(/check constraint/);
  });

  it('points each category row to a catalog row', async () => {
    const id = await insertProvider();
    await expect(
      pool.query(
        "INSERT INTO services.service_provider_categories (provider_id, category_id, copy) VALUES ($1, gen_random_uuid(), 'draft')",
        [id],
      ),
    ).rejects.toThrow(/foreign key/);
  });

  it('erases the provider with its categories and versions, and a repeat call counts zero', async () => {
    const id = await insertProvider();
    await pool.query(
      `INSERT INTO services.service_provider_categories (provider_id, category_id, copy)
       SELECT $1, id, 'draft' FROM services.service_categories LIMIT 1`,
      [id],
    );
    await pool.query(
      "INSERT INTO services.service_provider_versions (provider_id, version, content) VALUES ($1, 1, '{}')",
      [id],
    );
    expect((await erase()).body.services).toBe(1);
    const left = await pool.query(
      `SELECT (SELECT count(*) FROM services.service_provider_categories WHERE provider_id = $1) AS c,
              (SELECT count(*) FROM services.service_provider_versions WHERE provider_id = $1) AS v`,
      [id],
    );
    expect(left.rows[0]).toEqual({ c: '0', v: '0' });
    expect((await erase()).body.services).toBe(0);
  });
});
