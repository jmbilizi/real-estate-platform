import type { Response } from 'express';
import {
  approveBodySchema,
  decisionReasonSchema,
  errorBody,
  type StaffDecision,
} from '@services/contracts';
import type { Queryable } from '../shared/db';
import { NEXT_UPDATED_AT } from './repository';

/**
 * The code that a staff decision on a provider and on a service shares. A decision needs a role,
 * the version that staff read, an owner other than the staff member, and a status that allows it.
 */

/** A licence that staff checked as valid and that did not expire. `cr` is the credential row. */
export const VALID_LICENCE = `cr.kind = 'licence' AND cr.check_result = 'valid'
  AND (cr.expires_on IS NULL OR cr.expires_on >= current_date)`;

export type DecisionProblem = 'not_found' | 'own_provider' | 'stale' | 'wrong_status';

export interface Decidable {
  /** The account that owns the content. */
  ownerAccountId: string;
  updatedAt: Date;
  /** The status allows this action. */
  allowed: boolean;
}

/** The first rule that a decision breaks, or null. */
export function breaks(
  row: Decidable,
  staffAccountId: string,
  version: string,
): DecisionProblem | null {
  if (row.ownerAccountId === staffAccountId) return 'own_provider';
  if (row.updatedAt.toISOString() !== version) return 'stale';
  return row.allowed ? null : 'wrong_status';
}

/** Reject or unpublish. The new `updated_at` is later than the old one, in milliseconds. */
export function applyNegative(
  tx: Queryable,
  table: 'service_providers' | 'service_listings',
  id: string,
  action: 'reject' | 'unpublish',
  reason: string,
): Promise<unknown> {
  const unpublish = action === 'unpublish';
  return tx.query(
    `UPDATE services.${table}
        SET status = $2, staff_reason = $3, is_public = is_public AND NOT $4,
            updated_at = ${NEXT_UPDATED_AT}
      WHERE id = $1`,
    [id, unpublish ? 'unpublished' : 'rejected', reason, unpublish],
  );
}

/** One append-only row for each decision and each check. */
export function audit(
  tx: Queryable,
  entry: {
    providerId: string;
    listingId?: string;
    actor: string;
    action: StaffDecision | 'check_credential';
    credentialId?: string;
    detail?: object;
  },
): Promise<unknown> {
  return tx.query(
    `INSERT INTO services.service_provider_audit
       (provider_id, listing_id, actor_account_id, action, credential_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      entry.providerId,
      entry.listingId ?? null,
      entry.actor,
      entry.action,
      entry.credentialId ?? null,
      JSON.stringify(entry.detail ?? {}),
    ],
  );
}

export const NOT_FOUND = errorBody('not_found', 'The item does not exist.');
export const INVALID = errorBody('invalid_request', 'The request is not valid.');
const OWN = errorBody('forbidden', 'Staff cannot decide on their own content.');
const STALE = errorBody('conflict', 'Another change came first. Read the item again.');
const WRONG_STATUS = errorBody('conflict', 'The item is not in a status for this decision.');

/** The body of a decision: `updatedAt`, and a reason for reject and unpublish. */
export function readDecision(
  action: StaffDecision,
  body: unknown,
): { updatedAt: string; reason?: string } | null {
  const parsed =
    action === 'approve' ? approveBodySchema.safeParse(body) : decisionReasonSchema.safeParse(body);
  return parsed.success ? (parsed.data as { updatedAt: string; reason?: string }) : null;
}

/** The answer for a decision that did not finish. */
export function sendProblem(res: Response, kind: DecisionProblem): Response {
  switch (kind) {
    case 'not_found':
      return res.status(404).json(NOT_FOUND);
    case 'own_provider':
      return res.status(403).json(OWN);
    case 'stale':
      return res.status(409).json(STALE);
    case 'wrong_status':
      return res.status(409).json(WRONG_STATUS);
  }
}
