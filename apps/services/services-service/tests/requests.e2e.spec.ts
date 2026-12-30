import request from 'supertest';
import { CONSENT_VERSION } from '@services/contracts';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';

const KEY = 'k'.repeat(40);
const STAFF = '0190a000-0000-7000-8000-0000000000d0';
const PRO = '0190a000-0000-7000-8000-0000000000d1';
const PRO2 = '0190a000-0000-7000-8000-0000000000d2';
const CONSUMERS = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `0190a000-0000-7000-8000-0000000000e${n}`);
const ALL = [STAFF, PRO, PRO2, ...CONSUMERS];

/** The token is `<account id>:<roles>:<1 when the email is confirmed>`. */
const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = '', confirmed = '1'] = value.split(':');
    return {
      kind: 'account',
      accountId,
      roles: roles.split(',').filter(Boolean),
      email: `${accountId}@example.test`,
      emailConfirmed: confirmed === '1',
    };
  },
};

const profile = {
  businessName: 'Acme',
  about: 'We help.',
  categories: ['movers', 'cleaning'],
  servicePlaces: ['md|bethesda'],
};

describe('requests on a real database', () => {
  const pool = createPool();
  const limits = { perAccountPerDay: 3, perProfessionalPerDay: 4 };
  const api = request(
    createApp({ pool, introspection, internalKey: () => KEY, requestLimits: limits }),
  );
  const auth = (id: string, role = 'User', confirmed = '1'): { Authorization: string } => ({
    Authorization: `Bearer ${id}:${role}:${confirmed}`,
  });
  const wipe = async (): Promise<void> => {
    for (const id of ALL)
      await api.delete(`/internal/account/${id}/data`).set('X-Internal-Key', KEY);
  };
  const publish = async (owner: string): Promise<string> => {
    const saved = await api.put('/profiles/me').set(auth(owner)).send(profile);
    await api.post('/profiles/me/submit').set(auth(owner));
    const decided = await api
      .post(`/staff/profiles/${saved.body.id}/decision`)
      .set(auth(STAFF, 'Moderator'))
      .send({ decision: 'publish', reason: 'Checked.' });
    expect(decided.status).toBe(204);
    return saved.body.id as string;
  };
  const brief = (professionalId: string, patch: object = {}): object => ({
    professionalId,
    category: 'movers',
    contactName: 'Sam Sample',
    address: '1 Sample St',
    facts: [{ label: 'Bedrooms', value: '3' }],
    answers: [{ label: 'Move date', value: '2027-01-15' }],
    notes: 'Second floor.',
    consentVersion: CONSENT_VERSION,
    ...patch,
  });
  const send = (consumer: string, body: object, confirmed = '1'): request.Test =>
    api
      .post('/requests')
      .set(auth(consumer, 'User', confirmed))
      .send(body);
  const count = async (sql: string, values: unknown[] = []): Promise<number> =>
    Number(((await pool.query(sql, values)).rows[0] as { n: string }).n);

  let proId = '';
  beforeEach(async () => {
    await wipe();
    proId = await publish(PRO);
  });
  afterAll(async () => {
    await wipe();
    await pool.end();
  });

  it('stores the brief, the consent version and an event, and no id from the body', async () => {
    const response = await send(CONSUMERS[0] as string, brief(proId));
    expect(response.status).toBe(201);
    expect(response.body.state).toBe('open');
    const row = (
      await pool.query(
        'SELECT consumer_account_id, consumer_email, consent_version, consented_at, home_key FROM services.service_requests WHERE id = $1',
        [response.body.id],
      )
    ).rows[0] as Record<string, unknown>;
    expect(row.consumer_account_id).toBe(CONSUMERS[0]);
    expect(row.consumer_email).toBe(`${CONSUMERS[0]}@example.test`);
    expect(row.consent_version).toBe(CONSENT_VERSION);
    expect(row.consented_at).toBeInstanceOf(Date);
    expect(
      await count(
        'SELECT count(*) AS n FROM services.service_request_events WHERE request_id = $1',
        [response.body.id],
      ),
    ).toBe(1);
  });

  it('refuses a field the contract does not name, such as an account id or an email', async () => {
    const spoof = await send(CONSUMERS[0] as string, brief(proId, { consumerAccountId: PRO }));
    expect(spoof.status).toBe(400);
    expect((await send(CONSUMERS[0] as string, brief(proId, { email: 'a@b.test' }))).status).toBe(
      400,
    );
    expect((await send(CONSUMERS[0] as string, brief(proId, { price: 1 }))).status).toBe(400);
  });

  it('needs sign-in, a confirmed email and a known consent version', async () => {
    expect((await api.post('/requests').send(brief(proId))).status).toBe(401);
    expect((await send(CONSUMERS[0] as string, brief(proId), '0')).status).toBe(403);
    expect(
      (await send(CONSUMERS[0] as string, brief(proId, { consentVersion: 'made-up' }))).status,
    ).toBe(400);
  });

  it('answers 403 for the own profile and 404 for an unpublished or unknown professional', async () => {
    expect((await send(PRO, brief(proId))).status).toBe(403);
    const draft = await api.put('/profiles/me').set(auth(PRO2)).send(profile);
    expect((await send(CONSUMERS[0] as string, brief(draft.body.id))).status).toBe(404);
    expect(
      (await send(CONSUMERS[0] as string, brief('0190a000-0000-7000-8000-0000000000ff'))).status,
    ).toBe(404);
  });

  it('refuses a category the professional does not offer', async () => {
    const response = await send(CONSUMERS[0] as string, brief(proId, { category: 'roofing' }));
    expect(response.status).toBe(400);
  });

  it('allows one open request for the same job and home, in parallel too', async () => {
    const home = '0190a000-0000-7000-8000-0000000000a1';
    const results = await Promise.all(
      Array.from({ length: 5 }, () => send(CONSUMERS[0] as string, brief(proId, { homeId: home }))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    const other = await send(
      CONSUMERS[0] as string,
      brief(proId, { category: 'cleaning', homeId: home }),
    );
    expect(other.status).toBe(201);
  });

  it('reads a uuid in upper case as the same home and professional', async () => {
    const home = '0190a000-0000-7000-8000-0000000000a2';
    const results = await Promise.all([
      send(CONSUMERS[0] as string, brief(proId, { homeId: home })),
      send(CONSUMERS[0] as string, brief(proId.toUpperCase(), { homeId: home.toUpperCase() })),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('holds the daily limit of one account under parallel calls', async () => {
    const homes = [1, 2, 3, 4, 5, 6].map((n) => `0190a000-0000-7000-8000-00000000b00${n}`);
    const results = await Promise.all(
      homes.map((homeId) => send(CONSUMERS[1] as string, brief(proId, { homeId }))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(limits.perAccountPerDay);
    const limited = results.filter((r) => r.status === 429);
    expect(limited).toHaveLength(homes.length - limits.perAccountPerDay);
    expect(limited[0]?.headers['retry-after']).toBeDefined();
  });

  it('holds the daily limit of one professional under parallel calls', async () => {
    const results = await Promise.all(
      CONSUMERS.slice(2).map((consumer) => send(consumer, brief(proId))),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(limits.perProfessionalPerDay);
    expect(results.filter((r) => r.status === 429)).toHaveLength(
      CONSUMERS.slice(2).length - limits.perProfessionalPerDay,
    );
  });

  it('removes the consumer rows and their events on erasure', async () => {
    const response = await send(CONSUMERS[0] as string, brief(proId));
    const id = response.body.id as string;
    const erased = await api
      .delete(`/internal/account/${CONSUMERS[0]}/data`)
      .set('X-Internal-Key', KEY);
    expect(erased.status).toBeLessThan(300);
    expect(
      await count('SELECT count(*) AS n FROM services.service_requests WHERE id = $1', [id]),
    ).toBe(0);
    expect(
      await count(
        'SELECT count(*) AS n FROM services.service_request_events WHERE request_id = $1',
        [id],
      ),
    ).toBe(0);
  });

  it('keeps the events append-only and free of personal text', async () => {
    await send(CONSUMERS[0] as string, brief(proId));
    await expect(
      pool.query('UPDATE services.service_request_events SET action = $1', ['sent']),
    ).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM services.service_request_events')).rejects.toThrow(
      /append-only/,
    );
    const columns = (
      await pool.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema='services' AND table_name='service_request_events'",
      )
    ).rows.map((r) => (r as { column_name: string }).column_name);
    expect(columns.sort()).toEqual([
      'action',
      'created_at',
      'from_state',
      'id',
      'request_id',
      'to_state',
    ]);
  });
});
