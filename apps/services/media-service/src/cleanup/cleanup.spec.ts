import { stubStorage } from '../../tests/support/stub-storage';
import { queueExpired, sweepDeleting } from './cleanup';

const ROW = { id: 'f1', owner_account_id: 'acc', storage_key: 'uploads/acc/f1' };
const noSleep = jest.fn(async (_ms: number) => undefined);

describe('clean-up', () => {
  beforeEach(() => {
    noSleep.mockClear();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('queues unfinished uploads and old rejected files with the configured ages', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ id: 'a' }, { id: 'b' }] });
    await expect(
      queueExpired(
        { query },
        { unfinishedSeconds: 86400, rejectedSeconds: 3600, intervalSeconds: 60 },
      ),
    ).resolves.toBe(2);
    expect(query.mock.calls[0]?.[0]).toMatch(/state IN \('uploading', 'checking'\)/);
    expect(query.mock.calls[0]?.[1]).toEqual([86400, 3600]);
  });

  it('retries a failed delete, then removes the row', async () => {
    const del = jest.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValue(undefined);
    const query = jest.fn(async (sql: string, _values?: unknown[]) => ({
      rows: sql.startsWith('SELECT') ? [ROW] : [],
    }));
    const result = await sweepDeleting({
      pool: { query },
      storage: stubStorage({ delete: del }),
      sleep: noSleep,
    });
    expect(result).toEqual({ deleted: 1, failed: 0 });
    expect(noSleep).toHaveBeenCalledWith(200);
    expect(query.mock.calls.at(-1)?.[0]).toMatch(/^DELETE/);
  });

  it('gives up after three attempts and keeps the row', async () => {
    const del = jest.fn().mockRejectedValue(new Error('503'));
    const query = jest.fn(async (sql: string, _values?: unknown[]) => ({
      rows: sql.startsWith('SELECT') ? [ROW] : [],
    }));
    const result = await sweepDeleting({
      pool: { query },
      storage: stubStorage({ delete: del }),
      sleep: noSleep,
    });
    expect(result).toEqual({ deleted: 0, failed: 1 });
    expect(noSleep.mock.calls.map(([ms]) => ms)).toEqual([200, 400]);
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith('DELETE'))).toBe(false);
  });

  it('fails a row, and keeps it, when no storage is configured', async () => {
    const query = jest.fn(async (sql: string, _values?: unknown[]) => ({
      rows: sql.startsWith('SELECT') ? [ROW] : [],
    }));
    expect(await sweepDeleting({ pool: { query }, storage: null })).toEqual({
      deleted: 0,
      failed: 1,
    });
  });
});
