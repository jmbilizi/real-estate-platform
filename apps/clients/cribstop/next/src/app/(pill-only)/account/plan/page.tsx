'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HomePlan, HomePlanCreateRequest, SavedHome } from '@cribstop/property-contracts';
import { useApp } from '@/lib/context';
import { openAuthModal } from '@/lib/auth-modal';
import { createHomePlan, patchHomePlan } from '@/lib/api/home-plans';
import { homePlansOptions, planHomesOptions, planKeys } from '@/lib/query/home-plans';
import HomePlanCard, { homeLine } from '@/components/HomePlanCard';
import { SkeletonBar, SkeletonBlock } from '@/components/Skeleton';
import { ListingErrorState } from '@/components/listing/ListingStates';

const noSubscription = () => () => undefined;

/** One move plan for each saved home (#1167). */
export default function MovePlanPage() {
  const { user } = useApp();
  // The server does not know the user. Show the loading state, not "Sign in", until hydration.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  return (
    <div className="page-gutter mx-auto max-w-3xl py-8">
      <h1 className="font-display text-3xl font-bold tracking-tight">My move plan</h1>
      <p className="mt-1 text-sm text-ink-muted">
        A checklist for each home you save. Set the stage and the move date.
      </p>
      <div className="mt-6">
        {!hydrated ? (
          <PlansSkeleton />
        ) : user ? (
          <Plans key={user.email} account={user.email} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand-50 px-4 py-3">
            <p className="text-sm text-ink-body">Sign in to see your move plans.</p>
            <button onClick={() => openAuthModal('login')} className="btn-primary min-h-11">
              Sign in
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PlansSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading your move plans">
      <SkeletonBlock className="h-32 w-full rounded-2xl" />
      <SkeletonBar className="h-4 w-1/2" />
    </div>
  );
}

function Plans({ account }: { account: string }) {
  const client = useQueryClient();
  const plans = useQuery(homePlansOptions(account));
  const homes = useQuery(planHomesOptions(account));
  const [failed, setFailed] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: planKeys.list(account) });
  const patch = useMutation({
    mutationFn: (v: { id: string; patch: Parameters<typeof patchHomePlan>[1] }) =>
      patchHomePlan(v.id, v.patch),
    onSuccess: () => {
      setFailed(false);
      return refresh();
    },
    onError: () => setFailed(true),
  });
  const start = useMutation({
    mutationFn: (request: HomePlanCreateRequest) => createHomePlan(request),
    onSuccess: () => {
      setFailed(false);
      return refresh();
    },
    onError: () => setFailed(true),
  });

  if (plans.isPending || homes.isPending) return <PlansSkeleton />;
  if (plans.isError || homes.isError) {
    return (
      <ListingErrorState
        message="We couldn't load your move plans. Please try again."
        onRetry={() => {
          void plans.refetch();
          void homes.refetch();
        }}
      />
    );
  }
  const byId = new Map(homes.data.map((home) => [home.propertyId, home]));
  const planned = new Set(plans.data.items.map((plan: HomePlan) => plan.homeId));
  const startable = homes.data.filter((home) => !planned.has(home.propertyId));

  return (
    <div className="space-y-6">
      {failed && (
        <p role="alert" className="rounded-lg bg-surface-alt px-4 py-3 text-sm text-ink">
          We could not save that change. Please try again.
        </p>
      )}
      {plans.data.items.length === 0 && (
        <div className="rounded-3xl border border-dashed border-surface-border bg-surface-alt/60 px-6 py-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm">
            <ClipboardList className="h-7 w-7 text-brand" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">No move plans yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">
            Save a home, then start a plan for it here.
          </p>
          <Link href="/account/favorites" className="btn-secondary mt-5 inline-flex min-h-11">
            Go to saved homes
          </Link>
        </div>
      )}
      <ul className="space-y-3">
        {plans.data.items.map((item) => (
          <HomePlanCard
            key={item.id}
            plan={item}
            home={byId.get(item.homeId)}
            busy={patch.isPending}
            onPatch={(change) => patch.mutate({ id: item.id, patch: change })}
          />
        ))}
      </ul>
      {startable.length > 0 && (
        <section aria-labelledby="start-plan">
          <h2 id="start-plan" className="text-base font-semibold text-ink">
            Start a plan
          </h2>
          <ul className="mt-2 divide-y divide-surface-border rounded-2xl border border-surface-border bg-white">
            {startable.map((home) => (
              <StartRow
                key={home.propertyId}
                home={home}
                busy={start.isPending}
                onStart={(intent) => start.mutate({ homeId: home.propertyId, intent })}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function StartRow({
  home,
  busy,
  onStart,
}: {
  home: SavedHome;
  busy: boolean;
  onStart: (intent: 'buy' | 'rent') => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <span className="min-w-0 flex-1 text-sm text-ink">{homeLine(home).title}</span>
      <span className="flex gap-2">
        <button disabled={busy} onClick={() => onStart('buy')} className="btn-secondary min-h-11">
          Plan to buy
        </button>
        <button disabled={busy} onClick={() => onStart('rent')} className="btn-secondary min-h-11">
          Plan to rent
        </button>
      </span>
    </li>
  );
}
