import { NextRequest } from 'next/server';
import { homePlanCreateRequestSchema } from '@cribstop/property-contracts';
import { relayPlans } from '@/app/api/_lib/plans-gateway';

/** The move plans of the signed-in account (#1167). */
export async function GET(req: NextRequest) {
  return relayPlans(req, '/property/home-plans', 'GET');
}

/** Starts a plan for a home. Idempotent. The service checks that the home is saved or asked about. */
export async function POST(req: NextRequest) {
  return relayPlans(req, '/property/home-plans', 'POST', homePlanCreateRequestSchema);
}
