import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import axios from 'axios';
import {
  agentProfileSchema,
  buyerRequestsEnvelopeSchema,
  SIGN_IN_REQUIRED_BODY,
} from '@cribstop/property-contracts';
import { closePool, getPool } from '../src/db/pool';
import { complianceFixtureIds } from './support/fixture-ids';
import {
  bearerFor,
  setAccountRoles,
  setContact,
  setContactsDown,
  startIntrospectionStub,
  stopIntrospectionStub,
} from './support/introspection-stub';

/** "My requests" (#1077) against a real service and a real database. */

const fixtures = complianceFixtureIds();
const pool = () => getPool();
const as = (accountId: string, roles: string[] = ['User']) => ({
  headers: bearerFor(accountId, roles),
  validateStatus: () => true,
});
const staffId = randomUUID();
const staff = as(staffId, ['User', 'Admin']);

let stub: Server;

beforeAll(async () => {
  stub = await startIntrospectionStub();
});
afterAll(async () => {
  setContactsDown(false);
  await stopIntrospectionStub(stub);
  await closePool();
});

/** Sends a request through the public route, as a buyer does. */
async function send(buyer: string, message: string, listing = fixtures.sampleListingId) {
  const res = await axios.post(
    `/listings/${listing}/inquiries`,
    { kind: 'message', message, phone: '202-555-0143', consentToContact: true },
    as(buyer),
  );
  expect(res.status).toBe(201);
  return res.data.id as string;
}

async function list(buyer: string, query = '') {
  const res = await axios.get(`/requests${query}`, as(buyer));
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('private, no-store');
  return { ...buyerRequestsEnvelopeSchema.parse(res.data), text: JSON.stringify(res.data) };
}

async function createAgent(name: string) {
  const accountId = randomUUID();
  setAccountRoles(accountId, ['User', 'Agent']);
  setContact(accountId, { displayName: name, email: `${name.toLowerCase()}@e2e.example.com` });
  const res = await axios.post(
    '/staff/agents',
    { accountId, displayName: name, licenceNumber: `LIC-${name}`, licenceStates: ['ZZ'] },
    staff,
  );
  expect(res.status).toBe(201);
  return {
    accountId,
    profileId: agentProfileSchema.parse(res.data).id,
    as: as(accountId, ['User', 'Agent']),
  };
}

const ok = async (call: Promise<{ status: number }>) => expect((await call).status).toBe(200);
const move = (id: string, to: string, note?: string) =>
  ok(axios.post(`/staff/leads/${id}/transition`, { to, ...(note && { note }) }, staff));
const assign = (id: string, agentProfileId: string) =>
  ok(axios.post(`/staff/leads/${id}/assign`, { agentProfileId }, staff));

describe('access', () => {
  it('never shows a request of another account, also when both accounts share an email', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    setContact(a, { email: 'same@e2e.example.com' });
    setContact(b, { email: 'same@e2e.example.com' });
    const idA = await send(a, 'Secret text of A');
    const idB = await send(b, 'Secret text of B');

    const [mine, theirs] = [await list(a), await list(b)];
    expect(mine.results.map((r) => r.id)).toEqual([idA]);
    expect(mine.total).toBe(1);
    expect(mine.text).not.toContain('Secret text of B');
    expect(theirs.results.map((r) => r.id)).toEqual([idB]);
    expect(theirs.text).not.toContain('Secret text of A');

    expect(await list(randomUUID())).toMatchObject({ results: [], total: 0, pageCount: 0 });
  });

  it('answers 401 with no credential or a bad one', async () => {
    const anonymous = await axios.get('/requests', { validateStatus: () => true });
    expect(anonymous.status).toBe(401);
    expect(anonymous.data).toEqual(SIGN_IN_REQUIRED_BODY);
    expect(anonymous.headers['cache-control']).toBe('private, no-store');
    const bad = await axios.get('/requests', {
      headers: { Authorization: 'Bearer forged' },
      validateStatus: () => true,
    });
    expect(bad.status).toBe(401);
  });

  it('ignores an account header and rejects an account parameter', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    await send(a, 'Only for A');
    const spoofed = await axios.get('/requests', {
      headers: { ...bearerFor(b), 'X-Account-Id': a, 'X-User-Id': a },
    });
    expect(spoofed.data.total).toBe(0);
    for (const query of [`accountId=${a}`, `account_id=${a}`, `email=${a}@e2e.example.com`]) {
      expect((await axios.get(`/requests?${query}`, as(b))).status).toBe(400);
    }
  });

  it('answers the same for the id of another account and an id that does not exist', async () => {
    const theirs = await send(randomUUID(), 'Not yours');
    const missing = randomUUID();
    const other = as(randomUUID());
    const [a, b] = [
      await axios.get(`/requests/${theirs}`, other),
      await axios.get(`/requests/${missing}`, other),
    ];
    expect([a.status, b.status]).toEqual([404, 404]);
    expect(String(a.data).replace(theirs, '')).toBe(String(b.data).replace(missing, ''));
  });

  it('cannot hold a request with no account, so none can predate its account', async () => {
    await expect(
      pool().query(
        'INSERT INTO listing_inquiries (listing_id, kind, message) VALUES ($1, $2, $3)',
        [fixtures.sampleListingId, 'message', 'x'],
      ),
    ).rejects.toMatchObject({ code: '23502', column: 'account_id' });
  });
});

