import type { BuyerRequestsEnvelope } from '@cribstop/property-contracts';
import { AuthError } from '@/lib/api/account';

/** One page of the signed-in account's requests (#1077), newest first. */
export async function getMyRequests(
  page: number,
  signal?: AbortSignal,
): Promise<BuyerRequestsEnvelope> {
  const res = await fetch(`/api/requests?page=${page}`, { signal, cache: 'no-store' });
  if (res.status === 401) throw new AuthError(401);
  if (!res.ok) throw new Error(`Requests answered ${res.status}`);
  return res.json();
}
