'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useApp } from '@/lib/context';
import { openAuthModal } from '@/lib/auth-modal';
import { AuthError } from '@/lib/api/account';
import type { HomePlan, HomePlanCreateRequest } from '@cribstop/property-contracts';
import {
  addHomePlanTask,
  createHomePlan,
  deleteHomePlanTask,
  patchHomePlan,
  patchHomePlanTask,
  PlanApiError,
} from '@/lib/api/home-plans';
import {
  homeLineOptions,
  homePlansOptions,
  planChange,
  planHomesOptions,
  planRequestsOptions,
  settlePlans,
  showPlanChange,
} from '@/lib/query/home-plans';
import HomePlanCard, { type HomeLine, savedTitle } from '@/components/HomePlanCard';
import { SkeletonBar, SkeletonBlock } from '@/components/Skeleton';
import { ListingErrorState } from '@/components/listing/ListingStates';

const SAVE_FAILED = 'We could not save that change. Please try again.';
const CAP_REACHED = 'This plan holds the most added tasks. Remove one to add another.';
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

interface TaskChange {
  planId: string;
  run: () => Promise<HomePlan>;
  /** The plan as it looks before the service answers. */
  show?: (plan: HomePlan) => HomePlan;
}

function Plans({ account }: { account: string }) {
  const client = useQueryClient();
  const plans = useQuery(homePlansOptions(account));
  const homes = useQuery(planHomesOptions(account));
  // A failed request read never blocks the page. The saved homes still start a plan.
  const requests = useQuery(planRequestsOptions(account));
  const [failed, setFailed] = useState<string | null>(null);
  const failure = (error: unknown) => {
    if (error instanceof AuthError) openAuthModal('login');
    setFailed(error instanceof PlanApiError && error.status === 409 ? CAP_REACHED : SAVE_FAILED);
  };
  const homeLines = useQueries({
    queries: (plans.data?.items ?? []).map((item) => homeLineOptions(item.homeId)),
  });
  const patch = useMutation({
    mutationFn: (v: { id: string; patch: Parameters<typeof patchHomePlan>[1] }) =>
      patchHomePlan(v.id, v.patch),
    ...planChange,
    onMutate: ({ id, patch: { stage, moveDate } }) => {
      setFailed(null);
      return showPlanChange(client, account, id, (plan) => ({
        ...plan,
        stage: stage ?? plan.stage,
        stageSetByUser: stage === undefined ? plan.stageSetByUser : stage !== null,
        moveDate: moveDate === undefined ? plan.moveDate : moveDate,
      }));
    },
    onError: failure,
    onSettled: () => settlePlans(client, account),
  });
  const start = useMutation({
    mutationFn: (request: HomePlanCreateRequest) => createHomePlan(request),
    ...planChange,
    onMutate: () => setFailed(null),
    onError: failure,
    onSettled: () => settlePlans(client, account),
  });
  const task = useMutation({
    mutationFn: ({ run }: TaskChange) => run(),
    ...planChange,
    onMutate: ({ planId, show }) => {
      setFailed(null);
      return show && showPlanChange(client, account, planId, show);
    },
    onError: failure,
    onSettled: () => settlePlans(client, account),
  });
  const runTask = (change: TaskChange) =>
    task.mutateAsync(change).then(
      () => true,
      () => false,
    );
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
  const titleOf = new Map<string, string>();
  for (const { listing } of requests.data?.results ?? []) {
    if (listing) {
      titleOf.set(
        listing.propertyId,
        `${listing.address ? `${listing.address}, ` : ''}${listing.city}, ${listing.state}`,
      );
    }
  }
  for (const home of homes.data) titleOf.set(home.propertyId, savedTitle(home));
  const planned = new Set(plans.data.items.map((plan) => plan.homeId));
  const startable = [...titleOf].filter(([homeId]) => !planned.has(homeId));
  // The listing decides "no longer shown". A failed read shows the saved title and no claim.
  const lineOf = (homeId: string, index: number): HomeLine => {
    const read = homeLines[index]?.data;
    return {
      title: read?.title ?? titleOf.get(homeId) ?? 'Home',
      notShown: read?.state === 'gone',
    };
  };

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
        {plans.data.items.map((item, index) => (
          <HomePlanCard
            key={item.id}
            plan={item}
            home={lineOf(item.homeId, index)}
            busy={patch.isPending}
            onPatch={(change) => patch.mutate({ id: item.id, patch: change })}
            actions={{
              // A check shows at once. A hide waits for the service: a row that leaves at once
              // moves the next row under a double click.
              check: (taskId, done) =>
                runTask({
                  planId: item.id,
                  run: () => patchHomePlanTask(item.id, taskId, { done }),
                  show: (plan) => ({
                    ...plan,
                    tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, done } : t)),
                  }),
                }),
              hide: (taskId, hidden) =>
                runTask({
                  planId: item.id,
                  run: () => patchHomePlanTask(item.id, taskId, { hidden }),
                }),
              add: (title) =>
                runTask({ planId: item.id, run: () => addHomePlanTask(item.id, { title }) }),
              remove: (taskId) =>
                runTask({ planId: item.id, run: () => deleteHomePlanTask(item.id, taskId) }),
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
            {startable.map(([homeId, title]) => (
              <StartRow
                key={homeId}
                title={title}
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
      <span className="min-w-0 basis-full text-sm text-ink sm:flex-1 sm:basis-0">{title}</span>
      <span className="flex gap-2">
        {(['buy', 'rent'] as const).map((intent) => (
          <button
            key={intent}
            aria-disabled={busy}
            aria-label={`Plan to ${intent}, ${title}`}
            onClick={() => {
              if (!busy) onStart(intent);
            }}
            className="btn-secondary min-h-11"
          >
            {`Plan to ${intent}`}
          </button>
        ))}
      </span>
    </li>
  );
}
