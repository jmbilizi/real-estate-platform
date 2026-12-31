import request from 'supertest';
import { createApp } from '../app';
import { isValidGroupKey } from './group-key';

describe('GET /connect/groups', () => {
  it('gives the open groups to anyone and lets a cache keep them', async () => {
    const group = {
      groupKey: 'landlords',
      kind: 'professional' as const,
      name: 'Landlords',
      summary: 'For owners who rent out a home.',
    };
    const app = createApp({
      pool: { query: async () => ({ rows: [] }) },
      groupsStore: { find: async () => null, listOpen: async () => [group] },
    });

    const response = await request(app).get('/connect/groups');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ groups: [group] });
    expect(response.headers['cache-control']).toBe('public, max-age=60');
  });
});

describe('isValidGroupKey', () => {
  it.each(['md|bethesda', 'md|bethesda|woodmont', 'aspiring-agents-dmv'])('accepts %s', (key) => {
    expect(isValidGroupKey(key)).toBe(true);
  });

  it.each(['', 'MD|Bethesda', 'Aspiring Agents', 'a--b', 'a'.repeat(201)])('refuses %s', (key) => {
    expect(isValidGroupKey(key)).toBe(false);
  });
});
