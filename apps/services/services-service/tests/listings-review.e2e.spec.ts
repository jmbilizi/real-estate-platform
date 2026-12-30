import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';
import { setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-0000000000c0';
const MOD = '0190a000-0000-7000-8000-0000000000c1';
const OWNER = '0190a000-0000-7000-8000-0000000000c2';
const ALL = [ADMIN, MOD, OWNER];

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('staff review of services on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, introspection, internalKey: () => KEY }));
  const as = (id: string, role = 'User'): { Authorization: string } => ({
    Authorization: `Bearer ${id}:${role}`,
  });
  const admin = as(ADMIN, 'Admin');
  const mod = as(MOD, 'Moderator');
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
  const content = (patch: object = {}): object => ({
    title: 'House cleaning',
    description: 'We clean homes.',
    expertise: 'Ten years in the field.',
    placeMode: 'client_home',
    offerings: [offering()],
    ...patch,
  });
  /** A staff decision on a service, with the version that staff read unless the body sets one. */
  const decide = async (
    id: string,
    action: string,
    body: object = {},
    who = admin,
  ): Promise<request.Response> => {
    const read = await api.get(`/services/staff/listings/${id}`).set(who);
    const updatedAt = (read.body as { updatedAt?: string }).updatedAt ?? new Date(0).toISOString();
    return api
      .post(`/services/staff/listings/${id}/${action}`)
      .set(who)
      .send({ updatedAt, ...body });
  };
  const decideProvider = async (id: string, action: string, body: object = {}): Promise<number> => {
    const read = await api.get(`/services/staff/providers/${id}`).set(admin);
    const sent = await api
      .post(`/services/staff/providers/${id}/${action}`)
      .set(admin)
      .send({ updatedAt: read.body.updatedAt, ...body });
    return sent.status;
  };
  /** An owner with a provider, and the provider approved through the staff route. */
  const provider = async (categoryId: string, licence = false): Promise<string> => {
    const saved = await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send({
        businessName: 'Acme',
        about: 'We help.',
        categoryIds: [categoryId],
        servicePlaces: ['md|silver spring'],
      });
    if (licence) {
      await api.post('/services/providers/me/credentials').set(as(OWNER)).send({
        categoryId,
        kind: 'licence',
        type: 'Master plumber',
        number: 'MD-1',
        expiresOn: '2099-01-01',
      });
    }
    await api.post('/services/providers/me/submit').set(as(OWNER));
    return saved.body.id as string;
  };
  const approveProvider = async (providerId: string): Promise<void> => {
    const detail = (await api.get(`/services/staff/providers/${providerId}`).set(admin)).body;
    for (const c of detail.credentials as { id: string; updatedAt: string }[]) {
      await api
        .post(`/services/staff/providers/${providerId}/credentials/${c.id}/check`)
        .set(admin)
        .send({ updatedAt: c.updatedAt, result: 'valid', register: 'MD DLLR' });
    }
    expect(await decideProvider(providerId, 'approve')).toBe(200);
  };
  const submitted = async (categoryId: string, patch: object = {}): Promise<string> => {
    const made = await api
      .post('/services/listings/me')
      .set(as(OWNER))
      .send({ categoryId, ...content(patch) });
    expect(
      (await api.post(`/services/listings/me/${made.body.id}/submit`).set(as(OWNER))).status,
    ).toBe(200);
    return made.body.id as string;
  };
  const mine = async (id: string): Promise<{ [key: string]: any }> =>
    (await api.get(`/services/listings/me/${id}`).set(as(OWNER))).body;
  const auditActions = async (): Promise<string[]> =>
    (
      (
        await pool.query(
          'SELECT action FROM services.service_provider_audit WHERE listing_id IS NOT NULL ORDER BY id',
        )
      ).rows as { action: string }[]
    ).map((r) => r.action);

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

  it('lists a waiting service, shows it with no approved version, and approves it', async () => {
    await approveProvider(await provider(cleaning));
    const id = await submitted(cleaning);
    const queue = await api.get('/services/staff/listings').set(mod);
    expect(queue.body.listings).toEqual([
      expect.objectContaining({
        id,
        title: 'House cleaning',
        businessName: 'Acme',
        categoryName: 'Cleaning',
      }),
    ]);
    const detail = await api.get(`/services/staff/listings/${id}`).set(mod);
    expect(detail.body).toMatchObject({
      approved: null,
      status: 'pending_review',
      licenceRule: 'none',
    });
    expect(detail.body.content.offerings[0].amountCents).toBe(15000);
    const done = await decide(id, 'approve', {}, mod);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ status: 'approved', isPublic: true, live: true });
    expect(done.body.approved.title).toBe('House cleaning');
    expect((await api.get('/services/staff/listings').set(mod)).body.listings).toEqual([]);
    expect(await auditActions()).toEqual(['approve']);
    expect((await decide(id, 'approve')).status).toBe(409);
  });

  it('rejects with a reason the owner reads, and the owner submits again', async () => {
    await approveProvider(await provider(cleaning));
    const id = await submitted(cleaning);
    expect((await decide(id, 'reject', {})).status).toBe(400);
    expect((await decide(id, 'reject', { reason: 'Add what is included.' })).status).toBe(200);
    expect(await mine(id)).toMatchObject({
      status: 'rejected',
      staffReason: 'Add what is included.',
      live: false,
    });
    await api.post(`/services/listings/me/${id}/submit`).set(as(OWNER));
    expect((await decide(id, 'approve')).status).toBe(200);
    expect(await auditActions()).toEqual(['reject', 'approve']);
  });

  it('shows a waiting price beside the approved one, and keeps the approved price public', async () => {
    await approveProvider(await provider(cleaning));
    const id = await submitted(cleaning);
    await decide(id, 'approve');
    await api
      .put(`/services/listings/me/${id}`)
      .set(as(OWNER))
      .send(content({ offerings: [offering({ amountCents: 20000 })] }));
    await api.post(`/services/listings/me/${id}/submit`).set(as(OWNER));
    const detail = (await api.get(`/services/staff/listings/${id}`).set(admin)).body;
    expect(detail.content.offerings[0].amountCents).toBe(20000);
    expect(detail.approved.offerings[0].amountCents).toBe(15000);
    expect(detail).toMatchObject({ isPublic: true, live: true });
    await decide(id, 'reject', { reason: 'Price too far from the market.' });
    const kept = await mine(id);
    expect(kept).toMatchObject({ status: 'rejected', live: true });
    expect(
      (
        (
          await pool.query(
            "SELECT amount_cents FROM services.service_offerings WHERE listing_id = $1 AND copy = 'published'",
            [id],
          )
        ).rows[0] as { amount_cents: string }
      ).amount_cents,
    ).toBe('15000');
  });

  it('hides the services of an unpublished provider at once, and brings them back with a new approve', async () => {
    const providerId = await provider(cleaning);
    await approveProvider(providerId);
    const id = await submitted(cleaning);
    await decide(id, 'approve');
    expect((await mine(id)).live).toBe(true);
    expect(await decideProvider(providerId, 'unpublish', { reason: 'A complaint.' })).toBe(200);
    expect((await mine(id)).live).toBe(false);
    const other = await submitted(cleaning).catch(() => null);
    expect(other).toBeNull();
    await api.post('/services/providers/me/submit').set(as(OWNER));
    await approveProvider(providerId);
    expect(await mine(id)).toMatchObject({ status: 'approved', live: true });
  });

  it('unpublishes one approved service with a reason the owner reads', async () => {
    await approveProvider(await provider(cleaning));
    const id = await submitted(cleaning);
    await decide(id, 'approve');
    expect((await decide(id, 'unpublish', {})).status).toBe(400);
    const off = await decide(id, 'unpublish', { reason: 'The page misleads.' });
    expect(off.body).toMatchObject({ status: 'unpublished', isPublic: false, live: false });
    expect(await mine(id)).toMatchObject({ staffReason: 'The page misleads.', live: false });
    expect((await decide(id, 'unpublish', { reason: 'Again.' })).status).toBe(409);
    expect(await auditActions()).toEqual(['approve', 'unpublish']);
  });

  it('refuses an approve while the provider is not approved', async () => {
    const providerId = await provider(cleaning);
    await approveProvider(providerId);
    const id = await submitted(cleaning);
    await decideProvider(providerId, 'unpublish', { reason: 'A complaint.' });
    const refused = await decide(id, 'approve');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('provider');
    expect(await mine(id)).toMatchObject({ status: 'pending_review' });
  });

  it('needs a checked, valid and unexpired licence when the category requires one', async () => {
    const providerId = await provider(plumbing, true);
    // The provider cannot be approved without the check, so check first and approve.
    await approveProvider(providerId);
    const id = await submitted(plumbing);
    await pool.query(
      'UPDATE services.service_provider_credentials SET check_result = NULL, checked_at = NULL WHERE provider_id = $1',
      [providerId],
    );
    const unchecked = await decide(id, 'approve');
    expect(unchecked.status).toBe(409);
    expect(unchecked.body.error.message).toContain('Plumbing');
    await pool.query(
      "UPDATE services.service_provider_credentials SET check_result = 'valid', checked_at = now(), expires_on = current_date - 1 WHERE provider_id = $1",
      [providerId],
    );
    expect((await decide(id, 'approve')).status).toBe(409);
    await pool.query(
      'UPDATE services.service_provider_credentials SET expires_on = current_date + 30 WHERE provider_id = $1',
      [providerId],
    );
    expect((await decide(id, 'approve')).status).toBe(200);
  });

  it('keeps a decision on a stale version out, and gives 409 to the second of two decisions', async () => {
    await approveProvider(await provider(cleaning));
    const id = await submitted(cleaning);
    const read = (await api.get(`/services/staff/listings/${id}`).set(admin)).body.updatedAt;
    await decide(id, 'reject', { reason: 'Add more.' });
    await api
      .put(`/services/listings/me/${id}`)
      .set(as(OWNER))
      .send(content({ title: 'Changed' }));
    await api.post(`/services/listings/me/${id}/submit`).set(as(OWNER));
    expect((await decide(id, 'approve', { updatedAt: read })).status).toBe(409);
    expect(await mine(id)).toMatchObject({ status: 'pending_review' });
    const version = (await api.get(`/services/staff/listings/${id}`).set(admin)).body.updatedAt;
    const [a, b] = await Promise.all([
      api.post(`/services/staff/listings/${id}/approve`).set(admin).send({ updatedAt: version }),
      api
        .post(`/services/staff/listings/${id}/reject`)
        .set(mod)
        .send({ updatedAt: version, reason: 'No.' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it('refuses the own service, a wrong role and no session', async () => {
    const own = await api
      .put('/services/providers/me')
      .set(as(ADMIN, 'Admin'))
      .send({
        businessName: 'Admin shop',
        about: 'We help.',
        categoryIds: [cleaning],
        servicePlaces: ['md|silver spring'],
      });
    await api.post('/services/providers/me/submit').set(as(ADMIN, 'Admin'));
    await approveProvider(await provider(cleaning));
    const id = await submitted(cleaning);
    expect(own.status).toBe(201);
    await pool.query(
      "UPDATE services.service_providers SET status = 'approved', is_public = true, published = draft WHERE account_id = $1",
      [ADMIN],
    );
    const adminListing = (
      await api
        .post('/services/listings/me')
        .set(as(ADMIN, 'Admin'))
        .send({ categoryId: cleaning, ...content() })
    ).body.id as string;
    await pool.query(
      "INSERT INTO services.service_provider_categories (provider_id, category_id, copy) SELECT id, $2, 'published' FROM services.service_providers WHERE account_id = $1 ON CONFLICT DO NOTHING",
      [ADMIN, cleaning],
    );
    await api.post(`/services/listings/me/${adminListing}/submit`).set(as(ADMIN, 'Admin'));
    expect((await decide(adminListing, 'approve')).status).toBe(403);
    expect((await decide(id, 'approve', {}, as(OWNER, 'User'))).status).toBe(403);
    expect((await api.get('/services/staff/listings')).status).toBe(401);
    expect((await decide('not-an-id', 'approve')).status).toBe(404);
  });
});
