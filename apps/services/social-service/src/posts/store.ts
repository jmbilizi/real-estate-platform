import {
  type CreatePostRequest,
  type EditPostRequest,
  type FeedResponse,
  type Post,
  REMOVED_BY_STAFF_TITLE,
  REMOVED_POST_TITLE,
} from '@social/contracts';
import { checkText } from '../moderation/phrase-check';
import { REVIEW_COLUMNS, shownToAll, toReview, visibleTo } from '../moderation/visibility';
import { type Queryable, transaction } from '../shared/db';

export type FeedGroup = FeedResponse['group'];

export interface FeedPage {
  posts: Post[];
  nextCursor: string | null;
}

export type CreateResult =
  | { kind: 'created'; post: Post }
  | { kind: 'limit' }
  | { kind: 'not-member' };
export type EditResult =
  | { kind: 'edited'; post: Post }
  | { kind: 'not-found' }
  | { kind: 'closed' };

export interface PostsStore {
  /** The group row with its count of visible posts. Null when no row exists yet. */
  group(groupKey: string): Promise<FeedGroup | null>;
  /** The group of a post, for the topic check of an edit. Null for an unknown post. */
  /** The group of a post the account wrote and may still edit. Null for any other post. */
  groupOfPost(
    accountId: string,
    postId: string,
  ): Promise<Pick<FeedGroup, 'groupKey' | 'kind' | 'open'> | null>;
  feed(groupKey: string, viewer: string, cursor: string | null, limit: number): Promise<FeedPage>;
  isMember(accountId: string, groupKey: string): Promise<boolean>;
  /** Undefined: the account is no member. Null: the member has no public name. */
  publicName(accountId: string): Promise<string | null | undefined>;
  create(
    accountId: string,
    groupKey: string,
    input: CreatePostRequest,
    dailyLimit: number,
  ): Promise<CreateResult>;
  edit(
    accountId: string,
    postId: string,
    input: EditPostRequest,
    windowMinutes: number,
  ): Promise<EditResult>;
  /** True when the account wrote the post and it was visible. */
  remove(accountId: string, postId: string): Promise<boolean>;
}

export interface PostRow {
  id: string;
  topic: string;
  topic_name: string;
  title: string;
  body: string;
  author_name: string | null;
  created_at: string;
  edited_at: string | null;
  activity: string;
  mine: boolean;
  reply_count: number;
  removed: boolean;
  review_state: string | null;
  staff_removed: boolean;
  review_reason: string | null;
}

/** UTC text with microseconds, so a cursor compares equal to the stored value. */
const TS = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

export const COLUMNS = `p.id, p.topic, t.name AS topic_name, p.title, p.body, m.public_name AS author_name,
  ${TS('p.created_at')} AS created_at, ${TS('p.edited_at')} AS edited_at,
  ${TS('p.last_activity_at')} AS activity, (p.author_id = $1) AS mine, p.deleted_at IS NOT NULL AS removed,
  (SELECT count(*)::int FROM connect.replies r
    WHERE r.post_id = p.id AND r.deleted_at IS NULL AND ${shownToAll('r')}) AS reply_count,
  p.review_state = 'removed' AS staff_removed, ${REVIEW_COLUMNS('p')}`;

/**
 * Which posts a feed lists, for the viewer `$1` and the cursor `$3`, `$4`. The group feed and the
 * home feed share it. A removed post shows only when it has replies, or to its author.
 */
export const LISTED = `${visibleTo('p', '$1')}
  AND (p.deleted_at IS NULL
       OR (p.review_state = 'removed' AND p.author_id = $1) OR EXISTS (
        SELECT 1 FROM connect.replies r
         WHERE r.post_id = p.id AND r.deleted_at IS NULL AND ${shownToAll('r')}))
  AND ($3::timestamptz IS NULL OR (p.last_activity_at, p.id) < ($3::timestamptz, $4::uuid))`;

export const toPost = (row: PostRow): Post => ({
  id: row.id,
  topic: { slug: row.topic, name: row.topic_name },
  title: row.removed
    ? row.staff_removed
      ? REMOVED_BY_STAFF_TITLE
      : REMOVED_POST_TITLE
    : row.title,
  body: row.removed ? '' : row.body,
  authorName: row.removed ? null : row.author_name,
  createdAt: row.created_at,
  editedAt: row.edited_at,
  lastActivityAt: row.activity,
  mine: row.mine,
  replyCount: row.reply_count,
  review: toReview(row),
  removed: row.removed,
});

