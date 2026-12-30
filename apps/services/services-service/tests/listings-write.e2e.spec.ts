import request from 'supertest';
import { createApp } from '../src/app';
import { publishListing } from '../src/listings/repository';
import { publishApproved } from '../src/providers/repository';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool, inTransaction } from '../src/shared/db';
import { setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-0000000000b0';
const OWNER = '0190a000-0000-7000-8000-0000000000b1';
const OTHER = '0190a000-0000-7000-8000-0000000000b2';
const ALL = [ADMIN, OWNER, OTHER];

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('service listing writes on a real database', () => {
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
  const offering = (patch: object = {}): object => ({
    name: 'Standard',
    description: 'A standard visit.',
    durationMinutes: 60,
    priceType: 'fixed',
    amountCents: 15000,
    ...patch,
  });
  const content = (patch: object = {}): object => ({
    title: 'House cleaning',
    description: 'We clean homes.',
    expertise: 'Ten years in the field.',
    placeMode: 'client_home',
    offerings: [offering()],
    ...patch,
  });
  const url = (id: string, tail = ''): string => `/services/listings/me/${id}${tail}`;
  /** An owner with a provider. `approved` runs the staff approval of the provider. */
  const provider = async (account: string, approved: boolean): Promise<string> => {
    const saved = await api
      .put('/services/providers/me')
      .set(as(account))
      .send({
        businessName: 'Acme',
        about: 'We help.',
        categoryIds: [cleaning],
        servicePlaces: ['md|silver spring'],
      });
    if (approved) {
      await api.post('/services/providers/me/submit').set(as(account));
      await inTransaction(pool, (tx) => publishApproved(tx, saved.body.id as string));
    }
    return saved.body.id as string;
  };
  const make = async (account = OWNER): Promise<string> =>
    (
      await api
        .post('/services/listings/me')
        .set(as(account))
        .send({ categoryId: cleaning, ...content() })
    ).body.id as string;
  /** Submit and approve a service, as staff will do it. */
  const approve = async (id: string, account = OWNER): Promise<void> => {
    expect((await api.post(url(id, '/submit')).set(as(account))).status).toBe(200);
    await inTransaction(pool, (tx) => publishListing(tx, id));
  };
  const get = async (id: string, account = OWNER): Promise<{ [key: string]: any }> =>
    (await api.get(url(id)).set(as(account))).body;
  const published = async (id: string): Promise<number[]> =>
    (
      (
        await pool.query(
          "SELECT amount_cents FROM services.service_offerings WHERE listing_id = $1 AND copy = 'published' ORDER BY position",
          [id],
        )
      ).rows as { amount_cents: string }[]
    ).map((r) => Number(r.amount_cents));

  beforeAll(async () => {
    cleaning = await setOpenForProviders(api, admin, 'cleaning', true);
  });
  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await setOpenForProviders(api, admin, 'cleaning', false);
    await pool.end();
  });

  it('lists only the services of the signed-in provider', async () => {
    await provider(OWNER, false);
    await provider(OTHER, false);
    const id = await make();
    const mine = await api.get('/services/listings/me').set(as(OWNER));
    expect(mine.body.listings).toEqual([
      expect.objectContaining({ id, title: 'House cleaning', status: 'draft', live: false }),
    ]);
    expect((await api.get('/services/listings/me').set(as(OTHER))).body.listings).toEqual([]);
  });

  it('edits a draft, keeps the same content as it is, and moves the version forward in milliseconds', async () => {
    await provider(OWNER, false);
    const id = await make();
    const first = await get(id);
    const same = await api.put(url(id)).set(as(OWNER)).send(content());
    expect(same.body.updatedAt).toBe(first.updatedAt);
    await pool.query(
      "UPDATE services.service_listings SET updated_at = now() + interval '1 hour' WHERE id = $1",
      [id],
    );
    const later = (await get(id)).updatedAt as string;
    const edited = await api
      .put(url(id))
      .set(as(OWNER))
      .send(content({ title: 'Deep cleaning' }));
    expect(edited.status).toBe(200);
    expect(edited.body.content.title).toBe('Deep cleaning');
    expect(new Date(edited.body.updatedAt).getTime() - new Date(later).getTime()).toBe(1);
    expect(edited.body.categoryId).toBe(cleaning);
  });

  it('refuses a submit while the provider is not approved, then accepts it', async () => {
    const providerId = await provider(OWNER, false);
    const id = await make();
    expect((await api.post(url(id, '/submit')).set(as(OWNER))).status).toBe(409);
    await api.post('/services/providers/me/submit').set(as(OWNER));
    await inTransaction(pool, (tx) => publishApproved(tx, providerId));
    const sent = await api.post(url(id, '/submit')).set(as(OWNER));
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('pending_review');
    expect(
      (
        await api
          .put(url(id))
          .set(as(OWNER))
          .send(content({ title: 'X' }))
      ).status,
    ).toBe(409);
    expect((await api.post(url(id, '/submit')).set(as(OWNER))).status).toBe(409);
    expect((await api.post(url(id, '/close')).set(as(OWNER))).status).toBe(409);
  });

  it('refuses a submit when the category is not in the approved copy of the provider', async () => {
    const providerId = await provider(OWNER, true);
    const id = await make();
    await pool.query(
      "DELETE FROM services.service_provider_categories WHERE provider_id = $1 AND copy = 'published'",
      [providerId],
    );
    expect((await api.post(url(id, '/submit')).set(as(OWNER))).status).toBe(409);
  });

  it('keeps the approved copy and its price public while an edited price waits', async () => {
    await provider(OWNER, true);
    const id = await make();
    await approve(id);
    expect(await get(id)).toMatchObject({ status: 'approved', isPublic: true, live: true });
    const edited = await api
      .put(url(id))
      .set(as(OWNER))
      .send(content({ offerings: [offering({ amountCents: 20000 })] }));
    expect(edited.body).toMatchObject({ status: 'pending_review', isPublic: true, live: true });
    expect(edited.body.content.offerings[0].amountCents).toBe(20000);
    expect(await published(id)).toEqual([15000]);
    const stored = (
      await pool.query('SELECT published FROM services.service_listings WHERE id = $1', [id])
    ).rows[0] as { published: { title: string } };
    expect(stored.published.title).toBe('House cleaning');
  });

  it('is live only while the provider is approved and holds the category', async () => {
    const providerId = await provider(OWNER, true);
    const id = await make();
    await approve(id);
    expect((await get(id)).live).toBe(true);
    await pool.query(
      "UPDATE services.service_providers SET is_public = false, status = 'unpublished' WHERE id = $1",
      [providerId],
    );
    expect((await get(id)).live).toBe(false);
    await pool.query(
      "UPDATE services.service_providers SET is_public = true, status = 'approved' WHERE id = $1",
      [providerId],
    );
    expect((await get(id)).live).toBe(true);
    await pool.query(
      "DELETE FROM services.service_provider_categories WHERE provider_id = $1 AND copy = 'published'",
      [providerId],
    );
    expect((await get(id)).live).toBe(false);
  });

  it('keeps one consistent set of offerings when two saves arrive together', async () => {
    await provider(OWNER, false);
    const id = await make();
    const two = [offering({ name: 'A' }), offering({ name: 'B', amountCents: 100 })];
    const three = [offering({ name: 'C' }), offering({ name: 'D' }), offering({ name: 'E' })];
    const results = await Promise.all([
      api
        .put(url(id))
        .set(as(OWNER))
        .send(content({ offerings: two })),
      api
        .put(url(id))
        .set(as(OWNER))
        .send(content({ offerings: three })),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const rows = (
      await pool.query(
        "SELECT position, name FROM services.service_offerings WHERE listing_id = $1 AND copy = 'draft' ORDER BY position",
        [id],
      )
    ).rows as { position: number; name: string }[];
    expect(rows.map((r) => r.position)).toEqual(rows.map((_, i) => i));
    expect([2, 3]).toContain(rows.length);
    expect((await get(id)).content.offerings.map((o: { name: string }) => o.name)).toEqual(
      rows.map((r) => r.name),
    );
  });

  it('copies a service into a new draft, and counts the copy toward the limit', async () => {
    const providerId = await provider(OWNER, false);
    const id = await make();
    const copy = await api.post(url(id, '/copy')).set(as(OWNER));
    expect(copy.status).toBe(201);
    expect(copy.body.id).not.toBe(id);
    expect(copy.body).toMatchObject({ status: 'draft', categoryId: cleaning });
    expect(copy.body.content).toEqual((await get(id)).content);
    await pool.query(
      `INSERT INTO services.service_listings (provider_id, category_id, draft)
       SELECT $1, $2, '{}'::jsonb FROM generate_series(1, 23)`,
      [providerId, cleaning],
    );
    expect((await api.post(url(id, '/copy')).set(as(OWNER))).status).toBe(400);
  });

  it('refuses a copy of a service whose category left the profile', async () => {
    const providerId = await provider(OWNER, false);
    const id = await make();
    await pool.query(
      "DELETE FROM services.service_provider_categories WHERE provider_id = $1 AND copy = 'draft'",
      [providerId],
    );
    expect((await api.post(url(id, '/copy')).set(as(OWNER))).status).toBe(400);
    expect((await api.get('/services/listings/me').set(as(OWNER))).body.listings).toHaveLength(1);
  });

  it('closes an approved service, and the owner submits it again to open it', async () => {
    await provider(OWNER, true);
    const id = await make();
    expect((await api.post(url(id, '/close')).set(as(OWNER))).status).toBe(409);
    await approve(id);
    const closed = await api.post(url(id, '/close')).set(as(OWNER));
    expect(closed.body).toMatchObject({ status: 'unpublished', isPublic: false, live: false });
    expect((await api.post(url(id, '/submit')).set(as(OWNER))).body.status).toBe('pending_review');
  });

  it('gives another account 404 on edit, submit, copy and close', async () => {
    await provider(OWNER, true);
    await provider(OTHER, true);
    const id = await make();
    for (const call of [
      api.put(url(id)).set(as(OTHER)).send(content()),
      api.post(url(id, '/submit')).set(as(OTHER)),
      api.post(url(id, '/copy')).set(as(OTHER)),
      api.post(url(id, '/close')).set(as(OTHER)),
    ]) {
      expect((await call).status).toBe(404);
    }
    expect((await get(id)).status).toBe('draft');
  });
});
