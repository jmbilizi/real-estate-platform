import { NextRequest } from 'next/server';
import { homePlanTaskCreateRequestSchema } from '@cribstop/property-contracts';
import { badPlanId, relayPlans } from '@/app/api/_lib/plans-gateway';

/** Adds a task the user wrote to one plan (#1167). The service caps the number of added tasks. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const bad = badPlanId(id);
  if (bad) return bad;
  return relayPlans(
    req,
    `/property/home-plans/${encodeURIComponent(id)}/tasks`,
    'POST',
    homePlanTaskCreateRequestSchema,
  );
}
