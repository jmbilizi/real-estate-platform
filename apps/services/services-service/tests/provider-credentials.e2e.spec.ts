import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { publishApproved } from '../src/providers/repository';
import { createPool, inTransaction } from '../src/shared/db';
import { setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-0000000000e0';
const OWNER = '0190a000-0000-7000-8000-0000000000e1';
const OTHER = '0190a000-0000-7000-8000-0000000000e2';
const ALL = [ADMIN, OWNER, OTHER];

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('provider credentials on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, introspection, internalKey: () => KEY }));
  const as = (id: string, role = 'User'): { Authorization: string } => ({
    Authorization: `Bearer ${id}:${role}`,
  });
  const admin = as(ADMIN, 'Admin');
  const wipe = async (): Promise<void> => {
    for (const id of ALL)
      await api.delete(`/internal/account/${id}/data`).set('X-Internal-Key', KEY);
  };

  let cleaning = '';
  let plumbing = '';
  const profile = (categoryIds: string[]): object => ({
    businessName: 'Acme Pipes',
    about: 'We fix pipes.',
    categoryIds,
    servicePlaces: ['md|silver spring'],
  });
  const licence = (categoryId: string, number = 'MD-1'): object => ({
    categoryId,
    kind: 'licence',
    type: 'Master plumber',
    number,
    state: 'MD',
    expiresOn: '2027-05-01',
  });
  const add = (id: string, body: object): request.Test =>
    api.post('/services/providers/me/credentials').set(as(id)).send(body);
  const check = (id: string, result: string | null): Promise<unknown> =>
    pool.query(
      'UPDATE services.service_provider_credentials SET check_result = $2::text, checked_at = CASE WHEN $2::text IS NULL THEN NULL ELSE now() END WHERE id = $1',
      [id, result],
    );

  beforeAll(async () => {
    cleaning = await setOpenForProviders(api, admin, 'cleaning', true);
    plumbing = await setOpenForProviders(api, admin, 'plumbing', true);
  });
  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await setOpenForProviders(api, admin, 'cleaning', false);
    await setOpenForProviders(api, admin, 'plumbing', false);
    await pool.end();
  });

  it('refuses a submit with no licence for a required category, and names it', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing, cleaning]));
    const refused = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('Plumbing');
    expect(refused.body.error.message).not.toContain('Cleaning');

    const added = await add(OWNER, licence(plumbing));
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ kind: 'licence', number: 'MD-1', checkResult: null });
    const sent = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('pending_review');
  });

  it('does not take insurance for a licence, nor a licence of another category', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing, cleaning]));
    await add(OWNER, { ...licence(plumbing), kind: 'insurance' });
    await add(OWNER, licence(cleaning));
    const refused = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('Plumbing');
  });

  it('lets a category without a required rule submit with no credential', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([cleaning]));
    expect((await api.post('/services/providers/me/submit').set(as(OWNER))).status).toBe(200);
  });

  it('refuses a credential for a category that is not on the profile', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([cleaning]));
    expect((await add(OWNER, licence(plumbing))).status).toBe(400);
    expect((await add(OTHER, licence(cleaning))).status).toBe(404);
  });

  it('clears the staff check when a field changes, and keeps it when nothing changes', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    const id = (await add(OWNER, licence(plumbing))).body.id as string;
    await check(id, 'valid');
    const url = `/services/providers/me/credentials/${id}`;
    const same = await api
      .put(url)
      .set(as(OWNER))
      .send({ type: 'Master plumber', number: 'MD-1', state: 'MD', expiresOn: '2027-05-01' });
    expect(same.body.checkResult).toBe('valid');
    const changed = await api
      .put(url)
      .set(as(OWNER))
      .send({ type: 'Master plumber', number: 'MD-2', state: 'MD', expiresOn: '2027-05-01' });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ number: 'MD-2', checkResult: null, checkedAt: null });
    await check(id, 'valid');
    const date = await api
      .put(url)
      .set(as(OWNER))
      .send({ type: 'Master plumber', number: 'MD-2', state: 'MD', expiresOn: '2028-05-01' });
    expect(date.body.checkResult).toBeNull();
  });

  it('gives another account 404 on read, change and remove', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    await api
      .put('/services/providers/me')
      .set(as(OTHER))
      .send(profile([plumbing]));
    const id = (await add(OWNER, licence(plumbing))).body.id as string;
    const url = `/services/providers/me/credentials/${id}`;
    const body = { type: 'x', number: 'y' };
    expect((await api.put(url).set(as(OTHER)).send(body)).status).toBe(404);
    expect((await api.delete(url).set(as(OTHER))).status).toBe(404);
    expect(
      (await api.put('/services/providers/me/credentials/not-an-id').set(as(OTHER)).send(body))
        .status,
    ).toBe(404);
    const listed = await api.get('/services/providers/me/credentials').set(as(OTHER));
    expect(listed.body.credentials).toEqual([]);
    expect((await api.delete(url).set(as(OWNER))).status).toBe(204);
    expect(
      (await api.get('/services/providers/me/credentials').set(as(OWNER))).body.credentials,
    ).toEqual([]);
  });

  it('needs a profile, and erases the credentials with the account', async () => {
    expect((await api.get('/services/providers/me/credentials').set(as(OWNER))).status).toBe(404);
    expect((await add(OWNER, licence(plumbing))).status).toBe(404);
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    await add(OWNER, licence(plumbing));
    const left = async (): Promise<number> =>
      Number(
        (
          (await pool.query('SELECT count(*) AS n FROM services.service_provider_credentials'))
            .rows[0] as { n: string }
        ).n,
      );
    expect(await left()).toBe(1);
    await wipe();
    expect(await left()).toBe(0);
  });

  it('does not count an expired licence or a licence checked invalid', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    const id = (await add(OWNER, { ...licence(plumbing), expiresOn: '2020-01-01' })).body.id;
    const refused = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('Plumbing');
    await api
      .put(`/services/providers/me/credentials/${id}`)
      .set(as(OWNER))
      .send({ type: 'Master plumber', number: 'MD-1', expiresOn: '2099-01-01' });
    await check(id, 'invalid');
    expect((await api.post('/services/providers/me/submit').set(as(OWNER))).status).toBe(400);
  });

  it('locks the credentials while the profile waits for staff', async () => {
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    const id = (await add(OWNER, licence(plumbing))).body.id as string;
    await api.post('/services/providers/me/submit').set(as(OWNER));
    const url = `/services/providers/me/credentials/${id}`;
    expect((await add(OWNER, licence(plumbing, 'MD-2'))).status).toBe(409);
    expect((await api.put(url).set(as(OWNER)).send({ type: 'x', number: 'y' })).status).toBe(409);
    expect((await api.delete(url).set(as(OWNER))).status).toBe(409);
    const kept = await api.get('/services/providers/me/credentials').set(as(OWNER));
    expect(kept.body.credentials).toHaveLength(1);
  });

  it('sends an approved provider back to review on a real change, and keeps the approved copy public', async () => {
    const saved = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    const providerId = saved.body.id as string;
    const id = (await add(OWNER, licence(plumbing))).body.id as string;
    await api.post('/services/providers/me/submit').set(as(OWNER));
    await inTransaction(pool, (tx) => publishApproved(tx, providerId));
    const versions = async (): Promise<number> =>
      Number(
        (
          (
            await pool.query(
              'SELECT count(*) AS n FROM services.service_provider_versions WHERE provider_id = $1',
              [providerId],
            )
          ).rows[0] as { n: string }
        ).n,
      );
    const url = `/services/providers/me/credentials/${id}`;
    const before = (await api.get('/services/providers/me').set(as(OWNER))).body;
    const sameValues = {
      type: 'Master plumber',
      number: 'MD-1',
      state: 'MD',
      expiresOn: '2027-05-01',
    };
    await api.put(url).set(as(OWNER)).send(sameValues);
    const unchanged = (await api.get('/services/providers/me').set(as(OWNER))).body;
    expect(unchanged).toMatchObject({ status: 'approved', updatedAt: before.updatedAt });
    const count = await versions();

    await api
      .put(url)
      .set(as(OWNER))
      .send({ ...sameValues, number: 'MD-9' });
    const after = (await api.get('/services/providers/me').set(as(OWNER))).body;
    expect(after).toMatchObject({ status: 'pending_review', isPublic: true });
    expect(after.updatedAt > before.updatedAt).toBe(true);
    expect(await versions()).toBe(count + 1);
    const published = (
      (
        await pool.query('SELECT published FROM services.service_providers WHERE id = $1', [
          providerId,
        ])
      ).rows[0] as { published: { about: string } | null }
    ).published;
    expect(published?.about).toBe('We fix pipes.');
  });

  it('holds at most 50 credentials for one provider', async () => {
    const saved = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([plumbing]));
    await pool.query(
      `INSERT INTO services.service_provider_credentials (provider_id, category_id, kind, type, number)
       SELECT $1, $2, 'insurance', 'Liability', 'N-' || g FROM generate_series(1, 50) g`,
      [saved.body.id, plumbing],
    );
    const over = await add(OWNER, licence(plumbing));
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain('50');
  });
});
