import type { OwnerProfile, ProfileInput, ProfileState } from '@services/contracts';
import { AuthError } from '@/lib/api/account';

/** The profile of the signed-in account (#1079), or `null` when it has none. */
export async function getMyProfile(signal?: AbortSignal): Promise<OwnerProfile | null> {
  const res = await fetch('/api/services/profile', { signal, cache: 'no-store' });
  if (res.status === 401) throw new AuthError(401);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Profile answered ${res.status}`);
  return res.json();
}

export type SaveOutcome = { kind: 'saved'; profile: OwnerProfile } | { kind: 'locked' };

export async function saveMyProfile(input: ProfileInput): Promise<SaveOutcome> {
  const res = await fetch('/api/services/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (res.status === 401) throw new AuthError(401);
  if (res.status === 409) return { kind: 'locked' };
  if (!res.ok) throw new Error(`Save answered ${res.status}`);
  return { kind: 'saved', profile: await res.json() };
}

export async function submitMyProfile(): Promise<OwnerProfile> {
  const res = await fetch('/api/services/profile/submit', { method: 'POST' });
  if (res.status === 401) throw new AuthError(401);
  if (!res.ok) throw new Error(`Submit answered ${res.status}`);
  return res.json();
}

export interface StateCopy {
  title: string;
  body: string;
  /** What the owner does next. */
  next: string;
}

/**
 * The state of a profile in plain words, with the next step. A profile that waits for staff but has
 * an approved version still reads as public, because that version is what the list shows.
 */
export function stateCopy(state: ProfileState, isPublic: boolean): StateCopy {
  switch (state) {
    case 'draft':
      return {
        title: 'Draft',
        body: 'Only you can see this profile. It is not in the list.',
        next: 'Save your changes, then send the profile to staff.',
      };
    case 'submitted':
      return {
        title: isPublic ? 'A change waits for staff' : 'Waiting for staff',
        body: isPublic
          ? 'The last approved version stays public until staff decide. You cannot edit the profile now.'
          : 'Staff review each profile before it goes public. You cannot edit the profile now.',
        next: 'Wait for the decision. It shows here.',
      };
    case 'changes_requested':
      return {
        title: 'Staff asked for changes',
        body: isPublic
          ? 'The last approved version stays public. Read the reason below.'
          : 'Your profile is not public yet. Read the reason below.',
        next: 'Edit the profile, save it and send it to staff again.',
      };
    case 'published':
      return {
        title: 'Public',
        body: 'Your profile is in the list. A change to the business name, about text, license or website goes to staff first. The last approved version stays public.',
        next: 'Edit the profile when your details change.',
      };
    case 'unpublished':
      return {
        title: 'Not public',
        body: 'Staff took the profile out of the list. Read the reason below.',
        next: 'Edit the profile, save it and send it to staff again.',
      };
  }
}

/** The owner edits in every state except `submitted`. */
export const isEditable = (state: ProfileState): boolean => state !== 'submitted';

/** The owner sends a profile to staff from these states. */
export const canSubmit = (state: ProfileState): boolean =>
  state === 'draft' || state === 'changes_requested' || state === 'unpublished';
