import { queryOptions } from '@tanstack/react-query';
import { accountKeys } from '@/lib/query/account';
import { getMyProfile } from '@/lib/services/profile';

/** Under the account key, so no page shows the profile of another account. */
export const serviceKeys = {
  myProfile: (account: string) => [...accountKeys.user(account), 'service-profile'] as const,
};

/** Staff decide in between, so each visit reads the profile again. */
export function myProfileOptions(account: string) {
  return queryOptions({
    queryKey: serviceKeys.myProfile(account),
    queryFn: ({ signal }) => getMyProfile(signal),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}
