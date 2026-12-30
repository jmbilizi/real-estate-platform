import { NextRequest } from 'next/server';
import { requestInputSchema } from '@services/contracts';
import { invalidRequest, proxyServices, SERVICES_API } from '../_lib/proxy';

/** The body is rebuilt from the contract's keys. Anything else is dropped. */
const KEYS = Object.keys(requestInputSchema.shape);

export async function POST(req: NextRequest) {
  const input = await req.json().catch(() => null);
  if (typeof input !== 'object' || input === null) return invalidRequest();
  const body = Object.fromEntries(KEYS.filter((k) => k in input).map((k) => [k, input[k]]));
  return proxyServices(req, `${SERVICES_API}/requests`, { method: 'POST', body });
}
