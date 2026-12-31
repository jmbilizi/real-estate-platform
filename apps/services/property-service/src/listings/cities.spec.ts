import request from 'supertest';
import { citiesRequestSchema } from '@cribstop/property-contracts';
import { createApp } from '../app';
import { getCities } from './cities';
import type { ReadPool } from './repository';

function recordingPool(rows: unknown[]): { pool: ReadPool; texts: string[]; values: unknown[][] } {
  const texts: string[] = [];
  const values: unknown[][] = [];
  const query = <T>(text: string, params?: unknown[]): Promise<{ rows: T[] }> => {
    texts.push(text);
    values.push(params ?? []);
    return Promise.resolve({ rows: text.includes('WITH spelled') ? (rows as T[]) : [] });
  };
  return {
    pool: { query, connect: () => Promise.resolve({ query, release: () => undefined }) },
    texts,
    values,
  };
}

const parse = (query: Record<string, string | string[]>) => citiesRequestSchema.parse(query);

describe('getCities (#1264)', () => {
  it('maps the rows to cities and an exact total', async () => {
    const { pool } = recordingPool([
      { total: 2, state: 'MD', city: 'Frederick', count: 490 },
      { total: 2, state: 'MD', city: 'Lusby', count: 138 },
    ]);
    expect(await getCities(pool, parse({ state: 'MD' }))).toEqual({
      cities: [
        { city: 'Frederick', state: 'MD', count: 490 },
        { city: 'Lusby', state: 'MD', count: 138 },
      ],
      total: 2,
    });
  });

  it('answers an empty page with its total and no city', async () => {
    const { pool } = recordingPool([{ total: 9, state: null, city: null, count: null }]);
    expect(await getCities(pool, parse({ state: 'MD', offset: '50' }))).toEqual({
      cities: [],
      total: 9,
    });
  });

  it('answers no match with total 0', async () => {
    const { pool } = recordingPool([]);
    expect(await getCities(pool, parse({ state: 'MD' }))).toEqual({ cities: [], total: 0 });
  });

  it('reads listings with the collapse and visibility rule, JIT off, in one read-only transaction', async () => {
    const { pool, texts } = recordingPool([]);
    await getCities(pool, parse({ state: 'MD' }));
    const sql = texts.find((text) => text.includes('WITH spelled')) as string;
    expect(sql).toContain('FROM listings v');
    expect(sql).not.toContain('listing_search_v');
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('ORDER BY city_count DESC, lower(city), state_key');
    expect(texts[0]).toContain('REPEATABLE READ READ ONLY');
    expect(texts).toContain('SET LOCAL jit = off');
    expect(texts[texts.length - 1]).toBe('COMMIT');
  });

  it('binds the sale and rent types for `all`, never sold', async () => {
    const { pool, values } = recordingPool([]);
    await getCities(pool, parse({ state: ['VA', 'MD'], minCount: '3', limit: '10', offset: '20' }));
    const params = values.find((v) => v.length > 0) as unknown[];
    expect(params[0]).not.toContain('sold');
    expect(params.slice(1)).toEqual([['Active', 'Coming Soon'], ['md', 'va'], 3, 10, 20]);
  });

  it('skips the status filter for sold, as the search does', async () => {
    const { pool, texts, values } = recordingPool([]);
    await getCities(pool, parse({ state: 'MD', listingType: 'sold' }));
    const sql = texts.find((text) => text.includes('WITH spelled')) as string;
    expect(sql).not.toContain('v.consumer_status = ANY');
    expect((values.find((v) => v.length > 0) as unknown[])[0]).toEqual(['sold']);
  });

  it('rolls back and releases the client when the read fails', async () => {
    const texts: string[] = [];
    let released = false;
    const query = (text: string): Promise<{ rows: unknown[] }> => {
      texts.push(text);
      return text.includes('WITH spelled')
        ? Promise.reject(new Error('boom'))
        : Promise.resolve({ rows: [] });
    };
    const pool = {
      query,
      connect: () =>
        Promise.resolve({
          query,
          release: () => {
            released = true;
          },
        }),
    } as unknown as ReadPool;
    await expect(getCities(pool, parse({ state: 'MD' }))).rejects.toThrow('boom');
    expect(texts).toContain('ROLLBACK');
    expect(released).toBe(true);
  });
});

describe('GET /listings/cities (#1264)', () => {
  it('answers 200 with a shared cache header, and 400 for a missing state or an unknown parameter', async () => {
    const { pool } = recordingPool([{ total: 1, state: 'MD', city: 'Frederick', count: 490 }]);
    const app = createApp({ pool });
    const ok = await request(app).get('/listings/cities').query({ state: 'MD' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ cities: [{ city: 'Frederick', state: 'MD', count: 490 }], total: 1 });
    expect(ok.headers['cache-control']).toContain('public');
    expect((await request(app).get('/listings/cities')).status).toBe(400);
    expect((await request(app).get('/listings/cities').query({ state: 'MD', x: '1' })).status).toBe(
      400,
    );
  });
});
