import { formatWaiting } from './waiting';
import { registerForState } from './license-registers';

describe('formatWaiting', () => {
  it.each([
    [0, 'under 1 minute'],
    [59, 'under 1 minute'],
    [60, '1 minute'],
    [3599, '59 minutes'],
    [3600, '1 hour'],
    [86_399, '23 hours'],
    [172_800, '2 days'],
  ])('%i seconds reads %s', (seconds, text) => {
    expect(formatWaiting(seconds)).toBe(text);
  });
});

describe('registerForState', () => {
  it('links the three states and nothing else', () => {
    expect(registerForState('md')?.url).toMatch(/^https:\/\//);
    expect(registerForState('DC')).not.toBeNull();
    expect(registerForState('VA')).not.toBeNull();
    expect(registerForState('TX')).toBeNull();
    expect(registerForState(undefined)).toBeNull();
  });
});
