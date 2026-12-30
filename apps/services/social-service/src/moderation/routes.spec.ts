import request from 'supertest';
import { createApp } from '../app';
import type { IntrospectionOutcome } from '../shared/account-introspection';
import type { ReportResult, ReportsStore } from './reports';

const POST_ID = '0190a000-0000-7000-8000-0000000000c1';

function setup(
  result: ReportResult = { kind: 'reported' },
  outcome: IntrospectionOutcome = {
    kind: 'account',
    accountId: '0190a000-0000-7000-8000-00000000000a',
    roles: ['User'],
    emailConfirmed: true,
  },
): { reports: jest.Mocked<ReportsStore>; app: ReturnType<typeof request> } {
  const reports: jest.Mocked<ReportsStore> = { report: jest.fn().mockResolvedValue(result) };
  const app = createApp({
    pool: { query: async () => ({ rows: [] }) },
    reportsStore: reports,
    places: { lookup: async () => ({ kind: 'unknown' }) },
    introspection: { introspect: async () => outcome },
  });
  return { reports, app: request(app) };
}

describe('report routes', () => {
  it('reports a post and a reply', async () => {
    const { reports, app } = setup();
    const post = await app.post(`/connect/posts/${POST_ID}/report`).send({ reason: 'spam' });
    expect(post.status).toBe(201);
    expect(post.body).toEqual({ reported: true });
    await app.post(`/connect/replies/${POST_ID}/report`).send({ reason: 'danger' });
    expect(reports.report.mock.calls.map((c) => c[1])).toEqual(['post', 'reply']);
  });

  it('works while posting is closed', async () => {
    delete process.env['CONNECT_POSTING_ENABLED'];
    const { app } = setup();
    const res = await app.post(`/connect/posts/${POST_ID}/report`).send({ reason: 'other' });
    expect(res.status).toBe(201);
  });

  it.each([
    [{ kind: 'not-found' }, 404],
    [{ kind: 'own' }, 403],
    [{ kind: 'already' }, 409],
  ] as const)('maps %j to %i', async (result, status) => {
    const { app } = setup(result);
    const res = await app.post(`/connect/posts/${POST_ID}/report`).send({ reason: 'spam' });
    expect(res.status).toBe(status);
  });

  it('rejects an unknown reason, an extra field and a bad id', async () => {
    const { reports, app } = setup();
    expect(
      (await app.post(`/connect/posts/${POST_ID}/report`).send({ reason: 'dislike' })).status,
    ).toBe(400);
    expect(
      (await app.post(`/connect/posts/${POST_ID}/report`).send({ reason: 'spam', x: 1 })).status,
    ).toBe(400);
    expect((await app.post('/connect/posts/nope/report').send({ reason: 'spam' })).status).toBe(
      404,
    );
    expect(reports.report).not.toHaveBeenCalled();
  });

  it('needs a signed-in caller with a confirmed email', async () => {
    expect(
      (
        await setup({ kind: 'reported' }, { kind: 'signed-out' })
          .app.post(`/connect/posts/${POST_ID}/report`)
          .send({ reason: 'spam' })
      ).status,
    ).toBe(401);
    const unconfirmed = setup(
      { kind: 'reported' },
      { kind: 'account', accountId: POST_ID, roles: [], emailConfirmed: false },
    );
    expect(
      (await unconfirmed.app.post(`/connect/posts/${POST_ID}/report`).send({ reason: 'spam' }))
        .status,
    ).toBe(403);
  });
});
