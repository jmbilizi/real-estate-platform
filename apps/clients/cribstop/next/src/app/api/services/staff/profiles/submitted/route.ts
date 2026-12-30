import { NextRequest } from 'next/server';
import { proxyServices, SERVICES_API } from '../../../_lib/proxy';

/** Only `limit` passes. The service validates the value. */
export async function GET(req: NextRequest) {
  const limit = req.nextUrl.searchParams.get('limit');
  const qs = limit ? `?limit=${encodeURIComponent(limit)}` : '';
  return proxyServices(req, `${SERVICES_API}/staff/profiles/submitted${qs}`, { method: 'GET' });
}
