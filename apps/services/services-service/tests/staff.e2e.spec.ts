import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';

const KEY = 'k'.repeat(40);
const OWNER = '0190a000-0000-7000-8000-0000000000b1';
const STAFF = '0190a000-0000-7000-8000-0000000000b2';
const OTHER_OWNER = '0190a000-0000-7000-8000-0000000000b3';

/** The bearer value is `<account id>:<role>,<role>`. */
const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

const body = {
  businessName: 'Acme Movers',
  about: 'We move homes.',
  categories: ['movers'],
  servicePlaces: ['md|bethesda'],
  license: { type: 'Contractor', number: '12345', state: 'MD' },
};

describe('staff review on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, introspection, internalKey: () => KEY }));
  const owner = { Authorization: `Bearer ${OWNER}:User` };
  const staff = { Authorization: `Bearer ${STAFF}:Moderator,User` };
  const erase = (id: string): request.Test =>
    api.delete(`/internal/account/${id}/data`).set('X-Internal-Key', KEY);
  const wipe = async (): Promise<void> => {
    for (const id of [OWNER, STAFF, OTHER_OWNER]) await erase(id);
  };

  const submitted = async (): Promise<string> => {
    const saved = await api.put('/profiles/me').set(owner).send(body);
    await api.post('/profiles/me/submit').set(owner);
    return saved.body.id as string;
  };
  const decide = (id: string, decision: string, reason = 'Checked.'): request.Test =>
    api.post(`/staff/profiles/${id}/decision`).set(staff).send({ decision, reason });
  const audit = async (
    id: string,
  ): Promise<{ action: string; actor_account_id: string | null }[]> =>
    (
      await pool.query(
        'SELECT action, actor_account_id FROM services.profile_decisions WHERE profile_id = $1 ORDER BY created_at, id',
        [id],
      )
    ).rows as never;

  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await pool.end();
  });

  it('takes a profile from draft to published, and reads it back', async () => {
    const id = await submitted();
    expect((await decide(id, 'publish')).status).toBe(204);
    const read = await api.get('/profiles/me').set(owner);
    expect(read.body.state).toBe('published');
    expect(read.body.isPublic).toBe(true);
    expect(read.body.staffReason).toBe('Checked.');
    const view = await api.get(`/staff/profiles/${id}`).set(staff);
    expect(view.body.published.businessName).toBe('Acme Movers');
    expect(view.body.decisions.map((d: { action: string }) => d.action)).toEqual(['published']);
    expect(JSON.stringify(view.body)).not.toContain(OWNER);
  });

  it('needs a staff role and a reason', async () => {
    const id = await submitted();
    const post = (auth: Record<string, string>, payload: object): request.Test =>
      api.post(`/staff/profiles/${id}/decision`).set(auth).send(payload);
    expect((await post(owner, { decision: 'publish', reason: 'x' })).status).toBe(403);
    expect((await api.get('/staff/profiles/submitted')).status).toBe(401);
    expect((await post(staff, { decision: 'publish' })).status).toBe(400);
    expect((await post(staff, { decision: 'publish', reason: '  ' })).status).toBe(400);
    for (const role of ['Admin', 'SuperAdmin', 'Moderator']) {
      const res = await api
        .get('/staff/profiles/submitted')
        .set({ Authorization: `Bearer ${STAFF}:${role}` });
      expect(res.status).toBe(200);
    }
    expect(
      (await api.get('/staff/profiles/submitted').set({ Authorization: `Bearer ${STAFF}:Support` }))
        .status,
    ).toBe(403);
  });

  it('refuses a decision on the staff own profile', async () => {
    const saved = await api.put('/profiles/me').set(staff).send(body);
    await api.post('/profiles/me/submit').set(staff);
    expect((await decide(saved.body.id, 'publish')).status).toBe(403);
    expect((await audit(saved.body.id)).length).toBe(0);
  });

  it('lists submitted profiles oldest first with the time waiting', async () => {
    const first = await submitted();
    await api
      .put('/profiles/me')
      .set({ Authorization: `Bearer ${OTHER_OWNER}:User` })
      .send(body);
    await api.post('/profiles/me/submit').set({ Authorization: `Bearer ${OTHER_OWNER}:User` });
    const res = await api.get('/staff/profiles/submitted').set(staff);
    const ours = res.body.items.filter((i: { businessName: string }) => i.businessName);
    expect(ours[0].id).toBe(first);
    expect(ours[0].waitingSeconds).toBeGreaterThanOrEqual(0);
    const times = res.body.items.map((i: { submittedAt: string }) => i.submittedAt);
    expect([...times].sort()).toEqual(times);
  });

  it('keeps the last approved version public while a change waits', async () => {
    const id = await submitted();
    await decide(id, 'publish');
    await api
      .put('/profiles/me')
      .set(owner)
      .send({ ...body, about: 'Changed.' });
    const view = await api.get(`/staff/profiles/${id}`).set(staff);
    expect(view.body.state).toBe('submitted');
    expect(view.body.isPublic).toBe(true);
    expect(view.body.published.about).toBe('We move homes.');
    expect(view.body.profile.about).toBe('Changed.');
    expect((await decide(id, 'request_changes', 'Fix it.')).status).toBe(204);
    expect((await api.get(`/staff/profiles/${id}`).set(staff)).body.isPublic).toBe(true);
    expect((await decide(id, 'unpublish', 'Removed.')).status).toBe(204);
    expect((await api.get(`/staff/profiles/${id}`).set(staff)).body.isPublic).toBe(false);
  });

  it('answers 200 for a limit that is not a whole number', async () => {
    expect((await api.get('/staff/profiles/submitted?limit=1.5').set(staff)).status).toBe(200);
    expect((await api.get('/staff/profiles/submitted?limit=abc').set(staff)).status).toBe(200);
  });

  it('refuses a decision that does not fit the state', async () => {
    const id = await submitted();
    expect((await decide(id, 'unpublish')).status).toBe(409);
    await decide(id, 'publish');
    expect((await decide(id, 'publish')).status).toBe(409);
    expect((await decide('0190a000-0000-7000-8000-0000000000ff', 'publish')).status).toBe(404);
  });

  it('records a license check, shows it, and hides it after the license changes', async () => {
    const id = await submitted();
    const check = (payload: object): request.Test =>
      api.post(`/staff/profiles/${id}/license-check`).set(staff).send(payload);
    expect((await check({ checkedOn: '2999-01-01', register: 'MD DLLR' })).status).toBe(400);
    expect((await check({ checkedOn: '2026-12-01', register: 'MD DLLR' })).status).toBe(204);
    const view = await api.get(`/staff/profiles/${id}`).set(staff);
    expect(view.body.licenseChecked).toEqual({ checkedOn: '2026-12-01', register: 'MD DLLR' });
    expect(JSON.stringify(view.body)).not.toMatch(/verified|insured/i);
    await decide(id, 'request_changes');
    await api
      .put('/profiles/me')
      .set(owner)
      .send({ ...body, license: { type: 'Contractor', number: '99999', state: 'MD' } });
    expect((await api.get('/profiles/me').set(owner)).body.licenseChecked).toBeNull();
  });

  it('keeps the audit table append-only', async () => {
    const id = await submitted();
    await decide(id, 'publish');
    await expect(
      pool.query("UPDATE services.profile_decisions SET reason = 'x' WHERE profile_id = $1", [id]),
    ).rejects.toThrow(/append-only/);
    await expect(
      pool.query('DELETE FROM services.profile_decisions WHERE profile_id = $1', [id]),
    ).rejects.toThrow(/append-only/);
    await expect(pool.query('TRUNCATE services.profile_decisions')).rejects.toThrow(/append-only/);
    expect((await audit(id)).length).toBe(1);
  });

  it('erases every table that holds an account id', async () => {
    const id = await submitted();
    await decide(id, 'publish');
    // The staff account erase clears the actor id and keeps the row.
    expect((await erase(STAFF)).body).toEqual({ services: 1 });
    expect(await audit(id)).toEqual([{ action: 'published', actor_account_id: null }]);
    // The owner erase deletes the profile, its versions and its audit rows.
    expect((await erase(OWNER)).body).toEqual({ services: 2 });
    expect(await audit(id)).toEqual([]);
    expect((await erase(OWNER)).body).toEqual({ services: 0 });
  });
});
