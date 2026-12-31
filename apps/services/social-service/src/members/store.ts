import { type Group, type GroupKind, MAX_JOINED_GROUPS } from '@social/contracts';
import { type Queryable, transaction } from '../shared/db';

export interface MemberRecord {
  publicName: string | null;
  groups: Group[];
}

export type JoinResult = 'joined' | 'already' | 'limit';

export interface MembersStore {
  member(accountId: string): Promise<MemberRecord | null>;
  setPublicName(accountId: string, publicName: string): Promise<void>;
  /**
   * Stores the group row of a city or neighborhood on its first join. A professional or topic group
   * has its row already. The member gets `publicName` only when it has none.
   */
  join(accountId: string, group: Group, publicName: string | null): Promise<JoinResult>;
  /** True when the account was a member of the group. */
  leave(accountId: string, groupKey: string): Promise<boolean>;
}

interface GroupRowOfMember {
  group_key: string;
  kind: GroupKind;
  name: string;
}

export function createMembersStore(pool: Queryable): MembersStore {
  return {
    async member(accountId) {
      const { rows } = await pool.query(
        'SELECT public_name FROM connect.members WHERE account_id = $1',
        [accountId],
      );
      const row = rows[0] as { public_name: string | null } | undefined;
      if (row === undefined) return null;
      const groups = await pool.query(
        `SELECT g.group_key, g.kind, g.name
           FROM connect.memberships m JOIN connect.groups g USING (group_key)
          WHERE m.account_id = $1
          ORDER BY m.joined_at, g.group_key`,
        [accountId],
      );
      return {
        publicName: row.public_name,
        groups: (groups.rows as GroupRowOfMember[]).map((g) => ({
          groupKey: g.group_key,
          kind: g.kind,
          name: g.name,
        })),
      };
    },

    async setPublicName(accountId, publicName) {
      await pool.query(
        `INSERT INTO connect.members (account_id, public_name) VALUES ($1, $2)
         ON CONFLICT (account_id) DO UPDATE SET public_name = EXCLUDED.public_name`,
        [accountId, publicName],
      );
    },

    join(accountId, group, publicName) {
      return transaction(pool, async (client) => {
        // One join at a time for one account, so two requests cannot pass the limit together.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
        await client.query(
          `INSERT INTO connect.members (account_id, public_name) VALUES ($1, $2)
           ON CONFLICT (account_id) DO UPDATE
             SET public_name = COALESCE(connect.members.public_name, EXCLUDED.public_name)`,
          [accountId, publicName],
        );
        const held = await client.query(
          'SELECT group_key FROM connect.memberships WHERE account_id = $1',
          [accountId],
        );
        const keys = (held.rows as { group_key: string }[]).map((row) => row.group_key);
        if (keys.includes(group.groupKey)) return 'already';
        if (keys.length >= MAX_JOINED_GROUPS) return 'limit';
        await client.query(
          `INSERT INTO connect.groups (group_key, kind, name) VALUES ($1, $2, $3)
           ON CONFLICT (group_key) DO NOTHING`,
          [group.groupKey, group.kind, group.name],
        );
        await client.query(
          'INSERT INTO connect.memberships (account_id, group_key) VALUES ($1, $2)',
          [accountId, group.groupKey],
        );
        return 'joined';
      });
    },

    async leave(accountId, groupKey) {
      const { rows } = await pool.query(
        `DELETE FROM connect.memberships WHERE account_id = $1 AND group_key = $2
         RETURNING group_key`,
        [accountId, groupKey],
      );
      return rows.length > 0;
    },
  };
}
