import type { Reply } from '@social/contracts';
import { decodeCursor } from '../posts/store';
import { checkText } from '../moderation/phrase-check';
import { REVIEW_COLUMNS, toReview, visibleTo } from '../moderation/visibility';
import { type Queryable, transaction } from '../shared/db';

export interface RepliesPage {
  replies: Reply[];
  nextCursor: string | null;
}

export type ReplyCreateResult =
  | { kind: 'created'; reply: Reply }
  | { kind: 'limit' }
  | { kind: 'not-member' };
export type ReplyEditResult =
  | { kind: 'edited'; reply: Reply }
  | { kind: 'not-found' }
  | { kind: 'closed' };

export interface RepliesStore {
  /** The group of a post that takes replies. Null for an unknown post. `open` is false for a removed post, `groupOpen` for a closed group. */
  post(
    postId: string,
    viewer: string,
  ): Promise<{ groupKey: string; open: boolean; groupOpen: boolean } | null>;
  list(postId: string, viewer: string, cursor: string | null, limit: number): Promise<RepliesPage>;
  create(
    accountId: string,
    postId: string,
    body: string,
    dailyLimit: number,
  ): Promise<ReplyCreateResult>;
  edit(
    accountId: string,
    replyId: string,
    body: string,
    windowMinutes: number,
  ): Promise<ReplyEditResult>;
  /** True when the account wrote the reply and it was visible. */
  remove(accountId: string, replyId: string): Promise<boolean>;
}

interface ReplyRow {
  id: string;
  post_id: string;
  body: string | null;
  author_name: string | null;
  created_at: string;
  edited_at: string | null;
  mine: boolean;
  review_state: string | null;
  review_reason: string | null;
}

/** UTC text with microseconds, so a cursor compares equal to the stored value. */
const TS = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const COLUMNS = `r.id, r.post_id, r.body, m.public_name AS author_name,
  ${TS('r.created_at')} AS created_at, ${TS('r.edited_at')} AS edited_at, (r.author_id = $1) AS mine,
  ${REVIEW_COLUMNS('r')}`;
const FROM = 'FROM connect.replies r LEFT JOIN connect.members m ON m.account_id = r.author_id';

const toReply = (row: ReplyRow): Reply => ({
  id: row.id,
  postId: row.post_id,
  body: row.body ?? '',
  authorName: row.author_name,
  createdAt: row.created_at,
  editedAt: row.edited_at,
  mine: row.mine,
  review: toReview(row),
});

