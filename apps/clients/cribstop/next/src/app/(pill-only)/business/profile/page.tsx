'use client';

import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import ProfileForm from '@/components/services/ProfileForm';
import { SkeletonBar, SkeletonBlock } from '@/components/Skeleton';
import { ListingErrorState } from '@/components/listing/ListingStates';
import { openAuthModal } from '@/lib/auth-modal';
import { useApp } from '@/lib/context';
import { myProfileOptions } from '@/lib/query/services';

const noSubscription = () => () => undefined;

/** A signed-in person makes one professional profile, saves it and sends it to staff (#1079). */
export default function BusinessProfilePage() {
  const { user } = useApp();
  // The server does not know the user. Show the loading state, not "Sign in", until hydration.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

  return (
    <div className="page-gutter mx-auto max-w-2xl py-8">
      <Link href="/business" className="text-sm text-ink-muted hover:text-ink">
        Business
      </Link>
      <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Your business profile</h1>
      <p className="mt-1 text-sm text-ink-muted">
        One profile for your account. It adds to your other roles and changes none of them.
      </p>
      <div className="mt-6">
        {!hydrated ? (
          <FormSkeleton />
        ) : user ? (
          <Loaded key={user.email} account={user.email} />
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
      <p className="text-sm text-ink-body">Sign in to make your business profile.</p>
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

function Loaded({ account }: { account: string }) {
  const { data, isPending, isError, refetch } = useQuery(myProfileOptions(account));
  if (isPending) return <FormSkeleton />;
  if (isError) {
    return (
      <ListingErrorState
        message="We couldn't load your profile. Please try again."
        onRetry={() => void refetch()}
      />
    );
  }
  return <ProfileForm account={account} initial={data} />;
}

function FormSkeleton() {
  return (
    <div role="status" aria-label="Loading your profile" className="space-y-5">
      <SkeletonBlock className="h-24 w-full rounded-2xl" />
      {[0, 1, 2].map((i) => (
        <div key={i}>
          <SkeletonBar className="w-32 text-sm" />
          <SkeletonBlock className="mt-2 h-11 w-full rounded-md" />
        </div>
      ))}
    </div>
  );
}
