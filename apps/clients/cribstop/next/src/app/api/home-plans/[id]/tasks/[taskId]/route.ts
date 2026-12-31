import { NextRequest } from 'next/server';
import { homePlanTaskPatchRequestSchema } from '@cribstop/property-contracts';
import { relayPlans } from '@/app/api/_lib/plans-gateway';

type Ctx = { params: Promise<{ id: string; taskId: string }> };

const taskPath = async (ctx: Ctx) => {
  const { id, taskId } = await ctx.params;
  return `/property/home-plans/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}`;
};

/** Checks, unchecks, hides or shows again one task. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  return relayPlans(req, await taskPath(ctx), 'PATCH', homePlanTaskPatchRequestSchema);
}

/** Removes a task the user added. A template task cannot be removed. Hide it. */
export async function DELETE(req: NextRequest, ctx: Ctx) {
  return relayPlans(req, await taskPath(ctx), 'DELETE');
}
