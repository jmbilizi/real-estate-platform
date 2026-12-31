import type { HomePlanStage } from '@cribstop/property-contracts';

/** Display names of the stages. The enum is the contract's. A new stage fails the type here. */
export const STAGE_LABEL: Record<HomePlanStage, string> = {
  looking: 'Looking',
  touring: 'Touring',
  under_contract: 'Under contract',
  moving: 'Moving',
  settled: 'Settled',
};
