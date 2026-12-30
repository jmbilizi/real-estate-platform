import { type Response, Router } from 'express';
import { z } from 'zod';
import { errorBody, listingContentSchema, listingInputSchema } from '@services/contracts';
import type { IntrospectionClient } from '../shared/account-introspection';
import type { Database } from '../shared/db';
import { asyncRoute } from '../shared/error-boundary';
import { accountIdOf, requireAccount } from '../shared/require-account';
import {
  closeListing,
  copyListing,
  createListing,
  findListing,
  listListings,
  saveListing,
  submitListing,
  type TransitionResult,
  type WriteResult,
} from './repository';

const NO_PROVIDER = errorBody('not_found', 'This account has no provider profile.');
const NO_LISTING = errorBody('not_found', 'The service does not exist.');
const LOCKED = errorBody('conflict', 'The service waits for staff. Edit it after the decision.');
const INVALID = errorBody('invalid_request', 'The service is not valid.');
const NOT_ON_PROFILE = errorBody('invalid_request', 'The category is not on the profile.');
const TOO_MANY = errorBody('invalid_request', 'A provider holds at most 25 services.');
const DURATION = errorBody(
  'invalid_request',
  'An offering of a booking category needs a duration.',
);
const WRONG_STATUS = errorBody('conflict', 'The service is not in a status for this action.');
const PROVIDER = errorBody('conflict', 'The provider is not approved yet.');
const CATEGORY = errorBody('conflict', 'The category is not in the approved copy of the provider.');
const id = z.uuid();

const sendTransition = (res: Response, result: TransitionResult): Response => {
  switch (result.kind) {
    case 'done':
      return res.status(200).json(result.listing);
    case 'not_found':
      return res.status(404).json(NO_LISTING);
    case 'locked':
      return res.status(409).json(LOCKED);
    case 'wrong_status':
      return res.status(409).json(WRONG_STATUS);
    case 'provider_not_approved':
      return res.status(409).json(PROVIDER);
    case 'category_not_approved':
      return res.status(409).json(CATEGORY);
  }
};

export interface ListingRouterDeps {
  pool: Database;
  introspection: IntrospectionClient;
}

/** Sends the answer of a write, with the status that fits it. */
export const sendWrite = (res: Response, result: WriteResult, created = false): Response => {
  switch (result.kind) {
    case 'saved':
      return res.status(created ? 201 : 200).json(result.listing);
    case 'no_provider':
      return res.status(404).json(NO_PROVIDER);
    case 'not_found':
      return res.status(404).json(NO_LISTING);
    case 'locked':
      return res.status(409).json(LOCKED);
    case 'category_not_on_profile':
      return res.status(400).json(NOT_ON_PROFILE);
    case 'limit':
      return res.status(400).json(TOO_MANY);
    case 'duration_required':
      return res.status(400).json(DURATION);
  }
};

/** Owner routes. The id of a service of another account gives 404. */
export function createListingRouter({ pool, introspection }: ListingRouterDeps): Router {
  const router = Router();
  const signedIn = requireAccount(introspection);
  const base = '/services/listings/me';

  router.get(
    base,
    signedIn,
    asyncRoute(async (_req, res) =>
      res.status(200).json({ listings: await listListings(pool, accountIdOf(res)) }),
    ),
  );

  router.post(
    base,
    signedIn,
    asyncRoute(async (req, res) => {
      const parsed = listingInputSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID);
      return sendWrite(res, await createListing(pool, accountIdOf(res), parsed.data), true);
    }),
  );

  router.get(
    `${base}/:id`,
    signedIn,
    asyncRoute(async (req, res) => {
      const key = id.safeParse(req.params.id);
      const listing = key.success ? await findListing(pool, accountIdOf(res), key.data) : null;
      return listing ? res.status(200).json(listing) : res.status(404).json(NO_LISTING);
    }),
  );

  router.put(
    `${base}/:id`,
    signedIn,
    asyncRoute(async (req, res) => {
      const key = id.safeParse(req.params.id);
      if (!key.success) return res.status(404).json(NO_LISTING);
      const parsed = listingContentSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID);
      return sendWrite(res, await saveListing(pool, accountIdOf(res), key.data, parsed.data));
    }),
  );

  const action = (name: 'submit' | 'close'): void => {
    router.post(
      `${base}/:id/${name}`,
      signedIn,
      asyncRoute(async (req, res) => {
        const key = id.safeParse(req.params.id);
        if (!key.success) return res.status(404).json(NO_LISTING);
        const run = name === 'submit' ? submitListing : closeListing;
        return sendTransition(res, await run(pool, accountIdOf(res), key.data));
      }),
    );
  };
  action('submit');
  action('close');

  router.post(
    `${base}/:id/copy`,
    signedIn,
    asyncRoute(async (req, res) => {
      const key = id.safeParse(req.params.id);
      if (!key.success) return res.status(404).json(NO_LISTING);
      return sendWrite(res, await copyListing(pool, accountIdOf(res), key.data), true);
    }),
  );

  return router;
}
