import { NextRequest } from 'next/server';
import { profileInputSchema } from '@services/contracts';
import { invalidRequest, proxyServices, SERVICES_API } from '../_lib/proxy';

/** The body is rebuilt from the contract's keys. Anything else is dropped. */
const KEYS = Object.keys(profileInputSchema.shape);

export async function GET(req: NextRequest) {
  return proxyServices(req, `${SERVICES_API}/profiles/me`, { method: 'GET' });
}

export async function PUT(req: NextRequest) {
  const input = await req.json().catch(() => null);
  if (typeof input !== 'object' || input === null) return invalidRequest();
  const body = Object.fromEntries(KEYS.filter((k) => k in input).map((k) => [k, input[k]]));
  return proxyServices(req, `${SERVICES_API}/profiles/me`, { method: 'PUT', body });
}
