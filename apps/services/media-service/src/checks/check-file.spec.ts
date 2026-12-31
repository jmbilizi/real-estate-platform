import sharp from 'sharp';
import { allPixels, stubStorage } from '../../tests/support/stub-storage';
import { checkFile, requeueStuck } from './check-file';

const ROW = {
  id: 'f1',
  owner_account_id: 'acc',
  content_type: 'image/png',
  size_bytes: '0',
  storage_key: 'uploads/acc/f1',
};

describe('checkFile', () => {
  it('deletes the copies and the upload when the row left `checking` during the check', async () => {
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    // The SELECT finds the row. The final UPDATE finds none: an erasure took the row meanwhile.
    const query = jest.fn(async (sql: string) => ({
      rows: sql.startsWith('SELECT') ? [{ ...ROW, size_bytes: String(png.length) }] : [],
    }));
    const storage = stubStorage({ size: async () => png.length, get: async () => png });
    await checkFile({ pool: { query }, storage, maxBytes: 1e6, maxPixels: allPixels(1e6) }, 'f1');
    expect(storage.put).toHaveBeenCalledTimes(3);
    const deleted = (storage.delete as jest.Mock).mock.calls.map(([key]) => key).sort();
    expect(deleted).toEqual([
      'ready/acc/f1/large.webp',
      'ready/acc/f1/medium.webp',
      'ready/acc/f1/small.webp',
      'uploads/acc/f1',
    ]);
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