export function createRepliesStore(pool: Queryable): RepliesStore {
  async function byId(db: Queryable, viewer: string, id: string): Promise<Reply> {
    const { rows } = await db.query(`SELECT ${COLUMNS} ${FROM} WHERE r.id = $2`, [viewer, id]);
    return toReply(rows[0] as ReplyRow);
  }

  return {
    async post(postId, viewer) {
      const { rows } = await pool.query(
        `SELECT p.group_key, p.deleted_at IS NULL AS open, g.is_open AS group_open
           FROM connect.posts p JOIN connect.groups g ON g.group_key = p.group_key
          WHERE p.id = $1 AND ${visibleTo('p', '$2')}`,
        [postId, viewer],
      );
      const row = rows[0] as { group_key: string; open: boolean; group_open: boolean } | undefined;
      return row === undefined
        ? null
        : { groupKey: row.group_key, open: row.open, groupOpen: row.group_open };
    },

    async list(postId, viewer, cursor, limit) {
      const at = cursor === null ? null : decodeCursor(cursor);
      const { rows } = await pool.query(
        `SELECT ${COLUMNS} ${FROM}
          WHERE r.post_id = $2 AND ${visibleTo('r', '$1')}
            AND (r.deleted_at IS NULL OR (r.review_state = 'removed' AND r.author_id = $1))
            AND ($3::timestamptz IS NULL OR (r.created_at, r.id) > ($3::timestamptz, $4::uuid))
          ORDER BY r.created_at, r.id LIMIT $5`,
        [viewer, postId, at?.[0] ?? null, at?.[1] ?? null, limit + 1],
      );
      const found = rows as ReplyRow[];
      const page = found.slice(0, limit);
      const last = page[page.length - 1];
      return {
        replies: page.map(toReply),
        nextCursor:
          found.length > limit && last !== undefined
            ? Buffer.from(JSON.stringify([last.created_at, last.id])).toString('base64url')
            : null,
      };
    },

    create(accountId, postId, body, dailyLimit) {
      return transaction(pool, async (client) => {
        // The lock of join, leave and erasure. An erased account cannot write a reply after it.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [accountId]);
        const member = await client.query(
          `SELECT 1 FROM connect.memberships ms JOIN connect.posts p ON p.group_key = ms.group_key
            WHERE ms.account_id = $1 AND p.id = $2`,
          [accountId, postId],
        );
        if (member.rows.length === 0) return { kind: 'not-member' } as const;
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [accountId]);
        const used = await client.query(
          `SELECT count(*)::int AS n FROM connect.replies
            WHERE posted_by = $1 AND created_at > now() - interval '1 day'`,
          [accountId],
        );
        if ((used.rows[0] as { n: number }).n >= dailyLimit) return { kind: 'limit' } as const;
        // A text that matches the phrase list is held for staff. The text stays as written.
        const hold = checkText(body);
        const inserted = await client.query(
          `INSERT INTO connect.replies (post_id, author_id, posted_by, body,
                                        review_state, review_reason, hold_classes, review_at)
           VALUES ($1, $2, $2, $3, $4, $5, $6, CASE WHEN $4::text IS NULL THEN NULL ELSE now() END)
           RETURNING id`,
          [
            postId,
            accountId,
            body,
            hold.held ? 'under_review' : null,
            hold.notice,
            hold.held ? hold.classes : null,
          ],
        );
        // A reply moves the post up in the feed. A held reply does not.
        if (!hold.held) {
          await client.query('UPDATE connect.posts SET last_activity_at = now() WHERE id = $1', [
            postId,
          ]);
        }
        const id = (inserted.rows[0] as { id: string }).id;
        return { kind: 'created', reply: await byId(client, accountId, id) } as const;
      });
    },

    async edit(accountId, replyId, body, windowMinutes) {
      const hold = checkText(body);
      const { rows } = await pool.query(
        `UPDATE connect.replies SET body = $3, edited_at = now(),
            review_state = CASE WHEN $5::boolean THEN 'under_review' ELSE review_state END,
            review_reason = CASE WHEN $5::boolean THEN $6
                                 WHEN review_state = 'under_review' THEN NULL ELSE review_reason END,
            hold_classes = CASE WHEN $5::boolean THEN $7::text[]
                                WHEN review_state = 'under_review' THEN NULL ELSE hold_classes END,
            review_at = CASE WHEN $5::boolean AND review_state IS DISTINCT FROM 'under_review'
                             THEN now() ELSE review_at END
          WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL
            AND created_at > now() - make_interval(mins => $4)
        RETURNING id`,
        [
          accountId,
          replyId,
          body,
          windowMinutes,
          hold.held,
          hold.notice,
          hold.held ? hold.classes : null,
        ],
      );
      if (rows.length > 0) return { kind: 'edited', reply: await byId(pool, accountId, replyId) };
      const own = await pool.query(
        'SELECT 1 FROM connect.replies WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL',
        [accountId, replyId],
      );
      return own.rows.length > 0 ? { kind: 'closed' } : { kind: 'not-found' };
    },

    async remove(accountId, replyId) {
      const { rows } = await pool.query(
        `UPDATE connect.replies SET deleted_at = now(), author_id = NULL, body = NULL,
                review_state = NULLIF(review_state, 'under_review')
          WHERE id = $2 AND author_id = $1 AND deleted_at IS NULL RETURNING id`,
        [accountId, replyId],
      );
      return rows.length > 0;
    },
  };
}
