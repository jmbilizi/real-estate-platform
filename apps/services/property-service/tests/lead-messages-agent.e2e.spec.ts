import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import axios from 'axios';
import {
  agentLeadsEnvelopeSchema,
  agentProfileSchema,
  buyerRequestsEnvelopeSchema,
  FORBIDDEN_BODY,
  LEAD_NOT_FOUND_BODY,
  leadThreadSchema,
} from '@cribstop/property-contracts';
import { closePool, getPool } from '../src/db/pool';
import { complianceFixtureIds } from './support/fixture-ids';
import {
  bearerFor,
  setAccountRoles,
  setContact,
  startIntrospectionStub,
  stopIntrospectionStub,
} from './support/introspection-stub';

/** The agent and staff side of the messages on a request (#1091), on a real database. */

const fixtures = complianceFixtureIds();
const pool = () => getPool();
const as = (accountId: string, roles: string[] = ['User']) => ({
  headers: bearerFor(accountId, roles),
  validateStatus: () => true,
});
const staff = as(randomUUID(), ['User', 'Admin']);

let stub: Server;
beforeAll(async () => {
  stub = await startIntrospectionStub();
});
afterAll(async () => {
  await stopIntrospectionStub(stub);
  await closePool();
});

interface Agent {
  accountId: string;
  profileId: string;
  as: ReturnType<typeof as>;
}

