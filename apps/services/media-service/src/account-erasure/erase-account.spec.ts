import { stubStorage } from '../../tests/support/stub-storage';
import { DELETING_STATE, eraseAccount } from './erase-account';

const ROW = { id: 'f1', owner_account_id: 'acc', storage_key: 'uploads/acc/f1' };
const noSleep = async (): Promise<void> => undefined;

describe('eraseAccount', () => {
  it('marks the rows, deletes every object, and only then deletes the row', async () => {
    const order: string[] = [];
    const query = jest.fn(async (sql: string, _values?: unknown[]) => {
      order.push(sql.split(' ')[0] ?? '');
      return { rows: sql.startsWith('SELECT') ? [ROW] : [] };
    });
    const storage = stubStorage({
      delete: jest.fn(async (key: string) => void order.push(`object ${key}`)),
    });
    await expect(
      eraseAccount({ pool: { query }, storage, sleep: noSleep }, 'acc'),
    ).resolves.toEqual({
      deleted: 1,
      failed: 0,
    });
    expect(query.mock.calls[0]?.[1]).toEqual(['acc', DELETING_STATE]);
    // UPDATE, SELECT, the four objects (upload and three copies), then the row.
    expect(order[0]).toBe('UPDATE');
    expect(order.at(-1)).toBe('DELETE');
    expect(order.filter((entry) => entry.startsWith('object '))).toHaveLength(4);
    expect(order.indexOf('DELETE')).toBeGreaterThan(
      order.lastIndexOf(order.filter((e) => e.startsWith('object '))[3] ?? ''),
    );
  });

  it('keeps the row and counts a failure when an object cannot be deleted', async () => {
    const query = jest.fn(async (sql: string, _values?: unknown[]) => ({
      rows: sql.startsWith('SELECT') ? [ROW] : [],
    }));
    const storage = stubStorage({ delete: jest.fn().mockRejectedValue(new Error('down')) });
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await eraseAccount({ pool: { query }, storage, sleep: noSleep }, 'acc');
    expect(result).toEqual({ deleted: 0, failed: 1 });
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith('DELETE'))).toBe(false);
  });

  it('answers zero counts when nothing is left', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [] });
    const result = await eraseAccount({ pool: { query }, storage: null }, 'acc');
    expect(result).toEqual({ deleted: 0, failed: 0 });
  });
});
