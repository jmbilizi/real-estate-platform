import { Router } from 'express';
import {
  errorBody,
  type Group,
  joinGroupRequestSchema,
  MAX_JOINED_GROUPS,
  type MemberResponse,
  NOT_FOUND_BODY,
  UNAVAILABLE_BODY,
  updateMemberRequestSchema,
} from '@social/contracts';
import { isLocalKey, isValidGroupKey } from '../groups/group-key';
import type { GroupsStore } from '../groups/store';
import type { PlaceDirectory } from '../places/property-places';
import type { ContactsClient } from '../shared/account-contacts';
import type { IntrospectionClient } from '../shared/account-introspection';
import { callerOf, requireAccount } from '../shared/caller';
import { asyncRoute } from '../shared/error-boundary';
import { suggestPublicName } from './public-name';
import type { MembersStore } from './store';

export interface MembersDeps {
  store: MembersStore;
  groups: GroupsStore;
  places: PlaceDirectory;
  introspection: IntrospectionClient;
  contacts: ContactsClient;
}

const INVALID = (message: string): ReturnType<typeof errorBody> =>
  errorBody('invalid_request', message);
const LIMIT_BODY = errorBody('conflict', `An account can join up to ${MAX_JOINED_GROUPS} groups.`);
const CLOSED_BODY = errorBody('conflict', 'This group is closed. It takes no new members.');

/** `GET /connect/me`, `PATCH /connect/me`, `PUT` and `DELETE /connect/groups/:groupKey/membership`. */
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
        groups: member?.groups ?? [],
        groupLimit: MAX_JOINED_GROUPS,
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
    '/connect/groups/:groupKey/membership',
    signedIn,
    asyncRoute(async (req, res) => {
      const groupKey = req.params['groupKey'] ?? '';
      if (!isValidGroupKey(groupKey)) return res.status(404).json(NOT_FOUND_BODY);
      const parsed = joinGroupRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json(INVALID('publicName is not valid.'));

      const { accountId } = callerOf(res);
      const existing = await deps.store.member(accountId);
      if (existing?.groups.some((group) => group.groupKey === groupKey)) {
        return res.status(200).json({ joined: true });
      }

      // A row decides. A city or neighborhood without a row needs property-service. A professional
      // or topic slug without a row is unknown, and property-service is not called.
      let group: Group;
      const row = await deps.groups.find(groupKey);
      if (row !== null) {
        if (!row.open) return res.status(409).json(CLOSED_BODY);
        group = { groupKey, kind: row.kind, name: row.name };
      } else if (isLocalKey(groupKey)) {
        const found = await deps.places.lookup(groupKey);
        if (found.kind === 'unavailable') {
          return res.set('Retry-After', '2').status(503).json(UNAVAILABLE_BODY);
        }
        if (found.kind === 'unknown') return res.status(404).json(NOT_FOUND_BODY);
        group = { groupKey, kind: found.placeKind, name: found.label };
      } else {
        return res.status(404).json(NOT_FOUND_BODY);
      }

      // The first join confirms the name. The member may send its own, else the suggestion applies.
      const publicName =
        existing?.publicName ?? parsed.data.publicName ?? (await suggestion(accountId));
      const result = await deps.store.join(accountId, group, publicName);
      if (result === 'limit') return res.status(409).json(LIMIT_BODY);
      return res.status(result === 'joined' ? 201 : 200).json({ joined: true });
    }),
  );

  router.delete(
    '/connect/groups/:groupKey/membership',
    signedIn,
    asyncRoute(async (req, res) => {
      const left = await deps.store.leave(callerOf(res).accountId, req.params['groupKey'] ?? '');
      return left ? res.status(204).end() : res.status(404).json(NOT_FOUND_BODY);
    }),
  );

  return router;
}
