import { envInt } from '../shared/env';

export interface RequestLimits {
  /** New requests one account may send in 24 hours. */
  perAccountPerDay: number;
  /** New requests one professional may receive in 24 hours. */
  perProfessionalPerDay: number;
}

/** The defaults are safe. A deploy may set both values in the environment. */
export function limitsFromEnv(): RequestLimits {
  return {
    perAccountPerDay: envInt('SERVICES_REQUESTS_PER_ACCOUNT_PER_DAY', 10),
    perProfessionalPerDay: envInt('SERVICES_REQUESTS_PER_PROFESSIONAL_PER_DAY', 30),
  };
}
