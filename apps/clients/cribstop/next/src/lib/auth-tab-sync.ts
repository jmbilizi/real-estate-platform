import { AUTH_CACHE_KEY } from '@/lib/store/store';

interface Options {
  win: Pick<Window, 'addEventListener' | 'removeEventListener' | 'localStorage'>;
  /** Email of the user that this tab shows, or null when it shows no user. */
  currentEmail: () => string | null;
  /** Runs when this tab shows a user that the browser no longer has. */
  onStale: () => void;
}

function storedEmail(win: Options['win']): string | null {
  const raw = win.localStorage.getItem(AUTH_CACHE_KEY);
  if (!raw) return null;
  return (JSON.parse(raw) as { user?: { email?: string } | null }).user?.email ?? null;
}

/**
 * Finds a sign-out or an account switch that another tab made (#1077).
 * All tabs share the auth cookies, but each tab holds its own user and query cache. The store writes
 * `AUTH_CACHE_KEY` on each auth change. This function never writes it: a write could overwrite the
 * user that the other tab just stored. `pageshow` covers a page that the browser kept frozen.
 */
export function startAuthTabSync({ win, currentEmail, onStale }: Options): () => void {
  const check = () => {
    const shown = currentEmail();
    if (!shown) return;
    try {
      if (storedEmail(win)?.toLowerCase() !== shown.toLowerCase()) onStale();
    } catch {
      // Storage is blocked or not readable. The next request still uses the shared cookies.
    }
  };
  // A null key means that the other tab cleared the storage.
  const onStorage = (e: StorageEvent) => {
    if (e.key === AUTH_CACHE_KEY || e.key === null) check();
  };
  const onPageShow = (e: PageTransitionEvent) => {
    if (e.persisted) check();
  };
  win.addEventListener('storage', onStorage);
  win.addEventListener('pageshow', onPageShow);
  return () => {
    win.removeEventListener('storage', onStorage);
    win.removeEventListener('pageshow', onPageShow);
  };
}
