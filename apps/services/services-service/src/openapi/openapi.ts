import { z } from 'zod';
import {
  decisionInputSchema,
  errorBodySchema,
  licenseCheckInputSchema,
  ownerProfileSchema,
  profileInputSchema,
  publicListSchema,
  publicProfileSchema,
  requestCreatedSchema,
  requestInputSchema,
  staffProfileSchema,
  staffQueueSchema,
} from '@services/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

const json = (name: string): unknown => ({
  content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } },
});
const error = (description: string): unknown => ({ description, ...(json('ErrorBody') as object) });
const ownerOk = (description: string): unknown => ({
  description,
  ...(json('OwnerProfile') as object),
});
const SIGNED_IN = {
  '401': error('Not signed in.'),
  '503': error('account-service did not answer. Try again.'),
};
const STAFF_ONLY = {
  ...SIGNED_IN,
  '403': error('The account has no staff role (Admin, SuperAdmin or Moderator).'),
};
const idParameter = [
  { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
];
const jsonBody = (name: string): unknown => ({ required: true, ...(json(name) as object) });
const noContent = { description: 'Done.' };

/**
 * Generated from `@services/contracts`. Add each public route to `paths`. `openapi.spec.ts`
 * compares this document with the live router.
 */
export function toOpenApiDocument(): OpenApiDocument {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Services',
      version: '1.0.0',
      description: 'Professional services marketplace.',
    },
    paths: {
      '/profiles/me': {
        get: {
          summary: 'Read the profile of the signed-in account.',
          responses: {
            '200': ownerOk('The profile.'),
            '404': error('No profile yet.'),
            ...SIGNED_IN,
          },
        },
        put: {
          summary: 'Create or edit the profile. A submitted profile cannot change.',
          requestBody: { required: true, ...(json('ProfileInput') as object) },
          responses: {
            '200': ownerOk('Saved.'),
            '201': ownerOk('Created.'),
            '400': error('The profile is not valid.'),
            '409': error('The profile waits for staff.'),
            ...SIGNED_IN,
          },
        },
      },
      '/profiles/me/submit': {
        post: {
          summary: 'Send the profile to staff.',
          responses: {
            '200': ownerOk('Submitted.'),
            '404': error('No profile yet.'),
            '409': error('The profile cannot be submitted in its state.'),
            ...SIGNED_IN,
          },
        },
      },
      '/public/professionals': {
        get: {
          summary: 'Published professionals for one category and place, in a daily order.',
          parameters: [
            { name: 'category', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'place', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', maximum: 50 } },
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'One page.', ...(json('PublicList') as object) },
            '400': error('A query value is not valid.'),
          },
        },
      },
      '/public/professionals/{id}': {
        get: {
          summary: 'One published professional.',
          parameters: idParameter,
          responses: {
            '200': { description: 'The profile.', ...(json('PublicProfile') as object) },
            '404': error('Not published.'),
          },
        },
      },
      '/requests': {
        post: {
          summary: 'Send one brief to one published professional.',
          requestBody: jsonBody('RequestInput'),
          responses: {
            '201': { description: 'Sent.', ...(json('RequestCreated') as object) },
            '400': error('The brief or the consent version is not valid.'),
            '403': error("Email not confirmed, or the profile is the caller's own."),
            '404': error('The professional is not published.'),
            '409': error('An open request to this professional for this job and home exists.'),
            '429': error('A daily limit holds. See Retry-After.'),
            ...SIGNED_IN,
          },
        },
      },
      '/staff/profiles/submitted': {
        get: {
          summary: 'Staff: submitted profiles, oldest first, with the time waiting.',
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }],
          responses: {
            '200': { description: 'The queue.', ...(json('StaffQueue') as object) },
            ...STAFF_ONLY,
          },
        },
      },
      '/staff/profiles/{id}': {
        get: {
          summary: 'Staff: one profile with its decisions.',
          parameters: idParameter,
          responses: {
            '200': { description: 'The profile.', ...(json('StaffProfile') as object) },
            '404': error('No such profile.'),
            ...STAFF_ONLY,
          },
        },
      },
      '/staff/profiles/{id}/decision': {
        post: {
          summary: 'Staff: publish, request changes or unpublish. A reason is required.',
          parameters: idParameter,
          requestBody: jsonBody('DecisionInput'),
          responses: {
            '204': noContent,
            '400': error('No valid reason.'),
            '403': error("No staff role, or the profile is the caller's own."),
            '404': error('No such profile.'),
            '409': error('The profile is not in a state for this decision.'),
            ...SIGNED_IN,
          },
        },
      },
      '/staff/profiles/{id}/license-check': {
        post: {
          summary: 'Staff: record that the license was checked, with the date and the register.',
          parameters: idParameter,
          requestBody: jsonBody('LicenseCheckInput'),
          responses: {
            '204': noContent,
            '400': error('The check is not valid.'),
            '403': error("No staff role, or the profile is the caller's own."),
            '404': error('No such profile.'),
            '409': error('The profile has no license.'),
            ...SIGNED_IN,
          },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        ProfileInput: schema(profileInputSchema),
        OwnerProfile: schema(ownerProfileSchema),
        PublicList: schema(publicListSchema),
        PublicProfile: schema(publicProfileSchema),
        StaffQueue: schema(staffQueueSchema),
        StaffProfile: schema(staffProfileSchema),
        DecisionInput: schema(decisionInputSchema),
        LicenseCheckInput: schema(licenseCheckInputSchema),
        RequestInput: schema(requestInputSchema),
        RequestCreated: schema(requestCreatedSchema),
      },
    },
  };
}
