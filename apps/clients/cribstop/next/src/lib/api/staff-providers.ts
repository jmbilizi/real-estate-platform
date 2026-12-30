import {
  type DecisionInput,
  type LicenseCheckInput,
  type StaffProfile,
  staffProfileSchema,
  type StaffQueueItem,
  staffQueueSchema,
} from '@services/contracts';
import { call, parse } from './staff-leads';

/** Browser client of the provider review routes (#1124). Nothing here is cached or stored. */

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
