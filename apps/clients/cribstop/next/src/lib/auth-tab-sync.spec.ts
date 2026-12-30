import { startAuthTabSync } from './auth-tab-sync';
import { AUTH_CACHE_KEY } from '@/lib/store/store';

const store = (email: string | null) =>
  localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify({ user: email && { email } }));
const fireStorage = (key: string | null = AUTH_CACHE_KEY) =>
  window.dispatchEvent(new StorageEvent('storage', { key }));

describe('auth tab sync (#1077)', () => {
  const onStale = jest.fn();
  let shown: string | null;
  let stop: () => void;

  beforeEach(() => {
    onStale.mockReset();
    shown = 'a@example.com';
    store(shown);
    stop = startAuthTabSync({ win: window, currentEmail: () => shown, onStale });
  });
  afterEach(() => stop());

  it('reports a sign-out in another tab', () => {
    store(null);
    fireStorage();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('reports an account switch in another tab', () => {
    store('b@example.com');
    fireStorage();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('reports a cleared storage', () => {
    localStorage.clear();
    fireStorage(null);
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('reports a sign-out when the browser restores a frozen page', () => {
    store(null);
    const event = new Event('pageshow');
    Object.defineProperty(event, 'persisted', { value: true });
    window.dispatchEvent(event);
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('ignores the same account in another letter case', () => {
    store('A@Example.com');
    fireStorage();
    expect(onStale).not.toHaveBeenCalled();
  });

  it('ignores another key and a tab with no user', () => {
    store('b@example.com');
    fireStorage('other');
    shown = null;
    fireStorage();
    expect(onStale).not.toHaveBeenCalled();
  });

  it('never writes the stored user', () => {
    store('b@example.com');
    fireStorage();
    expect(localStorage.getItem(AUTH_CACHE_KEY)).toContain('b@example.com');
  });
});
