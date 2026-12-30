import { DELETING_STATE, eraseAccount } from './erase-account';

describe('eraseAccount', () => {
  it('marks the rows and keeps them, so the storage key survives', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [{ id: 'a' }, { id: 'b' }] });
    await expect(eraseAccount({ query }, 'acc')).resolves.toBe(2);
    const [sql, values] = query.mock.calls[0];
    expect(sql).toMatch(/^UPDATE media\.media_files SET state/);
    expect(sql).not.toMatch(/DELETE/i);
    expect(values).toEqual(['acc', DELETING_STATE]);
  });

  it('answers 0 when nothing is left to mark', async () => {
    const query = jest.fn().mockResolvedValue({ rows: [] });
    await expect(eraseAccount({ query }, 'acc')).resolves.toBe(0);
  });
});
