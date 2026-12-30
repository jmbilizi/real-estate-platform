import { NextRequest } from 'next/server';
import { leadMessageRequestSchema } from '@cribstop/property-contracts';
import { invalidRequest, proxyStaff } from '@/app/api/staff/_lib/proxy';

/**
 * The thread routes of a request (#1165). The service decides who may read and write. The post
 * body is rebuilt from its one field, so no other field passes. A text never goes into a log.
 */
export const readThread = (req: NextRequest, path: string) =>
  proxyStaff(req, path, { method: 'GET' });

export async function sendMessage(req: NextRequest, path: string) {
  const input = await req.json().catch(() => null);
  const body = leadMessageRequestSchema.safeParse(input);
  if (!body.success) return invalidRequest();
  return proxyStaff(req, path, { method: 'POST', body: { body: body.data.body } });
}