describe('list', () => {
  it('pages newest first and returns no phone or consent record', async () => {
    const buyer = randomUUID();
    const ids: string[] = [];
    for (const text of ['one', 'two', 'three']) ids.unshift(await send(buyer, text));
    const first = await list(buyer, '?pageSize=2');
    const second = await list(buyer, '?pageSize=2&page=2');
    expect(first).toMatchObject({ total: 3, pageCount: 2 });
    expect([...first.results, ...second.results].map((r) => r.id)).toEqual(ids);
    expect(first.results[0]).toMatchObject({
      kind: 'message',
      message: 'three',
      status: 'received',
    });
    expect(first.text).not.toMatch(/consent|202-555-0143|phone_text/);
  });

  it('keeps a withheld address withheld', async () => {
    const buyer = randomUUID();
    await send(buyer, 'Hello', fixtures.suppressedAddressListingId);
    const { results, text } = await list(buyer);
    expect(results[0]?.listing).toMatchObject({ address: null, latitude: null, longitude: null });
    expect(text).not.toContain(fixtures.suppressedAddressStreetLine);
    expect(results[0]?.listing?.propertyPath).not.toContain(fixtures.suppressedAddressStreetSlug);
  });

  it('returns no listing data for a home that no longer displays', async () => {
    const buyer = randomUUID();
    await pool().query(
      'INSERT INTO listing_inquiries (listing_id, kind, account_id) VALUES ($1, $2, $3)',
      [fixtures.suppressedListingId, 'tour_request', buyer],
    );
    const { results, text } = await list(buyer);
    expect(results[0]).toMatchObject({ kind: 'tour_request', message: null, listing: null });
    expect(text).not.toContain(fixtures.suppressedListingId);
  });
});

describe('status and agent', () => {
  it('shows the agent only from the accept, and never the decline or the staff note', async () => {
    const buyer = randomUUID();
    const id = await send(buyer, 'Tour please');
    const first = await createAgent('Declan');
    const second = await createAgent('Avery');
    const read = async () => {
      const body = await list(buyer);
      expect(body.text).not.toMatch(
        new RegExp(`Declan|no_capacity|internal remark|${staffId}|${second.accountId}`, 'i'),
      );
      return { status: body.results[0]?.status, agent: body.results[0]?.agent };
    };

    await move(id, 'verified', 'internal remark');
    await assign(id, first.profileId);
    expect(await read()).toEqual({ status: 'finding_agent', agent: null });
    await ok(axios.post(`/agent/leads/${id}/decline`, { reason: 'no_capacity' }, first.as));
    expect(await read()).toEqual({ status: 'finding_agent', agent: null });

    await assign(id, second.profileId);
    expect(await read()).toEqual({ status: 'finding_agent', agent: null });
    await ok(axios.post(`/agent/leads/${id}/accept`, {}, second.as));
    const accepted = {
      status: 'agent_accepted',
      agent: {
        name: 'Avery',
        licenceNumber: 'LIC-Avery',
        licenceStates: ['ZZ'],
        brokerage: 'Real Broker, LLC',
        email: 'avery@e2e.example.com',
      },
    };
    expect(await read()).toEqual(accepted);

    setContactsDown(true);
    expect(await read()).toEqual({ status: 'agent_accepted', agent: null });
    setContactsDown(false);

    await ok(axios.post(`/agent/leads/${id}/status`, { to: 'contacted' }, second.as));
    expect(await read()).toEqual(accepted);
    await ok(axios.post(`/agent/leads/${id}/status`, { to: 'under_contract' }, second.as));
    expect(await read()).toEqual({ ...accepted, status: 'under_contract' });
    await ok(axios.post(`/agent/leads/${id}/status`, { to: 'closed' }, second.as));
    expect(await read()).toEqual({ status: 'closed', agent: null });
  });

  it('hides an agent whose profile is no longer active', async () => {
    const buyer = randomUUID();
    const id = await send(buyer, 'Hi');
    const agent = await createAgent('Inactive');
    await move(id, 'verified');
    await assign(id, agent.profileId);
    await ok(axios.post(`/agent/leads/${id}/accept`, {}, agent.as));
    expect((await list(buyer)).results[0]?.agent?.name).toBe('Inactive');
    await ok(axios.patch(`/staff/agents/${agent.profileId}`, { active: false }, staff));
    expect((await list(buyer)).results[0]?.agent).toBeNull();
  });

  it('reads as Closed, with no reason, when staff mark the request as spam', async () => {
    const buyer = randomUUID();
    const id = await send(buyer, 'Hello there');
    await move(id, 'spam', 'internal remark');
    const { results, text } = await list(buyer);
    expect(results[0]).toMatchObject({ status: 'closed', agent: null });
    expect(text).not.toMatch(/spam|internal remark/i);
  });
});
