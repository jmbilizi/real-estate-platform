import { NextRequest } from 'next/server';
import { readThread, sendMessage } from '@/app/api/_lib/lead-messages-proxy';

type Ctx = { params: Promise<{ id: string }> };
const path = async (ctx: Ctx) =>
  `/property/agent/leads/${encodeURIComponent((await ctx.params).id)}/messages`;

export async function GET(req: NextRequest, ctx: Ctx) {
  return readThread(req, await path(ctx));
}

export async function POST(req: NextRequest, ctx: Ctx) {
  return sendMessage(req, await path(ctx));
}
