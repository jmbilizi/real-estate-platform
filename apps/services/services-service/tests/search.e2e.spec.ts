import { createHash } from 'crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { publishListing } from '../src/listings/repository';
import { publishApproved } from '../src/providers/repository';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool, inTransaction } from '../src/shared/db';
import { categoryId, setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-000000000100';
const account = (n: number): string =>
  `0190a000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
const ALL = [ADMIN, ...Array.from({ length: 12 }, (_, i) => account(i + 1))];

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('search of services on a real database', () => {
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
  const offering = (patch: object = {}): object => ({
    name: 'Standard',
    description: 'A standard visit.',
    durationMinutes: 60,
    priceType: 'fixed',
    amountCents: 15000,
    ...patch,
  });
  interface Made {
    listingId: string;
    providerId: string;
  }
  /** A provider approved by "staff", and one service approved by "staff". */
  const make = async (
    n: number,
    opts: {
      category?: string;
      places?: string[];
      title?: string;
      offerings?: object[];
      licence?: boolean;
    } = {},
  ): Promise<Made> => {
    const acc = account(n);
    const category = opts.category ?? cleaning;
    const saved = await api
      .put('/services/providers/me')
      .set(as(acc))
      .send({
        businessName: `Provider ${n}`,
        about: 'We help.',
        yearsInBusiness: 7,
        languages: ['English'],
        categoryIds: [category],
        servicePlaces: opts.places ?? ['md|silver spring'],
      });
    const providerId = saved.body.id as string;
    if (opts.licence) {
      const c = await api
        .post('/services/providers/me/credentials')
        .set(as(acc))
        .send({
          categoryId: category,
          kind: 'licence',
          type: 'Master plumber',
          number: `SECRET-${n}`,
          expiresOn: '2099-01-01',
        });
      await pool.query(
        "UPDATE services.service_provider_credentials SET check_result = 'valid', checked_at = now() WHERE id = $1",
        [c.body.id],
      );
    }
    await api.post('/services/providers/me/submit').set(as(acc));
    await inTransaction(pool, (tx) => publishApproved(tx, providerId));
    const made = await api
      .post('/services/listings/me')
      .set(as(acc))
      .send({
        categoryId: category,
        title: opts.title ?? `Service ${n}`,
        description: 'We clean homes.',
        expertise: 'Ten years.',
        placeMode: 'client_home',
        offerings: opts.offerings ?? [offering()],
      });
    const listingId = made.body.id as string;
    await api.post(`/services/listings/me/${listingId}/submit`).set(as(acc));
    await inTransaction(pool, (tx) => publishListing(tx, listingId));
    return { listingId, providerId };
  };
  const search = (query: Record<string, string | number>): request.Test =>
    api
      .get('/services/search')
      .query({ category: 'cleaning', place: 'md|silver spring', ...query });
  const ids = (res: request.Response): string[] =>
    (res.body.services as { id: string }[]).map((s) => s.id);
  const today = (): string => new Date().toISOString().slice(0, 10);
  const rotation = (id: string, day = today()): string =>
    createHash('md5')
      .update(id + day)
      .digest('hex');
  const setConsumers = async (slug: string, open: boolean): Promise<void> => {
    const list = await api.get('/services/staff/categories').set(admin);
    const row = (list.body.categories as { id: string; slug: string; updatedAt: string }[]).find(
      (c) => c.slug === slug,
    );
    await api
      .patch(`/services/staff/categories/${row?.id}`)
      .set(admin)
      .send({ updatedAt: row?.updatedAt, openForConsumers: open });
  };

  beforeAll(async () => {
    cleaning = await setOpenForProviders(api, admin, 'cleaning', true);
    plumbing = await setOpenForProviders(api, admin, 'plumbing', true);
    await categoryId(api, 'cleaning');
  });
  beforeEach(wipe, 30000);
  afterAll(async () => {
    await setConsumers('cleaning', true);
    await wipe();
    await setOpenForProviders(api, admin, 'cleaning', false);
    await setOpenForProviders(api, admin, 'plumbing', false);
    await pool.end();
  }, 30000);

  it('returns an approved service with exactly the public fields, and no private data', async () => {
    const { listingId } = await make(1);
    const res = await search({});
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.body).toEqual({
      order: 'daily_rotation',
      services: [
        {
          id: listingId,
          title: 'Service 1',
          category: { slug: 'cleaning', name: 'Cleaning', settlementService: false },
          providerName: 'Provider 1',
          lowestPrice: { priceType: 'fixed', amountCents: 15000, currency: 'USD' },
          placeMode: 'client_home',
        },
      ],
      nextCursor: null,
    });
    const text = JSON.stringify(res.body);
    for (const secret of [
      account(1),
      'SECRET',
      'staffReason',
      'staff_reason',
      'accountId',
      'email',
      'phone',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('hides a service that staff did not approve, and shows the approved version while a change waits', async () => {
    const { listingId } = await make(1);
    await api
      .put('/services/providers/me')
      .set(as(account(2)))
      .send({
        businessName: 'Draft only',
        about: 'x',
        categoryIds: [cleaning],
        servicePlaces: ['md|silver spring'],
      });
    await api
      .put(`/services/listings/me/${listingId}`)
      .set(as(account(1)))
      .send({
        title: 'New title',
        description: 'We clean homes.',
        expertise: 'Ten years.',
        placeMode: 'remote',
        offerings: [offering({ amountCents: 99900 })],
      });
    const res = await search({});
    expect(res.body.services).toHaveLength(1);
    expect(res.body.services[0]).toMatchObject({
      title: 'Service 1',
      placeMode: 'client_home',
      lowestPrice: { amountCents: 15000 },
    });
  });

  it('removes a service at once when staff close the service, the provider or the category', async () => {
    const a = await make(1);
    const b = await make(2);
    const c = await make(3);
    expect(ids(await search({})).sort()).toEqual([a.listingId, b.listingId, c.listingId].sort());
    await pool.query(
      'UPDATE services.service_listings SET is_public = false, status = $2 WHERE id = $1',
      [a.listingId, 'unpublished'],
    );
    expect(ids(await search({}))).not.toContain(a.listingId);
    await pool.query(
      "UPDATE services.service_providers SET is_public = false, status = 'unpublished' WHERE id = $1",
      [b.providerId],
    );
    expect(ids(await search({}))).toEqual([c.listingId]);
    await pool.query(
      "UPDATE services.service_providers SET is_public = true, status = 'approved' WHERE id = $1",
      [b.providerId],
    );
    expect(ids(await search({}))).toContain(b.listingId);
    await setConsumers('cleaning', false);
    expect((await search({})).body.services).toEqual([]);
    await setConsumers('cleaning', true);
    expect(ids(await search({}))).toContain(c.listingId);
  });

  it('removes a service whose category left the approved copy of the provider', async () => {
    const a = await make(1);
    await pool.query(
      "DELETE FROM services.service_provider_categories WHERE provider_id = $1 AND copy = 'published'",
      [a.providerId],
    );
    expect((await search({})).body.services).toEqual([]);
  });

  it('hides a required-licence service when the licence expired or lost its check', async () => {
    const { providerId } = await make(1, { category: plumbing, licence: true });
    const plumb = (): request.Test => search({ category: 'plumbing' });
    expect((await plumb()).body.services).toHaveLength(1);
    await pool.query(
      'UPDATE services.service_provider_credentials SET expires_on = current_date - 1 WHERE provider_id = $1',
      [providerId],
    );
    expect((await plumb()).body.services).toEqual([]);
    await pool.query(
      'UPDATE services.service_provider_credentials SET expires_on = current_date + 5, check_result = NULL, checked_at = NULL WHERE provider_id = $1',
      [providerId],
    );
    expect((await plumb()).body.services).toEqual([]);
    await pool.query(
      "UPDATE services.service_provider_credentials SET check_result = 'valid', checked_at = now() WHERE provider_id = $1",
      [providerId],
    );
    expect((await plumb()).body.services).toHaveLength(1);
  });

  it('matches the place, and a neighborhood search also matches a provider who serves the city', async () => {
    const city = await make(1, { places: ['md|silver spring'] });
    const hood = await make(2, { places: ['md|silver spring|woodside'] });
    const far = await make(3, { places: ['va|arlington'] });
    expect(ids(await search({ place: 'md|silver spring' }))).toEqual([city.listingId]);
    expect(ids(await search({ place: 'md|silver spring|woodside' })).sort()).toEqual(
      [city.listingId, hood.listingId].sort(),
    );
    expect(ids(await search({ place: 'va|arlington' }))).toEqual([far.listingId]);
    expect((await search({ place: 'dc|washington' })).body.services).toEqual([]);
  });

  it('shows the lowest approved price: free, then the lowest amount, then a quote', async () => {
    const priced = await make(1, {
      offerings: [
        offering({ amountCents: 15000 }),
        offering({ name: 'Hourly', priceType: 'per_hour', amountCents: 4500 }),
      ],
    });
    const free = await make(2, {
      offerings: [
        offering(),
        offering({ name: 'Intro', priceType: 'free', amountCents: undefined }),
      ],
    });
    const quote = await make(3, {
      offerings: [offering({ priceType: 'quote', amountCents: undefined })],
    });
    const byId = new Map(
      ((await search({})).body.services as { id: string; lowestPrice: object }[]).map((s) => [
        s.id,
        s.lowestPrice,
      ]),
    );
    expect(byId.get(priced.listingId)).toEqual({
      priceType: 'per_hour',
      amountCents: 4500,
      currency: 'USD',
    });
    expect(byId.get(free.listingId)).toEqual({
      priceType: 'free',
      amountCents: null,
      currency: 'USD',
    });
    expect(byId.get(quote.listingId)).toEqual({
      priceType: 'quote',
      amountCents: null,
      currency: 'USD',
    });
    expect(ids(await search({ priceType: 'free' }))).toEqual([free.listingId]);
    expect(ids(await search({ priceType: 'quote' }))).toEqual([quote.listingId]);
    expect(ids(await search({ priceType: 'from' }))).toEqual([]);
    const fixed = await search({ priceType: 'fixed' });
    const card = (fixed.body.services as { id: string; lowestPrice: object }[]).find(
      (c) => c.id === priced.listingId,
    );
    expect(card?.lowestPrice).toEqual({ priceType: 'fixed', amountCents: 15000, currency: 'USD' });
  });

  it('orders by daily rotation whatever the price or a staff field, and pages with no gap and no repeat', async () => {
    const made: Made[] = [];
    for (let n = 1; n <= 7; n += 1) {
      made.push(await make(n, { offerings: [offering({ amountCents: 1000 * (8 - n) })] }));
    }
    await pool.query(
      "UPDATE services.service_listings SET staff_reason = 'Top pick' WHERE id = $1",
      [made[6]?.listingId],
    );
    const expected = made
      .map((m) => m.listingId)
      .sort((x, y) => (rotation(x) + x < rotation(y) + y ? -1 : 1));
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const res = await search({ limit: 3, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      seen.push(...ids(res));
      cursor = res.body.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(7);
  });

  it('keeps the page the same when a cursor from another day is used', async () => {
    for (let n = 1; n <= 4; n += 1) await make(n);
    const first = await search({ limit: 2 });
    const cursor = JSON.parse(Buffer.from(first.body.nextCursor, 'base64url').toString());
    const old = Buffer.from(
      JSON.stringify({ ...cursor, d: '2020-01-01', k: rotation(cursor.i, '2020-01-01') }),
    ).toString('base64url');
    const next = await search({ limit: 2, cursor: old });
    expect(next.status).toBe(200);
    expect(ids(next)).not.toContain(cursor.i);
  });

  it('refuses a bad query, a bad cursor, and an unknown category', async () => {
    expect((await search({ limit: 0 })).status).toBe(400);
    expect((await search({ limit: 51 })).status).toBe(400);
    expect((await search({ limit: 1.5 })).status).toBe(400);
    expect((await search({ place: 'nowhere' })).status).toBe(400);
    expect((await search({ priceType: 'free-ish' })).status).toBe(400);
    expect((await search({ cursor: 'abc' })).status).toBe(400);
    expect((await api.get('/services/search').query({ place: 'md|silver spring' })).status).toBe(
      400,
    );
    expect((await search({ category: 'no-such-category' })).status).toBe(404);
    expect(
      (await api.get('/services/search?category=cleaning&category=plumbing&place=md|x')).status,
    ).toBe(400);
  });

  it('returns the services of the children when the parent category is searched', async () => {
    const { listingId } = await make(1, { category: plumbing, licence: true });
    expect(ids(await search({ category: 'home-maintenance-repair' }))).toEqual([listingId]);
    expect(ids(await search({ category: 'plumbing' }))).toEqual([listingId]);
  });

  it('hides the services of the children when staff close the parent category', async () => {
    const { listingId } = await make(1, { category: plumbing, licence: true });
    expect(ids(await search({ category: 'plumbing' }))).toEqual([listingId]);
    await setConsumers('home-maintenance-repair', false);
    try {
      expect((await search({ category: 'plumbing' })).body.services).toEqual([]);
      expect((await search({ category: 'home-maintenance-repair' })).body.services).toEqual([]);
    } finally {
      await setConsumers('home-maintenance-repair', true);
    }
    expect(ids(await search({ category: 'plumbing' }))).toEqual([listingId]);
  });

  describe('read one service', () => {
    const read = (id: string): request.Test => api.get(`/services/listings/${id}`);

    it('returns the public fields, the offerings in order and the checks, and no private data', async () => {
      const { listingId } = await make(1, {
        category: plumbing,
        licence: true,
        offerings: [
          offering({ name: 'Second', amountCents: 9000 }),
          offering({ name: 'Third', priceType: 'quote', amountCents: undefined }),
        ],
      });
      const res = await read(listingId);
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(Object.keys(res.body).sort()).toEqual(
        [
          'category',
          'description',
          'expertise',
          'id',
          'offerings',
          'otherServices',
          'placeMode',
          'provider',
          'title',
        ].sort(),
      );
      expect(Object.keys(res.body.provider).sort()).toEqual(
        [
          'about',
          'businessName',
          'credentials',
          'languages',
          'servicePlaces',
          'yearsInBusiness',
        ].sort(),
      );
      expect(res.body.offerings.map((o: { name: string }) => o.name)).toEqual(['Second', 'Third']);
      expect(res.body.provider).toMatchObject({
        businessName: 'Provider 1',
        yearsInBusiness: 7,
        languages: ['English'],
      });
      expect(res.body.provider.credentials).toHaveLength(1);
      expect(Object.keys(res.body.provider.credentials[0]).sort()).toEqual(
        ['checkRegister', 'checkedAt', 'expiresOn', 'kind', 'state', 'type'].sort(),
      );
      const text = JSON.stringify(res.body);
      for (const secret of [account(1), 'SECRET', 'staff_reason', 'accountId', 'email', 'phone']) {
        expect(text).not.toContain(secret);
      }
    });

    it('lists the other public services of the provider and never a hidden one', async () => {
      const a = await make(1);
      const extra = await api
        .post('/services/listings/me')
        .set(as(account(1)))
        .send({
          categoryId: cleaning,
          title: 'Deep clean',
          description: 'Deep.',
          expertise: 'Ten years.',
          placeMode: 'client_home',
          offerings: [offering({ priceType: 'free', amountCents: undefined })],
        });
      const extraId = extra.body.id as string;
      await api.post(`/services/listings/me/${extraId}/submit`).set(as(account(1)));
      await inTransaction(pool, (tx) => publishListing(tx, extraId));
      const other = await make(2);
      const res = await read(a.listingId);
      expect(res.body.otherServices).toEqual([
        {
          id: extraId,
          title: 'Deep clean',
          lowestPrice: { priceType: 'free', amountCents: null, currency: 'USD' },
        },
      ]);
      expect((await read(other.listingId)).body.otherServices).toEqual([]);
      await pool.query(
        "UPDATE services.service_listings SET is_public = false, status = 'unpublished' WHERE id = $1",
        [extraId],
      );
      expect((await read(a.listingId)).body.otherServices).toEqual([]);
    });

    it('gives 404 for each reason to hide a service, and for an id that is not a uuid', async () => {
      const a = await make(1);
      expect((await read(a.listingId)).status).toBe(200);
      await pool.query(
        "UPDATE services.service_listings SET is_public = false, status = 'unpublished' WHERE id = $1",
        [a.listingId],
      );
      expect((await read(a.listingId)).status).toBe(404);
      await pool.query(
        "UPDATE services.service_listings SET is_public = true, status = 'approved' WHERE id = $1",
        [a.listingId],
      );
      await pool.query(
        "UPDATE services.service_providers SET is_public = false, status = 'unpublished' WHERE id = $1",
        [a.providerId],
      );
      expect((await read(a.listingId)).status).toBe(404);
      await pool.query(
        "UPDATE services.service_providers SET is_public = true, status = 'approved' WHERE id = $1",
        [a.providerId],
      );
      await setConsumers('cleaning', false);
      expect((await read(a.listingId)).status).toBe(404);
      await setConsumers('cleaning', true);
      await pool.query(
        "DELETE FROM services.service_provider_categories WHERE provider_id = $1 AND copy = 'published'",
        [a.providerId],
      );
      expect((await read(a.listingId)).status).toBe(404);
      expect((await read('not-a-uuid')).status).toBe(404);
      expect((await read('0190a000-0000-7000-8000-00000000ffff')).status).toBe(404);
    });

    it('gives 404 for a required-licence service whose licence expired', async () => {
      const { listingId, providerId } = await make(1, { category: plumbing, licence: true });
      expect((await read(listingId)).status).toBe(200);
      await pool.query(
        'UPDATE services.service_provider_credentials SET expires_on = current_date - 1 WHERE provider_id = $1',
        [providerId],
      );
      expect((await read(listingId)).status).toBe(404);
    });

    it('shows the approved copy while a change waits for review', async () => {
      const { listingId } = await make(1);
      await api
        .put(`/services/listings/me/${listingId}`)
        .set(as(account(1)))
        .send({
          title: 'Changed title',
          description: 'x',
          expertise: 'x',
          placeMode: 'client_home',
          offerings: [offering({ amountCents: 1 })],
        });
      const res = await read(listingId);
      expect(res.body.title).toBe('Service 1');
      expect(res.body.offerings[0].amountCents).toBe(15000);
    });
  });
});
