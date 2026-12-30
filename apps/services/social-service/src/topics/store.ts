import type { GroupKind, TopicInfo } from '@social/contracts';
import type { Queryable } from '../shared/db';

export interface TopicsStore {
  /** The open topics, in order. `kind` keeps the topics that the group kind uses. */
  list(kind?: GroupKind): Promise<TopicInfo[]>;
  /** The topic when it is open and used by the group kind. Null for an unknown, closed or wrong-kind topic. */
  usable(slug: string, kind: GroupKind): Promise<TopicInfo | null>;
}

export function createTopicsStore(pool: Queryable): TopicsStore {
  return {
    async list(kind) {
      const { rows } = await pool.query(
        `SELECT slug, name FROM connect.topics
          WHERE is_open AND ($1::text IS NULL OR $1 = ANY (kinds))
          ORDER BY sort_order, name, slug`,
        [kind ?? null],
      );
      return rows as TopicInfo[];
    },

    async usable(slug, kind) {
      const { rows } = await pool.query(
        `SELECT slug, name FROM connect.topics
          WHERE slug = $1 AND is_open AND $2 = ANY (kinds)`,
        [slug, kind],
      );
      return (rows[0] as TopicInfo | undefined) ?? null;
    },
  };
}
