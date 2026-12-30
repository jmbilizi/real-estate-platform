import { NextRequest } from 'next/server';
import { proxyServices, SERVICES_API } from '../../../_lib/proxy';

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return proxyServices(req, `${SERVICES_API}/staff/profiles/${encodeURIComponent(id)}`, {
    method: 'GET',
  });
}
