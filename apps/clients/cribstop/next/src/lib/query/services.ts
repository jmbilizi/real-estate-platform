import { queryOptions } from '@tanstack/react-query';
import { getServiceCategories } from '@/lib/api/services-catalog';

export const serviceKeys = {
  categories: () => ['services', 'categories'] as const,
};

/** Staff add a category with no release, so a read older than a minute is read again. */
export function serviceCategoriesOptions() {
  return queryOptions({
    queryKey: serviceKeys.categories(),
    queryFn: ({ signal }) => getServiceCategories(signal),
    staleTime: 60_000,
  });
}
