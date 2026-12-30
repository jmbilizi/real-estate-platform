import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import axios from 'axios';
import {
  agentProfileSchema,
  LEAD_MESSAGE_MAX_LENGTH,
  LEAD_NOT_FOUND_BODY,
  leadMessageSchema,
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

/** The buyer side of the messages on a request (#1091), on a real service and database. */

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
  return { accountId, profileId: agentProfileSchema.parse(res.data).id };
}

const ok = async (call: Promise<{ status: number }>) => expect((await call).status).toBe(200);
const move = (id: string, to: string) =>
  ok(axios.post(`/staff/leads/${id}/transition`, { to }, staff));

/** A request that reached `assigned`. */
async function assignedRequest(buyer: string, agent: { profileId: string }) {
  const sent = await axios.post(
    `/listings/${fixtures.sampleListingId}/inquiries`,
    { kind: 'message', message: 'Hello', phone: '202-555-0143', consentToContact: true },
    as(buyer),
  );
  expect(sent.status).toBe(201);
  const id = sent.data.id as string;
  await move(id, 'verified');
  await ok(axios.post(`/staff/leads/${id}/assign`, { agentProfileId: agent.profileId }, staff));
  return id;
}

const accept = (id: string, agent: { accountId: string }) =>
  ok(axios.post(`/agent/leads/${id}/accept`, undefined, as(agent.accountId, ['User', 'Agent'])));

const thread = async (buyer: string, id: string) => {
  const res = await axios.get(`/requests/${id}/messages`, as(buyer));
  expect(res.status).toBe(200);
  expect(res.headers['cache-control']).toBe('private, no-store');
  return leadThreadSchema.parse(res.data);
};
const post = (buyer: string, id: string, body: unknown) =>
  axios.post(`/requests/${id}/messages`, body, as(buyer));

describe('buyer messages', () => {
  it('takes no message before the agent accepts', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Early');
    const id = await assignedRequest(buyer, agent);
    expect((await thread(buyer, id)).state).toBe('read_only');
    expect((await post(buyer, id, { body: 'Too early' })).status).toBe(409);
  });

  it('stores a message after the accept and reads it back', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Accepted');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);

    const sent = await post(buyer, id, { body: '  Is the roof new?  ' });
    expect(sent.status).toBe(201);
    expect(leadMessageSchema.parse(sent.data)).toMatchObject({
      sender: 'buyer',
      body: '  Is the roof new?  ',
    });
    const read = await thread(buyer, id);
    expect(read.state).toBe('open');
    expect(read.messages.map((m) => [m.sender, m.body])).toEqual([
      ['buyer', '  Is the roof new?  '],
    ]);
  });

  it('rejects a blank text, a text over the limit, an extra key and no credential', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Strict');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);

    expect((await post(buyer, id, { body: '   ' })).status).toBe(400);
    expect((await post(buyer, id, { body: 'x'.repeat(LEAD_MESSAGE_MAX_LENGTH + 1) })).status).toBe(
      400,
    );
    expect((await post(buyer, id, { body: 'Hi', senderRole: 'agent' })).status).toBe(400);
    expect((await post(buyer, id, { body: 'x'.repeat(LEAD_MESSAGE_MAX_LENGTH) })).status).toBe(201);
    const anonymous = await axios.post(
      `/requests/${id}/messages`,
      { body: 'Hi' },
      { validateStatus: () => true },
    );
    expect(anonymous.status).toBe(401);
  });

  it('answers 404 to a third account, the same as for an unknown id', async () => {
    const buyer = randomUUID();
    const stranger = randomUUID();
    const agent = await createAgent('Private');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);
    await post(buyer, id, { body: 'Private text' });

    for (const target of [id, randomUUID(), 'not-an-id']) {
      const get = await axios.get(`/requests/${target}/messages`, as(stranger));
      const send = await post(stranger, target, { body: 'Hi' });
      const end = await axios.post(`/requests/${target}/messages/end`, undefined, as(stranger));
      for (const res of [get, send, end]) {
        expect(res.status).toBe(404);
        expect(res.data).toEqual(LEAD_NOT_FOUND_BODY);
      }
    }
    const rows = await pool().query('SELECT count(*) AS n FROM lead_messages WHERE lead_id = $1', [
      id,
    ]);
    expect(rows.rows[0].n).toBe('1');
  });

  it('shows the buyer the texts of every assignment', async () => {
    const buyer = randomUUID();
    const first = await createAgent('First');
    const second = await createAgent('Second');
    const id = await assignedRequest(buyer, first);
    await accept(id, first);
    await post(buyer, id, { body: 'To the first agent' });
    await move(id, 'verified');
    await ok(axios.post(`/staff/leads/${id}/assign`, { agentProfileId: second.profileId }, staff));
    expect((await thread(buyer, id)).state).toBe('read_only');
    await accept(id, second);
    await post(buyer, id, { body: 'To the second agent' });

    const read = await thread(buyer, id);
    expect(read.state).toBe('open');
    expect(read.messages.map((m) => m.body)).toEqual(['To the first agent', 'To the second agent']);
  });

  it('ends the talk, once, and keeps the texts', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Ended');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);
    await post(buyer, id, { body: 'Before the end' });

    for (let i = 0; i < 2; i += 1) {
      const end = await axios.post(`/requests/${id}/messages/end`, undefined, as(buyer));
      expect(end.status).toBe(204);
    }
    const read = await thread(buyer, id);
    expect(read.state).toBe('ended');
    expect(read.messages).toHaveLength(1);
    expect((await post(buyer, id, { body: 'After the end' })).status).toBe(409);
  });

  it('reads a closed request, and takes no text', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Closed');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);
    await post(buyer, id, { body: 'Last text' });
    await ok(
      axios.post(
        `/agent/leads/${id}/status`,
        { to: 'contacted' },
        as(agent.accountId, ['User', 'Agent']),
      ),
    );
    await ok(
      axios.post(
        `/agent/leads/${id}/status`,
        { to: 'closed' },
        as(agent.accountId, ['User', 'Agent']),
      ),
    );

    const read = await thread(buyer, id);
    expect(read.state).toBe('read_only');
    expect(read.messages).toHaveLength(1);
    expect((await post(buyer, id, { body: 'Late' })).status).toBe(409);
    const end = await axios.post(`/requests/${id}/messages/end`, undefined, as(buyer));
    expect(end.status).toBe(409);
  });

  it('limits the texts of one sender on one request to 60 an hour', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Limit');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);
    const assignment = await pool().query<{ id: string }>(
      'SELECT id FROM lead_assignments WHERE lead_id = $1 AND ended_at IS NULL',
      [id],
    );
    await pool().query(
      `INSERT INTO lead_messages (lead_id, assignment_id, sender_role, sender_account_id, body)
       SELECT $1, $2, 'buyer', $3, 'filler' FROM generate_series(1, 60)`,
      [id, assignment.rows[0]?.id, buyer],
    );
    const res = await post(buyer, id, { body: 'One too many' });
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
  });

  it('keeps every row append-only', async () => {
    const buyer = randomUUID();
    const agent = await createAgent('Append');
    const id = await assignedRequest(buyer, agent);
    await accept(id, agent);
    const sent = await post(buyer, id, { body: 'Fixed text' });
    await expect(
      pool().query('UPDATE lead_messages SET body = $2 WHERE id = $1', [sent.data.id, 'Changed']),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool().query('DELETE FROM lead_messages WHERE id = $1', [sent.data.id]),
    ).rejects.toThrow(/append-only/);
  });
});
