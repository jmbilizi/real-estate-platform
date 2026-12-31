import { NextRequest } from 'next/server';
import { homePlanTaskPatchRequestSchema } from '@cribstop/property-contracts';
import { badPlanId, planNotFound, relayPlans } from '@/app/api/_lib/plans-gateway';

type Ctx = { params: Promise<{ id: string; taskId: string }> };

const taskPath = async (ctx: Ctx) => {
  const { id, taskId } = await ctx.params;
  return badPlanId(id, taskId) ? null : `/property/home-plans/${id}/tasks/${taskId}`;
};

/** Checks, unchecks, hides or shows again one task. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const path = await taskPath(ctx);
  return path ? relayPlans(req, path, 'PATCH', homePlanTaskPatchRequestSchema) : planNotFound();
}

/** Removes a task the user added. A template task cannot be removed. Hide it. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const path = await taskPath(ctx);
  return path ? relayPlans(req, path, 'DELETE') : planNotFound();
}
