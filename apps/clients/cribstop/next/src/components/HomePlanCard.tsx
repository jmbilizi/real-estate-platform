'use client';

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

/** The home line of a plan. A home with no listing to show keeps its plan (#1167). */
export function homeLine(home: SavedHome | undefined): { title: string; notShown: boolean } {
  if (!home) return { title: 'Home', notShown: true };
  const place = `${home.property.city}, ${home.property.state}`;
  return {
    title: home.property.address ? `${home.property.address}, ${place}` : place,
    notShown: home.listing === null,
  };
}

export default function HomePlanCard({
  plan,
  home,
  busy,
  onPatch,
}: {
  plan: HomePlan;
  home: SavedHome | undefined;
  busy: boolean;
  onPatch: (patch: { stage?: HomePlanStage | null; moveDate?: string | null }) => void;
}) {
  const { title, notShown } = homeLine(home);
  const done = plan.tasks.filter((task) => task.done).length;
  const open = plan.tasks.filter((task) => !task.hidden).length;
  return (
    <li className="rounded-2xl border border-surface-border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold text-ink">{title}</h2>
        <span className="text-xs font-medium uppercase tracking-wide text-ink-muted">
          {plan.intent === 'buy' ? 'Buying' : 'Renting'}
        </span>
      </div>
      {notShown && <p className="mt-1 text-sm text-ink-muted">This listing is no longer shown</p>}
      <p className="mt-1 text-sm text-ink-muted">
        {done} of {open} tasks done
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-ink">
          Stage
          <select
            value={plan.stageSetByUser ? plan.stage : ''}
            disabled={busy}
            onChange={(event) =>
              onPatch({
                stage: event.target.value === '' ? null : (event.target.value as HomePlanStage),
              })
            }
            className="mt-1 block min-h-11 w-full rounded-lg border border-surface-border bg-white px-3 text-sm"
          >
            <option value="">{`Automatic (${STAGE_LABEL[plan.stage]})`}</option>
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
            type="date"
            value={plan.moveDate ?? ''}
            disabled={busy}
            onChange={(event) => onPatch({ moveDate: event.target.value || null })}
            className="mt-1 block min-h-11 w-full rounded-lg border border-surface-border bg-white px-3 text-sm"
          />
        </label>
      </div>
    </li>
  );
}
