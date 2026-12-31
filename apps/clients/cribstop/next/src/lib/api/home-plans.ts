import type {
  HomePlan,
  HomePlanCreateRequest,
  HomePlanList,
  HomePlanPatchRequest,
} from '@cribstop/property-contracts';
import { AuthError } from '@/lib/api/account';

/** Client of the move plan routes (#1167). The browser calls this app's route handlers. */
async function call<T>(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  const res = await fetch(path, {
    method,
    signal,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new AuthError(401);
  if (!res.ok) throw new Error(`Plans answered ${res.status}`);
  return (await res.json()) as T;
}

export const listHomePlans = (signal?: AbortSignal) =>
  call<HomePlanList>('/api/home-plans', 'GET', undefined, signal);

export const createHomePlan = (request: HomePlanCreateRequest) =>
  call<HomePlan>('/api/home-plans', 'POST', request);

export const patchHomePlan = (id: string, patch: HomePlanPatchRequest) =>
  call<HomePlan>(`/api/home-plans/${encodeURIComponent(id)}`, 'PATCH', patch);
