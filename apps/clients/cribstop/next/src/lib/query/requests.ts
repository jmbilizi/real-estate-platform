import { queryOptions } from '@tanstack/react-query';
import { getMyRequests } from '@/lib/api/requests';
import { accountKeys } from '@/lib/query/account';

/**
 * Under the account key, so no page shows the requests of another account, and a 401 signs the
 * user out through `AccountQuerySync`.
 */
export const requestKeys = {
  page: (account: string, page: number) =>
    [...accountKeys.user(account), 'requests', page] as const,
};

/** Staff and agents change the status, so each visit reads the page again. */
export function myRequestsOptions(account: string, page: number) {
  return queryOptions({
    queryKey: requestKeys.page(account, page),
    queryFn: ({ signal }) => getMyRequests(page, signal),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}
