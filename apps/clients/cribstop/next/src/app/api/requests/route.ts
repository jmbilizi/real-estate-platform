import { NextRequest, NextResponse } from 'next/server';
import { fetchGatewayAsUser } from '@/app/api/_lib/authed-gateway';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/** The requests of the signed-in account (#1077). Only `page` and `pageSize` pass. */
export async function GET(req: NextRequest) {
  const params = new URLSearchParams();
  for (const key of ['page', 'pageSize']) {
    const value = req.nextUrl.searchParams.get(key);
    if (value !== null) params.set(key, value);
  }
  const query = params.toString();
  const upstream = await fetchGatewayAsUser(req, `/property/requests${query ? `?${query}` : ''}`, {
    method: 'GET',
  });
  const body = upstream.ok ? await upstream.json().catch(() => null) : null;
  if (body === null) {
    return NextResponse.json(
      { error: 'Failed to load requests' },
      { status: upstream.ok ? 502 : upstream.status, headers: NO_STORE },
    );
  }
  return NextResponse.json(body, { headers: NO_STORE });
}
