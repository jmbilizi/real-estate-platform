import { NextRequest, NextResponse } from 'next/server';
import { publicCategoryListSchema } from '@services/contracts';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { clientIpOf } from '@/app/api/_lib/listings-gateway';

const READ_TIMEOUT_MS = 8_000;

function failure(status: number, message: string) {
  return NextResponse.json({ error: { code: 'unavailable', message } }, { status });
}

/**
 * The public category list of services-service, through the gateway (#1213). The service runs in
 * dev only. Where it is off, the gateway answers 502 and this route answers 503, so the page
 * shows its retry state and never a built-in list.
 */
export async function GET(req: NextRequest) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const ip = clientIpOf(req.headers);
  if (ip) headers['X-Forwarded-For'] = ip;

  const upstream = await fetchGateway(
    '/services/categories',
    { method: 'GET', headers },
    READ_TIMEOUT_MS,
  ).catch(() => null);
  if (!upstream) return failure(503, 'Service categories are not available now. Try again.');
  if (upstream.status === 429)
    return failure(429, 'Too many requests. Wait a moment and try again.');
  if (!upstream.ok) return failure(503, 'Service categories are not available now. Try again.');

  const parsed = publicCategoryListSchema.safeParse(await upstream.json().catch(() => null));
  if (!parsed.success) return failure(502, 'Service categories came back in an unknown shape.');

  const response = NextResponse.json(parsed.data);
  const cacheControl = upstream.headers.get('cache-control');
  if (cacheControl) response.headers.set('cache-control', cacheControl);
  return response;
}
