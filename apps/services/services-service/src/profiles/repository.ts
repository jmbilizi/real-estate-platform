import {
  normalizeProfile,
  type OwnerProfile,
  type ProfileInput,
  type ProfileState,
} from '@services/contracts';
import { type Database, inTransaction, type Queryable } from '../shared/db';

export interface ProfileRow {
  id: string;
  state: ProfileState;
  draft: ProfileInput;
  published: ProfileInput | null;
  is_public: boolean;
  staff_reason: string | null;
  submitted_at: Date | null;
  updated_at: Date;
  license_checked_on: string | null;
  license_register: string | null;
  license_checked_for: string | null;
}

export const COLUMNS = `id, state, draft, published, is_public, staff_reason, submitted_at, updated_at,
  to_char(license_checked_on, 'YYYY-MM-DD') AS license_checked_on, license_register,
  license_checked_for`;

/** The license as one string. A recorded check covers exactly this license. */
export const licenseKeyOf = (p: ProfileInput): string =>
  JSON.stringify([p.license?.type ?? null, p.license?.number ?? null, p.license?.state ?? null]);

/** Staff recorded a check of the license that the profile holds now, or null. */
export function licenseCheckedOf(
  row: ProfileRow,
  profile: ProfileInput,
): OwnerProfile['licenseChecked'] {
  if (!row.license_checked_on || !row.license_register) return null;
  if (row.license_checked_for !== licenseKeyOf(profile)) return null;
  return { checkedOn: row.license_checked_on, register: row.license_register };
}

export function toOwnerProfile(row: ProfileRow): OwnerProfile {
  return {
    id: row.id,
    state: row.state,
    profile: row.draft,
    staffReason: row.staff_reason,
    licenseChecked: licenseCheckedOf(row, row.draft),
    isPublic: row.is_public,
    submittedAt: row.submitted_at ? row.submitted_at.toISOString() : null,
    updatedAt: row.updated_at.toISOString(),
  };
}

/**
 * The fields a change to which sends a published profile back to staff. Fixed order: jsonb stores
 * object keys in its own order, so a serialised object would differ after a read.
 */
const reviewedPart = (p: ProfileInput): string =>
  JSON.stringify([
    p.businessName,
    p.about,
    p.license?.type ?? null,
    p.license?.number ?? null,
    p.license?.state ?? null,
    p.website ?? null,
  ]);

export type SaveResult =
  | { kind: 'saved'; created: boolean; profile: OwnerProfile }
  | { kind: 'locked' };

/** Creates or edits the profile of one account. A submitted profile is locked (409). */
export function saveProfile(
  db: Database,
  accountId: string,
  input: ProfileInput,
): Promise<SaveResult> {
  const content = normalizeProfile(input);
  return inTransaction(db, async (tx) => {
    const found = (
      await tx.query(`SELECT ${COLUMNS} FROM services.profiles WHERE account_id = $1 FOR UPDATE`, [
        accountId,
      ])
    ).rows as ProfileRow[];
    const row = found[0];
    if (row === undefined) {
      const inserted = (
        await tx.query(
          `INSERT INTO services.profiles (account_id, draft) VALUES ($1, $2) RETURNING ${COLUMNS}`,
          [accountId, JSON.stringify(content)],
        )
      ).rows as ProfileRow[];
      return { kind: 'saved', created: true, profile: toOwnerProfile(inserted[0] as ProfileRow) };
    }
    if (row.state === 'submitted') return { kind: 'locked' };

    const pending =
      row.state === 'published' &&
      row.published !== null &&
      reviewedPart(row.published) !== reviewedPart(content);
    // A published profile keeps its public copy. Only categories and places go live at once.
    const published =
      row.state === 'published' && !pending
        ? JSON.stringify(content)
        : row.published && JSON.stringify(row.published);
    const updated = (
      await tx.query(
        `UPDATE services.profiles
            SET draft = $2, published = $3, state = $4,
                submitted_at = CASE WHEN $5 THEN now() ELSE submitted_at END, updated_at = now()
          WHERE id = $1 RETURNING ${COLUMNS}`,
        [row.id, JSON.stringify(content), published, pending ? 'submitted' : row.state, pending],
      )
    ).rows as ProfileRow[];
    if (pending) await snapshot(tx, row.id, content);
    return { kind: 'saved', created: false, profile: toOwnerProfile(updated[0] as ProfileRow) };
  });
}

async function snapshot(tx: Queryable, profileId: string, content: ProfileInput): Promise<void> {
  await tx.query(
    `INSERT INTO services.profile_versions (profile_id, version, content)
     SELECT $1, COALESCE(MAX(version), 0) + 1, $2 FROM services.profile_versions
      WHERE profile_id = $1`,
    [profileId, JSON.stringify(content)],
  );
}

export async function findProfile(db: Queryable, accountId: string): Promise<OwnerProfile | null> {
  const rows = (
    await db.query(`SELECT ${COLUMNS} FROM services.profiles WHERE account_id = $1`, [accountId])
  ).rows as ProfileRow[];
  return rows[0] ? toOwnerProfile(rows[0]) : null;
}

export type SubmitResult =
  | { kind: 'submitted'; profile: OwnerProfile }
  | { kind: 'not_found' }
  | { kind: 'wrong_state' };

/** Sends a draft, changes_requested or unpublished profile to staff. */
export function submitProfile(db: Database, accountId: string): Promise<SubmitResult> {
  return inTransaction(db, async (tx) => {
    const found = (
      await tx.query(`SELECT ${COLUMNS} FROM services.profiles WHERE account_id = $1 FOR UPDATE`, [
        accountId,
      ])
    ).rows as ProfileRow[];
    const row = found[0];
    if (row === undefined) return { kind: 'not_found' };
    if (!['draft', 'changes_requested', 'unpublished'].includes(row.state)) {
      return { kind: 'wrong_state' };
    }
    const updated = (
      await tx.query(
        `UPDATE services.profiles SET state = 'submitted', submitted_at = now(), updated_at = now()
          WHERE id = $1 RETURNING ${COLUMNS}`,
        [row.id],
      )
    ).rows as ProfileRow[];
    await snapshot(tx, row.id, row.draft);
    return { kind: 'submitted', profile: toOwnerProfile(updated[0] as ProfileRow) };
  });
}
