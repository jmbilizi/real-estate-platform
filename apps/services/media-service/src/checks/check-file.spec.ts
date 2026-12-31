import sharp from 'sharp';
import { allPixels, stubStorage } from '../../tests/support/stub-storage';
import { checkFile, MAX_CHECK_ATTEMPTS, requeueStuck } from './check-file';

const ROW = {
  id: 'f1',
  owner_account_id: 'acc',
  content_type: 'image/png',
  size_bytes: '0',
  storage_key: 'uploads/acc/f1',
  check_attempts: 1,
};
const COPIES = [
  'ready/acc/f1/large.webp',
  'ready/acc/f1/medium.webp',
  'ready/acc/f1/small.webp',
  'uploads/acc/f1',
];

const png = (): Promise<Buffer> =>
  sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } })
    .png()
    .toBuffer();

/** A pool that answers by statement: the claim, the final UPDATE and the read of the state. */
function pool(opts: { claim?: object[]; final?: object[]; state?: string | null }) {
  const query = jest.fn(async (sql: string, _values?: unknown[]) => {
    if (sql.includes('check_claimed_at')) return { rows: opts.claim ?? [ROW] };
    if (sql.includes("SET state = 'ready'")) return { rows: opts.final ?? [{ id: 'f1' }] };
    if (sql.startsWith('SELECT state')) {
      return { rows: opts.state === null ? [] : [{ state: opts.state ?? 'ready' }] };
    }
    return { rows: [] };
  });
  return { query };
}
const deleted = (storage: ReturnType<typeof stubStorage>): string[] =>
  (storage.delete as jest.Mock).mock.calls.map(([key]) => key).sort();

describe('checkFile', () => {
  const deps = async (p: ReturnType<typeof pool>, overrides = {}) => {
    const bytes = await png();
    const storage = stubStorage({
      size: jest.fn(async () => bytes.length),
      get: jest.fn(async () => bytes),
    });
    return {
      storage,
      deps: { pool: p, storage, maxBytes: 1e6, maxPixels: allPixels(1e6), ...overrides },
    };
  };
  const withSize = (bytes: Buffer): object[] => [{ ...ROW, size_bytes: String(bytes.length) }];

  it('claims the row in one statement and counts an attempt before any work', async () => {
    const p = pool({ claim: withSize(await png()) });
    const { deps: d } = await deps(p);
    await checkFile(d, 'f1');
    const [sql, values] = p.query.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/SET check_claimed_at = now\(\), check_attempts = check_attempts \+ 1/);
    expect(sql).toMatch(/state = 'checking'/);
    expect(sql).toMatch(/check_claimed_at IS NULL OR check_claimed_at < now\(\)/);
    expect(values).toEqual(['f1', 300]);
  });

  it('does nothing when another check holds the row', async () => {
    const p = pool({ claim: [] });
    const { deps: d, storage } = await deps(p);
    await checkFile(d, 'f1');
    expect(storage.size).not.toHaveBeenCalled();
    expect(p.query).toHaveBeenCalledTimes(1);
  });

  it('deletes the copies when the row is gone or queued for deletion', async () => {
    for (const state of [null, 'deleting']) {
      const bytes = await png();
      const p = pool({ claim: withSize(bytes), final: [], state });
      const { deps: d, storage } = await deps(p);
      await checkFile(d, 'f1');
      expect(storage.put).toHaveBeenCalledTimes(3);
      expect(deleted(storage)).toEqual(COPIES);
    }
  });

  it('never deletes the copies of a row that is ready', async () => {
    const p = pool({ claim: withSize(await png()), final: [], state: 'ready' });
    const { deps: d, storage } = await deps(p);
    await checkFile(d, 'f1');
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('rejects a row after the last attempt as check_failed, with no decode', async () => {
    const p = pool({ claim: [{ ...ROW, check_attempts: MAX_CHECK_ATTEMPTS + 1 }] });
    const { deps: d, storage } = await deps(p);
    await checkFile(d, 'f1');
    expect(storage.get).not.toHaveBeenCalled();
    expect(storage.size).not.toHaveBeenCalled();
    expect(deleted(storage)).toEqual(COPIES);
    expect(p.query.mock.calls.at(-1)?.[0]).toMatch(/rejection_reason = 'check_failed'/);
  });

  it('still decodes on the last allowed attempt', async () => {
    const p = pool({
      claim: [{ ...withSize(await png())[0], check_attempts: MAX_CHECK_ATTEMPTS }],
    });
    const { deps: d, storage } = await deps(p);
    await checkFile(d, 'f1');
    expect(storage.get).toHaveBeenCalled();
  });

  it('does not reject a good photo for an error of the service: it throws and leaves the row', async () => {
    const p = pool({ claim: withSize(await png()) });
    // A limit that sharp refuses is a fault of the service, not of the photo.
    const { deps: d } = await deps(p, { maxPixels: allPixels(Number.NaN) });
    await expect(checkFile(d, 'f1')).rejects.toThrow();
    expect(p.query.mock.calls.some(([sql]) => String(sql).includes("'rejected'"))).toBe(false);
  });
});

describe('requeueStuck', () => {
  it('queues each row that has been `checking` for too long', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ id: 'a' }, { id: 'b' }] });
    const checks = { enqueue: jest.fn(), idle: async () => undefined };
    await expect(requeueStuck({ query }, checks, 300)).resolves.toBe(2);
    expect(query.mock.calls[0][0]).toMatch(/state = 'checking' AND checking_since < now\(\)/);
    expect(query.mock.calls[0][1]).toEqual([300]);
    expect(checks.enqueue.mock.calls).toEqual([['a'], ['b']]);
  });
});
