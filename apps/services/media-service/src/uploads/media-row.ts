import type { MediaFile } from '@media/contracts';

/** A `media.media_files` row as `pg` returns it. The storage key never leaves the service. */
export interface MediaRow {
  id: string;
  owner_account_id: string;
  purpose: string;
  state: string;
  content_type: string;
  size_bytes: string | number;
  width: number | null;
  height: number | null;
  storage_key: string;
  rejection_reason: string | null;
  created_at: Date;
  checked_at: Date | null;
}

export const MEDIA_COLUMNS =
  'id, owner_account_id, purpose, state, content_type, size_bytes, width, height, storage_key, ' +
  'rejection_reason, created_at, checked_at';

export function toMediaFile(row: MediaRow): MediaFile {
  return {
    id: row.id,
    ownerAccountId: row.owner_account_id,
    purpose: row.purpose,
    state: row.state as MediaFile['state'],
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    width: row.width,
    height: row.height,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at.toISOString(),
    checkedAt: row.checked_at?.toISOString() ?? null,
  };
}
