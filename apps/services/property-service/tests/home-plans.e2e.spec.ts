import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import axios from 'axios';
import {
  HOME_PLAN_CUSTOM_TASKS_MAX,
  homePlanListSchema,
  homePlanSchema,
  SIGN_IN_REQUIRED_BODY,
} from '@cribstop/property-contracts';
import { closePool, getPool } from '../src/db/pool';
import { eraseAccountHomePlans } from '../src/home-plans/store';
import {
  bearerFor,
  startIntrospectionStub,
  stopIntrospectionStub,
} from './support/introspection-stub';
import { assertFixturesEnabled } from './support/fixtures';

/**
 * #1092. Move plans against a REAL service and a REAL database. The service must run with
 * `ACCOUNT_SERVICE_INTROSPECT_URL` set to the stub this file starts.
 */
const RUN = Date.now().toString(36);
const as = (accountId: string) => ({
  headers: bearerFor(accountId, []),
  validateStatus: () => true,
});
const anonymous = { validateStatus: () => true };

let stub: Server;
let homeId = '';
let listingId = '';
const owner = randomUUID();
const other = randomUUID();
const requester = randomUUID();
const multi = randomUUID();
const accounts = [owner, other, requester, multi];

const create = (account: string, home: string, intent = 'buy') =>
  axios.post('/home-plans', { homeId: home, intent }, as(account));
const ids = (plan: { tasks: { id: string }[] }) => plan.tasks.map((task) => task.id);

beforeAll(async () => {
  assertFixturesEnabled();
  stub = await startIntrospectionStub();
  const pool = getPool();
  const property = await pool.query<{ id: string }>(
    `INSERT INTO properties (address_raw, street_line, city, state, zip5, address_key, beds,
                             property_type, is_sample)
     VALUES ('1 Plan Fixture St', '1 Plan Fixture St', 'Frederick', 'MD', '21701', $1, 3,
             'Single Family', true) RETURNING id`,
    [`e2e-plans-${RUN}`],
  );
  homeId = property.rows[0]?.id ?? '';
  const listing = await pool.query<{ id: string }>(
    `INSERT INTO listings (property_id, title, offer_kind, status, source, list_price, city, state,
                           zip5, beds, consumer_status, broker_name, broker_phone, office_name,
                           last_updated, listed_at, media_display_allowed, address_display_allowed,
                           is_sample)
     VALUES ($1, $2, 'sale', 'Active', 'internal', 400000, 'Frederick', 'MD', '21701', 3,
             'Active', 'Broker', '555-0100', 'Office', now(), now(), true, true, true)
     RETURNING id`,
    [homeId, `E2E Fixture (Sample) plans-${RUN}`],
  );
  listingId = listing.rows[0]?.id ?? '';
  await pool.query('INSERT INTO saved_homes (account_id, property_id) VALUES ($1, $2)', [
    owner,
    homeId,
  ]);
  await pool.query(
    `INSERT INTO listing_inquiries (listing_id, kind, message, status, account_id)
     VALUES ($1, 'message', 'Hello (e2e)', 'new', $2)`,
    [listingId, requester],
  );
});

afterAll(async () => {
  const pool = getPool();
  await pool.query('DELETE FROM home_plans WHERE account_id = ANY($1::uuid[])', [accounts]);
  await pool.query('DELETE FROM plan_task_templates WHERE id LIKE $1', ['e2e-%']);
  await pool.query('DELETE FROM saved_homes WHERE account_id = ANY($1::uuid[])', [accounts]);
  await pool.query('DELETE FROM listing_inquiries WHERE account_id = ANY($1::uuid[])', [accounts]);
  await pool.query('DELETE FROM listings WHERE id = $1', [listingId]);
  await pool.query('DELETE FROM properties WHERE id = $1 OR address_key LIKE $2', [
    homeId,
    `e2e-plans-multi-${RUN}-%`,
  ]);
  await stopIntrospectionStub(stub);
  await closePool();
});

