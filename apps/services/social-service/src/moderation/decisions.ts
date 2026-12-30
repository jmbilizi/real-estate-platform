import type { DecisionRequest, DecisionResponse, QueueItem } from '@social/contracts';
import { type Queryable, transaction } from '../shared/db';
import type { ContentKind } from './reports';

export type DecideResult =
  | { kind: 'decided'; decision: DecisionResponse }
  | { kind: 'not-found' }
  | { kind: 'own-content' }
  | { kind: 'own-report' };

export interface QueuePage {
  items: QueueItem[];
  nextOffset: number | null;
}

export interface DecisionsStore {
  queue(limit: number, offset: number): Promise<QueuePage>;
  decide(
    staffId: string,
    kind: ContentKind,
    contentId: string,
    input: DecisionRequest,
  ): Promise<DecideResult>;
}

const TS = (column: string): string =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

interface QueueRow {
  kind: 'post' | 'reply';
  id: string;
  place_key: string;
  label: string;
  title: string | null;
  body: string;
  author_name: string | null;
  created_at: string;
  review_at: string;
  reasons: Record<string, number> | null;
  housing: boolean;
  hold_classes: string[];
  removed: number;
  restored: number;
}

/** Content under review, from posts and replies. Housing discrimination first, then oldest. */
const QUEUE_SQL = `
  WITH held AS (
    SELECT 'post' AS kind, p.id, p.place_key, p.title, p.body, p.author_id, p.created_at, p.review_at,
           p.hold_classes
      FROM connect.posts p WHERE p.review_state = 'under_review' AND p.deleted_at IS NULL
    UNION ALL
    SELECT 'reply', r.id, po.place_key, NULL, r.body, r.author_id, r.created_at, r.review_at,
           r.hold_classes
      FROM connect.replies r JOIN connect.posts po ON po.id = r.post_id
     WHERE r.review_state = 'under_review' AND r.deleted_at IS NULL)
  SELECT h.kind, h.id, h.place_key, pl.label, h.title, h.body, m.public_name AS author_name,
         ${TS('h.created_at')} AS created_at, ${TS('h.review_at')} AS review_at,
         (SELECT jsonb_object_agg(reason, n) FROM (
            SELECT reason, count(*)::int AS n FROM connect.reports
             WHERE content_kind = h.kind AND content_id = h.id GROUP BY reason) x) AS reasons,
         COALESCE(h.hold_classes, '{}') AS hold_classes,
         (EXISTS (SELECT 1 FROM connect.reports x WHERE x.content_kind = h.kind
                    AND x.content_id = h.id AND x.reason = 'housing_discrimination')
          OR EXISTS (SELECT 1 FROM unnest(h.hold_classes) c WHERE c NOT LIKE 'personal\\_%')) AS housing,
         (SELECT count(*)::int FROM connect.moderation_decisions d
           WHERE d.author_id = h.author_id AND d.decision = 'remove') AS removed,
         (SELECT count(*)::int FROM connect.moderation_decisions d
           WHERE d.author_id = h.author_id AND d.decision = 'restore') AS restored
    FROM held h
    LEFT JOIN connect.places pl ON pl.place_key = h.place_key
    LEFT JOIN connect.members m ON m.account_id = h.author_id
   ORDER BY housing DESC, h.review_at, h.id
   LIMIT $1 OFFSET $2`;

const toItem = (row: QueueRow): QueueItem => {
  const reasons = row.reasons ?? {};
  return {
    kind: row.kind,
    id: row.id,
    place: { placeKey: row.place_key, label: row.label },
    title: row.title,
    body: row.body,
    authorName: row.author_name,
    createdAt: row.created_at,
    reviewAt: row.review_at,
    reportCount: Object.values(reasons).reduce((sum, n) => sum + n, 0),
    reasons,
    holdClasses: row.hold_classes,
    housing: row.housing,
    authorHistory: { removed: row.removed, restored: row.restored },
  };
};

