import axios from 'axios';
import { citiesResponseSchema, listingsEnvelopeSchema } from '@cribstop/property-contracts';
import { closePool, getPool } from '../src/db/pool';
import { assertFixturesEnabled } from './support/fixtures';

/**
 * #1264. `GET /listings/cities` against a REAL service and REAL database. The two states are
 * reserved for this suite, so the totals and the order hold whatever other suites seeded.
 */

const RUN = Date.now().toString(36);
const STATE_A = 'ZX';
const STATE_B = 'ZW';

let seq = 0;

/** The two states hold only this suite's rows, so a rerun starts from none. */
async function clearStates() {
  const pool = getPool();
  await pool.query('DELETE FROM listings WHERE state = ANY($1)', [[STATE_A, STATE_B]]);
  await pool.query('DELETE FROM properties WHERE state = ANY($1)', [[STATE_A, STATE_B]]);
}

async function seed(state: string, city: string, count: number) {
  const pool = getPool();
  for (let i = 0; i < count; i += 1) {
    seq += 1;
    const key = `e2e-cities-${RUN}-${seq}`;
    const property = await pool.query<{ id: string }>(
      `INSERT INTO properties (address_raw, street_line, city, state, zip5, address_key,
                               beds, property_type, is_sample)
       VALUES ($1, $1, $2, $3, '21701', $4, 3, 'Single Family', true) RETURNING id`,
      [`${seq} Cities Fixture St`, city, state, key],
    );
    await pool.query(
      `INSERT INTO listings (property_id, title, offer_kind, status, source, list_price,
                             city, state, zip5, beds, consumer_status, broker_name, broker_phone,
                             office_name, last_updated, listed_at, media_display_allowed,
                             address_display_allowed, is_sample)
       VALUES ($1, $2, 'sale', 'Active', 'internal', 400000, $3, $4, '21701', 3,
               'Active', 'Broker', '555-0100', 'Office', now(), now(), true, true, true)`,
      [property.rows[0]?.id, `E2E Fixture (Sample) ${key}`, city, state],
    );
  }
}

async function cities(query: string) {
  const response = await axios.get(`/listings/cities?${query}`, { validateStatus: () => true });
  expect(response.status).toBe(200);
  return citiesResponseSchema.parse(response.data);
}

const CITY_BIG = `Big ${RUN}`;
const CITY_B = `Bravo ${RUN}`;
const CITY_C = `Charlie ${RUN}`;
const CITY_SMALL = `Small ${RUN}`;
const CITY_OTHER = `Other ${RUN}`;

beforeAll(async () => {
  assertFixturesEnabled();
  await clearStates();
  await seed(STATE_A, CITY_BIG, 3);
  await seed(STATE_A, CITY_C, 2);
  await seed(STATE_A, CITY_B, 2);
  await seed(STATE_A, CITY_SMALL, 1);
  await seed(STATE_B, CITY_OTHER, 4);
});

afterAll(async () => {
  await clearStates();
  await closePool();
});

describe('GET /listings/cities (#1264)', () => {
  it('orders by count, then name', async () => {
    const body = await cities(`state=${STATE_A}`);
    expect(body.cities).toEqual([
      { city: CITY_BIG, state: STATE_A, count: 3 },
      { city: CITY_B, state: STATE_A, count: 2 },
      { city: CITY_C, state: STATE_A, count: 2 },
      { city: CITY_SMALL, state: STATE_A, count: 1 },
    ]);
    expect(body.total).toBe(4);
  });

  it('reads two states in one list', async () => {
    const body = await cities(`state=${STATE_A}&state=${STATE_B}`);
    expect(body.cities[0]).toEqual({ city: CITY_OTHER, state: STATE_B, count: 4 });
    expect(body.cities.map((c) => c.city)).toEqual([
      CITY_OTHER,
      CITY_BIG,
      CITY_B,
      CITY_C,
      CITY_SMALL,
    ]);
    expect(body.total).toBe(5);
  });

  it('applies minCount to the list and to the total', async () => {
    const body = await cities(`state=${STATE_A}&minCount=2`);
    expect(body.cities.map((c) => c.city)).toEqual([CITY_BIG, CITY_B, CITY_C]);
    expect(body.total).toBe(3);
  });

  it('pages with limit and offset, and keeps the exact total', async () => {
    const first = await cities(`state=${STATE_A}&limit=2`);
    const second = await cities(`state=${STATE_A}&limit=2&offset=2`);
    const past = await cities(`state=${STATE_A}&limit=2&offset=10`);
    expect(first.cities.map((c) => c.city)).toEqual([CITY_BIG, CITY_B]);
    expect(second.cities.map((c) => c.city)).toEqual([CITY_C, CITY_SMALL]);
    expect([first.total, second.total, past.total]).toEqual([4, 4, 4]);
    expect(past.cities).toEqual([]);
  });

  it('matches the total of GET /listings for the same city', async () => {
    const body = await cities(`state=${STATE_A}`);
    for (const row of body.cities) {
      const search = await axios.get(
        `/listings?city=${encodeURIComponent(row.city)}&state=${STATE_A}`,
      );
      expect(listingsEnvelopeSchema.parse(search.data).total).toBe(row.count);
    }
  });

  it('answers 400 for an unknown parameter, a missing state and a bad limit', async () => {
    for (const query of [`state=${STATE_A}&sort=name`, '', `state=${STATE_A}&limit=0`]) {
      const response = await axios.get(`/listings/cities?${query}`, { validateStatus: () => true });
      expect(response.status).toBe(400);
    }
  });
});
