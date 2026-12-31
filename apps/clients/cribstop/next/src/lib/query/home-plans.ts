import { type QueryClient, queryOptions } from '@tanstack/react-query';
import type { HomePlan, HomePlanList } from '@cribstop/property-contracts';
import { getHomeLine } from '@/lib/api/home-line';
import { listHomePlans } from '@/lib/api/home-plans';
import { getMyRequests } from '@/lib/api/requests';
import { listAllSavedHomes } from '@/lib/api/saved-homes';
import { accountKeys } from '@/lib/query/account';

/** Under the account key, so no page shows the plans of another account. */
export const planKeys = {
  list: (account: string) => [...accountKeys.user(account), 'home-plans'] as const,
};

/** One queue for all changes of plans: each runs after the one before it, so none is lost. */
export const planChange = { mutationKey: ['home-plan-change'], scope: { id: 'home-plan-change' } };

/** Shows a change before the service answers. `settlePlans` brings the stored state back. */
export async function showPlanChange(
  client: QueryClient,
  account: string,
  id: string,
  change: (plan: HomePlan) => HomePlan,
) {
  const queryKey = planKeys.list(account);
  client.setQueryData<HomePlanList>(
    queryKey,
    (list) => list && { ...list, items: list.items.map((p) => (p.id === id ? change(p) : p)) },
  );
  await client.cancelQueries({ queryKey, exact: true });
}

/** Reads the plans again after the last change of the queue. An earlier read would undo the rest. */
export function settlePlans(client: QueryClient, account: string) {
  if (client.isMutating({ mutationKey: planChange.mutationKey }) > 1) return;
  return client.invalidateQueries({ queryKey: planKeys.list(account) });
}

export function homePlansOptions(account: string) {
  return queryOptions({
    queryKey: planKeys.list(account),
    queryFn: ({ signal }) => listHomePlans(signal),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/** The saved homes. They name the homes of the plans, and they are the homes a plan can start from. */
export function planHomesOptions(account: string) {
  return queryOptions({
    queryKey: [...planKeys.list(account), 'homes'] as const,
    queryFn: ({ signal }) => listAllSavedHomes(signal),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/** Public data keyed on the home. The cache clears when the account changes. */
export function homeLineOptions(homeId: string) {
  return queryOptions({
    queryKey: ['home-line', homeId] as const,
    queryFn: ({ signal }) => getHomeLine(homeId, signal),
    staleTime: 60_000,
  });
}

/** The first page of the account's requests (20). A request names a home a plan can start from. */
export function planRequestsOptions(account: string) {
  return queryOptions({
    queryKey: [...planKeys.list(account), 'requests'] as const,
    queryFn: ({ signal }) => getMyRequests(1, signal),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}
