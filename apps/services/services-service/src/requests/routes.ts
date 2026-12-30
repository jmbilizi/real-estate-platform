import { Router } from 'express';
import {
  CONSENT_WORDINGS,
  errorBody,
  FORBIDDEN_BODY,
  NOT_FOUND_BODY,
  requestInputSchema,
} from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { accountIdOf, emailOf, requireAccount } from '../shared/require-account';
import { type RequestLimits } from './limits';
import { createRequest } from './repository';

const BAD_INPUT = errorBody('invalid_request', 'The brief is not valid.');
const BAD_CONSENT = errorBody('invalid_request', 'The consent wording is not a known version.');
const WRONG_CATEGORY = errorBody('invalid_request', 'This professional does not offer this job.');
const CONFIRM_EMAIL = errorBody('forbidden', 'Confirm your email address before you send a brief.');
const OWN_PROFILE = errorBody('forbidden', 'You cannot send a brief to your own profile.');
const ALREADY_OPEN = errorBody(
  'conflict',
  'You already have an open request to this professional for this job and home.',
);
const TOO_MANY = errorBody('rate_limited', 'You sent many requests today. Try again tomorrow.');
const BUSY = errorBody('rate_limited', 'This professional has many requests today. Try later.');

export interface RequestRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
  limits: RequestLimits;
}

/**
 * The consumer routes. The caller and the email come from the verified token. The body never
 * names them. Do not log the body: it holds personal text.
 */
export function createRequestRouter({ pool, introspection, limits }: RequestRouterDeps): Router {
  const router = Router();
  const signedIn = requireAccount(introspection);

  router.post(
    '/requests',
    signedIn,
    asyncRoute(async (req, res) => {
      const parsed = requestInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(BAD_INPUT);
      if (!(parsed.data.consentVersion in CONSENT_WORDINGS)) {
        return res.status(400).json(BAD_CONSENT);
      }
      const { email, confirmed } = emailOf(res);
      if (!confirmed || !email) return res.status(403).json(CONFIRM_EMAIL);

      const outcome = await createRequest(pool, {
        accountId: accountIdOf(res),
        email,
        input: parsed.data,
        limits,
      });
      switch (outcome.kind) {
        case 'created':
          return res.status(201).json(outcome.request);
        case 'no_professional':
          return res.status(404).json(NOT_FOUND_BODY);
        case 'own_profile':
          return res.status(403).json(OWN_PROFILE);
        case 'wrong_category':
          return res.status(400).json(WRONG_CATEGORY);
        case 'already_open':
          return res.status(409).json(ALREADY_OPEN);
        case 'account_limit':
          return res.set('Retry-After', '3600').status(429).json(TOO_MANY);
        case 'professional_limit':
          return res.set('Retry-After', '3600').status(429).json(BUSY);
        default:
          return res.status(403).json(FORBIDDEN_BODY);
      }
    }),
  );

  return router;
}
