'use client';

import { useEffect, useRef, useState } from 'react';
import type { HomePlan, HomePlanStage, SavedHome } from '@cribstop/property-contracts';
import { HOME_PLAN_STAGES } from '@cribstop/property-contracts';

/** Display names of the stages. The enum is the contract's. A new stage fails the type here. */
export const STAGE_LABEL: Record<HomePlanStage, string> = {
  looking: 'Looking',
  touring: 'Touring',
  under_contract: 'Under contract',
  moving: 'Moving',
  settled: 'Settled',
};

/** The contract sets no range. A move date outside it is a typing slip. */
export const MOVE_YEAR_MIN = 2020;
export const MOVE_YEAR_MAX = 2100;
/** A picked day saves after this pause. The field keeps focus after a pick, so no blur comes. */
const DATE_PAUSE_MS = 1000;

export interface HomeLine {
  title: string;
  /** True only when the Property API says the home no longer displays. */
  notShown: boolean;
}

/** The title of a saved home. It makes no claim about the listing. */
export function savedTitle(home: SavedHome): string {
  const place = `${home.property.city}, ${home.property.state}`;
  return home.property.address ? `${home.property.address}, ${place}` : place;
}

/** Done and open tasks, both over the tasks the user has not hidden. */
export function taskCount(plan: HomePlan): string {
  const visible = plan.tasks.filter((task) => !task.hidden);
  if (visible.length === 0) return 'No tasks';
  const done = visible.filter((task) => task.done).length;
  return `${done} of ${visible.length} ${visible.length === 1 ? 'task' : 'tasks'} done`;
}

type Patch = { stage?: HomePlanStage | null; moveDate?: string | null };

export default function HomePlanCard({
  plan,
  home,
  busy,
  onPatch,
}: {
  plan: HomePlan;
  home: HomeLine;
  busy: boolean;
  onPatch: (patch: Patch) => void;
}) {
  const { title, notShown } = home;
  const [dateError, setDateError] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const dateField = useRef<HTMLInputElement>(null);
  const saveDate = () => {
    const input = dateField.current;
    // A half-typed date reads as '' with badInput. It must not clear the saved date.
    if (!input || draft === null || input.validity.badInput) return;
    const value = input.value;
    if (value === (plan.moveDate ?? '')) {
      setDraft(null);
      return;
    }
    const year = Number(value.slice(0, 4));
    if (value !== '' && (year < MOVE_YEAR_MIN || year > MOVE_YEAR_MAX)) {
      setDateError(true);
      return;
    }
    setDateError(false);
    setDraft(null);
    onPatch({ moveDate: value === '' ? null : value });
  };
  const saveDateRef = useRef(saveDate);
  saveDateRef.current = saveDate;
  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(() => saveDateRef.current(), DATE_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [draft]);
  return (
    <li className="rounded-2xl border border-surface-border bg-white p-4 sm:p-5" aria-busy={busy}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        <span className="text-xs font-medium uppercase tracking-wide text-ink-muted">
          {plan.intent === 'buy' ? 'Buying' : 'Renting'}
        </span>
      </div>
      {notShown && <p className="mt-1 text-sm text-ink-muted">This listing is no longer shown</p>}
      <p className="mt-1 text-sm text-ink-muted">{taskCount(plan)}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-ink">
          Stage
          <select
            aria-label={`Stage, ${title}`}
            value={plan.stageSetByUser ? plan.stage : ''}
            onChange={(event) =>
              onPatch({
                stage: event.target.value === '' ? null : (event.target.value as HomePlanStage),
              })
            }
            className="mt-1 block min-h-11 w-full rounded-lg border border-surface-border bg-white px-3 text-sm"
          >
            <option value="">{`Not set (shown as ${STAGE_LABEL[plan.stage]})`}</option>
            {HOME_PLAN_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABEL[stage]}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm font-medium text-ink">
          Move date
          <input
            ref={dateField}
            type="date"
            aria-label={`Move date, ${title}`}
            aria-invalid={dateError}
            min={`${MOVE_YEAR_MIN}-01-01`}
            max={`${MOVE_YEAR_MAX}-12-31`}
            value={draft ?? plan.moveDate ?? ''}
            onChange={(event) => {
              setDateError(false);
              setDraft(event.target.value);
            }}
            onBlur={saveDate}
            className="mt-1 block min-h-11 w-full rounded-lg border border-surface-border bg-white px-3 text-sm"
          />
          {dateError && (
            <span role="alert" className="mt-1 block text-sm font-normal text-ink">
              {`Pick a date from ${MOVE_YEAR_MIN} to ${MOVE_YEAR_MAX}.`}
            </span>
          )}
        </label>
      </div>
    </li>
  );
}
