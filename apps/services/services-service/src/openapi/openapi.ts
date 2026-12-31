import { z } from 'zod';
import { errorBodySchema, publicCategoryListSchema } from '@services/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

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
          responses: {
            '200': {
              description: 'OK',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PublicCategoryList' },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        PublicCategoryList: schema(publicCategoryListSchema),
      },
    },
  };
}
