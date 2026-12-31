'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { fetchPlaceSuggestions, type PlaceSuggestion } from '@/lib/connect/suggest';

type State =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; places: PlaceSuggestion[] }
  | { status: 'unavailable' };

/**
 * Finds a Connect place by city or neighborhood name (#1076). The suggestions are our own listing
 * data, so a pick always has a page. Arrow keys move through the list, Enter opens the pick.
 */
const PICK_HINT = 'Pick a place from the list, then press Enter.';

export default function SearchBarConnect({ onDone }: { onDone?: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [state, setState] = useState<State>({ status: 'idle' });
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const [needPick, setNeedPick] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (query.trim().length < 2) {
      setState({ status: 'idle' });
      return;
    }
    setState({ status: 'loading' });
    const id = ++seq.current;
    const timer = setTimeout(async () => {
      const result = await fetchPlaceSuggestions(query);
      if (id !== seq.current) return;
      setState(result);
      setActive(-1);
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  const places = state.status === 'ok' ? state.places : [];

  const go = (place: PlaceSuggestion) => {
    setOpen(false);
    router.push(place.path);
    onDone?.();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') setNeedPick(false);
    if (e.key === 'ArrowDown' && places.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % places.length);
    } else if (e.key === 'ArrowUp' && places.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i <= 0 ? places.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActive(-1);
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const pick = open
      ? (places[active] ?? (places.length === 1 ? places[0] : undefined))
      : undefined;
    if (pick) go(pick);
    else if (open && places.length > 1) setNeedPick(true);
  };

  const showOptions = open && query.trim().length >= 2 && places.length > 0;
  const message =
    open && query.trim().length >= 2 && places.length === 0
      ? state.status === 'loading'
        ? 'Searching…'
        : state.status === 'unavailable'
          ? 'Places could not load. Try again.'
          : state.status === 'ok'
            ? 'No place found. Places come from listing data.'
            : null
      : null;
  const status = needPick
    ? PICK_HINT
    : state.status === 'loading'
      ? 'Searching places'
      : state.status === 'unavailable'
        ? 'Places could not load. Try again.'
        : state.status === 'ok' && places.length === 0
          ? 'No place found. Places come from listing data.'
          : state.status === 'ok'
            ? `${places.length} places found`
            : '';

  return (
    <div className="relative mx-auto w-full max-w-[480px]">
      <form
        role="search"
        onSubmit={onSubmit}
        className="flex items-center rounded-full border border-surface-border bg-surface-alt shadow-sm transition-shadow focus-within:shadow-md hover:shadow-md"
      >
        <div className="min-w-0 flex-1 px-5 py-3 text-left">
          <label
            htmlFor={`${listId}-input`}
            className="mb-0.5 block text-[11px] font-semibold leading-none text-ink"
          >
            Find a place
          </label>
          <input
            id={`${listId}-input`}
            type="text"
            role="combobox"
            aria-expanded={showOptions}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showOptions && active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setNeedPick(false);
              setActive(-1);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            placeholder="City or neighborhood"
            className="w-full bg-transparent text-base text-ink placeholder:text-ink-muted focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="m-2 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-md transition-colors hover:bg-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          aria-label="Open place"
        >
          <Search className="h-4 w-4" aria-hidden="true" />
        </button>
      </form>
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>
      {showOptions && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Places"
          className="absolute left-0 right-0 z-20 mt-2 max-h-72 overflow-auto rounded-lg border border-surface-border bg-white py-1 text-left shadow-lg"
        >
          {places.map((place, i) => (
            <li
              key={place.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => go(place)}
              className={`flex min-h-11 cursor-pointer items-center gap-2.5 px-4 text-sm ${i === active ? 'bg-surface-soft' : ''}`}
            >
              <MapPin className="h-5 w-5 shrink-0 text-ink-muted" aria-hidden="true" />
              <span className="min-w-0 truncate text-ink">{place.label}</span>
              <span className="ml-auto shrink-0 text-xs text-ink-muted">
                {place.kind === 'city' ? 'City' : 'Neighborhood'}
              </span>
            </li>
          ))}
          {needPick && (
            <li role="presentation" className="px-4 py-2 text-left text-xs text-ink-muted">
              {PICK_HINT}
            </li>
          )}
        </ul>
      )}
      {message && (
        <p className="absolute left-0 right-0 z-20 mt-2 rounded-lg border border-surface-border bg-white px-4 py-3 text-left text-sm text-ink-muted shadow-lg">
          {message}
        </p>
      )}
    </div>
  );
}
