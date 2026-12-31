import { NextRequest } from 'next/server';
import { homePlanPatchRequestSchema } from '@cribstop/property-contracts';
import { relayPlans } from '@/app/api/_lib/plans-gateway';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  return relayPlans(req, `/property/home-plans/${encodeURIComponent(id)}`, 'GET');
}

/** Sets the stage or the move date of one plan. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  return relayPlans(
    req,
    `/property/home-plans/${encodeURIComponent(id)}`,
    'PATCH',
    homePlanPatchRequestSchema,
  );
}
