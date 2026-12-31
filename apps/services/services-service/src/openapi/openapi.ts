import { z } from 'zod';
import {
  approveBodySchema,
  createCategoryBodySchema,
  credentialChangeSchema,
  credentialCheckBodySchema,
  credentialInputSchema,
  decisionReasonSchema,
  errorBodySchema,
  listingContentSchema,
  listingInputSchema,
  ownerCredentialListSchema,
  ownerCredentialSchema,
  ownerListingListSchema,
  ownerListingSchema,
  ownerProviderSchema,
  providerInputSchema,
  publicCategoryListSchema,
  publicServiceSchema,
  searchPageSchema,
  staffCategoryListSchema,
  staffCategorySchema,
  staffListingQueueSchema,
  staffListingSchema,
  staffProviderSchema,
  staffQueueSchema,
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
            '400': error('A category that needs a licence has none. The message names it.'),
            '404': error('No profile yet.'),
            '409': error('The profile cannot be submitted in its status.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/providers/me/credentials': {
        get: {
          summary: 'The credentials of the signed-in provider, with the staff check of each.',
          responses: {
            '200': json('OwnerCredentialList'),
            '404': error('No profile yet.'),
            ...SIGNED_IN_ERRORS,
          },
        },
        post: {
          summary: 'Add a credential for a category of the profile.',
          requestBody: { required: true, content: { 'application/json': ref('CredentialInput') } },
          responses: {
            '201': json('OwnerCredential'),
            '400': error(
              'The credential is not valid, the category is not on the profile, or the limit of 50 is reached.',
            ),
            '409': error('The profile waits for staff.'),
            '404': error('No profile yet.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/providers/me/credentials/{id}': {
        put: {
          summary: 'Change a credential. A change of any field clears the staff check.',
          requestBody: { required: true, content: { 'application/json': ref('CredentialChange') } },
          responses: {
            '200': json('OwnerCredential'),
            '400': error('The credential is not valid.'),
            '404': error('The credential is not yours or does not exist.'),
            '409': error('The profile waits for staff.'),
            ...SIGNED_IN_ERRORS,
          },
        },
        delete: {
          summary: 'Remove a credential.',
          responses: {
            '204': { description: 'Removed.' },
            '404': error('The credential is not yours or does not exist.'),
            '409': error('The profile waits for staff.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/staff/providers': {
        get: {
          summary: 'The providers in pending_review, oldest first, with the time each one waits.',
          responses: { '200': json('StaffQueue'), ...STAFF_ERRORS },
        },
      },
      '/services/staff/providers/{id}': {
        get: {
          summary: 'A provider as staff review it: working copy, categories and credentials.',
          responses: {
            '200': json('StaffProvider'),
            '404': error('No such provider.'),
            ...STAFF_ERRORS,
          },
        },
      },
      '/services/staff/providers/{id}/approve': {
        post: {
          summary:
            'Approve a provider in pending_review. The working copy becomes the public copy.',
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffProvider'),
            '403': error('Staff cannot decide on their own provider.'),
            '404': error('No such provider.'),
            '409': error(
              'Not pending_review, or no valid checked licence for a required category.',
            ),
          },
        },
      },
      '/services/staff/providers/{id}/reject': {
        post: {
          summary: 'Reject a provider in pending_review. The owner reads the reason.',
          requestBody: { required: true, content: { 'application/json': ref('DecisionReason') } },
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffProvider'),
            '400': error('The reason is missing.'),
            '403': error('Staff cannot decide on their own provider.'),
            '404': error('No such provider.'),
            '409': error('The version is stale, or the provider is not pending_review.'),
          },
        },
      },
      '/services/staff/providers/{id}/unpublish': {
        post: {
          summary: 'Take a public provider off the public list. The owner reads the reason.',
          requestBody: { required: true, content: { 'application/json': ref('DecisionReason') } },
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffProvider'),
            '400': error('The reason is missing.'),
            '403': error('Staff cannot decide on their own provider.'),
            '404': error('No such provider.'),
            '409': error('The version is stale, or the provider is not public.'),
          },
        },
      },
      '/services/staff/providers/{id}/credentials/{credentialId}/check': {
        post: {
          summary: 'Record the check of one credential: result and official register.',
          requestBody: {
            required: true,
            content: { 'application/json': ref('CredentialCheck') },
          },
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffProvider'),
            '400': error('The result or the register is not valid.'),
            '403': error('Staff cannot check the credential of their own provider.'),
            '404': error('No such provider or credential.'),
            '409': error('The credential version is stale.'),
          },
        },
      },
      '/services/listings/me': {
        get: {
          summary: 'The services of the signed-in provider.',
          responses: { '200': json('OwnerListingList'), ...SIGNED_IN_ERRORS },
        },
        post: {
          summary: 'Write a new service with its offerings. The category is one of the provider.',
          requestBody: { required: true, content: { 'application/json': ref('ListingInput') } },
          responses: {
            '201': json('OwnerListing'),
            '400': error(
              'The service is not valid, the category is not on the profile, an offering lacks a duration, or the limit of 25 is reached.',
            ),
            '404': error('No profile yet.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/listings/me/{id}': {
        get: {
          summary: 'One service of the signed-in provider, with its offerings.',
          responses: {
            '200': json('OwnerListing'),
            '404': error('The service is not yours or does not exist.'),
            ...SIGNED_IN_ERRORS,
          },
        },
        put: {
          summary: 'Edit a service. An approved service that changes goes back to pending_review.',
          requestBody: { required: true, content: { 'application/json': ref('ListingContent') } },
          responses: {
            '200': json('OwnerListing'),
            '400': error('The service is not valid, or an offering lacks a duration.'),
            '404': error('The service is not yours or does not exist.'),
            '409': error('The service waits for staff.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/listings/me/{id}/submit': {
        post: {
          summary: 'Send a service to staff. The provider must be approved and hold the category.',
          responses: {
            '200': json('OwnerListing'),
            '404': error('The service is not yours or does not exist.'),
            '409': error(
              'The service is in another status, or the provider or category is not approved.',
            ),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/listings/me/{id}/copy': {
        post: {
          summary: 'A new draft with the content of this service.',
          responses: {
            '201': json('OwnerListing'),
            '400': error('The limit of 25 is reached.'),
            '404': error('The service is not yours or does not exist.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/listings/me/{id}/close': {
        post: {
          summary: 'Close an approved or rejected service. Submit it again to open it.',
          responses: {
            '200': json('OwnerListing'),
            '404': error('The service is not yours or does not exist.'),
            '409': error('The service is in another status.'),
            ...SIGNED_IN_ERRORS,
          },
        },
      },
      '/services/staff/listings': {
        get: {
          summary: 'The services in pending_review, oldest first, with the time each one waits.',
          responses: { '200': json('StaffListingQueue'), ...STAFF_ERRORS },
        },
      },
      '/services/staff/listings/{id}': {
        get: {
          summary: 'A service as staff review it: the new version beside the approved one.',
          responses: {
            '200': json('StaffListing'),
            '404': error('No such service.'),
            ...STAFF_ERRORS,
          },
        },
      },
      '/services/staff/listings/{id}/approve': {
        post: {
          summary: 'Approve a service in pending_review. The new version becomes the public one.',
          requestBody: { required: true, content: { 'application/json': ref('ApproveBody') } },
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffListing'),
            '400': error('The body is not valid.'),
            '403': error('Staff cannot decide on their own service.'),
            '404': error('No such service.'),
            '409': error(
              'The version is stale, the status does not allow it, or an approve needs an approved provider, the category on its approved copy and a checked valid licence.',
            ),
          },
        },
      },
      '/services/staff/listings/{id}/reject': {
        post: {
          summary: 'Reject a service in pending_review. The owner reads the reason.',
          requestBody: { required: true, content: { 'application/json': ref('DecisionReason') } },
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffListing'),
            '400': error('The body is not valid.'),
            '403': error('Staff cannot decide on their own service.'),
            '404': error('No such service.'),
            '409': error(
              'The version is stale, the status does not allow it, or an approve needs an approved provider, the category on its approved copy and a checked valid licence.',
            ),
          },
        },
      },
      '/services/staff/listings/{id}/unpublish': {
        post: {
          summary: 'Take a public service off the public list. The owner reads the reason.',
          requestBody: { required: true, content: { 'application/json': ref('DecisionReason') } },
          responses: {
            ...STAFF_ERRORS,
            '200': json('StaffListing'),
            '400': error('The body is not valid.'),
            '403': error('Staff cannot decide on their own service.'),
            '404': error('No such service.'),
            '409': error(
              'The version is stale, the status does not allow it, or an approve needs an approved provider, the category on its approved copy and a checked valid licence.',
            ),
          },
        },
      },
      '/services/search': {
        get: {
          summary:
            'Public services for a category and a place, in daily rotation order. Approved versions only.',
          parameters: [
            { name: 'category', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'place', in: 'query', required: true, schema: { type: 'string' } },
            { name: 'priceType', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } },
            { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
          ],
          responses: {
            '200': json('SearchPage'),
            '400': error('The query or the cursor is not valid.'),
            '404': error('The category does not exist.'),
          },
        },
      },
      '/services/listings/{id}': {
        get: {
          summary: 'One public service. Approved versions only. A hidden service gives 404.',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': json('PublicService'),
            '404': error('The service does not exist or it is not public.'),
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
        CredentialInput: schema(credentialInputSchema, 'input'),
        CredentialChange: schema(credentialChangeSchema, 'input'),
        OwnerCredential: schema(ownerCredentialSchema),
        StaffQueue: schema(staffQueueSchema),
        StaffProvider: schema(staffProviderSchema),
        ApproveBody: schema(approveBodySchema, 'input'),
        DecisionReason: schema(decisionReasonSchema, 'input'),
        CredentialCheck: schema(credentialCheckBodySchema, 'input'),
        ListingInput: schema(listingInputSchema, 'input'),
        ListingContent: schema(listingContentSchema, 'input'),
        StaffListingQueue: schema(staffListingQueueSchema),
        StaffListing: schema(staffListingSchema),
        SearchPage: schema(searchPageSchema),
        PublicService: schema(publicServiceSchema),
        OwnerListing: schema(ownerListingSchema),
        OwnerListingList: schema(ownerListingListSchema),
        OwnerCredentialList: schema(ownerCredentialListSchema),
      },
    },
  };
}
