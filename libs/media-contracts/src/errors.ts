import { z } from 'zod';

export const errorBodySchema = z.object({
  error: z.object({
    code: z.enum([
      'invalid_request',
      'not_found',
      'internal_error',
      'rate_limited',
      'unauthenticated',
      'unavailable',
      'forbidden',
      'conflict',
    ]),
    message: z.string(),
  }),
});

export type ErrorBody = z.infer<typeof errorBodySchema>;
export type ErrorCode = ErrorBody['error']['code'];

/** Every call site shares one object, so both levels are frozen. */
export function errorBody(code: ErrorCode, message: string): Readonly<ErrorBody> {
  return Object.freeze({ error: Object.freeze({ code, message }) });
}

export const INVALID_REQUEST_BODY = errorBody(
  'invalid_request',
  'Malformed or oversized request body.',
);
export const NOT_FOUND_BODY = errorBody('not_found', 'Not found.');
/** Opaque on purpose: a `pg` error names tables and columns. The cause goes to the log. */
export const INTERNAL_ERROR_BODY = errorBody('internal_error', 'Internal server error.');
/** One 401 body for a missing, expired or revoked credential. */
export const SIGN_IN_REQUIRED_BODY = errorBody('unauthenticated', 'Sign in to continue.');
export const FORBIDDEN_BODY = errorBody('forbidden', 'This account cannot use this resource.');
/** account-service did not answer, so the session is unknown. It is not a sign-out. */
export const UNAVAILABLE_BODY = errorBody('unavailable', 'This is briefly unavailable. Try again.');
/** No storage is configured, or account-service did not answer. The caller can retry later. */
export const STORAGE_UNAVAILABLE_BODY = errorBody('unavailable', 'File storage is not available.');
export const TOO_MANY_FILES_BODY = errorBody(
  'rate_limited',
  'This account reached its file limit.',
);
