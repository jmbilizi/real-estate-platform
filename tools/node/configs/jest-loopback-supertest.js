/**
 * Jest `setupFilesAfterEnv` file: binds each app that a test passes to supertest to 127.0.0.1.
 *
 * supertest listens on the wildcard address and then connects to 127.0.0.1. On macOS another process
 * can hold the same port on 127.0.0.1, so a request reaches a foreign server (#1269). The test then
 * gets a wrong 400, 403 or 404, or it hangs. A bind to an address is asynchronous, so the wrapper
 * records the calls of a request (`set`, `send`) and replays them after the server listens.
 */
const http = require('node:http');

jest.mock('supertest', () => {
  const actual = jest.requireActual('supertest');
  const servers = new Map();
  const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

  const serverFor = (app) => {
    if (!servers.has(app)) {
      servers.set(
        app,
        new Promise((resolve, reject) => {
          const server = http.createServer(app);
          server.unref();
          server.once('error', reject);
          server.listen(0, '127.0.0.1', () => resolve(server));
        }),
      );
    }
    return servers.get(app);
  };

  const lazyTest = (app, method, args) => {
    const calls = [];
    let sent;
    const send = () => {
      sent ??= serverFor(app).then((server) =>
        calls.reduce(
          (test, [name, callArgs]) => test[name](...callArgs),
          actual(server)[method](...args),
        ),
      );
      return sent;
    };
    const proxy = new Proxy(
      {},
      {
        get: (_target, name) => {
          if (['then', 'catch', 'finally'].includes(name)) {
            return (...handlers) => send()[name](...handlers);
          }
          if (name === 'end') {
            return (done) => void send().then((res) => done(null, res), done);
          }
          return (...callArgs) => {
            calls.push([name, callArgs]);
            return proxy;
          };
        },
      },
    );
    return proxy;
  };

  const request = (app, options) =>
    typeof app === 'function'
      ? Object.fromEntries(METHODS.map((m) => [m, (...args) => lazyTest(app, m, args)]))
      : actual(app, options);

  afterAll(async () => {
    for (const server of servers.values()) (await server).close();
    servers.clear();
  });

  return Object.assign(request, actual, { default: request });
});
