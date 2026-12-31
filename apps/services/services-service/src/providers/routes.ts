import { Router } from 'express';
import {
  credentialChangeSchema,
  credentialInputSchema,
  errorBody,
  providerInputSchema,
} from '@services/contracts';
import { z } from 'zod';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { accountIdOf, requireAccount } from '../shared/require-account';
import {
  addCredential,
  changeCredential,
  listCredentials,
  removeCredential,
} from './credentials-repository';
import { findProvider, saveProvider, submitProvider } from './repository';

const NO_PROVIDER = errorBody('not_found', 'This account has no provider profile.');
const LOCKED = errorBody('conflict', 'The profile waits for staff. Edit it after the decision.');
const RACE = errorBody('conflict', 'The profile was saved at the same time. Try again.');
const WRONG_STATUS = errorBody('conflict', 'This profile cannot be submitted in its status.');
const UNKNOWN_CATEGORY = errorBody('invalid_request', 'A category is not known.');
const CLOSED_CATEGORY = errorBody('invalid_request', 'A category is closed for providers.');
const TOO_MANY = errorBody('invalid_request', 'A provider holds at most 50 credentials.');
const NO_CREDENTIAL = errorBody('not_found', 'The credential does not exist.');
const NOT_ON_PROFILE = errorBody('invalid_request', 'The category is not on the profile.');
const INVALID_CREDENTIAL = errorBody('invalid_request', 'The credential is not valid.');
const duplicate = (error: unknown): boolean => (error as { code?: string }).code === '23505';

export interface ProviderRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
}

/** The owner routes. Only the account that owns the provider reaches it: the id is not in a path. */
export function createProviderRouter({ pool, introspection }: ProviderRouterDeps): Router {
  const router = Router();
  const signedIn = requireAccount(introspection);

  router.get(
    '/services/providers/me',
    signedIn,
    asyncRoute(async (_req, res) => {
      const provider = await findProvider(pool, accountIdOf(res));
      return provider ? res.status(200).json(provider) : res.status(404).json(NO_PROVIDER);
    }),
  );

  router.put(
    '/services/providers/me',
    signedIn,
    asyncRoute(async (req, res) => {
      const parsed = providerInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(errorBody('invalid_request', 'The profile is not valid.'));
      }
      try {
        const result = await saveProvider(pool, accountIdOf(res), parsed.data);
        if (result.kind === 'locked') return res.status(409).json(LOCKED);
        if (result.kind === 'unknown_category') return res.status(400).json(UNKNOWN_CATEGORY);
        if (result.kind === 'closed_category') return res.status(400).json(CLOSED_CATEGORY);
        return res.status(result.created ? 201 : 200).json(result.provider);
      } catch (error) {
        // Two first saves at the same time: the second one hits the unique account id.
        if (duplicate(error)) return res.status(409).json(RACE);
        throw error;
      }
    }),
  );

  router.post(
    '/services/providers/me/submit',
    signedIn,
    asyncRoute(async (_req, res) => {
      const result = await submitProvider(pool, accountIdOf(res));
      if (result.kind === 'not_found') return res.status(404).json(NO_PROVIDER);
      if (result.kind === 'wrong_status') return res.status(409).json(WRONG_STATUS);
      if (result.kind === 'missing_licence') {
        const names = result.categories.join(', ');
        return res
          .status(400)
          .json(errorBody('invalid_request', `A licence is missing for: ${names}.`));
      }
      return res.status(200).json(result.provider);
    }),
  );

  router.get(
    '/services/providers/me/credentials',
    signedIn,
    asyncRoute(async (_req, res) => {
      const credentials = await listCredentials(pool, accountIdOf(res));
      return credentials
        ? res.status(200).json({ credentials })
        : res.status(404).json(NO_PROVIDER);
    }),
  );

  router.post(
    '/services/providers/me/credentials',
    signedIn,
    asyncRoute(async (req, res) => {
      const parsed = credentialInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_CREDENTIAL);
      const result = await addCredential(pool, accountIdOf(res), parsed.data);
      if (result.kind === 'ok') return res.status(201).json(result.credential);
      if (result.kind === 'no_provider') return res.status(404).json(NO_PROVIDER);
      if (result.kind === 'locked') return res.status(409).json(LOCKED);
      return res.status(400).json(result.kind === 'limit' ? TOO_MANY : NOT_ON_PROFILE);
    }),
  );

  router.put(
    '/services/providers/me/credentials/:id',
    signedIn,
    asyncRoute(async (req, res) => {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) return res.status(404).json(NO_CREDENTIAL);
      const parsed = credentialChangeSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID_CREDENTIAL);
      const result = await changeCredential(pool, accountIdOf(res), id.data, parsed.data);
      if (result.kind === 'ok') return res.status(200).json(result.credential);
      return result.kind === 'locked'
        ? res.status(409).json(LOCKED)
        : res.status(404).json(NO_CREDENTIAL);
    }),
  );

  router.delete(
    '/services/providers/me/credentials/:id',
    signedIn,
    asyncRoute(async (req, res) => {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) return res.status(404).json(NO_CREDENTIAL);
      const result = await removeCredential(pool, accountIdOf(res), id.data);
      if (result === 'removed') return res.status(204).end();
      return result === 'locked'
        ? res.status(409).json(LOCKED)
        : res.status(404).json(NO_CREDENTIAL);
    }),
  );

  return router;
}
