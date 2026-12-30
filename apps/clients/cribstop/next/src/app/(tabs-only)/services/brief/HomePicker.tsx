'use client';

import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Home, Loader2, Search } from 'lucide-react';
import type { ListingCardRow } from '@/lib/types';
import { getListingsByIds, searchListings } from '@/lib/api/listings';
import { listAllSavedHomes } from '@/lib/api/saved-homes';
import { useApp } from '@/lib/context';
import { formatCardAddress, formatDwellingStats } from '@/lib/listing-format';

const MAX_SAVED = 30;

function useSavedCards() {
  const { user, sessionLoading, savedHomes } = useApp();
  const signedIn = Boolean(user);
  const localIds = savedHomes
    .flatMap((h) => (h.listingId ? [h.listingId] : []))
    .slice(0, MAX_SAVED);
  return useQuery({
    queryKey: ['services-brief', 'saved', user?.email ?? '', signedIn ? '' : localIds.join(',')],
    enabled: !sessionLoading,
    queryFn: async ({ signal }): Promise<ListingCardRow[]> => {
      if (signedIn) {
        const homes = await listAllSavedHomes(signal);
        return homes.flatMap((h) => (h.listing ? [h.listing] : [])).slice(0, MAX_SAVED);
      }
      return localIds.length > 0 ? getListingsByIds(localIds, signal) : [];
    },
  });
}

function useAddressSearch(text: string) {
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(text.trim()), 300);
    return () => window.clearTimeout(t);
  }, [text]);
  const enabled = debounced.length >= 3;
  const query = useQuery({
    queryKey: ['services-brief', 'search', debounced],
    enabled,
    queryFn: ({ signal }) => searchListings({ query: debounced, pageSize: 6 }, signal),
  });
  return {
    data: query.data,
    isFetching: query.isFetching,
    isError: query.isError,
    enabled,
    pending: text.trim() !== debounced && text.trim().length >= 3,
  };
}

function HomeOption({ card, onPick }: { card: ListingCardRow; onPick: (id: string) => void }) {
  const stats = formatDwellingStats(card.beds, card.baths, card.sqft);
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(card.id)}
        className="flex min-h-11 w-full items-start gap-3 rounded-md border border-surface-border bg-white p-3 text-left transition hover:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      >
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand">
          <Home className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-ink">
            {formatCardAddress(card)}
          </span>
          <span className="block text-xs text-ink-muted">
            {card.address ? stats : ['Address not public', stats].filter(Boolean).join(' · ')}
          </span>
        </span>
      </button>
    </li>
  );
}

function Status({ children, role }: { children: React.ReactNode; role?: 'alert' | 'status' }) {
  return (
    <p role={role} className="py-3 text-sm text-ink-muted">
      {children}
    </p>
  );
}

export default function HomePicker({
  onPick,
  onSkip,
  notice,
}: {
  onPick: (listingId: string) => void;
  onSkip: () => void;
  notice?: string | null;
}) {
  const saved = useSavedCards();
  const [text, setText] = useState('');
  const search = useAddressSearch(text);
  const inputId = useId();
  const results = search.data?.results ?? [];

  return (
    <div className="space-y-8">
      {notice && (
        <p
          role="alert"
          className="rounded-md border border-surface-border bg-surface-soft p-3 text-sm text-ink"
        >
          {notice}
        </p>
      )}

      <section aria-labelledby="picker-saved">
        <h2 id="picker-saved" className="text-base font-semibold text-ink">
          Your saved homes
        </h2>
        {saved.isPending ? (
          <Status role="status">
            <Loader2 className="mr-2 inline h-4 w-4 animate-spin" aria-hidden="true" />
            Loading your saved homes
          </Status>
        ) : saved.isError ? (
          <div className="py-3 text-sm text-ink-muted" role="alert">
            We could not load your saved homes.{' '}
            <button
              type="button"
              className="font-medium text-ink underline"
              onClick={() => saved.refetch()}
            >
              Try again
            </button>
          </div>
        ) : saved.data.length === 0 ? (
          <Status>You have no saved homes yet. Find a home by address instead.</Status>
        ) : (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {saved.data.map((c) => (
              <HomeOption key={c.id} card={c} onPick={onPick} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="picker-search">
        <h2 id="picker-search" className="text-base font-semibold text-ink">
          Find a home by address
        </h2>
        <label htmlFor={inputId} className="sr-only">
          Street address
        </label>
        <div className="relative mt-3">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <input
            id={inputId}
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Start typing a street address"
            autoComplete="off"
            className="input-field min-h-11 pl-9"
          />
        </div>
        <div aria-live="polite">
          {search.enabled && (search.isFetching || search.pending) && !search.data ? (
            <Status>Searching</Status>
          ) : search.isError ? (
            <Status role="alert">The search is not available now. Try again in a moment.</Status>
          ) : search.enabled && search.data && results.length === 0 ? (
            <Status>
              No listed home matches that address. Only homes in our listings can be found. You can
              continue with no home and type the address yourself.
            </Status>
          ) : null}
        </div>
        {results.length > 0 && (
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {results.map((c) => (
              <HomeOption key={c.id} card={c} onPick={onPick} />
            ))}
          </ul>
        )}
      </section>

      <div className="border-t border-surface-border pt-6">
        <button type="button" onClick={onSkip} className="btn-secondary min-h-11 w-full sm:w-auto">
          Continue with no home
        </button>
        <p className="mt-2 text-xs text-ink-muted">
          You can type the address and the facts yourself.
        </p>
      </div>
    </div>
  );
}
