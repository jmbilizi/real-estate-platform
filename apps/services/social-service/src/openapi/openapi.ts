import { z } from 'zod';
import { errorBodySchema, groupsResponseSchema } from '@social/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

const ref = (name: string): unknown => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string): unknown => ({
  description: 'OK',
  content: { 'application/json': { schema: ref(name) } },
});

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
      description: 'Community groups, posts and replies.',
    },
    paths: {
      '/connect/groups': {
        get: {
          summary:
            'The open professional and topic groups, with name and summary. No sign-in needed.',
          responses: { '200': json('GroupsResponse') },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        GroupsResponse: schema(groupsResponseSchema),
      },
    },
  };
}
