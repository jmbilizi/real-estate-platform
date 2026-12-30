import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';
import { categoryId, setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-0000000000a0';
const OWNER = '0190a000-0000-7000-8000-0000000000a1';
const OTHER = '0190a000-0000-7000-8000-0000000000a2';
const ALL = [ADMIN, OWNER, OTHER];

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('service listings on a real database', () => {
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
  const count = async (table: string): Promise<number> =>
    Number(
      ((await pool.query(`SELECT count(*) AS n FROM services.${table}`)).rows[0] as { n: string })
        .n,
    );

  let cleaning = '';
  let renovations = '';
  const profile = (categoryIds: string[]): object => ({
    businessName: 'Acme',
    about: 'We help.',
    categoryIds,
    servicePlaces: ['md|silver spring'],
  });
  const offering = (patch: object = {}): object => ({
    name: 'Standard',
    description: 'A standard visit.',
    durationMinutes: 60,
    priceType: 'fixed',
    amountCents: 15000,
    ...patch,
  });
  const listing = (categoryId: string, offerings: object[] = [offering()]): object => ({
    categoryId,
    title: 'House cleaning',
    description: 'We clean homes.',
    expertise: 'Ten years in the field.',
    placeMode: 'client_home',
    offerings,
  });
  const create = (id: string, body: object): request.Test =>
    api.post('/services/listings/me').set(as(id)).send(body);
  const withProvider = async (id: string, categories: string[]): Promise<void> => {
    await api.put('/services/providers/me').set(as(id)).send(profile(categories));
  };

  beforeAll(async () => {
    cleaning = await setOpenForProviders(api, admin, 'cleaning', true);
    renovations = await setOpenForProviders(api, admin, 'contractors-renovations', true);
    await categoryId(api, 'cleaning');
  });
  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await setOpenForProviders(api, admin, 'cleaning', false);
    await setOpenForProviders(api, admin, 'contractors-renovations', false);
    await pool.end();
  });

  it('stores each price type, and money stays an integer in cents', async () => {
    await withProvider(OWNER, [cleaning]);
    const offerings = [
      offering({ name: 'Fixed' }),
      offering({ name: 'Hourly', priceType: 'per_hour', amountCents: 4500 }),
      offering({ name: 'From', priceType: 'from', amountCents: 9900 }),
      offering({ name: 'Quote', priceType: 'quote', amountCents: undefined }),
      offering({ name: 'Free', priceType: 'free', amountCents: undefined }),
    ];
    const created = await create(OWNER, listing(cleaning, offerings));
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ status: 'draft', isPublic: false, live: false });
    expect(
      created.body.content.offerings.map(
        (o: { priceType: string; amountCents: number | null; currency: string }) => [
          o.priceType,
          o.amountCents,
          o.currency,
        ],
      ),
    ).toEqual([
      ['fixed', 15000, 'USD'],
      ['per_hour', 4500, 'USD'],
      ['from', 9900, 'USD'],
      ['quote', null, 'USD'],
      ['free', null, 'USD'],
    ]);
    const read = await api.get(`/services/listings/me/${created.body.id}`).set(as(OWNER));
    expect(read.body).toEqual(created.body);
  });

  it('refuses a price with no amount, a free offering with an amount, and a float', async () => {
    await withProvider(OWNER, [cleaning]);
    for (const bad of [
      offering({ amountCents: undefined }),
      offering({ priceType: 'free' }),
      offering({ priceType: 'quote' }),
      offering({ amountCents: 10.5 }),
      offering({ amountCents: 0 }),
    ]) {
      expect((await create(OWNER, listing(cleaning, [bad]))).status).toBe(400);
    }
    expect(await count('service_listings')).toBe(0);
  });

  it('needs a duration only for a booking category', async () => {
    await withProvider(OWNER, [cleaning, renovations]);
    const noDuration = offering({ durationMinutes: undefined });
    expect((await create(OWNER, listing(cleaning, [noDuration]))).status).toBe(400);
    expect((await create(OWNER, listing(renovations, [noDuration]))).status).toBe(201);
  });

  it('refuses a category the provider does not have, and gives 404 with no provider', async () => {
    expect((await create(OWNER, listing(cleaning))).status).toBe(404);
    await withProvider(OWNER, [cleaning]);
    expect((await create(OWNER, listing(renovations))).status).toBe(400);
    expect((await create(OWNER, { ...listing(cleaning), status: 'approved' })).status).toBe(400);
  });

  it('holds 1 to 20 offerings, and 25 services for one provider', async () => {
    await withProvider(OWNER, [cleaning]);
    const twenty = Array.from({ length: 20 }, (_, i) => offering({ name: `Offer ${i}` }));
    expect((await create(OWNER, listing(cleaning, twenty))).status).toBe(201);
    expect((await create(OWNER, listing(cleaning, [...twenty, offering()]))).status).toBe(400);
    expect((await create(OWNER, listing(cleaning, []))).status).toBe(400);
    const provider = (await api.get('/services/providers/me').set(as(OWNER))).body.id;
    await pool.query(
      `INSERT INTO services.service_listings (provider_id, category_id, draft)
       SELECT $1, $2, '{}'::jsonb FROM generate_series(1, 24)`,
      [provider, cleaning],
    );
    const over = await create(OWNER, listing(cleaning));
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain('25');
  });

  it('gives another account 404 on read', async () => {
    await withProvider(OWNER, [cleaning]);
    await withProvider(OTHER, [cleaning]);
    const id = (await create(OWNER, listing(cleaning))).body.id as string;
    expect((await api.get(`/services/listings/me/${id}`).set(as(OTHER))).status).toBe(404);
    expect((await api.get('/services/listings/me/not-an-id').set(as(OWNER))).status).toBe(404);
    expect((await api.get(`/services/listings/me/${id}`)).status).toBe(401);
  });

  it('refuses in the database a priced offering with no amount and a free one with an amount', async () => {
    await withProvider(OWNER, [cleaning]);
    const id = (await create(OWNER, listing(cleaning))).body.id as string;
    const insert = (type: string, amount: number | null): Promise<unknown> =>
      pool.query(
        `INSERT INTO services.service_offerings
           (listing_id, copy, position, name, description, price_type, amount_cents)
         VALUES ($1, 'draft', 9, 'x', 'y', $2, $3)`,
        [id, type, amount],
      );
    await expect(insert('fixed', null)).rejects.toMatchObject({ code: '23514' });
    await expect(insert('from', 0)).rejects.toMatchObject({ code: '23514' });
    await expect(insert('free', 100)).rejects.toMatchObject({ code: '23514' });
  });

  it('keeps the category out of the stored text', async () => {
    await withProvider(OWNER, [cleaning]);
    const id = (await create(OWNER, listing(cleaning))).body.id as string;
    const row = (
      await pool.query('SELECT draft FROM services.service_listings WHERE id = $1', [id])
    ).rows[0] as { draft: Record<string, unknown> };
    expect(Object.keys(row.draft).sort()).toEqual([
      'description',
      'expertise',
      'placeMode',
      'title',
    ]);
  });

  it('erases the services and the offerings with the account', async () => {
    await withProvider(OWNER, [cleaning]);
    await create(OWNER, listing(cleaning, [offering(), offering({ name: 'Two' })]));
    expect(await count('service_offerings')).toBe(2);
    await wipe();
    expect(await count('service_listings')).toBe(0);
    expect(await count('service_offerings')).toBe(0);
  });
});