async function createAgent(name: string): Promise<Agent> {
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
const move = (id: string, to: string) =>
  ok(axios.post(`/staff/leads/${id}/transition`, { to }, staff));
const assign = (id: string, agent: Agent) =>
  ok(axios.post(`/staff/leads/${id}/assign`, { agentProfileId: agent.profileId }, staff));
const accept = (id: string, agent: Agent) =>
  ok(axios.post(`/agent/leads/${id}/accept`, undefined, agent.as));

async function acceptedRequest(buyer: string, agent: Agent) {
  const sent = await axios.post(
    `/listings/${fixtures.sampleListingId}/inquiries`,
    { kind: 'message', message: 'Hello', phone: '202-555-0143', consentToContact: true },
    as(buyer),
  );
  expect(sent.status).toBe(201);
  const id = sent.data.id as string;
  await move(id, 'verified');
  await assign(id, agent);
  await accept(id, agent);
  return id;
}

const agentThread = async (agent: Agent, id: string) => {
  const res = await axios.get(`/agent/leads/${id}/messages`, agent.as);
  expect(res.status).toBe(200);
  return leadThreadSchema.parse(res.data);
};
const agentSend = (agent: Agent, id: string, body: string) =>
  axios.post(`/agent/leads/${id}/messages`, { body }, agent.as);
const buyerSend = (buyer: string, id: string, body: string) =>
  axios.post(`/requests/${id}/messages`, { body }, as(buyer));
const buyerThread = async (buyer: string, id: string) =>
  leadThreadSchema.parse((await axios.get(`/requests/${id}/messages`, as(buyer))).data);
const buyerUnread = async (buyer: string, id: string) => {
  const list = buyerRequestsEnvelopeSchema.parse((await axios.get('/requests', as(buyer))).data);
  return list.results.find((r) => r.id === id)?.unreadMessages;
};
const agentUnread = async (agent: Agent, id: string) => {
  const list = agentLeadsEnvelopeSchema.parse((await axios.get('/agent/leads', agent.as)).data);
  return list.results.find((r) => r.id === id)?.unreadMessages;
};

describe('agent messages', () => {
  it('lets the buyer and the agent talk, with unread counts that a read clears', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Talk');
    const id = await acceptedRequest(buyer, agent);

    expect((await agentSend(agent, id, 'Welcome')).status).toBe(201);
    expect(await buyerUnread(buyer, id)).toBe(1);
    expect(await agentUnread(agent, id)).toBe(0);
    expect((await buyerSend(buyer, id, 'Thanks')).status).toBe(201);
    expect((await buyerSend(buyer, id, 'One more')).status).toBe(201);
    expect(await agentUnread(agent, id)).toBe(2);

    expect((await agentThread(agent, id)).messages.map((m) => m.sender)).toEqual([
      'agent',
      'buyer',
      'buyer',
    ]);
    expect(await agentUnread(agent, id)).toBe(0);
    expect(await buyerUnread(buyer, id)).toBe(1);
    await buyerThread(buyer, id);
    expect(await buyerUnread(buyer, id)).toBe(0);
  });

  it('takes no agent text before the accept, and none from an agent of another lead', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Before');
    const other = await createAgent('Other');
    const sent = await axios.post(
      `/listings/${fixtures.sampleListingId}/inquiries`,
      { kind: 'message', message: 'Hello', phone: '202-555-0143', consentToContact: true },
      as(buyer),
    );
    const id = sent.data.id as string;
    await move(id, 'verified');
    await assign(id, agent);
    expect((await agentSend(agent, id, 'Too early')).status).toBe(409);

    await accept(id, agent);
    for (const call of [
      axios.get(`/agent/leads/${id}/messages`, other.as),
      agentSend(other, id, 'Not mine'),
    ]) {
      const res = await call;
      expect(res.status).toBe(404);
      expect(res.data).toEqual(LEAD_NOT_FOUND_BODY);
    }
    const plain = await axios.get(`/agent/leads/${id}/messages`, as(buyer));
    expect(plain.status).toBe(403);
    expect(plain.data).toEqual(FORBIDDEN_BODY);
  });

  it('cuts a former agent off at once, and shows a new agent only the new assignment', async () => {
    const buyer = randomUUID();
    const first = await createAgent('Former');
    const second = await createAgent('Newer');
    const id = await acceptedRequest(buyer, first);
    await buyerSend(buyer, id, 'For the first agent');
    await agentSend(first, id, 'From the first agent');

    await ok(axios.post(`/staff/leads/${id}/unassign`, { note: 'Agent unavailable.' }, staff));
    for (const res of [
      await axios.get(`/agent/leads/${id}/messages`, first.as),
      await agentSend(first, id, 'Late'),
    ]) {
      expect(res.status).toBe(404);
    }

    await assign(id, second);
    await accept(id, second);
    expect((await agentThread(second, id)).messages).toEqual([]);
    await buyerSend(buyer, id, 'For the second agent');
    await agentSend(second, id, 'From the second agent');
    expect((await agentThread(second, id)).messages.map((m) => m.body)).toEqual([
      'For the second agent',
      'From the second agent',
    ]);
    expect((await axios.get(`/agent/leads/${id}/messages`, first.as)).status).toBe(404);
    expect((await buyerThread(buyer, id)).messages).toHaveLength(4);
  });

  it('tells the agent that the buyer ended the talk, and stops the agent from writing', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Stopped');
    const id = await acceptedRequest(buyer, agent);
    await buyerSend(buyer, id, 'Bye');
    expect((await axios.post(`/requests/${id}/messages/end`, undefined, as(buyer))).status).toBe(
      204,
    );
    const thread = await agentThread(agent, id);
    expect(thread.state).toBe('ended');
    expect(thread.messages).toHaveLength(1);
    expect((await agentSend(agent, id, 'Wait')).status).toBe(409);
  });

  it('lets staff read a thread, and writes one audit row for each read', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Audited');
    const id = await acceptedRequest(buyer, agent);
    await buyerSend(buyer, id, 'Audit me');
    const count = async () =>
      Number(
        (
          await pool().query<{ n: string }>(
            "SELECT count(*) AS n FROM lead_access_audit WHERE lead_id = $1 AND actor_role = 'Admin'",
            [id],
          )
        ).rows[0]?.n,
      );
    const before = await count();
    const res = await axios.get(`/staff/leads/${id}/messages`, staff);
    expect(res.status).toBe(200);
    expect(leadThreadSchema.parse(res.data).messages.map((m) => m.body)).toEqual(['Audit me']);
    expect(await count()).toBe(before + 1);
    expect(await agentUnread(agent, id)).toBe(1);

    const denied = await axios.get(`/staff/leads/${id}/messages`, as(buyer));
    expect(denied.status).toBe(403);
    expect(await count()).toBe(before + 1);
    expect((await axios.get(`/staff/leads/${randomUUID()}/messages`, staff)).status).toBe(404);
  });
});
