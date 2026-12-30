import type { GroupKind, GroupSummary } from '@social/contracts';
import type { Queryable } from '../shared/db';

export interface GroupRow {
  groupKey: string;
  kind: GroupKind;
  name: string;
  summary: string;
  open: boolean;
}

export interface GroupsStore {
  /** Null when no row exists. A city or neighborhood row starts at its first join. */
  find(groupKey: string): Promise<GroupRow | null>;
  /** The open professional and topic groups, in order. */
  listOpen(): Promise<GroupSummary[]>;
}

export function createGroupsStore(pool: Queryable): GroupsStore {
  return {
    async find(groupKey) {
      const { rows } = await pool.query(
        'SELECT group_key, kind, name, summary, is_open FROM connect.groups WHERE group_key = $1',
        [groupKey],
      );
      const row = rows[0] as
        | { group_key: string; kind: GroupKind; name: string; summary: string; is_open: boolean }
        | undefined;
      return row === undefined
        ? null
        : {
            groupKey: row.group_key,
            kind: row.kind,
            name: row.name,
            summary: row.summary,
            open: row.is_open,
          };
    },

    async listOpen() {
      const { rows } = await pool.query(
        `SELECT group_key, kind, name, summary FROM connect.groups
          WHERE is_open AND kind IN ('professional', 'topic')
          ORDER BY sort_order, name, group_key`,
      );
      return (
        rows as {
          group_key: string;
          kind: 'professional' | 'topic';
          name: string;
          summary: string;
        }[]
      ).map((row) => ({
        groupKey: row.group_key,
        kind: row.kind,
        name: row.name,
        summary: row.summary,
      }));
    },
  };
}
