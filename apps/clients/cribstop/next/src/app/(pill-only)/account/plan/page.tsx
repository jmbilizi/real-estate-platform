'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HomePlan, HomePlanCreateRequest } from '@cribstop/property-contracts';
import { useApp } from '@/lib/context';
import { openAuthModal } from '@/lib/auth-modal';
import {
  addHomePlanTask,
  createHomePlan,
  deleteHomePlanTask,
  patchHomePlan,
  patchHomePlanTask,
  PlanApiError,
} from '@/lib/api/home-plans';
import {
  homePlansOptions,
  planHomesOptions,
  planKeys,
  planRequestsOptions,
} from '@/lib/query/home-plans';
import HomePlanCard, { type HomeLine, homeLine } from '@/components/HomePlanCard';
import { SkeletonBar, SkeletonBlock } from '@/components/Skeleton';
import { ListingErrorState } from '@/components/listing/ListingStates';

const SAVE_FAILED = 'We could not save that change. Please try again.';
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
        A checklist for each home you save or ask about. Set the stage and the move date.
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
  // A failed request read never blocks the page. The saved homes still start a plan.
  const requests = useQuery(planRequestsOptions(account));
  const [failed, setFailed] = useState<string | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: planKeys.list(account) });
  const patch = useMutation({
    mutationFn: (v: { id: string; patch: Parameters<typeof patchHomePlan>[1] }) =>
      patchHomePlan(v.id, v.patch),
    onSuccess: () => {
      setFailed(null);
      return refresh();
    },
    onError: () => setFailed(SAVE_FAILED),
  });
  const task = useMutation({
    mutationFn: (run: () => Promise<HomePlan>) => run(),
    onSuccess: () => {
      setFailed(null);
      return refresh();
    },
    onError: (error) =>
      setFailed(
        error instanceof PlanApiError && error.status === 409
          ? 'This plan holds the most added tasks. Remove one to add another.'
          : SAVE_FAILED,
      ),
  });
  const start = useMutation({
    mutationFn: (request: HomePlanCreateRequest) => createHomePlan(request),
    onSuccess: () => {
      setFailed(null);
      return refresh();
    },
    onError: () => setFailed(SAVE_FAILED),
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
  const byId = new Map<string, HomeLine>();
  for (const { listing } of requests.data?.results ?? []) {
    if (listing) {
      byId.set(listing.propertyId, {
        title: `${listing.address ? `${listing.address}, ` : ''}${listing.city}, ${listing.state}`,
        notShown: false,
      });
    }
  }
  for (const home of homes.data) byId.set(home.propertyId, homeLine(home));
  const planned = new Set(plans.data.items.map((plan: HomePlan) => plan.homeId));
  const startable = [...byId].filter(([homeId]) => !planned.has(homeId));
  const busy = patch.isPending || task.isPending;

  return (
    <div className="space-y-6">
      {failed !== null && (
        <p role="alert" className="rounded-lg bg-surface-alt px-4 py-3 text-sm text-ink">
          {failed}
        </p>
      )}
      {plans.data.items.length === 0 && (
        <div className="rounded-3xl border border-dashed border-surface-border bg-surface-alt/60 px-6 py-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm">
            <ClipboardList className="h-7 w-7 text-brand" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-lg font-semibold">No move plans yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-ink-muted">
            Save a home or send a request, then start a plan for it here.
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
            home={byId.get(item.homeId) ?? homeLine(undefined)}
            busy={busy}
            onPatch={(change) => patch.mutate({ id: item.id, patch: change })}
            actions={{
              patch: (taskId, change) =>
                task.mutate(() => patchHomePlanTask(item.id, taskId, change)),
              add: (title) => task.mutate(() => addHomePlanTask(item.id, { title })),
              remove: (taskId) => task.mutate(() => deleteHomePlanTask(item.id, taskId)),
            }}
          />
        ))}
      </ul>
      {startable.length > 0 && (
        <section aria-labelledby="start-plan">
          <h2 id="start-plan" className="text-base font-semibold text-ink">
            Start a plan
          </h2>
          <ul className="mt-2 divide-y divide-surface-border rounded-2xl border border-surface-border bg-white">
            {startable.map(([homeId, line]) => (
              <StartRow
                key={homeId}
                title={line.title}
                busy={start.isPending}
                onStart={(intent) => start.mutate({ homeId, intent })}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function StartRow({
  title,
  busy,
  onStart,
}: {
  title: string;
  busy: boolean;
  onStart: (intent: 'buy' | 'rent') => void;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <span className="min-w-0 flex-1 text-sm text-ink">{title}</span>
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
