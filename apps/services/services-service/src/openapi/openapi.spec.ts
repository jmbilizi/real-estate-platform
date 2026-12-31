import { errorBodySchema } from '@services/contracts';
import request from 'supertest';
import { createApp } from '../app';
import { toOpenApiDocument } from './openapi';

const noConnect = (): never => {
  throw new Error('This test opens no transaction.');
};

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
  name?: string;
  regexp?: { fast_slash?: boolean };
  handle?: { stack?: Layer[] };
}

/** Routes that are not in the public contract. */
const UNDOCUMENTED = /^\/(health(\/ready)?$|openapi\.json$|internal\/)/;

function routes(stack: Layer[]): string[] {
  return stack.flatMap((layer) => {
    if (layer.route) {
      const { path, methods } = layer.route;
      return Object.keys(methods).map((method) => `${method} ${path}`);
    }
    if (layer.name !== 'router' || !layer.handle?.stack) return [];
    if (!layer.regexp?.fast_slash) throw new Error('Join the mount prefix of this router here.');
    return routes(layer.handle.stack);
  });
}

describe('/openapi.json', () => {
  const app = createApp({ pool: { query: async () => ({ rows: [] }), connect: noConnect } });
  const document = toOpenApiDocument();

  it('is served and takes its schemas from the contracts', async () => {
    const response = await request(app).get('/openapi.json');
    expect(response.status).toBe(200);
    expect(response.body).toEqual(JSON.parse(JSON.stringify(document)));
    expect(response.body.info.title).toBe('Services');
    expect(
      response.body.components.schemas.ErrorBody.properties.error.properties.code.enum,
    ).toEqual(errorBodySchema.shape.error.shape.code.options);
  });

  it('lists the same operations as the live router', () => {
    const live = routes((app as unknown as { _router: { stack: Layer[] } })._router.stack);
    expect(live).toContain('delete /internal/account/:accountId/data');
    const routed = live
      .map((operation) => operation.replace(/:(\w+)/g, '{$1}'))
      .filter((operation) => !UNDOCUMENTED.test(operation.split(' ')[1] ?? ''));
    const documented = Object.entries(document.paths).flatMap(([path, item]) =>
      Object.keys(item).map((method) => `${method} ${path}`),
    );
    expect(documented.sort()).toEqual(routed.sort());
  });
});
