import { NextRequest, NextResponse } from 'next/server';
import { idSchema } from '@cribstop/property-contracts';
import { fetchGatewayAsUser } from './authed-gateway';

/** The part of a contract schema this relay uses. The web app does not depend on zod. */
interface BodySchema {
  safeParse(value: unknown): { success: boolean; data?: unknown };
}

const NO_STORE = { 'Cache-Control': 'private, no-store' };

const CODES: Record<number, string> = {
  400: 'invalid_request',
  401: 'unauthenticated',
  404: 'not_found',
  409: 'conflict',
  429: 'rate_limited',
  502: 'unavailable',
  503: 'unavailable',
};

/**
 * Relays one move plan call (#1167) as the signed-in user. A body must pass the contract schema
 * first. An error body is rebuilt in the contract shape, so no upstream detail reaches the browser.
 */
export async function relayPlans(
  req: NextRequest,
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  bodySchema?: BodySchema,
): Promise<NextResponse> {
  let body: unknown;
  if (bodySchema) {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: 'invalid_request', message: 'The plan request is not valid.' } },
        { status: 400, headers: NO_STORE },
      );
    }
    body = parsed.data;
  }
  const upstream = await fetchGatewayAsUser(req, path, { method, body });
  const data = await upstream.json().catch(() => null);
  if (!upstream.ok) {
    const upstreamCode = data?.error?.code;
    const code =
      typeof upstreamCode === 'string'
        ? upstreamCode
        : (CODES[upstream.status] ?? 'internal_error');
    return NextResponse.json(
      { error: { code, message: 'The plan request failed.' } },
      { status: upstream.status, headers: NO_STORE },
    );
  }
  return NextResponse.json(data ?? {}, { status: upstream.status, headers: NO_STORE });
}

const NOT_FOUND = { error: { code: 'not_found', message: 'Plan not found.' } };

export const planNotFound = () => NextResponse.json(NOT_FOUND, { status: 404, headers: NO_STORE });

/** A malformed id answers 404, so no odd path reaches the gateway. A task id is a slug or a UUID. */
export function badPlanId(planId: string, taskId?: string): NextResponse | null {
  const ok =
    idSchema.safeParse(planId).success &&
    (taskId === undefined || /^[A-Za-z0-9_-]{1,64}$/.test(taskId));
  return ok ? null : planNotFound();
}
