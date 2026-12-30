import { NextRequest } from 'next/server';
import { licenseCheckInputSchema } from '@services/contracts';
import { invalidRequest, proxyServices, SERVICES_API } from '../../../../_lib/proxy';

const KEYS = Object.keys(licenseCheckInputSchema.shape);

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const input = await req.json().catch(() => null);
  if (typeof input !== 'object' || input === null) return invalidRequest();
  const body = Object.fromEntries(KEYS.filter((k) => k in input).map((k) => [k, input[k]]));
  return proxyServices(
    req,
    `${SERVICES_API}/staff/profiles/${encodeURIComponent(id)}/license-check`,
    { method: 'POST', body },
  );
}
