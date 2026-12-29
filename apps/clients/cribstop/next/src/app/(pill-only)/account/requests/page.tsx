'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { MessageSquare } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useApp } from '@/lib/context';
import { openAuthModal } from '@/lib/auth-modal';
import RequestCard from '@/components/RequestCard';
import ResultsPager from '@/components/ResultsPager';
import { SkeletonBar, SkeletonBlock } from '@/components/Skeleton';
import { ListingErrorState } from '@/components/listing/ListingStates';
import { myRequestsOptions } from '@/lib/query/requests';

const noSubscription = () => () => undefined;

/** The tour requests and messages the signed-in buyer sent, with the agent who accepted (#1077). */
export default function MyRequestsPage() {
  const { user } = useApp();
  // The server does not know the user. Show the loading state, not "Sign in", until hydration.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

  return (
    <div className="page-gutter mx-auto max-w-3xl py-8">
      <h1 className="font-display text-3xl font-bold tracking-tight">My requests</h1>
      <p className="mt-1 text-sm text-ink-muted">
        Your tour requests and messages about homes, newest first.
      </p>
      <div className="mt-6">
        {!hydrated ? (
          <RequestsSkeleton />
        ) : user ? (
          <Requests key={user.email} account={user.email} />
        ) : (
          <SignedOut />
        )}
      </div>
    </div>
  );
}

function SignedOut() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand-50 px-4 py-3">
      <p className="text-sm text-ink-body">Sign in to see the requests you sent.</p>
      <div className="flex items-center gap-2">
        <button onClick={() => openAuthModal('login')} className="btn-primary min-h-11">
          Sign in
        </button>
        <button onClick={() => openAuthModal('signup')} className="btn-secondary min-h-11">
          Create account
        </button>
      </div>
    </div>
  );
}

function Requests({ account }: { account: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, isError, refetch } = useQuery(myRequestsOptions(account, page));

  if (isPending) return <RequestsSkeleton />;
  if (isError) {
    return (
      <ListingErrorState
        message="We couldn't load your requests. Please try again."
        onRetry={() => void refetch()}
      />
    );
  }
  if (data.total === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-surface-border bg-surface-alt/60 px-6 py-12 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white shadow-sm">
          <MessageSquare className="h-7 w-7 text-brand" aria-hidden="true" />
        </div>
        <p className="mt-5 font-display text-xl font-bold">No requests yet</p>
        <p className="mt-1 text-sm text-ink-muted">
          Request a tour or send a message from a listing, and it will show here.
        </p>
        <Link href="/homes-for-sale?type=all" className="btn-primary mt-6 inline-flex min-h-11">
          Search homes
        </Link>
      </div>
    );
  }
  return (
    <>
      <ul className="space-y-4">
        {data.results.map((request) => (
          <RequestCard key={request.id} request={request} />
        ))}
      </ul>
      <ResultsPager
        page={page}
        pageCount={data.pageCount}
        onPage={(next) => {
          setPage(next);
          window.scrollTo({ top: 0 });
        }}
      />
    </>
  );
}

function RequestsSkeleton() {
  return (
    <div role="status" aria-label="Loading your requests" className="space-y-4">
      {[0, 1, 2].map((i) => (
        <div key={i} className="rounded-lg border border-surface-border bg-white p-4 sm:p-5">
          <SkeletonBar className="w-40 text-[13px]" />
          <div className="mt-3 flex gap-3">
            <SkeletonBlock className="h-[72px] w-24 rounded-md" />
            <div className="min-w-0 flex-1">
              <SkeletonBar className="w-full text-[15px]" />
              <SkeletonBar className="w-24 text-sm" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
