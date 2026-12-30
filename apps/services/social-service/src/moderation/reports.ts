import { type ReportReason, REPORTS_TO_HIDE } from '@social/contracts';
import { type Queryable, transaction } from '../shared/db';

export type ContentKind = 'post' | 'reply';
export type ReportResult =
  | { kind: 'reported' }
  | { kind: 'already' }
  | { kind: 'own' }
  | { kind: 'not-found' };

/** One housing discrimination report hides. Otherwise it takes reports of three accounts. */
export function shouldHide(reason: ReportReason, reportCount: number): boolean {
  return reason === 'housing_discrimination' || reportCount >= REPORTS_TO_HIDE;
}

const TABLE: Record<ContentKind, string> = { post: 'connect.posts', reply: 'connect.replies' };

export interface ReportsStore {
  report(
    accountId: string,
    kind: ContentKind,
    contentId: string,
    reason: ReportReason,
  ): Promise<ReportResult>;
}

export function createReportsStore(pool: Queryable): ReportsStore {
  return {
    report(accountId, kind, contentId, reason) {
      return transaction(pool, async (client): Promise<ReportResult> => {
        // The row lock makes reporters of one content take turns, so the count is exact.
        const found = await client.query(
          kind === 'post'
            ? `SELECT c.author_id, c.review_state FROM connect.posts c
                WHERE c.id = $1 AND c.deleted_at IS NULL FOR UPDATE`
            : `SELECT c.author_id, c.review_state FROM connect.replies c
                JOIN connect.posts p ON p.id = c.post_id
                WHERE c.id = $1 AND c.deleted_at IS NULL
                  AND (p.review_state IS DISTINCT FROM 'under_review' OR p.author_id = $2)
                  FOR UPDATE OF c`,
          kind === 'post' ? [contentId] : [contentId, accountId],
        );
        const row = found.rows[0] as
          | { author_id: string | null; review_state: string | null }
          | undefined;
        // Content under review is hidden from everyone but its author, so it is not found.
        if (row === undefined) return { kind: 'not-found' };
        if (row.author_id === accountId) return { kind: 'own' };
        if (row.review_state === 'under_review') return { kind: 'not-found' };

        const inserted = await client.query(
          `INSERT INTO connect.reports (content_kind, content_id, reporter_id, reason)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
          [kind, contentId, accountId, reason],
        );
        if (inserted.rows.length === 0) return { kind: 'already' };

        // A staff decision (`restored` or `removed`) closes the item. More reports do not reopen it.
        if (row.review_state === null) {
          const count = await client.query(
            'SELECT count(*)::int AS n FROM connect.reports WHERE content_kind = $1 AND content_id = $2',
            [kind, contentId],
          );
          if (shouldHide(reason, (count.rows[0] as { n: number }).n)) {
            await client.query(
              `UPDATE ${TABLE[kind]} SET review_state = 'under_review', review_at = now() WHERE id = $1`,
              [contentId],
            );
          }
        }
        return { kind: 'reported' };
      });
    },
  };
}
