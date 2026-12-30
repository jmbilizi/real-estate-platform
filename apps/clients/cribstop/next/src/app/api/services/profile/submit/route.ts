import { NextRequest } from 'next/server';
import { proxyServices, SERVICES_API } from '../../_lib/proxy';

export async function POST(req: NextRequest) {
  return proxyServices(req, `${SERVICES_API}/profiles/me/submit`, { method: 'POST' });
}
