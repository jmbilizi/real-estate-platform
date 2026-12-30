import http from 'node:http';

/**
 * supertest listens on the wildcard address and then connects to 127.0.0.1. On macOS a second
 * process can hold the same port on 127.0.0.1, so a request reaches a foreign server. The
 * answer is a wrong 403, 404 or 400, or a hang. This wrapper binds to 127.0.0.1 only.
 */
jest.mock('supertest', () => {
  const actual = jest.requireActual('supertest');
  const servers = new Map<unknown, http.Server>();
  const request = (app: unknown, options?: unknown): unknown => {
    if (typeof app !== 'function') return actual(app, options);
    let server = servers.get(app);
    if (server === undefined) {
      server = http.createServer(app as http.RequestListener).listen(0, '127.0.0.1');
      server.unref();
      servers.set(app, server);
    }
    return actual(server, options);
  };
  afterAll(() => {
    for (const server of servers.values()) server.close();
    servers.clear();
  });
  return Object.assign(request, actual, { default: request });
});
