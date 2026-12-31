import { leadMessageSchema, leadThreadSchema } from '@cribstop/property-contracts';
import { call, parse } from './staff-leads';

/** Browser client of the thread routes (#1165). A text never goes into a URL or a log. */

export type ThreadSide = 'buyer' | 'agent';

const base = (side: ThreadSide, id: string): string =>
  side === 'buyer'
    ? `/api/requests/${encodeURIComponent(id)}/messages`
    : `/api/agent/leads/${encodeURIComponent(id)}/messages`;

export async function fetchThread(side: ThreadSide, id: string) {
  return parse(leadThreadSchema, await call(base(side, id)));
}

export async function sendThreadMessage(side: ThreadSide, id: string, body: string) {
  return parse(
    leadMessageSchema,
    await call(base(side, id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body }),
    }),
  );
}

export async function endThread(id: string): Promise<void> {
  await call(`${base('buyer', id)}/end`, { method: 'POST' });
}
