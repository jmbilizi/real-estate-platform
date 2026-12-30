import type { Request } from 'express';
import { envInt } from './env';

/** The credential headers, as the gateway forwards them (PRD §11.1). */
export interface CredentialHeaders {
  cookie?: string;
  authorization?: string;
  apiKey?: string;
}

/** `unavailable` means account-service gave no answer. It is never "signed out". */
export type IntrospectionOutcome =
  | {
      readonly kind: 'account';
      readonly accountId: string;
      /** A list: accounts are multi-role (PRD §11.2). */
      readonly roles: readonly string[];
      readonly email?: string;
      readonly emailConfirmed?: boolean;
    }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'unavailable' };

export interface IntrospectionClient {
  /** Never rejects. */
  introspect(headers: CredentialHeaders): Promise<IntrospectionOutcome>;
}

export const ACCOUNT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function first(header: string | string[] | undefined): string | undefined {
  return Array.isArray(header) ? header[0] : header;
}

export function credentialsOf(req: Request): CredentialHeaders {
  return {
    cookie: req.headers.cookie,
    authorization: req.headers.authorization,
    apiKey: first(req.headers['x-api-key']),
  };
}

interface IntrospectionResponseBody {
  isValid?: unknown;
  accountId?: unknown;
  roles?: unknown;
  email?: unknown;
  emailConfirmed?: unknown;
}

/**
 * Client for `POST /internal/account/introspect` (#86). It forwards the credential headers as they
 * are. The answer is never cached, so a revoked session or a removed role stops working at once.
 */
export function createHttpIntrospectionClient(options: {
  url: string;
  timeoutMs: number;
}): IntrospectionClient {
  return {
    async introspect(headers) {
      if (!headers.cookie && !headers.authorization && !headers.apiKey) {
        return { kind: 'signed-out' };
      }
      try {
        const response = await fetch(options.url, {
          method: 'POST',
          headers: {
            ...(headers.cookie ? { Cookie: headers.cookie } : {}),
            ...(headers.authorization ? { Authorization: headers.authorization } : {}),
            ...(headers.apiKey ? { 'X-Api-Key': headers.apiKey } : {}),
          },
          signal: AbortSignal.timeout(options.timeoutMs),
        });
        if (!response.ok) {
          console.warn(`Credential introspection answered ${response.status}.`);
          return { kind: 'unavailable' };
        }
        const body = (await response.json()) as IntrospectionResponseBody;
        if (body.isValid === false) return { kind: 'signed-out' };
        if (
          body.isValid !== true ||
          typeof body.accountId !== 'string' ||
          !ACCOUNT_ID_PATTERN.test(body.accountId)
        ) {
          console.warn('Credential introspection answered an unknown shape.');
          return { kind: 'unavailable' };
        }
        return {
          kind: 'account',
          accountId: body.accountId,
          roles: Array.isArray(body.roles)
            ? body.roles.filter((role): role is string => typeof role === 'string')
            : [],
          ...(typeof body.email === 'string' ? { email: body.email } : {}),
          ...(typeof body.emailConfirmed === 'boolean'
            ? { emailConfirmed: body.emailConfirmed }
            : {}),
        };
      } catch (error) {
        console.warn('Credential introspection failed.', error);
        return { kind: 'unavailable' };
      }
    },
  };
}

export function introspectionClientFromEnv(): IntrospectionClient {
  return createHttpIntrospectionClient({
    url:
      process.env.ACCOUNT_SERVICE_INTROSPECT_URL ??
      'http://account-service-svc:8080/internal/account/introspect',
    timeoutMs: envInt('ACCOUNT_SERVICE_INTROSPECT_TIMEOUT_MS', 2000),
  });
}
