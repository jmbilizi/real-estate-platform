import {
  CONSENT_VERSION,
  type PublicProfile,
  publicProfileSchema,
  type RequestInput,
} from '@services/contracts';
import { idSchema } from '@cribstop/property-contracts';
import { AuthError } from '@/lib/api/account';
import type { BriefDraft } from './brief';
import { NO_HOME } from './brief';
import type { ServiceCategory } from './categories';

const VALUE_MAX = 300;
const cut = (text: string): string => text.trim().slice(0, VALUE_MAX);

/**
 * What goes to the professional, built from the draft. The page shows this object before the send,
 * so the preview and the send cannot differ. Price, photos, remarks and agent are not in a draft.
 */
export function buildRequestInput(args: {
  category: ServiceCategory;
  draft: BriefDraft;
  proId: string;
  contactName: string;
}): RequestInput {
  const { category, draft, proId, contactName } = args;
  const facts = (draft.facts ?? [])
    .filter((f) => f.value.trim())
    .map((f) => ({ label: f.label, value: cut(f.value) }));
  const answers = category.questions.flatMap((q) => {
    const value = draft.answers[q.id]?.trim();
    return value ? [{ label: q.label, value: cut(value) }] : [];
  });
  const homeOk =
    draft.homeId !== null && draft.homeId !== NO_HOME && idSchema.safeParse(draft.homeId).success;
  return {
    professionalId: proId,
    category: category.id as RequestInput['category'],
    ...(homeOk ? { homeId: draft.homeId as string } : {}),
    contactName: contactName.trim(),
    ...(draft.address.trim() ? { address: draft.address.trim().slice(0, 200) } : {}),
    facts,
    answers,
    ...(draft.notes.trim() ? { notes: draft.notes.trim() } : {}),
    consentVersion: CONSENT_VERSION,
  };
}

export type SendOutcome = { kind: 'sent' } | { kind: 'refused'; message: string };

const REFUSED: Record<number, string> = {
  400: 'The brief was not accepted. Check your name and the text, then try again.',
  403: 'This account cannot send this brief. Confirm your email address, or choose another professional.',
  404: 'This professional is not listed now. You can still copy or print the brief.',
  409: 'You already have an open request to this professional for this job and home.',
  429: 'You sent many requests today, or this professional has many. Try again later.',
};

export async function sendRequest(input: RequestInput): Promise<SendOutcome> {
  const res = await fetch('/api/services/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (res.status === 401) throw new AuthError(401);
  if (res.status === 201) return { kind: 'sent' };
  return {
    kind: 'refused',
    message: REFUSED[res.status] ?? 'We could not send the brief just now. Try again.',
  };
}

/** The public profile of the chosen professional, or null when it is not listed. */
export async function fetchProfessional(
  id: string,
  signal?: AbortSignal,
): Promise<PublicProfile | null> {
  const res = await fetch(`/api/services/professionals/${encodeURIComponent(id)}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Professional answered ${res.status}`);
  return publicProfileSchema.parse(await res.json());
}
