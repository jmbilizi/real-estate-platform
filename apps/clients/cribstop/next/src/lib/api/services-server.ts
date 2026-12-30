import { cache } from 'react';
import { publicProfileSchema } from '@services/contracts';
import type { PublicProfile } from '@services/contracts';
import { fetchGateway } from '@/app/api/_lib/gateway';

/**
 * Server-side read of one public professional (#1125). Every outcome is a state the page renders,
 * so a failed read never takes out the route. Server modules only.
 */
/** An unpublished profile can stay visible for this long. */
export const PROFESSIONAL_REVALIDATE_SECONDS = 60;

export type ProfessionalState =
  | { status: 'ready'; profile: PublicProfile }
  | { status: 'not-found' }
  | { status: 'error' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `cache` joins `generateMetadata` and the page into one gateway call. */
export const loadProfessional = cache(async function loadProfessional(
  id: string,
): Promise<ProfessionalState> {
  if (!UUID.test(id)) return { status: 'not-found' };
  const upstream = await fetchGateway(`/services/public/professionals/${id}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    next: { revalidate: PROFESSIONAL_REVALIDATE_SECONDS },
  }).catch(() => null);
  if (!upstream) return { status: 'error' };
  if (upstream.status === 404) return { status: 'not-found' };
  if (!upstream.ok) return { status: 'error' };
  const parsed = publicProfileSchema.safeParse(await upstream.json().catch(() => null));
  return parsed.success ? { status: 'ready', profile: parsed.data } : { status: 'error' };
});
