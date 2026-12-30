import { z } from 'zod';
import { errorBodySchema, ownerProfileSchema, profileInputSchema } from '@services/contracts';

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
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        ProfileInput: schema(profileInputSchema),
        OwnerProfile: schema(ownerProfileSchema),
      },
    },
  };
}
