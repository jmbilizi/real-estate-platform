import {
  type DecisionInput,
  type LicenseCheckInput,
  type StaffProfile,
  staffProfileSchema,
  type StaffQueueItem,
  staffQueueSchema,
} from '@services/contracts';
import { call as callStaff, type FallbackTexts, parse as parseStaff } from './staff-leads';

/** Browser client of the provider review routes (#1124). Nothing here is cached or stored. */

const TEXTS: FallbackTexts = {
  forbidden: 'You do not have access to this action.',
  not_found: 'This profile does not exist. Check the id.',
  conflict: 'The profile is not in a state for this decision. Open it again.',
  invalid: 'The input was not accepted. Check the fields and try again.',
  unavailable: 'The profile service could not be reached. Try again.',
};
const call = (url: string, init?: RequestInit): Promise<unknown> => callStaff(url, init, TEXTS);
const parse = <T>(schema: { parse: (v: unknown) => T }, body: unknown): T =>
  parseStaff(schema, body, TEXTS);

const send = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export async function fetchSubmittedProfiles(): Promise<StaffQueueItem[]> {
  return parse(staffQueueSchema, await call('/api/services/staff/profiles/submitted')).items;
}

export async function fetchProviderProfile(id: string): Promise<StaffProfile> {
  return parse(
    staffProfileSchema,
    await call(`/api/services/staff/profiles/${encodeURIComponent(id)}`),
  );
}

export async function decideProfile(id: string, input: DecisionInput): Promise<void> {
  await call(`/api/services/staff/profiles/${encodeURIComponent(id)}/decision`, send(input));
}

export async function checkLicense(id: string, input: LicenseCheckInput): Promise<void> {
  await call(`/api/services/staff/profiles/${encodeURIComponent(id)}/license-check`, send(input));
}