describe('home plans (#1092)', () => {
  it('answers 401 on every route when signed out', async () => {
    const id = randomUUID();
    const responses = await Promise.all([
      axios.get('/home-plans', anonymous),
      axios.post('/home-plans', {}, anonymous),
      axios.get(`/home-plans/${id}`, anonymous),
      axios.patch(`/home-plans/${id}`, {}, anonymous),
      axios.post(`/home-plans/${id}/tasks`, {}, anonymous),
      axios.patch(`/home-plans/${id}/tasks/x`, {}, anonymous),
      axios.delete(`/home-plans/${id}/tasks/x`, anonymous),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.data).toEqual(SIGN_IN_REQUIRED_BODY);
    }
  });

  it('creates once for each account and home, and a repeat returns the same plan', async () => {
    const first = await create(owner, homeId);
    const second = await create(owner, homeId, 'rent');
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.data.id).toBe(first.data.id);
    expect(second.data.intent).toBe('buy');
    const plan = homePlanSchema.parse(first.data);
    expect(plan).toMatchObject({ state: 'MD', stage: 'looking', stageSetByUser: false });
    const count = await getPool().query('SELECT 1 FROM home_plans WHERE account_id = $1', [owner]);
    expect(count.rows).toHaveLength(1);
    expect(
      homePlanListSchema.parse((await axios.get('/home-plans', as(owner))).data).items,
    ).toHaveLength(1);
  });

  it('plans for a home with a request of the account', async () => {
    expect((await create(requester, homeId, 'rent')).status).toBe(201);
  });

  it('answers 404 for a home the account neither saved nor asked about', async () => {
    expect((await create(other, homeId)).status).toBe(404);
    expect((await create(owner, randomUUID())).status).toBe(404);
  });

  it('answers 404 on every route of another account’s plan, with one body', async () => {
    const plan = (await axios.get('/home-plans', as(owner))).data.items[0];
    const base = `/home-plans/${plan.id}`;
    const responses = await Promise.all([
      axios.get(base, as(other)),
      axios.patch(base, { stage: 'moving' }, as(other)),
      axios.post(`${base}/tasks`, { title: 'x' }, as(other)),
      axios.patch(`${base}/tasks/book-movers`, { done: true }, as(other)),
      axios.delete(`${base}/tasks/${randomUUID()}`, as(other)),
      axios.get(`/home-plans/${randomUUID()}`, as(other)),
      axios.get('/home-plans/not-an-id', as(other)),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.data).toEqual(responses[0]?.data);
    }
    expect((await axios.get('/home-plans', as(other))).data.items).toEqual([]);
    expect((await axios.get(base, as(owner))).data.stage).toBe('looking');
  });

  it('picks the tasks from the rows by intent and state', async () => {
    const plan = (await axios.get('/home-plans', as(owner))).data.items[0];
    expect(ids(plan)).toEqual(expect.arrayContaining(['book-inspection', 'license-address-md']));
    expect(ids(plan)).not.toContain('read-full-lease');
    expect(ids(plan)).not.toContain('license-address-va');
    const rent = (await axios.get('/home-plans', as(requester))).data.items[0];
    expect(ids(rent)).toEqual(expect.arrayContaining(['read-full-lease', 'license-address-md']));
    expect(ids(rent)).not.toContain('book-inspection');
  });

  it('shows a new row at once, with no release, and hides an inactive one', async () => {
    const pool = getPool();
    await pool.query(
      `INSERT INTO plan_task_templates (id, stage, intent, states, position, title, service_slug)
       VALUES ('e2e-new-task', 'looking', 'buy', '{MD}', 5, 'E2E task', 'movers'),
              ('e2e-other-state', 'looking', 'buy', '{VA}', 6, 'E2E other state', NULL)`,
    );
    const plan = (await axios.get('/home-plans', as(owner))).data.items[0];
    expect(ids(plan)).toContain('e2e-new-task');
    expect(ids(plan)).not.toContain('e2e-other-state');
    expect(plan.tasks.find((t: { id: string }) => t.id === 'e2e-new-task').serviceSlug).toBe(
      'movers',
    );
    await pool.query("UPDATE plan_task_templates SET active = false WHERE id = 'e2e-new-task'");
    expect(ids((await axios.get('/home-plans', as(owner))).data.items[0])).not.toContain(
      'e2e-new-task',
    );
  });

  it('sets and clears the stage and the move date', async () => {
    const plan = (await axios.get('/home-plans', as(owner))).data.items[0];
    const set = await axios.patch(
      `/home-plans/${plan.id}`,
      { stage: 'moving', moveDate: '2027-03-01' },
      as(owner),
    );
    expect(set.data).toMatchObject({
      stage: 'moving',
      stageSetByUser: true,
      moveDate: '2027-03-01',
    });
    const cleared = await axios.patch(
      `/home-plans/${plan.id}`,
      { stage: null, moveDate: null },
      as(owner),
    );
    expect(cleared.data).toMatchObject({ stage: 'looking', stageSetByUser: false, moveDate: null });
    for (const bad of [{}, { stage: 'bogus' }, { moveDate: '2027-02-30' }, { x: 1 }]) {
      expect((await axios.patch(`/home-plans/${plan.id}`, bad, as(owner))).status).toBe(400);
    }
  });

  it('checks and hides template tasks, and adds, checks and removes a task of the user', async () => {
    const plan = (await axios.get('/home-plans', as(owner))).data.items[0];
    const base = `/home-plans/${plan.id}`;
    const checked = await axios.patch(`${base}/tasks/book-movers`, { done: true }, as(owner));
    expect(checked.data.tasks.find((t: { id: string }) => t.id === 'book-movers')).toMatchObject({
      done: true,
      hidden: false,
    });
    const hidden = await axios.patch(`${base}/tasks/book-movers`, { hidden: true }, as(owner));
    expect(hidden.data.tasks.find((t: { id: string }) => t.id === 'book-movers')).toMatchObject({
      done: true,
      hidden: true,
    });
    expect(
      (await axios.patch(`${base}/tasks/no-such-task`, { done: true }, as(owner))).status,
    ).toBe(404);
    expect((await axios.patch(`${base}/tasks/book-movers`, {}, as(owner))).status).toBe(400);

    const added = await axios.post(
      `${base}/tasks`,
      { title: 'Call the utility office', stage: 'moving' },
      as(owner),
    );
    expect(added.status).toBe(201);
    const mine = added.data.tasks.find((t: { kind: string }) => t.kind === 'custom');
    expect(mine).toMatchObject({ title: 'Call the utility office', stage: 'moving', done: false });
    const done = await axios.patch(`${base}/tasks/${mine.id}`, { done: true }, as(owner));
    expect(done.data.tasks.find((t: { id: string }) => t.id === mine.id).done).toBe(true);
    expect((await axios.delete(`${base}/tasks/book-movers`, as(owner))).status).toBe(404);
    const removed = await axios.delete(`${base}/tasks/${mine.id}`, as(owner));
    expect(ids(removed.data)).not.toContain(mine.id);
    expect((await axios.post(`${base}/tasks`, { title: ' ' }, as(owner))).status).toBe(400);
  });

  it('limits the tasks that the user adds, also for parallel calls', async () => {
    const plan = (await axios.get('/home-plans', as(owner))).data.items[0];
    const calls = Array.from({ length: HOME_PLAN_CUSTOM_TASKS_MAX + 10 }, (_, i) =>
      axios.post(`/home-plans/${plan.id}/tasks`, { title: `T${i}` }, as(owner)),
    );
    const statuses = (await Promise.all(calls)).map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(HOME_PLAN_CUSTOM_TASKS_MAX);
    expect(statuses.filter((status) => status === 409)).toHaveLength(10);
  });

  it('keeps its own tasks and marks for each plan of an account', async () => {
    const pool = getPool();
    const homes: { id: string; state: string; intent: string }[] = [];
    for (const [n, state, intent] of [
      [1, 'VA', 'rent'],
      [2, 'DC', 'buy'],
      [3, 'MD', 'rent'],
    ] as const) {
      const row = await pool.query<{ id: string }>(
        `INSERT INTO properties (address_raw, street_line, city, state, zip5, address_key, beds,
                                 property_type, is_sample)
         VALUES ('9 Plan Fixture St', '9 Plan Fixture St', 'Test City', $1, '21701', $2, 3,
                 'Single Family', true) RETURNING id`,
        [state, `e2e-plans-multi-${RUN}-${n}`],
      );
      const id = row.rows[0]?.id ?? '';
      await pool.query('INSERT INTO saved_homes (account_id, property_id) VALUES ($1, $2)', [
        multi,
        id,
      ]);
      homes.push({ id, state, intent });
    }
    const created = [];
    for (const home of homes) {
      const response = await create(multi, home.id, home.intent);
      expect(response.status).toBe(201);
      created.push(response.data);
    }
    // A mark on the first plan only.
    await pool.query(
      'INSERT INTO home_plan_tasks (plan_id, template_id, done, hidden) ' +
        "VALUES ($1, 'book-movers', true, true)",
      [created[0].id],
    );

    const list = homePlanListSchema.parse((await axios.get('/home-plans', as(multi))).data).items;
    const byHome = new Map(list.map((plan) => [plan.homeId, plan]));
    const [va, dc, md] = homes.map((home) => byHome.get(home.id));
    expect(list).toHaveLength(3);
    expect(ids(va!)).toEqual(expect.arrayContaining(['license-address-va', 'read-full-lease']));
    expect(ids(va!)).not.toContain('license-address-dc');
    expect(ids(va!)).not.toContain('book-inspection');
    expect(ids(dc!)).toEqual(expect.arrayContaining(['license-address-dc', 'book-inspection']));
    expect(ids(dc!)).not.toContain('read-full-lease');
    expect(ids(md!)).toEqual(expect.arrayContaining(['license-address-md', 'read-full-lease']));
    expect(ids(md!)).not.toContain('license-address-va');
    const mark = (plan: { tasks: { id: string; done: boolean; hidden: boolean }[] }) =>
      plan.tasks.find((t) => t.id === 'book-movers');
    expect(mark(va!)).toMatchObject({ done: true, hidden: true });
    expect(mark(dc!)).toMatchObject({ done: false, hidden: false });
    expect(mark(md!)).toMatchObject({ done: false, hidden: false });
    // The list and the single read agree.
    const single = (await axios.get(`/home-plans/${created[1].id}`, as(multi))).data;
    expect(single.tasks).toEqual(dc!.tasks);
  });

  it('keeps the plan when the listing leaves the market', async () => {
    await getPool().query(
      "UPDATE listings SET consumer_status = NULL, status = 'Off Market' WHERE id = $1",
      [listingId],
    );
    const response = await axios.get('/home-plans', as(owner));
    expect(response.data.items).toHaveLength(1);
    expect(response.data.items[0].homeId).toBe(homeId);
  });

  it('erasure removes the plans and their tasks', async () => {
    const pool = getPool();
    const before = await pool.query(
      'SELECT 1 FROM home_plan_tasks t JOIN home_plans p ON p.id = t.plan_id WHERE p.account_id = $1',
      [owner],
    );
    expect(before.rows.length).toBeGreaterThan(0);
    expect(await eraseAccountHomePlans(pool, owner)).toBe(1);
    expect(await eraseAccountHomePlans(pool, owner)).toBe(0);
    const after = await pool.query(
      'SELECT 1 FROM home_plan_tasks t JOIN home_plans p ON p.id = t.plan_id WHERE p.account_id = $1',
      [owner],
    );
    expect(after.rows).toHaveLength(0);
  });
});
