'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import MessageThread from '@/components/MessageThread';
import { useApp } from '@/lib/context';
import { openAuthModal } from '@/lib/auth-modal';

const noSubscription = () => () => undefined;

/** The messages on one request of the signed-in buyer (#1165). */
export default function RequestMessagesPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useApp();
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

  return (
    <div className="page-gutter mx-auto max-w-3xl py-8">
      <Link
        href="/account/requests"
        className="inline-flex min-h-11 items-center text-sm font-semibold text-ink underline underline-offset-2"
      >
        ← My requests
      </Link>
      <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Messages</h1>
      <div className="mt-6">
        {!hydrated ? null : user ? (
          <MessageThread key={user.email} side="buyer" leadId={id} account={user.email} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-brand-50 px-4 py-3">
            <p className="text-sm text-ink-body">Sign in to read your messages.</p>
            <button onClick={() => openAuthModal('login')} className="btn-primary min-h-11">
              Sign in
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
