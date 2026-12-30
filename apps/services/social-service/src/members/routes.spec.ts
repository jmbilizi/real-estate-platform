import request from 'supertest';
import type { Group } from '@social/contracts';
import { createApp } from '../app';
import type { GroupRow, GroupsStore } from '../groups/store';
import type { PlaceDirectory, PlaceLookup } from '../places/property-places';
import type { IntrospectionClient, IntrospectionOutcome } from '../shared/account-introspection';
import type { MemberRecord, MembersStore } from './store';

const ACCOUNT = '0190a000-0000-7000-8000-00000000000a';
const KEY = 'md|bethesda|woodmont';
const URL_KEY = encodeURIComponent(KEY);
const WOODMONT: Group = { groupKey: KEY, kind: 'neighborhood', name: 'Woodmont, Bethesda' };
const AGENTS: GroupRow = {
  groupKey: 'aspiring-agents-dmv',
  kind: 'professional',
  name: 'Aspiring Agents DMV',
  summary: 'S.',
  open: true,
};

function setup(
  options: {
    outcome?: IntrospectionOutcome;
    lookup?: PlaceLookup;
    member?: MemberRecord | null;
    joinResult?: 'joined' | 'already' | 'limit';
    displayName?: string | null;
    row?: GroupRow | null;
  } = {},
) {
  const store: jest.Mocked<MembersStore> = {
    member: jest.fn().mockResolvedValue(options.member ?? null),
    setPublicName: jest.fn().mockResolvedValue(undefined),
    join: jest.fn().mockResolvedValue(options.joinResult ?? 'joined'),
    leave: jest.fn().mockResolvedValue(true),
  };
  const groups: jest.Mocked<GroupsStore> = {
    find: jest.fn().mockResolvedValue(options.row ?? null),
    listOpen: jest.fn().mockResolvedValue([]),
  };
  const places: PlaceDirectory = {
    lookup: jest
      .fn()
      .mockResolvedValue(
        options.lookup ?? { kind: 'found', placeKind: 'neighborhood', label: WOODMONT.name },
      ),
  };
  const introspection: IntrospectionClient = {
    introspect: async () =>
      options.outcome ?? { kind: 'account', accountId: ACCOUNT, roles: ['User'] },
  };
  const contacts = {
    lookup: async () =>
      new Map([
        [
          ACCOUNT,
          {
            accountId: ACCOUNT,
            displayName: options.displayName === undefined ? 'Jane Doe' : options.displayName,
            email: 'jane@example.com',
            emailConfirmed: true,
          },
        ],
      ]),
  };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    membersStore: store,
    groupsStore: groups,
    places,
    introspection,
    contacts,
  });
  return { store, groups, places, app: request(app) };
}

