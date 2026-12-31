import request from 'supertest';
import { createApp } from '../src/app';
import { publishApproved } from '../src/providers/repository';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool, inTransaction } from '../src/shared/db';
import { categoryId, setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-0000000000d0';
const OWNER = '0190a000-0000-7000-8000-0000000000d1';
const OTHER = '0190a000-0000-7000-8000-0000000000d2';
const ALL = [ADMIN, OWNER, OTHER];

/** The token is `<account id>:<roles>`. */
const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('providers on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, introspection, internalKey: () => KEY }));
  const as = (id: string, role = 'User'): { Authorization: string } => ({
    Authorization: `Bearer ${id}:${role}`,
  });
  const admin = as(ADMIN, 'Admin');
  const erase = (id: string): request.Test =>
    api.delete(`/internal/account/${id}/data`).set('X-Internal-Key', KEY);
  const wipe = async (): Promise<void> => {
    for (const id of ALL) await erase(id);
  };
  const count = async (table: string): Promise<number> =>
    Number(
      ((await pool.query(`SELECT count(*) AS n FROM services.${table}`)).rows[0] as { n: string })
        .n,
    );

  let cleaning = '';
  let plumbing = '';
  const body = (patch: object = {}): object => ({
    businessName: 'Acme Cleaning',
    about: 'We clean homes.',
    yearsInBusiness: 5,
    languages: ['English', 'Spanish'],
    categoryIds: [cleaning],
    servicePlaces: ['md|silver spring'],
    ...patch,
  });
  /** Staff approval, as #1123 does it. The test calls the same function. */
  const approve = (providerId: string): Promise<void> =>
    inTransaction(pool, (tx) => publishApproved(tx, providerId));

  beforeAll(async () => {
    cleaning = await setOpenForProviders(api, admin, 'cleaning', true);
    plumbing = await categoryId(api, 'plumbing');
  });
  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await setOpenForProviders(api, admin, 'cleaning', false);
    await pool.end();
  });

  it('creates, reads and edits one provider per account, and nobody else reads it', async () => {
    expect((await api.get('/services/providers/me').set(as(OWNER))).status).toBe(404);
    const created = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('draft');
    expect(created.body.categories).toEqual([
      expect.objectContaining({ id: cleaning, slug: 'cleaning', openForProviders: true }),
    ]);
    expect(created.body).not.toHaveProperty('accountId');
    const edited = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ about: 'New text.' }));
    expect(edited.status).toBe(200);
    expect(edited.body.id).toBe(created.body.id);
    expect(edited.body.profile.about).toBe('New text.');
    expect((await api.get('/services/providers/me').set(as(OTHER))).status).toBe(404);
    expect((await api.get('/services/providers/me')).status).toBe(401);
  });

  it('refuses a body with a field about customers, an unknown category and a closed category', async () => {
    const strict = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ preferredCustomers: 'families' }));
    expect(strict.status).toBe(400);
    const unknown = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ categoryIds: ['0190a000-0000-7000-8000-0000000000ff'] }));
    expect(unknown.status).toBe(400);
    expect(unknown.body.error.message).toMatch(/not known/);
    const closed = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ categoryIds: [plumbing] }));
    expect(closed.status).toBe(400);
    expect(closed.body.error.message).toMatch(/closed/);
    expect(await count('service_providers')).toBe(0);
  });

  it('keeps a category that staff close later, and refuses to add it to another provider', async () => {
    const first = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    await setOpenForProviders(api, admin, 'cleaning', false);
    try {
      const edited = await api
        .put('/services/providers/me')
        .set(as(OWNER))
        .send(body({ about: 'Still here.' }));
      expect(edited.status).toBe(200);
      expect(edited.body.id).toBe(first.body.id);
      expect(edited.body.categories).toEqual([
        expect.objectContaining({ id: cleaning, openForProviders: false }),
      ]);
      const other = await api.put('/services/providers/me').set(as(OTHER)).send(body());
      expect(other.status).toBe(400);
    } finally {
      await setOpenForProviders(api, admin, 'cleaning', true);
    }
  });

  it('locks a provider that waits for staff, and refuses a second submit', async () => {
    await api.put('/services/providers/me').set(as(OWNER)).send(body());
    const submitted = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(submitted.status).toBe(200);
    expect(submitted.body.status).toBe('pending_review');
    expect(submitted.body.submittedAt).toEqual(expect.any(String));
    expect((await api.put('/services/providers/me').set(as(OWNER)).send(body())).status).toBe(409);
    expect((await api.post('/services/providers/me/submit').set(as(OWNER))).status).toBe(409);
    expect((await api.post('/services/providers/me/submit').set(as(OTHER))).status).toBe(404);
    expect(await count('service_provider_versions')).toBe(1);
  });

  it('sends an approved provider back to review on a change, and keeps the approved copy public', async () => {
    const saved = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    const id = saved.body.id as string;
    await api.post('/services/providers/me/submit').set(as(OWNER));
    await approve(id);
    const approved = await api.get('/services/providers/me').set(as(OWNER));
    expect(approved.body.status).toBe('approved');
    expect(approved.body.isPublic).toBe(true);

    // The same body again changes nothing.
    const same = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    expect(same.body.status).toBe('approved');

    const changed = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ about: 'A new about text.', categoryIds: [cleaning] }));
    expect(changed.status).toBe(200);
    expect(changed.body.status).toBe('pending_review');
    expect(changed.body.isPublic).toBe(true);
    const row = (
      await pool.query('SELECT published, draft FROM services.service_providers WHERE id = $1', [
        id,
      ])
    ).rows[0] as { published: { about: string }; draft: { about: string } };
    expect(row.published.about).toBe('We clean homes.');
    expect(row.draft.about).toBe('A new about text.');
    expect(await count('service_provider_versions')).toBe(2);
    const published = await pool.query(
      "SELECT 1 FROM services.service_provider_categories WHERE provider_id = $1 AND copy = 'published'",
      [id],
    );
    expect(published.rows).toHaveLength(1);
  });

  it('lets a rejected provider edit and submit again', async () => {
    const saved = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    await api.post('/services/providers/me/submit').set(as(OWNER));
    await pool.query(
      "UPDATE services.service_providers SET status = 'rejected', staff_reason = 'Add detail.' WHERE id = $1",
      [saved.body.id],
    );
    const read = await api.get('/services/providers/me').set(as(OWNER));
    expect(read.body.staffReason).toBe('Add detail.');
    const edited = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ about: 'More detail.' }));
    expect(edited.status).toBe(200);
    expect(edited.body.status).toBe('rejected');
    const again = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(again.body.status).toBe('pending_review');
  });

  it('moves updatedAt forward in milliseconds on every change, even from a later clock', async () => {
    const first = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    await pool.query(
      "UPDATE services.service_providers SET updated_at = now() + interval '1 hour' WHERE id = $1",
      [first.body.id],
    );
    const before = (await api.get('/services/providers/me').set(as(OWNER))).body
      .updatedAt as string;
    const edited = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(body({ about: 'Changed.' }));
    const after = edited.body.updatedAt as string;
    expect(after > before).toBe(true);
    expect(after).toMatch(/\.\d{3}Z$/);
    expect(new Date(after).getTime() - new Date(before).getTime()).toBe(1);
  });

  it('keeps one provider when two first saves arrive together', async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        api.put('/services/providers/me').set(as(OWNER)).send(body()),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [200, 201, 409].includes(r.status))).toBe(true);
    expect(await count('service_providers')).toBe(1);
  });

  it('erases the provider, its categories and its versions', async () => {
    const saved = await api.put('/services/providers/me').set(as(OWNER)).send(body());
    await api.post('/services/providers/me/submit').set(as(OWNER));
    await approve(saved.body.id);
    const erased = await erase(OWNER);
    expect(erased.status).toBe(200);
    expect(erased.body.services).toBeGreaterThanOrEqual(1);
    const left = await pool.query(
      `SELECT (SELECT count(*) FROM services.service_providers WHERE id = $1) AS p,
              (SELECT count(*) FROM services.service_provider_categories WHERE provider_id = $1) AS c,
              (SELECT count(*) FROM services.service_provider_versions WHERE provider_id = $1) AS v`,
      [saved.body.id],
    );
    expect(left.rows[0]).toEqual({ p: '0', c: '0', v: '0' });
    expect((await erase(OWNER)).body.services).toBe(0);
  });
});
