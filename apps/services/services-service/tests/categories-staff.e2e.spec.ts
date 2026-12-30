import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { createPool } from '../src/shared/db';
import type { IntrospectionOutcome } from '../src/shared/account-introspection';

/** The cookie picks the caller: `admin`, `agent` or none. Real Postgres, no other stand-in. */
const ADMIN_ID = randomUUID();
const introspect = async (headers: { cookie?: string }): Promise<IntrospectionOutcome> => {
  const roles = /session=(\w+)/.exec(headers.cookie ?? '')?.[1];
  if (roles === 'admin') return { kind: 'account', accountId: ADMIN_ID, roles: ['Admin'] };
  if (roles === 'agent')
    return { kind: 'account', accountId: randomUUID(), roles: ['User', 'Agent'] };
  return { kind: 'signed-out' };
};

describe('service categories on a real database', () => {
  const pool = createPool();
  const app = request(createApp({ pool, introspection: { introspect } }));
  const admin = { Cookie: 'session=admin' };
  const suffix = randomUUID().slice(0, 8);
  const created: string[] = [];

  afterAll(async () => {
    await pool.query('DELETE FROM services.service_category_audit WHERE category_id = ANY($1)', [
      created,
    ]);
    await pool.query('DELETE FROM services.service_categories WHERE id = ANY($1)', [created]);
    await pool.end();
  });

  const add = async (slug: string, extra: object = {}) => {
    const response = await app
      .post('/services/staff/categories')
      .set(admin)
      .send({ slug, name: slug, summary: 'Test.', engagementModel: 'booking', ...extra });
    if (response.status === 201) created.push(response.body.id);
    return response;
  };
  const publicList = async () =>
    (await app.get('/services/categories')).body.categories as {
      slug: string;
      name: string;
      children: { slug: string }[];
    }[];

  it('adds a category through staff, and reads it back in public with its name as typed', async () => {
    const name = "Pool  Care & Spa's Pros";
    const slug = `pool-care-${suffix}`;
    const before = await app.get('/services/categories');
    const response = await add(slug, { name, sortOrder: 5 });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      slug,
      name,
      openForConsumers: false,
      openForProviders: false,
    });
    expect((await publicList()).map((row) => row.slug)).not.toContain(slug);

    const opened = await app
      .patch(`/services/staff/categories/${response.body.id}`)
      .set(admin)
      .send({ updatedAt: response.body.updatedAt, openForConsumers: true });
    expect(opened.status).toBe(200);
    expect(Date.parse(opened.body.updatedAt)).toBeGreaterThan(Date.parse(response.body.updatedAt));

    const after = await app.get('/services/categories');
    expect(after.body.categories[0]).toMatchObject({ slug, name });
    expect(after.headers['cache-control']).toBe('public, max-age=60');
    expect(after.headers['etag']).not.toBe(before.headers['etag']);
    expect(
      (await app.get('/services/categories').set('If-None-Match', String(after.headers['etag'])))
        .status,
    ).toBe(304);
  });

  it('refuses a duplicate slug, a bad slug, a wrong role and no session', async () => {
    const slug = `dup-${suffix}`;
    expect((await add(slug)).status).toBe(201);
    expect((await add(slug)).status).toBe(409);
    expect((await add('Not A Slug')).status).toBe(400);
    expect(
      (await app.get('/services/staff/categories').set({ Cookie: 'session=agent' })).status,
    ).toBe(403);
    expect((await app.get('/services/staff/categories')).status).toBe(401);
    expect((await app.post('/services/staff/categories').send({})).status).toBe(401);
  });

  it('answers 409 to the second of two changes with the same version, and keeps the first', async () => {
    const row = (await add(`race-${suffix}`)).body;
    const change = (name: string) =>
      app
        .patch(`/services/staff/categories/${row.id}`)
        .set(admin)
        .send({ updatedAt: row.updatedAt, name });
    const [first, second] = [await change('First'), await change('Second')];
    expect([first.status, second.status]).toEqual([200, 409]);
    const now = (await app.get('/services/staff/categories').set(admin)).body.categories.find(
      (each: { id: string }) => each.id === row.id,
    );
    expect(now.name).toBe('First');
  });

  it('changes nothing for a slug in the body and never deletes', async () => {
    const row = (await add(`fixed-${suffix}`)).body;
    const path = `/services/staff/categories/${row.id}`;
    expect(
      (await app.patch(path).set(admin).send({ updatedAt: row.updatedAt, slug: 'other' })).status,
    ).toBe(400);
    expect((await app.delete(path).set(admin)).status).toBe(404);
  });

  it('keeps the parent rules in the database', async () => {
    const parent = (await add(`parent-${suffix}`)).body;
    const child = (await add(`child-${suffix}`, { parentId: parent.id })).body;
    expect(child.parentId).toBe(parent.id);
    expect((await add(`grand-${suffix}`, { parentId: child.id })).status).toBe(400);
    const patch = (row: { id: string; updatedAt: string }, body: object) =>
      app
        .patch(`/services/staff/categories/${row.id}`)
        .set(admin)
        .send({ updatedAt: row.updatedAt, ...body });
    expect((await patch(parent, { parentId: parent.id })).status).toBe(400);
    expect((await patch(parent, { parentId: child.id })).status).toBe(400);
    expect((await patch(child, { parentId: randomUUID() })).status).toBe(400);
  });

  it('writes one audit row for each change with the actor, and the old and new values', async () => {
    const row = (await add(`audit-${suffix}`)).body;
    await app
      .patch(`/services/staff/categories/${row.id}`)
      .set(admin)
      .send({ updatedAt: row.updatedAt, name: 'Renamed', settlementService: true });
    const { rows } = await pool.query(
      'SELECT action, actor_account_id, old_values, new_values FROM services.service_category_audit WHERE category_id = $1 ORDER BY id',
      [row.id],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      action: 'create',
      actor_account_id: ADMIN_ID,
      old_values: null,
    });
    expect(rows[1]).toMatchObject({ action: 'update', actor_account_id: ADMIN_ID });
    expect([rows[1].old_values.name, rows[1].new_values.name]).toEqual([row.name, 'Renamed']);
    expect([rows[1].old_values.settlement_service, rows[1].new_values.settlement_service]).toEqual([
      false,
      true,
    ]);
  });
});
