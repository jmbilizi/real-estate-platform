import { S3Client } from '@aws-sdk/client-s3';
import request from 'supertest';
import { createApp } from '../src/app';
import { queueExpired, sweepDeleting } from '../src/cleanup/cleanup';
import { createPool } from '../src/shared/db';
import { createS3Storage, type Storage } from '../src/storage/storage';
import { type FakeS3, startFakeS3 } from './support/fake-s3';

/** Real Postgres (MEDIA_DB_*) and the in-memory S3. */
const OWNER = '0190a000-0000-7000-8000-0000000000d1';
const OTHER = '0190a000-0000-7000-8000-0000000000d2';
const KEY = 'k'.repeat(40);
const noSleep = async (): Promise<void> => undefined;
const CONFIG = { unfinishedSeconds: 86400, rejectedSeconds: 3600, intervalSeconds: 60 };

// The 503 test waits for the real retry delays of three failing rows.
jest.setTimeout(30_000);

describe('clean-up and erasure', () => {
  const pool = createPool();
  let s3: FakeS3;
  let storage: Storage;
  let failing = false;
  const count = async (owner: string): Promise<number> =>
    Number(
      (
        await pool.query('SELECT count(*) FROM media.media_files WHERE owner_account_id = $1', [
          owner,
        ])
      ).rows[0].count,
    );

  /** A row with its objects in storage. `ageSeconds` moves created_at and checked_at back. */
  async function seed(owner: string, state: string, ageSeconds = 0): Promise<string> {
    const { rows } = await pool.query(
      `INSERT INTO media.media_files (owner_account_id, purpose, state, content_type, size_bytes,
         storage_key, created_at, checked_at)
       VALUES ($1, 'homes_listing_photo', $2, 'image/png', 1, 'tmp', now() - make_interval(secs => $3),
         now() - make_interval(secs => $3)) RETURNING id`,
      [owner, state, ageSeconds],
    );
    const id = rows[0].id as string;
    const key = `uploads/${owner}/${id}`;
    await pool.query('UPDATE media.media_files SET storage_key = $2 WHERE id = $1', [id, key]);
    s3.objects.set(key, Buffer.from('raw'));
    for (const name of ['small', 'medium', 'large']) {
      s3.objects.set(`ready/${owner}/${id}/${name}.webp`, Buffer.from('copy'));
    }
    return id;
  }

  beforeAll(async () => {
    s3 = await startFakeS3();
    const real = createS3Storage(
      new S3Client({
        region: 'us-east-1',
        endpoint: s3.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
      'bucket',
    );
    storage = {
      ...real,
      delete: (key) =>
        failing || key.includes('/BAD/')
          ? Promise.reject(new Error('storage down'))
          : real.delete(key),
    };
  });
  beforeEach(async () => {
    failing = false;
    s3.objects.clear();
    await pool.query('DELETE FROM media.media_files WHERE owner_account_id = ANY($1)', [
      [OWNER, OTHER],
    ]);
  });
  afterAll(async () => {
    await pool.query('DELETE FROM media.media_files WHERE owner_account_id = ANY($1)', [
      [OWNER, OTHER],
    ]);
    await pool.end();
    await s3.close();
  });

  const erase = (account: string) =>
    request(createApp({ pool, storage, internalKey: () => KEY }))
      .delete(`/internal/account/${account}/data`)
      .set('X-Internal-Key', KEY);

  it('erasure deletes every object and then the rows of the account, and nothing of another', async () => {
    await seed(OWNER, 'ready');
    await seed(OWNER, 'uploading');
    const kept = await seed(OTHER, 'ready');
    const response = await erase(OWNER);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ media: 2 });
    expect(await count(OWNER)).toBe(0);
    expect([...s3.objects.keys()].every((key) => key.includes(kept))).toBe(true);
    expect(s3.objects.size).toBe(4);
    expect((await erase(OWNER)).body).toEqual({ media: 0 });
  });

  it('erasure answers 503 and keeps the key while storage is down, then finishes on a repeat call', async () => {
    const id = await seed(OWNER, 'ready');
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    failing = true;
    expect((await erase(OWNER)).status).toBe(503);
    expect(
      (await pool.query('SELECT state, storage_key FROM media.media_files WHERE id = $1', [id]))
        .rows[0],
    ).toEqual({ state: 'deleting', storage_key: `uploads/${OWNER}/${id}` });
    expect(s3.objects.size).toBe(4);

    failing = false;
    expect((await erase(OWNER)).body).toEqual({ media: 1 });
    expect(s3.objects.size).toBe(0);
  });

  it('removes an upload that nobody finished in 24 hours and a rejected file after its retention', async () => {
    const stale = await seed(OWNER, 'uploading', 86400 + 60);
    const stuck = await seed(OWNER, 'checking', 86400 + 60);
    const fresh = await seed(OWNER, 'uploading', 3600);
    const oldRejected = await seed(OWNER, 'rejected', 3700);
    const newRejected = await seed(OWNER, 'rejected', 60);
    const ready = await seed(OWNER, 'ready', 86400 * 30);

    expect(await queueExpired(pool, CONFIG)).toBe(3);
    expect(await sweepDeleting({ pool, storage, sleep: noSleep })).toEqual({
      deleted: 3,
      failed: 0,
    });

    const left = (
      await pool.query('SELECT id FROM media.media_files WHERE owner_account_id = $1', [OWNER])
    ).rows.map((r) => r.id);
    expect(left.sort()).toEqual([fresh, newRejected, ready].sort());
    for (const gone of [stale, stuck, oldRejected]) {
      expect([...s3.objects.keys()].some((key) => key.includes(gone))).toBe(false);
    }
  });

  /** Inserts `count` rows in state `deleting`. Rows with a key that holds `bad` fail to delete. */
  async function seedDeleting(owner: string, count: number, bad = false): Promise<void> {
    await pool.query(
      `INSERT INTO media.media_files (owner_account_id, purpose, state, content_type, size_bytes,
         storage_key, created_at)
       SELECT $1, 'homes_listing_photo', 'deleting', 'image/png', 1,
         $2 || '/' || gen_random_uuid(), now() - $4::interval + (g || ' seconds')::interval
       FROM generate_series(1, $3) g`,
      [owner, bad ? `uploads/BAD/${owner}` : `uploads/${owner}`, count, bad ? '2 days' : '1 day'],
    );
  }

  it('erases an account of 250 files in one call, not only the first 100', async () => {
    await seedDeleting(OWNER, 250);
    const response = await erase(OWNER);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ media: 250 });
    expect(await count(OWNER)).toBe(0);
  });

  it('answers 503 when part of a large account cannot be deleted', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await seedDeleting(OWNER, 120);
    await seedDeleting(OWNER, 3, true);
    const response = await erase(OWNER);
    expect(response.status).toBe(503);
    expect(await count(OWNER)).toBe(3);
  });

  it('does not let 100 rows that always fail stop the clean-up of the rows behind them', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await seedDeleting(OWNER, 100, true);
    await seedDeleting(OTHER, 20);
    // The failing rows are the oldest ones. A sweep picks the 100 oldest and fails them all.
    expect(await sweepDeleting({ pool, storage, sleep: noSleep })).toEqual({
      deleted: 0,
      failed: 100,
    });
    // The next sweep takes the rows that were never tried first, then retries the old ones.
    expect(await sweepDeleting({ pool, storage, sleep: noSleep })).toEqual({
      deleted: 20,
      failed: 80,
    });
    expect(await count(OTHER)).toBe(0);
    expect(await count(OWNER)).toBe(100);
  });
});
