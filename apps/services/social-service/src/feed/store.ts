import type { HomePost } from '@social/contracts';
import type { Queryable } from '../shared/db';
import { COLUMNS, encodeCursor, LISTED, type PostRow, toPost } from '../posts/store';

export interface HomeFeedPage {
  posts: HomePost[];
  nextCursor: string | null;
}

export interface HomeFeedStore {
  /** The posts of the groups that the viewer joined, or of one of them. Newest activity first. */
  feed(
    viewer: string,
    groupKey: string | null,
    cursor: [string, string] | null,
    limit: number,
  ): Promise<HomeFeedPage>;
  /** True when the account joined the group. */
  joined(accountId: string, groupKey: string): Promise<boolean>;
}

type HomeRow = PostRow & {
  group_key: string;
  group_kind: HomePost['group']['kind'];
  group_name: string;
};

export function createHomeFeedStore(pool: Queryable): HomeFeedStore {
  return {
    async feed(viewer, groupKey, cursor, limit) {
      // One index scan per joined group, each cut at `limit`. The outer sort merges at most
      // 20 x limit rows, so the cost does not grow with the posts of a group.
      const { rows } = await pool.query(
        `SELECT ${COLUMNS}, g.group_key, g.kind AS group_kind, g.name AS group_name
           FROM (
             SELECT page.* FROM connect.memberships ms
               CROSS JOIN LATERAL (
                 SELECT p.* FROM connect.posts p
                  WHERE p.group_key = ms.group_key AND ${LISTED}
                  ORDER BY p.last_activity_at DESC, p.id DESC
                  LIMIT $5) page
              WHERE ms.account_id = $1 AND ($2::text IS NULL OR ms.group_key = $2)
              ORDER BY page.last_activity_at DESC, page.id DESC
              LIMIT $5) p
           JOIN connect.groups g ON g.group_key = p.group_key
           JOIN connect.topics t ON t.slug = p.topic
      LEFT JOIN connect.members m ON m.account_id = p.author_id
          ORDER BY p.last_activity_at DESC, p.id DESC`,
        [viewer, groupKey, cursor?.[0] ?? null, cursor?.[1] ?? null, limit + 1],
      );
      const found = rows as HomeRow[];
      const page = found.slice(0, limit);
      const last = page[page.length - 1];
      return {
        posts: page.map((row) => ({
          ...toPost(row),
          group: { groupKey: row.group_key, kind: row.group_kind, name: row.group_name },
        })),
        nextCursor: found.length > limit && last !== undefined ? encodeCursor(last) : null,
      };
    },

    async joined(accountId, groupKey) {
      const { rows } = await pool.query(
        'SELECT 1 FROM connect.memberships WHERE account_id = $1 AND group_key = $2',
        [accountId, groupKey],
      );
      return rows.length > 0;
    },
  };
}
