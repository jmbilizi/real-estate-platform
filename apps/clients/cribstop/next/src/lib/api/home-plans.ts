import type {
  HomePlan,
  HomePlanCreateRequest,
  HomePlanList,
  HomePlanPatchRequest,
  HomePlanTaskCreateRequest,
  HomePlanTaskPatchRequest,
} from '@cribstop/property-contracts';
import { AuthError } from '@/lib/api/account';

/** `status` 409 means the plan holds the most added tasks. */
export class PlanApiError extends Error {
  constructor(readonly status: number) {
    super(`Plans answered ${status}`);
  }
}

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
  if (!res.ok) throw new PlanApiError(res.status);
  return (await res.json()) as T;
}

export const listHomePlans = (signal?: AbortSignal) =>
  call<HomePlanList>('/api/home-plans', 'GET', undefined, signal);

export const patchHomePlan = (id: string, patch: HomePlanPatchRequest) =>
  call<HomePlan>(`/api/home-plans/${encodeURIComponent(id)}`, 'PATCH', patch);

export const createHomePlan = (request: HomePlanCreateRequest) =>
  call<HomePlan>('/api/home-plans', 'POST', request);

export const addHomePlanTask = (id: string, task: HomePlanTaskCreateRequest) =>
  call<HomePlan>(`/api/home-plans/${encodeURIComponent(id)}/tasks`, 'POST', task);

export const patchHomePlanTask = (id: string, taskId: string, patch: HomePlanTaskPatchRequest) =>
  call<HomePlan>(
    `/api/home-plans/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`,
    'PATCH',
    patch,
  );

export const deleteHomePlanTask = (id: string, taskId: string) =>
  call<HomePlan>(
    `/api/home-plans/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`,
    'DELETE',
  );
