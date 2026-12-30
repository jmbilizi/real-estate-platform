import { createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import type { IntrospectionClient } from '../src/shared/account-introspection';
import { createPool } from '../src/shared/db';

const KEY = 'k'.repeat(40);
const STAFF = '0190a000-0000-7000-8000-0000000000c0';
const OWNERS = [1, 2, 3, 4, 5].map((n) => `0190a000-0000-7000-8000-0000000000c${n}`);

const introspection: IntrospectionClient = {
  async introspect(headers) {
    const value = headers.authorization?.replace('Bearer ', '');
    if (!value) return { kind: 'signed-out' };
    const [accountId = '', roles = ''] = value.split(':');
    return { kind: 'account', accountId, roles: roles.split(',').filter(Boolean) };
  },
};

const base = {
  businessName: 'Acme',
  about: 'We help.',
  categories: ['movers'],
  servicePlaces: ['md|bethesda'],
};
type Item = { id: string; businessName: string };

describe('public list on a real database', () => {
  const pool = createPool();
  const api = request(createApp({ pool, introspection, internalKey: () => KEY }));
  const auth = (id: string, role = 'User'): { Authorization: string } => ({
    Authorization: `Bearer ${id}:${role}`,
  });
  const erase = (id: string): request.Test =>
    api.delete(`/internal/account/${id}/data`).set('X-Internal-Key', KEY);
  const wipe = async (): Promise<void> => {
    for (const id of [STAFF, ...OWNERS]) await erase(id);
  };
  const decide = (id: string, decision: string): request.Test =>
    api
      .post(`/staff/profiles/${id}/decision`)
      .set(auth(STAFF, 'Moderator'))
      .send({ decision, reason: 'Checked.' });

  /** Creates, submits and publishes one profile. Returns its id. */
  const publish = async (owner: string, patch: object = {}): Promise<string> => {
    const saved = await api
      .put('/profiles/me')
      .set(auth(owner))
      .send({ ...base, ...patch });
    await api.post('/profiles/me/submit').set(auth(owner));
    expect((await decide(saved.body.id, 'publish')).status).toBe(204);
    return saved.body.id as string;
  };
  const list = (query: string): request.Test => api.get(`/public/professionals?${query}`);
  const ids = (body: { items: Item[] }): string[] => body.items.map((i) => i.id);

  beforeEach(wipe);
  afterAll(async () => {
    await wipe();
    await pool.end();
  });

  it('lists published profiles for one category and place only', async () => {
    const a = await publish(OWNERS[0] as string);
    await publish(OWNERS[1] as string, { categories: ['cleaning'] });
    await publish(OWNERS[2] as string, { servicePlaces: ['va|reston'] });
    await api
      .put('/profiles/me')
      .set(auth(OWNERS[3] as string))
      .send(base);
    const res = await list('category=movers&place=md%7Cbethesda');
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual([a]);
  });

  it('lists a professional of a place whose name has a space', async () => {
    const id = await publish(OWNERS[0] as string, { servicePlaces: ['md|silver spring'] });
    const res = await list('category=movers&place=md%7Csilver%20spring');
    expect(res.status).toBe(200);
    expect(ids(res.body)).toEqual([id]);
    const plus = await list('category=movers&place=md%7Csilver+spring');
    expect(ids(plus.body)).toEqual([id]);
  });

  it('matches a neighborhood search to a professional who serves its city', async () => {
    const city = await publish(OWNERS[0] as string);
    const hood = await publish(OWNERS[1] as string, { servicePlaces: ['md|bethesda|woodmoor'] });
    const inHood = await list('category=movers&place=md%7Cbethesda%7Cwoodmoor');
    expect(ids(inHood.body).sort()).toEqual([city, hood].sort());
    const inCity = await list('category=movers&place=md%7Cbethesda');
    expect(ids(inCity.body)).toEqual([city]);
  });

  it('returns no account id, email or phone', async () => {
    const id = await publish(OWNERS[0] as string, { website: 'https://example.com' });
    const text = JSON.stringify([
      (await list('category=movers&place=md%7Cbethesda')).body,
      (await api.get(`/public/professionals/${id}`)).body,
    ]);
    for (const owner of OWNERS) expect(text).not.toContain(owner);
    expect(text).not.toMatch(/accountId|account_id|email|phone/i);
  });

  it('orders by the profile id and the date only, and no change moves it', async () => {
    const created: string[] = [];
    for (const owner of OWNERS) created.push(await publish(owner));
    const read = async (): Promise<{ date: string; order: string[] }> => {
      const res = await list('category=movers&place=md%7Cbethesda');
      return { date: res.body.date, order: ids(res.body) };
    };
    const first = await read();
    const rotate = (id: string): string =>
      createHash('md5')
        .update(id + first.date)
        .digest('hex');
    const expected = [...created].sort((x, y) =>
      rotate(x) === rotate(y) ? x.localeCompare(y) : rotate(x).localeCompare(rotate(y)),
    );
    expect(first.order).toEqual(expected);

    // A new name, a new about text, a license check, a staff decision and a second category.
    const target = created[0] as string;
    await api
      .post(`/staff/profiles/${target}/license-check`)
      .set(auth(STAFF, 'Moderator'))
      .send({ checkedOn: '2026-12-01', register: 'MD DLLR' });
    await api
      .put('/profiles/me')
      .set(auth(OWNERS[0] as string))
      .send({
        ...base,
        businessName: 'A new name',
        about: 'New.',
        categories: ['movers', 'cleaning'],
      });
    await decide(target, 'request_changes');
    await pool.query("UPDATE services.profiles SET updated_at = now() + interval '1 day'");
    expect((await read()).order).toEqual(first.order);
  });

  it('pages inside one day without a gap or a repeat', async () => {
    const created: string[] = [];
    for (const owner of OWNERS) created.push(await publish(owner));
    const full = ids((await list('category=movers&place=md%7Cbethesda')).body);
    const seen: string[] = [];
    let cursor = '';
    for (let i = 0; i < 5; i++) {
      const res = await list(`category=movers&place=md%7Cbethesda&limit=2${cursor}`);
      seen.push(...ids(res.body));
      if (!res.body.nextCursor) break;
      cursor = `&cursor=${res.body.nextCursor}`;
    }
    expect(seen).toEqual(full);
    expect(seen).toHaveLength(created.length);
  });

  it('keeps the date of the cursor', async () => {
    for (const owner of OWNERS) await publish(owner);
    const page = await list('category=movers&place=md%7Cbethesda&limit=1');
    const old = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(page.body.nextCursor, 'base64url').toString()),
        date: '2020-01-01',
      }),
    ).toString('base64url');
    const res = await list(`category=movers&place=md%7Cbethesda&limit=1&cursor=${old}`);
    expect(res.status).toBe(200);
    expect(res.body.date).toBe('2020-01-01');
  });

  it('reads one profile, and answers 404 after unpublish', async () => {
    const id = await publish(OWNERS[0] as string);
    expect((await api.get(`/public/professionals/${id}`)).status).toBe(200);
    expect((await decide(id, 'unpublish')).status).toBe(204);
    expect((await api.get(`/public/professionals/${id}`)).status).toBe(404);
    expect(ids((await list('category=movers&place=md%7Cbethesda')).body)).toEqual([]);
    expect((await api.get('/public/professionals/not-an-id')).status).toBe(404);
  });

  it('serves the approved copy while a change waits', async () => {
    const id = await publish(OWNERS[0] as string);
    await api
      .put('/profiles/me')
      .set(auth(OWNERS[0] as string))
      .send({ ...base, businessName: 'Pending name' });
    expect((await api.get(`/public/professionals/${id}`)).body.businessName).toBe('Acme');
  });

  it('shows a license check only when staff recorded it', async () => {
    const license = { type: 'Contractor', number: '1', state: 'MD' };
    const id = await publish(OWNERS[0] as string, { license });
    expect((await api.get(`/public/professionals/${id}`)).body.licenseChecked).toBeNull();
    await api
      .post(`/staff/profiles/${id}/license-check`)
      .set(auth(STAFF, 'Moderator'))
      .send({ checkedOn: '2026-12-01', register: 'MD DLLR' });
    expect((await api.get(`/public/professionals/${id}`)).body.licenseChecked).toEqual({
      checkedOn: '2026-12-01',
      register: 'MD DLLR',
    });
  });

  it.each([
    'place=md%7Cbethesda',
    'category=movers',
    'category=lenders&place=md%7Cbethesda',
    'category=movers&place=Bethesda',
    'category=movers&place=md%7Cbethesda&limit=0',
    'category=movers&place=md%7Cbethesda&language=es&cursor=abc',
    'category=movers&place=md%7Cbethesda&cursor=abc',
  ])('answers 400 to %s', async (query) => {
    expect((await list(query)).status).toBe(400);
  });
});
