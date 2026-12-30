import { Router } from 'express';
import { errorBody, profileInputSchema } from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { accountIdOf, requireAccount } from '../shared/require-account';
import { findProfile, saveProfile, submitProfile } from './repository';

const NO_PROFILE = errorBody('not_found', 'This account has no profile.');
const LOCKED = errorBody('conflict', 'The profile waits for staff. Edit it after the decision.');
const RACE = errorBody('conflict', 'The profile was saved at the same time. Try again.');
const WRONG_STATE = errorBody('conflict', 'This profile cannot be submitted in its state.');
const duplicate = (error: unknown): boolean => (error as { code?: string }).code === '23505';

export interface ProfileRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
}

/** The owner routes. Only the account that owns the profile reaches it: the id is never in a path. */
export function createProfileRouter({ pool, introspection }: ProfileRouterDeps): Router {
  const router = Router();
  const signedIn = requireAccount(introspection);

  router.get(
    '/profiles/me',
    signedIn,
    asyncRoute(async (_req, res) => {
      const profile = await findProfile(pool, accountIdOf(res));
      return profile ? res.status(200).json(profile) : res.status(404).json(NO_PROFILE);
    }),
  );

  router.put(
    '/profiles/me',
    signedIn,
    asyncRoute(async (req, res) => {
      const parsed = profileInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json(errorBody('invalid_request', 'The profile is not valid.'));
      }
      try {
        const result = await saveProfile(pool, accountIdOf(res), parsed.data);
        if (result.kind === 'locked') return res.status(409).json(LOCKED);
        return res.status(result.created ? 201 : 200).json(result.profile);
      } catch (error) {
        // Two first saves at the same time: the second one hits the unique account id.
        if (duplicate(error)) return res.status(409).json(RACE);
        throw error;
      }
    }),
  );

  router.post(
    '/profiles/me/submit',
    signedIn,
    asyncRoute(async (_req, res) => {
      const result = await submitProfile(pool, accountIdOf(res));
      if (result.kind === 'not_found') return res.status(404).json(NO_PROFILE);
      if (result.kind === 'wrong_state') return res.status(409).json(WRONG_STATE);
      return res.status(200).json(result.profile);
    }),
  );

  return router;
}