export const encodeCursor = (row: PostRow): string =>
  Buffer.from(JSON.stringify([row.activity, row.id])).toString('base64url');

const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const CURSOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True for a time that exists. A date that JavaScript rolls over (30 February) fails the round
 * trip. Year 0000 does not exist in Postgres. The microseconds stay in the original text.
 */
const isRealTime = (text: string): boolean => {
  const millis = new Date(text.slice(0, 23) + 'Z');
  return (
    !Number.isNaN(millis.getTime()) &&
    text.slice(0, 4) !== '0000' &&
    millis.toISOString().slice(0, 23) === text.slice(0, 23)
  );
};

/** Null for a cursor that this store did not issue. */
export function decodeCursor(cursor: string): [string, string] | null {
  try {
    const [activity, id] = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    ) as unknown[];
    return typeof activity === 'string' &&
      typeof id === 'string' &&
      CURSOR_TIME.test(activity) &&
      isRealTime(activity) &&
      CURSOR_ID.test(id)
      ? [activity, id]
      : null;
  } catch {
    return null;
  }
}

export function createPostsStore(pool: Queryable): PostsStore {
  async function one(sql: string, values: unknown[], db: Queryable = pool): Promise<Post | null> {
    const { rows } = await db.query(sql, values);
    const row = rows[0] as PostRow | undefined;
    return row === undefined ? null : toPost(row);
  }
  const byId = (viewer: string, id: string): Promise<Post | null> =>
    one(
      `SELECT ${COLUMNS} FROM connect.posts p JOIN connect.topics t ON t.slug = p.topic
        LEFT JOIN connect.members m ON m.account_id = p.author_id
        WHERE p.id = $2`,
      [viewer, id],
    );

  return {
    async group(groupKey) {
      const { rows } = await pool.query(
        `SELECT g.group_key, g.kind, g.name, g.is_open,
                (SELECT count(*)::int FROM connect.posts x
                  WHERE x.group_key = g.group_key AND x.deleted_at IS NULL AND ${shownToAll('x')}) AS post_count
           FROM connect.groups g WHERE g.group_key = $1`,
        [groupKey],
      );
      const row = rows[0] as
        | {
            group_key: string;
            kind: FeedGroup['kind'];
            name: string;
            is_open: boolean;
            post_count: number;
          }
        | undefined;
      return row === undefined
        ? null
        : {
            groupKey: row.group_key,
            kind: row.kind,
            name: row.name,
            open: row.is_open,
            postCount: row.post_count,
          };
    },

    async groupOfPost(accountId, postId) {
      const { rows } = await pool.query(
        `SELECT g.group_key, g.kind, g.is_open FROM connect.posts p
           JOIN connect.groups g ON g.group_key = p.group_key
          WHERE p.id = $2 AND p.author_id = $1 AND p.deleted_at IS NULL`,
        [accountId, postId],
      );
      const row = rows[0] as
        | { group_key: string; kind: FeedGroup['kind']; is_open: boolean }
        | undefined;
      return row === undefined
        ? null
        : { groupKey: row.group_key, kind: row.kind, open: row.is_open };
    },

    async feed(groupKey, viewer, cursor, limit) {
      const at = cursor === null ? null : decodeCursor(cursor);
      const { rows } = await pool.query(
        `SELECT ${COLUMNS}
           FROM connect.posts p JOIN connect.topics t ON t.slug = p.topic
        LEFT JOIN connect.members m ON m.account_id = p.author_id
          WHERE p.group_key = $2 AND ${LISTED}
          ORDER BY p.last_activity_at DESC, p.id DESC
          LIMIT $5`,
        [viewer, groupKey, at?.[0] ?? null, at?.[1] ?? null, limit + 1],
      );
      const found = rows as PostRow[];
      const page = found.slice(0, limit);
      const last = page[page.length - 1];
      return {
        posts: page.map(toPost),
        nextCursor: found.length > limit && last !== undefined ? encodeCursor(last) : null,
      };
    },

    async isMember(accountId, groupKey) {
      const { rows } = await pool.query(
        'SELECT 1 FROM connect.memberships WHERE account_id = $1 AND group_key = $2',
        [accountId, groupKey],
      );
      return rows.length > 0;
    },

    async publicName(accountId) {
      const { rows } = await pool.query(
        'SELECT public_name FROM connect.members WHERE account_id = $1',
        [accountId],
      );
      const row = rows[0] as { public_name: string | null } | undefined;
      return row === undefined ? undefined : row.public_name;
    },

    create(accountId, groupKey, input, dailyLimit) {
      return transaction(pool, async (client) => {
        // The lock of join, leave and erasure. An erased account cannot write a post after it.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
        const member = await client.query(
          'SELECT 1 FROM connect.memberships WHERE account_id = $1 AND group_key = $2',
          [accountId, groupKey],
        );
        if (member.rows.length === 0) return { kind: 'not-member' } as const;
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [accountId]);
        const used = await client.query(
          `SELECT count(*)::int AS n FROM connect.posts
            WHERE posted_by = $1 AND created_at > now() - interval '1 day'`,
          [accountId],
        );
        if ((used.rows[0] as { n: number }).n >= dailyLimit) return { kind: 'limit' } as const;
        // A text that matches the phrase list is held for staff. The text stays as written.
        const hold = checkText(`${input.title}\n${input.body}`);
        const inserted = await client.query(
          `INSERT INTO connect.posts (group_key, author_id, posted_by, topic, title, body,
                                      review_state, review_reason, hold_classes, review_at)
           VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $6::text IS NULL THEN NULL ELSE now() END)
           RETURNING id`,
          [
            groupKey,
            accountId,
            input.topic,
            input.title,
            input.body,
            hold.held ? 'under_review' : null,
            hold.notice,
            hold.held ? hold.classes : null,
          ],
        );
        const id = (inserted.rows[0] as { id: string }).id;
        const post = await one(
          `SELECT ${COLUMNS} FROM connect.posts p
             JOIN connect.topics t ON t.slug = p.topic
        LEFT JOIN connect.members m ON m.account_id = p.author_id WHERE p.id = $2`,
          [accountId, id],
          client,
        );
        return { kind: 'created', post: post as Post } as const;
      });
    },

    async edit(accountId, postId, input, windowMinutes) {
      const hold = checkText([input.title, input.body].filter(Boolean).join('\n'));
      const { rows } = await pool.query(
        `UPDATE connect.posts SET
            topic = COALESCE($3, topic), title = COALESCE($4, title), body = COALESCE($5, body),
            edited_at = now(),
            review_state = CASE WHEN $7::boolean THEN 'under_review' ELSE review_state END,
            review_reason = CASE WHEN $7::boolean THEN $8
                                 WHEN review_state = 'under_review' THEN NULL ELSE review_reason END,
            hold_classes = CASE WHEN $7::boolean THEN $9::text[]
                                WHEN review_state = 'under_review' THEN NULL ELSE hold_classes END,
            review_at = CASE WHEN $7::boolean AND review_state IS DISTINCT FROM 'under_review'
                             THEN now() ELSE review_at END
          WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL
            AND created_at > now() - make_interval(mins => $6)
        RETURNING id`,
        [
          accountId,
          postId,
          input.topic ?? null,
          input.title ?? null,
          input.body ?? null,
          windowMinutes,
          hold.held,
          hold.notice,
          hold.held ? hold.classes : null,
        ],
      );
      if (rows.length > 0) {
        return { kind: 'edited', post: (await byId(accountId, postId)) as Post };
      }
      const own = await pool.query(
        'SELECT 1 FROM connect.posts WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL',
        [accountId, postId],
      );
      return own.rows.length > 0 ? { kind: 'closed' } : { kind: 'not-found' };
    },

    async remove(accountId, postId) {
      const { rows } = await pool.query(
        `UPDATE connect.posts SET deleted_at = now(), author_id = NULL, title = NULL, body = NULL,
                review_state = NULLIF(review_state, 'under_review')
          WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL RETURNING id`,
        [accountId, postId],
      );
      return rows.length > 0;
    },
  };
}
