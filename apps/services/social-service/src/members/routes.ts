import { Router } from 'express';
import {
  errorBody,
  joinPlaceRequestSchema,
  MAX_JOINED_PLACES,
  type MemberResponse,
  NOT_FOUND_BODY,
  UNAVAILABLE_BODY,
  updateMemberRequestSchema,
} from '@social/contracts';
import { parsePlaceKey } from '../places/place-key';
import type { PlaceDirectory } from '../places/property-places';
import type { ContactsClient } from '../shared/account-contacts';
import type { IntrospectionClient } from '../shared/account-introspection';
import { callerOf, requireAccount } from '../shared/caller';
import { asyncRoute } from '../shared/error-boundary';
import { suggestPublicName } from './public-name';
import type { MembersStore } from './store';

export interface MembersDeps {
  store: MembersStore;
  places: PlaceDirectory;
  introspection: IntrospectionClient;
  contacts: ContactsClient;
}

const INVALID = (message: string): ReturnType<typeof errorBody> =>
  errorBody('invalid_request', message);
const LIMIT_BODY = errorBody('conflict', `An account can join up to ${MAX_JOINED_PLACES} places.`);

/** `GET /connect/me`, `PATCH /connect/me`, `PUT` and `DELETE /connect/places/:placeKey/membership`. */
export function createMembersRouter(deps: MembersDeps): Router {
  const router = Router();
  const signedIn = requireAccount(deps.introspection);

  async function suggestion(accountId: string): Promise<string | null> {
    const contact = (await deps.contacts.lookup([accountId])).get(accountId);
    return suggestPublicName(contact?.displayName);
  }

  router.get(
    '/connect/me',
    signedIn,
    asyncRoute(async (_req, res) => {
      const { accountId } = callerOf(res);
      const member = await deps.store.member(accountId);
      const body: MemberResponse = {
        publicName: member?.publicName ?? null,
        suggestedPublicName: await suggestion(accountId),
        places: member?.places ?? [],
        placeLimit: MAX_JOINED_PLACES,
      };
      return res.status(200).json(body);
    }),
  );

  router.patch(
    '/connect/me',
    signedIn,
    asyncRoute(async (req, res) => {
      const parsed = updateMemberRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json(INVALID('publicName is not valid.'));
      await deps.store.setPublicName(callerOf(res).accountId, parsed.data.publicName);
      return res.status(200).json({ publicName: parsed.data.publicName });
    }),
  );

  router.put(
    '/connect/places/:placeKey/membership',
    signedIn,
    asyncRoute(async (req, res) => {
      const placeKey = req.params['placeKey'] ?? '';
      if (parsePlaceKey(placeKey) === null) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = joinPlaceRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json(INVALID('publicName is not valid.'));

      const { accountId } = callerOf(res);
      const existing = await deps.store.member(accountId);
      if (existing?.places.some((place) => place.placeKey === placeKey)) {
        return res.status(200).json({ joined: true });
      }
      const found = await deps.places.lookup(placeKey);
      if (found.kind === 'unavailable') {
        return res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
      }
      if (found.kind === 'unknown') return res.status(404).json(NOT_FOUND_BODY);

      // The first join confirms the name. The member may send its own, else the suggestion applies.
      const publicName =
        existing?.publicName ?? parsed.data.publicName ?? (await suggestion(accountId));
      const result = await deps.store.join(
        accountId,
        { placeKey, kind: found.placeKind, label: found.label },
        publicName,
      );
      if (result === 'limit') return res.status(409).json(LIMIT_BODY);
      return res.status(result === 'joined' ? 201 : 200).json({ joined: true });
    }),
  );

  router.delete(
    '/connect/places/:placeKey/membership',
    signedIn,
    asyncRoute(async (req, res) => {
      const left = await deps.store.leave(callerOf(res).accountId, req.params['placeKey'] ?? '');
      return left ? res.status(204).end() : res.status(404).json(NOT_FOUND_BODY);
    }),
  );

  return router;
}
