import { NextRequest } from 'next/server';
import { proxyStaff } from '@/app/api/staff/_lib/proxy';

/** The buyer ends the talk. The request has no body. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return proxyStaff(req, `/property/requests/${encodeURIComponent(id)}/messages/end`, {
    method: 'POST',
  });
}
