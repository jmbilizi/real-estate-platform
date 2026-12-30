'use client';

import { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { fetchWhereSuggestions } from '@/lib/where-suggest';
import { labelOfPlaceKey, type PickedPlace, placeFromSuggestion } from '@/lib/services/places';

export const MAX_PLACES = 25;

interface Props {
  /** Place keys. */
  value: readonly string[];
  /** Labels of places picked in this visit. A key not in the map reads from the key itself. */
  labels: Readonly<Record<string, string>>;
  disabled?: boolean;
  onAdd: (place: PickedPlace) => void;
  onRemove: (key: string) => void;
}

/** Cities and neighborhoods from the places that the listings hold. A ZIP is not offered. */
export default function PlacePicker({ value, labels, disabled, onAdd, onRemove }: Props) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<PickedPlace[]>([]);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (typed.trim().length < 2) {
      setFound([]);
      setUnavailable(false);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void fetchWhereSuggestions(typed).then((result) => {
        if (!live) return;
        setUnavailable(result.status === 'unavailable');
        const picks = result.status === 'ok' ? result.suggestions : [];
        setFound(
          picks
            .map(placeFromSuggestion)
            .filter((p): p is PickedPlace => p !== null && !value.includes(p.key)),
        );
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [typed, value]);

  const full = value.length >= MAX_PLACES;
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-ink">
        Places you serve
      </label>
      <p id={`${id}-hint`} className="mt-0.5 text-xs text-ink-muted">
        Add 1 to {MAX_PLACES} cities or neighborhoods. A neighborhood search also shows a
        professional who serves its city.
      </p>
      <ul className="mt-2 flex flex-wrap gap-2" aria-label="Places you serve">
        {value.map((key) => (
          <li
            key={key}
            className="inline-flex min-h-9 items-center gap-1 rounded-full border border-brand bg-brand-50 pl-3 text-sm text-brand-700"
          >
            {labels[key] ?? labelOfPlaceKey(key)}
            <button
              type="button"
              disabled={disabled}
              onClick={() => onRemove(key)}
              aria-label={`Remove ${labels[key] ?? labelOfPlaceKey(key)}`}
              className="flex h-9 w-9 items-center justify-center rounded-full"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <input
        id={id}
        type="text"
        value={typed}
        disabled={disabled || full}
        onChange={(e) => setTyped(e.target.value)}
        placeholder={full ? `You added ${MAX_PLACES} places` : 'Type a city or neighborhood'}
        autoComplete="off"
        aria-describedby={`${id}-hint`}
        className="input-field mt-2 min-h-11"
      />
      {unavailable ? (
        <p role="status" className="mt-2 text-sm text-ink-muted">
          Suggestions are not available now. Try again in a moment.
        </p>
      ) : null}
      {found.length > 0 ? (
        <ul className="mt-2 overflow-hidden rounded-lg border border-surface-border bg-white">
          {found.map((place) => (
            <li key={place.key}>
              <button
                type="button"
                onClick={() => {
                  onAdd(place);
                  setTyped('');
                  setFound([]);
                }}
                className="flex min-h-11 w-full items-center px-4 text-left text-sm hover:bg-surface-alt"
              >
                {place.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
