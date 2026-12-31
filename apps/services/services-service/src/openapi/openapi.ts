import { z } from 'zod';
import {
  createCategoryBodySchema,
  errorBodySchema,
  ownerProviderSchema,
  providerInputSchema,
  publicCategoryListSchema,
  staffCategoryListSchema,
  staffCategorySchema,
  updateCategoryBodySchema,
} from '@services/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType, io: 'input' | 'output' = 'output'): unknown =>
  z.toJSONSchema(value, { target: 'openapi-3.0', io });

const ref = (name: string): { schema: unknown } => ({
  schema: { $ref: `#/components/schemas/${name}` },
});
const json = (name: string): unknown => ({
  description: 'OK',
  content: { 'application/json': ref(name) },
});
const error = (description: string): unknown => ({
  description,
  content: { 'application/json': ref('ErrorBody') },
});
const SIGNED_IN_ERRORS = {
  '401': error('Sign in to continue.'),
  '503': error('account-service did not answer.'),
};
const STAFF_ERRORS = {
  '401': error('Sign in to continue.'),
  '403': error('The account is not staff.'),
  '503': error('account-service did not answer.'),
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
      '/services/categories': {
        get: {
          summary: 'The categories that consumers can use, in order, with their children.',
          responses: { '200': json('PublicCategoryList') },
        },
      },
      '/services/staff/categories': {
        get: {
          summary: 'Staff: every category.',
          responses: { '200': json('StaffCategoryList'), ...STAFF_ERRORS },
        },
        post: {
          summary: 'Staff: add a category. A new category is closed until staff open it.',
          requestBody: { required: true, content: { 'application/json': ref('CreateCategory') } },
          responses: {
            '201': json('StaffCategory'),
            '400': error('Bad value.'),
            '409': error('The slug is in use.'),
            ...STAFF_ERRORS,
          },
        },
      },
      '/services/staff/categories/{id}': {
        patch: {
          summary: 'Staff: change a category, or open or close it. The slug never changes.',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: { required: true, content: { 'application/json': ref('UpdateCategory') } },
          responses: {
            '200': json('StaffCategory'),
            '400': error('Bad value.'),
            '404': error('No such category.'),
            '409': error('Another change came first: reload and send the new `updatedAt`.'),
            ...STAFF_ERRORS,
          },
        },
      },
      '/services/providers/me': {
        get: {
          summary:
            'The provider profile of the signed-in account: its status and the staff reason.',
          responses: {
            '200': json('OwnerProvider'),
            '404': error('No profile yet.'),
            ...SIGNED_IN_ERRORS,
          },
        },
        put: {
          summary:
            'Create or edit the profile. An approved profile that changes goes back to pending_review.',
          requestBody: { required: true, content: { 'application/json': ref('ProviderInput') } },
          responses: {
            '200': json('OwnerProvider'),
            '201': json('OwnerProvider'),
            '400': error('The profile is not valid, or a category is unknown or closed.'),
            '409': error('The profile waits for staff, or two first saves arrived together.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/providers/me/submit': {
        post: {
          summary: 'Send the profile to staff.',
          responses: {
            '200': json('OwnerProvider'),
            '404': error('No profile yet.'),
            '409': error('The profile cannot be submitted in its status.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        PublicCategoryList: schema(publicCategoryListSchema),
        StaffCategoryList: schema(staffCategoryListSchema),
        StaffCategory: schema(staffCategorySchema),
        CreateCategory: schema(createCategoryBodySchema, 'input'),
        UpdateCategory: schema(updateCategoryBodySchema, 'input'),
        ProviderInput: schema(providerInputSchema, 'input'),
        OwnerProvider: schema(ownerProviderSchema),
      },
    },
  };
}
