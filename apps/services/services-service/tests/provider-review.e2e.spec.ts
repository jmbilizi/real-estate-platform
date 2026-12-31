import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';
import { setOpenForProviders } from './support/catalog';

const KEY = 'k'.repeat(40);
const ADMIN = '0190a000-0000-7000-8000-0000000000f0';
const MOD = '0190a000-0000-7000-8000-0000000000f1';
const OWNER = '0190a000-0000-7000-8000-0000000000f2';
const ALL = [ADMIN, MOD, OWNER];

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

describe('staff review of providers on a real database', () => {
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
  const audit = async (): Promise<string[]> =>
    (
      (await pool.query('SELECT action FROM services.service_provider_audit ORDER BY id')).rows as {
        action: string;
      }[]
    ).map((r) => r.action);

  let cleaning = '';
  let plumbing = '';
  const profile = (categoryIds: string[], patch: object = {}): object => ({
    businessName: 'Acme Pipes',
    about: 'We fix pipes.',
    categoryIds,
    servicePlaces: ['md|silver spring'],
    ...patch,
  });
  /** Owner saves and submits. Returns the provider id. */
  const submit = async (categoryIds: string[], withLicence = false): Promise<string> => {
    const saved = await api.put('/services/providers/me').set(as(OWNER)).send(profile(categoryIds));
    if (withLicence) {
      await api.post('/services/providers/me/credentials').set(as(OWNER)).send({
        categoryId: plumbing,
        kind: 'licence',
        type: 'Master plumber',
        number: 'MD-1',
      });
    }
    const sent = await api.post('/services/providers/me/submit').set(as(OWNER));
    expect(sent.status).toBe(200);
    return saved.body.id as string;
  };
  /** A decision with the version that staff read, unless the body sets another one. */
  const staff = async (
    id: string,
    action: string,
    body: object = {},
    who = admin,
  ): Promise<request.Response> => {
    const read = await api.get(`/services/staff/providers/${id}`).set(who);
    const updatedAt = (read.body as { updatedAt?: string }).updatedAt ?? new Date(0).toISOString();
    return api
      .post(`/services/staff/providers/${id}/${action}`)
      .set(who)
      .send({ updatedAt, ...body });
  };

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

  it('takes a provider from draft to approved, and the audit records it', async () => {
    const id = await submit([cleaning]);
    const queue = await api.get('/services/staff/providers').set(mod);
    expect(queue.status).toBe(200);
    expect(queue.body.providers).toEqual([
      expect.objectContaining({
        id,
        businessName: 'Acme Pipes',
        categories: ['Cleaning'],
        waitingSeconds: expect.any(Number),
      }),
    ]);
    const approved = await staff(id, 'approve', undefined, mod);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'approved', isPublic: true });
    expect((await api.get('/services/staff/providers').set(mod)).body.providers).toEqual([]);
    expect(await audit()).toEqual(['approve']);
    expect((await staff(id, 'approve')).status).toBe(409);
  });

  it('rejects with a reason the owner reads, and the owner submits again', async () => {
    const id = await submit([cleaning]);
    expect((await staff(id, 'reject', {})).status).toBe(400);
    expect((await staff(id, 'reject', { reason: 'Add your business address.' })).status).toBe(200);
    const mine = await api.get('/services/providers/me').set(as(OWNER));
    expect(mine.body).toMatchObject({
      status: 'rejected',
      staffReason: 'Add your business address.',
    });
    expect((await api.post('/services/providers/me/submit').set(as(OWNER))).status).toBe(200);
    expect((await staff(id, 'approve')).status).toBe(200);
    expect(await audit()).toEqual(['reject', 'approve']);
  });

  it('refuses an approve while no valid licence is checked, then accepts after the check', async () => {
    const id = await submit([plumbing], true);
    const refused = await staff(id, 'approve');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('Plumbing');
    const credential = (await api.get(`/services/staff/providers/${id}`).set(admin)).body
      .credentials[0] as { id: string; number: string };
    expect(credential.number).toBe('MD-1');
    const url = `/services/staff/providers/${id}/credentials/${credential.id}/check`;
    const checkBody = async (result: string): Promise<object> => ({
      updatedAt: (
        (await api.get(`/services/staff/providers/${id}`).set(admin)).body.credentials[0] as {
          updatedAt: string;
        }
      ).updatedAt,
      result,
      register: 'MD DLLR',
    });
    expect(
      (
        await api
          .post(url)
          .set(admin)
          .send(await checkBody('invalid'))
      ).status,
    ).toBe(200);
    expect((await staff(id, 'approve')).status).toBe(409);
    const checked = await api
      .post(url)
      .set(mod)
      .send(await checkBody('valid'));
    expect(checked.body.credentials[0]).toMatchObject({
      checkResult: 'valid',
      checkRegister: 'MD DLLR',
    });
    expect((await staff(id, 'approve')).status).toBe(200);
    expect(await audit()).toEqual(['check_credential', 'check_credential', 'approve']);
  });

  it('keeps the approved copy public while a change waits, and unpublishes with a reason', async () => {
    const id = await submit([cleaning]);
    await staff(id, 'approve');
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([cleaning], { about: 'New text.' }));
    const waiting = await api.get(`/services/staff/providers/${id}`).set(admin);
    expect(waiting.body).toMatchObject({ status: 'pending_review', isPublic: true });
    const stored = (
      await pool.query('SELECT published FROM services.service_providers WHERE id = $1', [id])
    ).rows[0] as { published: { about: string } };
    expect(stored.published.about).toBe('We fix pipes.');
    const off = await staff(id, 'unpublish', { reason: 'The licence expired.' });
    expect(off.body).toMatchObject({
      status: 'unpublished',
      isPublic: false,
      staffReason: 'The licence expired.',
    });
    expect((await staff(id, 'unpublish', { reason: 'Again.' })).status).toBe(409);
  });

  it('gives 409 to the second of two decisions at the same time', async () => {
    const id = await submit([cleaning]);
    const [a, b] = await Promise.all([
      staff(id, 'approve'),
      staff(id, 'reject', { reason: 'No.' }, mod),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });

  it('refuses the own provider and a wrong role, and gives 404 for an unknown id', async () => {
    const id = await submit([cleaning]);
    const own = await api
      .put('/services/providers/me')
      .set(as(ADMIN, 'Admin'))
      .send(profile([cleaning]));
    expect(own.status).toBe(201);
    expect((await staff(own.body.id as string, 'approve')).status).toBe(403);
    expect((await staff(id, 'approve', undefined, as(OWNER, 'User'))).status).toBe(403);
    expect((await api.get('/services/staff/providers').set(as(OWNER, 'Agent'))).status).toBe(403);
    expect((await api.get('/services/staff/providers')).status).toBe(401);
    expect((await staff('0190a000-0000-7000-8000-00000000ffff', 'approve')).status).toBe(404);
    expect((await staff('nope', 'approve')).status).toBe(404);
  });

  it('keeps the audit append-only, and erasure removes the owner rows and clears the actor', async () => {
    const id = await submit([cleaning]);
    await staff(id, 'approve');
    await expect(
      pool.query("UPDATE services.service_provider_audit SET action = 'reject'"),
    ).rejects.toThrow(/append-only/);
    await expect(pool.query('DELETE FROM services.service_provider_audit')).rejects.toThrow(
      /append-only/,
    );
    await api.delete(`/internal/account/${ADMIN}/data`).set('X-Internal-Key', KEY);
    const row = (await pool.query('SELECT actor_account_id FROM services.service_provider_audit'))
      .rows[0] as { actor_account_id: string | null };
    expect(row.actor_account_id).toBeNull();
    await api.delete(`/internal/account/${OWNER}/data`).set('X-Internal-Key', KEY);
    expect(await audit()).toEqual([]);
  });

  it('refuses an approve on a version staff did not read, and changes nothing', async () => {
    const id = await submit([cleaning]);
    const read = (await api.get(`/services/staff/providers/${id}`).set(admin)).body.updatedAt;
    await staff(id, 'reject', { reason: 'Add your address.' }, mod);
    await api
      .put('/services/providers/me')
      .set(as(OWNER))
      .send(profile([cleaning], { about: 'Edited.' }));
    await api.post('/services/providers/me/submit').set(as(OWNER));
    const stale = await staff(id, 'approve', { updatedAt: read });
    expect(stale.status).toBe(409);
    const now = (await api.get(`/services/staff/providers/${id}`).set(admin)).body;
    expect(now).toMatchObject({ status: 'pending_review', isPublic: false });
    expect(await audit()).toEqual(['reject']);
    expect((await staff(id, 'approve')).status).toBe(200);
  });

  it('refuses a check on a credential that changed after staff read it', async () => {
    const id = await submit([plumbing], true);
    const detail = (await api.get(`/services/staff/providers/${id}`).set(admin)).body;
    const credential = detail.credentials[0] as { id: string; updatedAt: string };
    await staff(id, 'reject', { reason: 'Check the number.' });
    await api
      .put(`/services/providers/me/credentials/${credential.id}`)
      .set(as(OWNER))
      .send({ type: 'Master plumber', number: 'MD-77' });
    await api.post('/services/providers/me/submit').set(as(OWNER));
    const url = `/services/staff/providers/${id}/credentials/${credential.id}/check`;
    const stale = await api
      .post(url)
      .set(admin)
      .send({ updatedAt: credential.updatedAt, result: 'valid', register: 'MD DLLR' });
    expect(stale.status).toBe(409);
    const row = (
      await pool.query(
        'SELECT check_result FROM services.service_provider_credentials WHERE id = $1',
        [credential.id],
      )
    ).rows[0] as { check_result: string | null };
    expect(row.check_result).toBeNull();
  });

  it('does not count a checked licence that expired', async () => {
    const id = await submit([plumbing], true);
    const credential = (await api.get(`/services/staff/providers/${id}`).set(admin)).body
      .credentials[0] as { id: string; updatedAt: string };
    await api
      .post(`/services/staff/providers/${id}/credentials/${credential.id}/check`)
      .set(admin)
      .send({ updatedAt: credential.updatedAt, result: 'valid', register: 'MD DLLR' });
    await pool.query(
      'UPDATE services.service_provider_credentials SET expires_on = current_date - 1 WHERE id = $1',
      [credential.id],
    );
    const refused = await staff(id, 'approve');
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('Plumbing');
  });
});
