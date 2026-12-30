import http from 'node:http';

/**
 * supertest listens on the wildcard address and then connects to 127.0.0.1. On macOS a second
 * process can hold the same port on 127.0.0.1, so a request reaches a foreign server. The
 * answer is a wrong 403, 404 or 400, or a hang. This wrapper binds each app to 127.0.0.1 only.
 * Binding to an address is asynchronous, so the request waits for it before the first send.
 */
jest.mock('supertest', () => {
  const actual = jest.requireActual('supertest');
  const servers = new Map<unknown, Promise<http.Server>>();
  const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

  const serverFor = (app: unknown): Promise<http.Server> => {
    let server = servers.get(app);
    if (server === undefined) {
      server = new Promise((resolve, reject) => {
        const created = http.createServer(app as http.RequestListener);
        created.unref();
        created.once('error', reject);
        created.listen(0, '127.0.0.1', () => resolve(created));
      });
      servers.set(app, server);
    }
    return server;
  };

  type Chain = Record<string, (...args: unknown[]) => Chain> & PromiseLike<unknown>;

  /** Records the chain (`set`, `send`, ...) and replays it on a real supertest request. */
  const lazyTest = (app: unknown, method: string, args: unknown[]): unknown => {
    const calls: [string, unknown[]][] = [];
    const execute = async (): Promise<unknown> => {
      let test = actual(await serverFor(app))[method](...args) as Chain;
      for (const [call, callArgs] of calls) test = test[call]?.(...callArgs) as Chain;
      return test;
    };
    const proxy: unknown = new Proxy(
      {},
      {
        get(_target, name: string) {
          if (name === 'then') {
            return (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
              execute().then(resolve, reject);
          }
          return (...callArgs: unknown[]) => {
            calls.push([name, callArgs]);
            return proxy;
          };
        },
      },
    );
    return proxy;
  };

  const request = (app: unknown, options?: unknown): unknown => {
    if (typeof app !== 'function') return actual(app, options);
    return Object.fromEntries(
      METHODS.map((method) => [method, (...args: unknown[]) => lazyTest(app, method, args)]),
    );
  };

  afterAll(async () => {
    for (const pending of servers.values()) (await pending).close();
    servers.clear();
  });
  return Object.assign(request, actual, { default: request });
});
