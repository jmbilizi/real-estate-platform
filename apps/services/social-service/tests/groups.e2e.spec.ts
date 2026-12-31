import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';

const ACCOUNT = '0190a000-0000-7000-8000-0000000000c1';
const KEY = 'k'.repeat(40);

describe('groups', () => {
  const pool = createPool();
  const app = request(createApp({ pool, internalKey: () => KEY }));
  const memberCount = async () => {
    const { rows } = await pool.query(
      'SELECT account_id FROM connect.memberships WHERE account_id = $1',
      [ACCOUNT],
    );
    return rows.length;
  };

  afterAll(async () => {
    await pool.query('DELETE FROM connect.members WHERE account_id = $1', [ACCOUNT]);
    await pool.query("UPDATE connect.groups SET is_open = true WHERE group_key = 'landlords'");
    await pool.end();
  });

  it('lists the seeded groups in order and leaves out a closed one', async () => {
    const keys = async () =>
      (await app.get('/connect/groups')).body.groups.map((g: { groupKey: string }) => g.groupKey);
    const all = await keys();
    const seeded = ['aspiring-agents-dmv', 'contractor-network', 'first-time-buyers', 'landlords'];
    // Another suite can add groups, so compare the order of the seeded ones only.
    expect(all.filter((key: string) => seeded.includes(key))).toEqual(seeded);

    await pool.query("UPDATE connect.groups SET is_open = false WHERE group_key = 'landlords'");
    expect(await keys()).toEqual(all.filter((key: string) => key !== 'landlords'));
  });

  it('erases a member with the memberships', async () => {
    await pool.query('INSERT INTO connect.members (account_id) VALUES ($1)', [ACCOUNT]);
    await pool.query(
      "INSERT INTO connect.memberships (account_id, group_key) VALUES ($1, 'aspiring-agents-dmv')",
      [ACCOUNT],
    );
    expect(await memberCount()).toBe(1);

    const erase = () => app.delete(`/internal/account/${ACCOUNT}/data`).set('X-Internal-Key', KEY);
    expect((await erase()).body).toEqual({ connect: 1 });
    expect(await memberCount()).toBe(0);
    expect((await erase()).body).toEqual({ connect: 0 });
  });
});
