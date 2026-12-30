import type {
  DecisionInput,
  LicenseCheckInput,
  ProfileState,
  StaffProfile,
  StaffQueueItem,
} from '@services/contracts';
import { COLUMNS, licenseCheckedOf, licenseKeyOf, type ProfileRow } from '../profiles/repository';
import { type Database, inTransaction, type Queryable } from '../shared/db';

type AuditAction = 'published' | 'changes_requested' | 'unpublished' | 'license_checked';

interface QueueRow {
  id: string;
  draft: {
    businessName: string;
    categories: StaffQueueItem['categories'];
    servicePlaces: string[];
  };
  submitted_at: Date;
  waiting_seconds: number;
}

/** Submitted profiles, oldest first. No account id leaves this query. */
export async function listSubmitted(db: Queryable, limit: number): Promise<StaffQueueItem[]> {
  const rows = (
    await db.query(
      `SELECT id, draft, submitted_at,
              GREATEST(0, EXTRACT(EPOCH FROM now() - submitted_at))::int AS waiting_seconds
         FROM services.profiles WHERE state = 'submitted'
        ORDER BY submitted_at, id LIMIT $1`,
      [limit],
    )
  ).rows as QueueRow[];
  return rows.map((row) => ({
    id: row.id,
    businessName: row.draft.businessName,
    categories: row.draft.categories,
    servicePlaces: row.draft.servicePlaces,
    submittedAt: row.submitted_at.toISOString(),
    waitingSeconds: row.waiting_seconds,
  }));
}

export async function findForStaff(db: Queryable, id: string): Promise<StaffProfile | null> {
  const rows = (await db.query(`SELECT ${COLUMNS} FROM services.profiles WHERE id = $1`, [id]))
    .rows as ProfileRow[];
  const row = rows[0];
  if (row === undefined) return null;
  const decisions = (
    await db.query(
      `SELECT action, reason, from_state, to_state, created_at
         FROM services.profile_decisions WHERE profile_id = $1 ORDER BY created_at, id`,
      [id],
    )
  ).rows as {
    action: AuditAction;
    reason: string;
    from_state: ProfileState;
    to_state: ProfileState;
    created_at: Date;
  }[];
  return {
    id: row.id,
    state: row.state,
    isPublic: row.is_public,
    profile: row.draft,
    published: row.published,
    submittedAt: row.submitted_at ? row.submitted_at.toISOString() : null,
    staffReason: row.staff_reason,
    licenseChecked: licenseCheckedOf(row, row.draft),
    decisions: decisions.map((d) => ({
      action: d.action,
      reason: d.reason,
      fromState: d.from_state,
      toState: d.to_state,
      createdAt: d.created_at.toISOString(),
    })),
  };
}

export type DecideResult =
  | { kind: 'done' }
  | { kind: 'not_found' }
  | { kind: 'own_profile' }
  | { kind: 'wrong_state' };

/** Locks the row, refuses the staff member's own profile, then runs `change` and the audit insert. */
async function withLockedProfile(
  db: Database,
  profileId: string,
  staffAccountId: string,
  change: (
    tx: Queryable,
    row: ProfileRow,
  ) => Promise<{ action: AuditAction; reason: string; to: ProfileState } | null>,
): Promise<DecideResult> {
  return inTransaction(db, async (tx) => {
    const found = (
      await tx.query(
        `SELECT ${COLUMNS}, account_id FROM services.profiles WHERE id = $1 FOR UPDATE`,
        [profileId],
      )
    ).rows as (ProfileRow & { account_id: string })[];
    const row = found[0];
    if (row === undefined) return { kind: 'not_found' };
    if (row.account_id === staffAccountId) return { kind: 'own_profile' };
    const audit = await change(tx, row);
    if (audit === null) return { kind: 'wrong_state' };
    await tx.query(
      `INSERT INTO services.profile_decisions
         (profile_id, actor_account_id, action, reason, from_state, to_state)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [profileId, staffAccountId, audit.action, audit.reason, row.state, audit.to],
    );
    return { kind: 'done' };
  });
}

/**
 * publish and request_changes need `submitted`. unpublish needs a public profile. It also ends a
 * pending submission: the owner edits and submits again. A change that
 * waits keeps the last approved copy public until `publish` or `unpublish`.
 */
export function decide(
  db: Database,
  profileId: string,
  staffAccountId: string,
  input: DecisionInput,
): Promise<DecideResult> {
  return withLockedProfile(db, profileId, staffAccountId, async (tx, row) => {
    const update = (state: ProfileState, sql: string): Promise<unknown> =>
      tx.query(
        `UPDATE services.profiles SET state = $2, staff_reason = $3, updated_at = now()${sql}
          WHERE id = $1`,
        [row.id, state, input.reason],
      );
    if (input.decision === 'publish' && row.state === 'submitted') {
      await update('published', ', published = draft, is_public = true');
      return { action: 'published', reason: input.reason, to: 'published' };
    }
    if (input.decision === 'request_changes' && row.state === 'submitted') {
      await update('changes_requested', '');
      return { action: 'changes_requested', reason: input.reason, to: 'changes_requested' };
    }
    if (input.decision === 'unpublish' && row.is_public) {
      await update('unpublished', ', is_public = false');
      return { action: 'unpublished', reason: input.reason, to: 'unpublished' };
    }
    return null;
  });
}

/** Records that staff checked the license now in the profile. It does not change the state. */
export function recordLicenseCheck(
  db: Database,
  profileId: string,
  staffAccountId: string,
  input: LicenseCheckInput,
): Promise<DecideResult> {
  return withLockedProfile(db, profileId, staffAccountId, async (tx, row) => {
    if (row.draft.license === undefined) return null;
    await tx.query(
      `UPDATE services.profiles
          SET license_checked_on = $2, license_register = $3, license_checked_for = $4
        WHERE id = $1`,
      [row.id, input.checkedOn, input.register, licenseKeyOf(row.draft)],
    );
    return { action: 'license_checked', reason: input.register, to: row.state };
  });
}
