import { z } from 'zod';
import { errorBodySchema, mediaFileSchema } from '@media/contracts';

export interface OpenApiDocument {
  openapi: '3.0.3';
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> };
}

/** `unrepresentable` keeps its default (throw), so a bad schema fails a test, not a reader. */
const schema = (value: z.ZodType): unknown => z.toJSONSchema(value, { target: 'openapi-3.0' });

/**
 * Generated from `@media/contracts`. Add each public route to `paths`. `openapi.spec.ts`
 * compares this document with the live router.
 */
export function toOpenApiDocument(): OpenApiDocument {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Media Service',
      version: '1.0.0',
      description: 'Upload links and file records for photos and other media.',
    },
    paths: {},
    components: {
      schemas: { ErrorBody: schema(errorBodySchema), MediaFile: schema(mediaFileSchema) },
    },
  };
}
