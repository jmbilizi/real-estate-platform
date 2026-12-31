import { queryOptions } from '@tanstack/react-query';
import { listHomePlans } from '@/lib/api/home-plans';
import { listAllSavedHomes } from '@/lib/api/saved-homes';
import { accountKeys } from '@/lib/query/account';

/** Under the account key, so no page shows the plans of another account. */
export const planKeys = {
  list: (account: string) => [...accountKeys.user(account), 'home-plans'] as const,
};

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
