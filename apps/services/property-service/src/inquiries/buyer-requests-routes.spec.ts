import request from 'supertest';
import {
  buyerRequestsEnvelopeSchema,
  LEAD_STATUSES,
  REQUESTS_UNAVAILABLE_BODY,
  SIGN_IN_REQUIRED_BODY,
} from '@cribstop/property-contracts';
import { createApp } from '../app';
import type { ReadPool } from '../listings/repository';
import { cardDbRowFixture } from '../listings/test-fixtures';
import type { ContactsClient } from './account-contacts';
import type { IntrospectionClient } from './account-introspection';

/** "My requests" (#1077) against a fake pool that records each statement. */

const CALLER = '0190a000-0000-7000-8000-00000000000a';
const AGENT = '0190a000-0000-7000-8000-00000000000b';
const REQUEST = '0190a000-0000-7000-8000-0000000000e1';
const card = cardDbRowFixture();

const introspection: IntrospectionClient = {
  resolveAccountId: () => Promise.resolve(CALLER),
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: REQUEST,
  listing_id: card.id,
  kind: 'message',
  created_at: new Date('2026-12-01T10:00:00.000Z'),
  message: 'Is it still available?',
  status: 'accepted',
  unread_messages: '0',
  agent_account_id: AGENT,
  agent_name: 'Alex Agent',
  licence_number: 'MD-1',
  licence_states: ['MD', 'DC'],
  brokerage: 'Real Broker, LLC',
  ...overrides,
});

function createPool(rows: unknown[], cards: unknown[] = [card]) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const query = <T>(sql: string, values: unknown[] = []): Promise<{ rows: T[] }> => {
    calls.push({ sql, values });
    if (sql.includes('count(*)')) {
      return Promise.resolve({ rows: [{ count: String(rows.length) }] as T[] });
    }
    return Promise.resolve({
      rows: (sql.includes('listing_search_v') ? cards : rows) as T[],
    });
  };
  const pool: ReadPool = {
    query,
    connect: () => Promise.resolve({ query, release: () => undefined }),
  };
  return { pool, calls };
}

const contactsUp = (asked: string[][] = []): ContactsClient => ({
  lookup: (ids) => {
    asked.push([...ids]);
    return Promise.resolve(
      new Map(
        ids.map((accountId) => [
          accountId,
          { accountId, displayName: 'X', email: 'alex@example.com', emailConfirmed: true },
        ]),
      ),
    );
  },
});
const contactsDown: ContactsClient = { lookup: () => Promise.resolve(new Map()) };

async function read(rows: unknown[], contacts = contactsUp(), cards?: unknown[]) {
  const { pool } = createPool(rows, cards);
  const response = await request(createApp({ pool, introspection, contacts })).get('/requests');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-store');
  return { ...buyerRequestsEnvelopeSchema.parse(response.body), text: response.text };
}

describe('GET /requests: access', () => {
  it('answers 401 to a signed-out caller and runs no SQL', async () => {
    const { pool, calls } = createPool([row()]);
    const response = await request(
      createApp({ pool, introspection: { resolveAccountId: () => Promise.resolve(null) } }),
    ).get('/requests');
    expect(response.status).toBe(401);
    expect(response.body).toEqual(SIGN_IN_REQUIRED_BODY);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(calls).toEqual([]);
  });

  it('answers a retryable 503 when account-service gives no answer, and runs no SQL', async () => {
    const { pool, calls } = createPool([row()]);
    const down: IntrospectionClient = {
      resolveAccountId: () => Promise.resolve(null),
      introspect: () => Promise.resolve({ kind: 'unavailable' }),
    };
    const response = await request(createApp({ pool, introspection: down })).get('/requests');
    expect(response.status).toBe(503);
    expect(response.body).toEqual(REQUESTS_UNAVAILABLE_BODY);
    expect(response.headers['retry-after']).toBe('2');
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(calls).toEqual([]);
  });

  it('scopes each read of requests to the account of the credential', async () => {
    const { pool, calls } = createPool([row()]);
    await request(createApp({ pool, introspection, contacts: contactsUp() }))
      .get('/requests?page=3&pageSize=10')
      .set('X-Account-Id', AGENT);
    const reads = calls.filter((c) => c.sql.includes('listing_inquiries'));
    expect(reads).toHaveLength(2);
    for (const { sql, values } of reads) {
      expect(sql).toMatch(/WHERE (i\.)?account_id = \$1/);
      expect(values[0]).toBe(CALLER);
    }
    expect(reads.find((c) => c.sql.includes('LIMIT'))?.values).toEqual([CALLER, 10, 20]);
  });

  it.each(['accountId=x', 'email=a@b.co', `id=${REQUEST}`, 'pageSize=101'])(
    'rejects %s with 400 and runs no SQL',
    async (query) => {
      const { pool, calls } = createPool([row()]);
      const response = await request(createApp({ pool, introspection })).get(`/requests?${query}`);
      expect(response.status).toBe(400);
      expect(calls).toEqual([]);
    },
  );

  it('has no route by id', async () => {
    const { pool } = createPool([row()]);
    const response = await request(createApp({ pool, introspection })).get(`/requests/${REQUEST}`);
    expect(response.status).toBe(404);
  });
});

describe('GET /requests: body', () => {
  it('returns the request, the masked card and the agent', async () => {
    const body = await read([row()]);
    expect(body).toMatchObject({ total: 1, page: 1, pageSize: 20, pageCount: 1 });
    expect(body.results[0]).toMatchObject({
      id: REQUEST,
      kind: 'message',
      sentAt: '2026-12-01T10:00:00.000Z',
      message: 'Is it still available?',
      status: 'agent_accepted',
      agent: {
        name: 'Alex Agent',
        licenceNumber: 'MD-1',
        licenceStates: ['MD', 'DC'],
        brokerage: 'Real Broker, LLC',
        email: 'alex@example.com',
      },
    });
    expect(body.results[0]?.listing?.id).toBe(card.id);
  });

  it('returns a null listing when the view no longer holds it', async () => {
    const body = await read([row()], contactsUp(), []);
    expect(body.results[0]?.listing).toBeNull();
    expect(body.text).not.toContain(card.id);
  });

  it('drops the agent and keeps the rest when the contact lookup fails', async () => {
    const body = await read([row()], contactsDown);
    expect(body.results[0]).toMatchObject({ status: 'agent_accepted', agent: null });
    expect(body.text).not.toContain('Alex Agent');
  });

  it.each(LEAD_STATUSES.map((s) => [s]))('never returns internal data for %s', async (status) => {
    const asked: string[][] = [];
    const { results, text } = await read([row({ status })], contactsUp(asked));
    const held = ['accepted', 'contacted', 'touring', 'under_contract'].includes(status);
    expect(results[0]?.agent !== null).toBe(held);
    expect(asked).toEqual([held ? [AGENT] : []]);
    expect(text).not.toContain(AGENT);
    expect(text).not.toMatch(/spam|rejected|"lost"|"assigned"|"verified"|decline|consent|note/i);
  });
});
