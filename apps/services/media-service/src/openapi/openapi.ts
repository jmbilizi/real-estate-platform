import { z } from 'zod';
import {
  createUploadRequestSchema,
  errorBodySchema,
  internalMediaSchema,
  mediaFileSchema,
  uploadLinkSchema,
} from '@media/contracts';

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
  content: { 'application/json': { schema: ref(name) } },
});
const error = (description: string): unknown => ({ description, ...(json('ErrorBody') as object) });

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
    paths: {
      '/media/uploads': {
        post: {
          summary: 'Ask for a link to upload one file',
          requestBody: { required: true, ...(json('CreateUploadRequest') as object) },
          responses: {
            '201': {
              description: 'The link works for one file.',
              ...(json('UploadLink') as object),
            },
            '400': error('Purpose, type or size is not valid.'),
            '401': error('Sign in to continue.'),
            '429': error('The account reached its file limit.'),
            '503': error('No storage, or account-service did not answer.'),
          },
        },
      },
      '/media/files/{id}/complete': {
        post: {
          summary: 'Tell the service that the upload is done. The check starts',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '202': {
              description: 'The check runs. Read the file to see the result.',
              ...(json('MediaFile') as object),
            },
            '200': { description: 'The check is over.', ...(json('MediaFile') as object) },
            '401': error('Sign in to continue.'),
            '404': error('No such file for this account.'),
            '503': error('No storage, or account-service did not answer.'),
          },
        },
      },
      '/media/{id}/{size}': {
        get: {
          summary: 'The stable address of a ready file. Redirects to a short link to one copy',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            {
              name: 'size',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: ['small', 'medium', 'large'] },
            },
          ],
          responses: {
            '302': { description: 'A short link to the copy.' },
            '404': error('The file is not ready, or does not exist.'),
          },
        },
      },
      '/media/files/{id}': {
        get: {
          summary: 'Read the record of a file of the caller',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          responses: {
            '200': { description: 'The file.', ...(json('MediaFile') as object) },
            '401': error('Sign in to continue.'),
            '404': error('No such file for this account.'),
            '503': error('account-service did not answer.'),
          },
        },
      },
    },
    components: {
      schemas: {
        ErrorBody: schema(errorBodySchema),
        MediaFile: schema(mediaFileSchema),
        CreateUploadRequest: schema(createUploadRequestSchema),
        UploadLink: schema(uploadLinkSchema),
        InternalMedia: schema(internalMediaSchema),
      },
    },
  };
}
