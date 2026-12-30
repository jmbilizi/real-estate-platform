import * as contracts from './index';

describe('shared error bodies', () => {
  const bodies = Object.entries(contracts).filter(([name]) => name.endsWith('_BODY'));

  it.each(bodies)('%s matches errorBodySchema and is frozen at both levels', (_name, body) => {
    expect(contracts.errorBodySchema.parse(body)).toEqual(body);
    expect(Object.isFrozen(body)).toBe(true);
    expect(Object.isFrozen((body as contracts.ErrorBody).error)).toBe(true);
  });

  it('checks at least one body', () => {
    expect(bodies.length).toBeGreaterThan(0);
  });
});
