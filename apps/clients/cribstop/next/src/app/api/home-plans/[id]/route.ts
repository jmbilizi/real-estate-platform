import { NextRequest } from 'next/server';
import { homePlanPatchRequestSchema } from '@cribstop/property-contracts';
import { badPlanId, relayPlans } from '@/app/api/_lib/plans-gateway';

type Ctx = { params: Promise<{ id: string }> };

/** Sets the stage or the move date of one plan. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const bad = badPlanId(id);
  if (bad) return bad;
  return relayPlans(
    req,
    `/property/home-plans/${encodeURIComponent(id)}`,
    'PATCH',
    homePlanPatchRequestSchema,
  );
}
