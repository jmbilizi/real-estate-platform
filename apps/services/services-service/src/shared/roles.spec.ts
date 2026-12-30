import express, { type Express } from 'express';
import request from 'supertest';
import type { IntrospectionOutcome } from './account-introspection';
import { errorBoundary } from './error-boundary';
import { requireRole, ROLE, staffCallerOf } from './roles';

const accountId = '0190a000-0000-7000-8000-00000000000a';

function appFor(introspect: () => Promise<IntrospectionOutcome>): Express {
  const app = express();
  app.get('/staff', requireRole({ introspect }, ROLE.Admin, ROLE.Moderator), (_req, res) => {
    res.json(staffCallerOf(res));
  });
  app.use(errorBoundary);
  return app;
}
const holding = (...roles: string[]): Express =>
  appFor(async () => ({ kind: 'account', accountId, roles }));

describe('requireRole', () => {
  it.each([[['User', 'Moderator']], [['Admin']], [['SuperAdmin']]])(
    'passes a caller with %j',
    async (roles) => {
      const response = await request(holding(...roles)).get('/staff');
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ accountId, roles });
      expect(response.headers['cache-control']).toBe('private, no-store');
    },
  );

  it('gives 403 without an allowed role', async () => {
    const response = await request(holding('User', 'Agent')).get('/staff');
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('forbidden');
  });

  it('gives 401 when signed out', async () => {
    const response = await request(appFor(async () => ({ kind: 'signed-out' }))).get('/staff');
    expect(response.status).toBe(401);
  });

  it('gives 503 when account-service does not answer, never 401', async () => {
    const response = await request(appFor(async () => ({ kind: 'unavailable' }))).get('/staff');
    expect(response.status).toBe(503);
    expect(response.headers['retry-after']).toBe('2');
    expect(response.body.error.code).toBe('unavailable');
  });
});
