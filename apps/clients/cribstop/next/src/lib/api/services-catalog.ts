import type { PublicCategory } from '@services/contracts';

/** The call failed. `status` is the status of this app's own route. */
export class ServicesCatalogError extends Error {
  constructor(readonly status: number) {
    super(`Service categories answered ${status}`);
  }
}

/** The public category list of services-service. The service owns the rows. */
export async function getServiceCategories(signal?: AbortSignal): Promise<PublicCategory[]> {
  const res = await fetch('/api/services/categories', { signal });
  if (!res.ok) throw new ServicesCatalogError(res.status);
  const body = (await res.json()) as { categories: PublicCategory[] };
  return body.categories;
}