describe('members routes', () => {
  beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('answers 401 when signed out and 503 when account-service is down', async () => {
    expect((await setup({ outcome: { kind: 'signed-out' } }).app.get('/connect/me')).status).toBe(
      401,
    );
    const down = await setup({ outcome: { kind: 'unavailable' } }).app.get('/connect/me');
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('unavailable');
  });

  it('GET /connect/me gives a suggested name and no account id or email', async () => {
    const response = await setup().app.get('/connect/me');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      publicName: null,
      suggestedPublicName: 'Jane D.',
      groups: [],
      groupLimit: 20,
    });
    expect(JSON.stringify(response.body)).not.toMatch(/@|0190a000/);
  });

  it('PATCH /connect/me saves a valid name and refuses a bad one', async () => {
    const { app, store } = setup();
    expect((await app.patch('/connect/me').send({ publicName: 'Jane D.' })).status).toBe(200);
    expect(store.setPublicName).toHaveBeenCalledWith(ACCOUNT, 'Jane D.');
    expect((await app.patch('/connect/me').send({ publicName: 'jane@example.com' })).status).toBe(
      400,
    );
  });

  it('PUT joins a city or neighborhood and confirms the suggested name on the first join', async () => {
    const { app, store } = setup();
    const response = await app.put(`/connect/groups/${URL_KEY}/membership`).send({});
    expect(response.status).toBe(201);
    expect(store.join).toHaveBeenCalledWith(ACCOUNT, WOODMONT, 'Jane D.');
  });

  it('PUT stores the name that the member sends', async () => {
    const { app, store } = setup();
    await app.put(`/connect/groups/${URL_KEY}/membership`).send({ publicName: 'Jay D.' });
    expect(store.join).toHaveBeenCalledWith(ACCOUNT, WOODMONT, 'Jay D.');
  });

  it('PUT joins with no name when the account has no first name', async () => {
    const { app, store } = setup({ displayName: null });
    await app.put(`/connect/groups/${URL_KEY}/membership`).send({});
    expect(store.join).toHaveBeenCalledWith(ACCOUNT, WOODMONT, null);
  });

  it('PUT answers 200 with no lookup when the account had joined', async () => {
    const { app, places } = setup({ member: { publicName: 'Jane D.', groups: [WOODMONT] } });
    expect((await app.put(`/connect/groups/${URL_KEY}/membership`).send({})).status).toBe(200);
    expect(places.lookup).not.toHaveBeenCalled();
  });

  it('PUT answers 404 for an unknown city or neighborhood and 503 when property-service is down', async () => {
    expect(
      (
        await setup({ lookup: { kind: 'unknown' } }).app.put(
          `/connect/groups/${URL_KEY}/membership`,
        )
      ).status,
    ).toBe(404);
    const down = await setup({ lookup: { kind: 'unavailable' } }).app.put(
      `/connect/groups/${URL_KEY}/membership`,
    );
    expect(down.status).toBe(503);
  });

  it('PUT answers 404 for a key that cannot be a group, without a lookup', async () => {
    const { app, places } = setup();
    expect((await app.put('/connect/groups/nonsense/membership')).status).toBe(404);
    expect(places.lookup).not.toHaveBeenCalled();
  });

  it('PUT answers 409 at the limit', async () => {
    const response = await setup({ joinResult: 'limit' })
      .app.put(`/connect/groups/${URL_KEY}/membership`)
      .send({});
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('conflict');
  });

  it('DELETE leaves a group and answers 404 when the account was not a member', async () => {
    const { app, store } = setup();
    expect((await app.delete(`/connect/groups/${URL_KEY}/membership`)).status).toBe(204);
    store.leave.mockResolvedValue(false);
    expect((await app.delete(`/connect/groups/${URL_KEY}/membership`)).status).toBe(404);
  });

  it('no route creates a group', async () => {
    expect((await setup().app.post('/connect/groups').send({ name: 'x' })).status).toBe(404);
  });

  it('PUT joins a professional group from its row and does not call property-service', async () => {
    const { app, store, places } = setup({ row: AGENTS });
    const response = await app.put('/connect/groups/aspiring-agents-dmv/membership').send({});
    expect(response.status).toBe(201);
    expect(store.join).toHaveBeenCalledWith(
      ACCOUNT,
      { groupKey: 'aspiring-agents-dmv', kind: 'professional', name: 'Aspiring Agents DMV' },
      'Jane D.',
    );
    expect(places.lookup).not.toHaveBeenCalled();
  });

  it('PUT answers 404 for a slug with no row, without a call to property-service', async () => {
    const { app, places, store } = setup();
    expect((await app.put('/connect/groups/no-such-group/membership').send({})).status).toBe(404);
    expect((await app.put('/connect/groups/Bad_Slug/membership').send({})).status).toBe(404);
    expect(places.lookup).not.toHaveBeenCalled();
    expect(store.join).not.toHaveBeenCalled();
  });

  it('PUT answers 409 for a closed group and joins no one', async () => {
    const { app, store } = setup({ row: { ...AGENTS, open: false } });
    const response = await app.put('/connect/groups/aspiring-agents-dmv/membership').send({});
    expect(response.status).toBe(409);
    expect(store.join).not.toHaveBeenCalled();
  });

  it('GET /connect/groups is open to a signed-out caller', async () => {
    const { app, groups } = setup({ outcome: { kind: 'signed-out' } });
    groups.listOpen.mockResolvedValue([
      { groupKey: 'landlords', kind: 'professional', name: 'Landlords', summary: 'For landlords.' },
    ]);
    const response = await app.get('/connect/groups');
    expect(response.status).toBe(200);
    expect(response.body.groups).toEqual([
      { groupKey: 'landlords', kind: 'professional', name: 'Landlords', summary: 'For landlords.' },
    ]);
  });
});
