import { z } from 'zod';
import {
  errorBodySchema,
  joinPlaceRequestSchema,
  memberResponseSchema,
  updateMemberRequestSchema,
} from '@social/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

const PLACE_KEY = {
  name: 'placeKey',
  in: 'path',
  required: true,
  description: 'URL-encoded place key: `state|city` or `state|city|neighborhood`, lower case.',
  schema: { type: 'string' },
};
const ref = (name: string): unknown => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string): unknown => ({
  description: 'OK',
  content: { 'application/json': { schema: ref(name) } },
});
const body = (name: string): unknown => ({
  required: false,
  content: { 'application/json': { schema: ref(name) } },
});
const ERROR_RESPONSE = (description: string): unknown => ({
  description,
  content: { 'application/json': { schema: ref('ErrorBody') } },
});
const ERRORS = {
  '400': ERROR_RESPONSE('The request is not valid.'),
  '401': ERROR_RESPONSE('Signed out.'),
  '404': ERROR_RESPONSE('Not found.'),
  '503': ERROR_RESPONSE('A service that this route needs does not answer.'),
};

/**
 * Generated from `@social/contracts`. Add each public route to `paths`. `openapi.spec.ts`
 * compares this document with the live router.
 */
export function toOpenApiDocument(): OpenApiDocument {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Social Service',
      version: '1.0.0',
      description: 'Community places, posts and replies.',
    },
    paths: {
      '/connect/me': {
        get: {
          summary: 'The caller as a Connect member, with the joined places.',
          responses: { '200': json('MemberResponse'), ...ERRORS },
        },
        patch: {
          summary: 'Sets the public name: the first name and a last initial.',
          requestBody: body('UpdateMemberRequest'),
          responses: { '200': { description: 'The public name is saved.' }, ...ERRORS },
        },
      },
      '/connect/places/{placeKey}/membership': {
        put: {
          summary:
            'Joins a place. The first join stores the place and confirms the public name. Up to 20 places.',
          parameters: [PLACE_KEY],
          requestBody: body('JoinPlaceRequest'),
          responses: {
            '200': { description: 'The account had joined already.' },
            '201': { description: 'The account joined the place.' },
            '409': ERROR_RESPONSE('The account is at the limit of 20 places.'),
            ...ERRORS,
          },
        },
        delete: {
          summary: 'Leaves a place.',
          parameters: [PLACE_KEY],
          responses: { '204': { description: 'The account left the place.' }, ...ERRORS },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        MemberResponse: schema(memberResponseSchema),
        UpdateMemberRequest: schema(updateMemberRequestSchema),
        JoinPlaceRequest: schema(joinPlaceRequestSchema),
      },
    },
  };
}