export function createDecisionsStore(pool: Queryable): DecisionsStore {
  return {
    async queue(limit, offset) {
      const { rows } = await pool.query(QUEUE_SQL, [limit + 1, offset]);
      const found = rows as QueueRow[];
      return {
        items: found.slice(0, limit).map(toItem),
        nextOffset: found.length > limit ? offset + limit : null,
      };
    },

    decide(staffId, kind, contentId, input) {
      return transaction(pool, async (client): Promise<DecideResult> => {
        // The row lock makes two staff members take turns on one item.
        const found = await client.query(
          kind === 'post'
            ? `SELECT c.author_id, c.review_state, c.place_key, c.title, c.body
                 FROM connect.posts c WHERE c.id = $1 FOR UPDATE`
            : `SELECT c.author_id, c.review_state, p.place_key, NULL AS title, c.body
                 FROM connect.replies c JOIN connect.posts p ON p.id = c.post_id
                WHERE c.id = $1 FOR UPDATE OF c`,
          [contentId],
        );
        const row = found.rows[0] as
          | {
              author_id: string | null;
              review_state: string | null;
              place_key: string;
              title: string | null;
              body: string | null;
            }
          | undefined;
        if (row === undefined) return { kind: 'not-found' };

        if (row.review_state === 'restored' || row.review_state === 'removed') {
          // The latest decision closed the current round. An edit can hold restored content again.
          const latest = await client.query(
            `SELECT decision, reason, ${TS('created_at')} AS decided_at FROM connect.moderation_decisions
              WHERE content_kind = $1 AND content_id = $2 ORDER BY created_at DESC, id LIMIT 1`,
            [kind, contentId],
          );
          const earlier = latest.rows[0] as
            | { decision: 'restore' | 'remove'; reason: string; decided_at: string }
            | undefined;
          if (earlier === undefined) return { kind: 'not-found' };
          return {
            kind: 'decided',
            decision: {
              decision: earlier.decision,
              reason: earlier.reason,
              decidedAt: earlier.decided_at,
              alreadyDecided: true,
            },
          };
        }
        if (row.review_state !== 'under_review') return { kind: 'not-found' };
        if (row.author_id === staffId) return { kind: 'own-content' };
        const made = await client.query(
          'SELECT 1 FROM connect.reports WHERE content_kind = $1 AND content_id = $2 AND reporter_id = $3',
          [kind, contentId, staffId],
        );
        if (made.rows.length > 0) return { kind: 'own-report' };

        const table = kind === 'post' ? 'connect.posts' : 'connect.replies';
        const reports = await client.query(
          'SELECT count(*)::int AS n FROM connect.reports WHERE content_kind = $1 AND content_id = $2',
          [kind, contentId],
        );
        const inserted = await client.query(
          `INSERT INTO connect.moderation_decisions
             (content_kind, content_id, place_key, decision, reason, actor_id, author_id, title, body,
              report_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING ${TS('created_at')} AS decided_at`,
          [
            kind,
            contentId,
            row.place_key,
            input.decision,
            input.reason,
            staffId,
            row.author_id,
            row.title,
            row.body,
            (reports.rows[0] as { n: number }).n,
          ],
        );
        // A removal keeps the author, so the author reads the decision. It clears the text.
        await client.query(
          input.decision === 'restore'
            ? `UPDATE ${table} SET review_state = 'restored', review_reason = $2 WHERE id = $1`
            : kind === 'post'
              ? `UPDATE ${table} SET review_state = 'removed', review_reason = $2, deleted_at = now(),
                        title = NULL, body = NULL WHERE id = $1`
              : `UPDATE ${table} SET review_state = 'removed', review_reason = $2, deleted_at = now(),
                        body = NULL WHERE id = $1`,
          [contentId, input.reason],
        );
        return {
          kind: 'decided',
          decision: {
            decision: input.decision,
            reason: input.reason,
            decidedAt: (inserted.rows[0] as { decided_at: string }).decided_at,
            alreadyDecided: false,
          },
        };
      });
    },
  };
}
