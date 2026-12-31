'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LEAD_MESSAGE_MAX_LENGTH, type LeadThread } from '@cribstop/property-contracts';
import Button from '@/components/Button';
import { SkeletonBar } from '@/components/Skeleton';
import { ListingErrorState } from '@/components/listing/ListingStates';
import {
  endThread,
  fetchThread,
  sendThreadMessage,
  type ThreadSide,
} from '@/lib/api/lead-messages';
import { BRAND } from '@/lib/brand';
import { accountKeys } from '@/lib/query/account';

/** Poll while the page is visible. React Query pauses the interval in a hidden tab. */
const POLL_MS = 30_000;

export const RECORD_NOTICE = `${BRAND.siteName} keeps messages with the request record. ${BRAND.brokerage} can read them.`;

const CLOSED_TEXT: Record<'buyer' | 'agent', Record<'ended' | 'read_only', string>> = {
  buyer: {
    ended: 'You ended this conversation. No new messages can be sent.',
    read_only: 'This conversation is read only.',
  },
  agent: {
    ended: 'The buyer ended this conversation. You cannot send new messages.',
    read_only: 'This conversation is read only.',
  },
};

const threadKey = (account: string, side: ThreadSide, id: string) =>
  [...accountKeys.user(account), 'thread', side, id] as const;

function Bubbles({ thread, side }: { thread: LeadThread; side: ThreadSide }) {
  if (thread.messages.length === 0) {
    return <p className="text-sm text-ink-muted">No messages yet.</p>;
  }
  return (
    <ol aria-live="polite" className="space-y-3">
      {thread.messages.map((m) => {
        const mine = m.sender === side;
        const who = mine ? 'You' : m.sender === 'agent' ? 'Agent' : 'Buyer';
        return (
          <li key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-2 ${mine ? 'bg-brand-50' : 'bg-surface-alt'}`}
            >
              <p className="text-xs font-semibold text-ink-muted">
                {who} ·{' '}
                <time dateTime={m.sentAt}>
                  {new Date(m.sentAt).toLocaleString('en-US', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
              </p>
              <p className="whitespace-pre-wrap break-words text-sm text-ink">{m.body}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Composer({ onSend }: { onSend: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const blank = text.trim() === '';

  async function submit() {
    if (blank || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await onSend(text);
      setText('');
    } catch {
      // The text stays in the box, so a retry sends the same words.
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="mt-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor="thread-text" className="sr-only">
        Your message
      </label>
      <textarea
        id="thread-text"
        rows={3}
        maxLength={LEAD_MESSAGE_MAX_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="w-full rounded-md border border-surface-border bg-white px-3 py-2.5 text-sm text-ink focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      />
      <div className="mt-1 flex items-center justify-between text-xs text-ink-muted">
        <span>
          {text.length}/{LEAD_MESSAGE_MAX_LENGTH}
        </span>
        <span>Text only. No attachments.</span>
      </div>
      {failed && (
        <p role="alert" className="mt-2 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-900">
          Your message was not sent. Your text is still here.
        </p>
      )}
      <Button
        type="submit"
        className="mt-2 min-h-11 w-full sm:w-auto"
        isLoading={busy}
        disabled={blank}
      >
        {failed ? 'Try again' : 'Send'}
      </Button>
    </form>
  );
}

function EndControl({ onEnd }: { onEnd: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!confirming) {
    return (
      <Button variant="secondary" className="mt-4 min-h-11" onClick={() => setConfirming(true)}>
        End conversation
      </Button>
    );
  }
  return (
    <div
      role="alertdialog"
      aria-label="End conversation"
      className="mt-4 rounded-md bg-surface-alt p-3"
    >
      <p className="text-sm text-ink">
        End this conversation? Your agent can no longer write. The messages stay on your request.
      </p>
      {failed && (
        <p role="alert" className="mt-2 text-sm text-brand-900">
          We could not end the conversation. Try again.
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <Button
          className="min-h-11"
          onClick={() => {
            setFailed(false);
            onEnd().catch(() => setFailed(true));
          }}
        >
          End conversation
        </Button>
        <Button variant="secondary" className="min-h-11" onClick={() => setConfirming(false)}>
          Keep talking
        </Button>
      </div>
    </div>
  );
}

/** The messages on one request, for the buyer or the agent (#1165). */
export default function MessageThread({
  side,
  leadId,
  account,
}: {
  side: ThreadSide;
  leadId: string;
  account: string;
}) {
  const queryClient = useQueryClient();
  const key = threadKey(account, side, leadId);
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: key,
    queryFn: () => fetchThread(side, leadId),
    staleTime: 0,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
  });
  const send = useMutation({
    mutationFn: (text: string) => sendThreadMessage(side, leadId, text),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const end = useMutation({
    mutationFn: () => endThread(leadId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  return (
    <section
      aria-label="Messages"
      className="rounded-lg border border-surface-border bg-white p-4 sm:p-5"
    >
      <h2 className="mb-3 text-base font-bold text-ink">Messages</h2>
      {isPending ? (
        <div role="status" aria-label="Loading messages" className="space-y-2">
          <SkeletonBar className="w-2/3 text-sm" />
          <SkeletonBar className="w-1/2 text-sm" />
        </div>
      ) : isError ? (
        <ListingErrorState
          heading="We couldn’t load the messages"
          message="Please try again."
          onRetry={() => void refetch()}
        />
      ) : (
        <>
          <Bubbles thread={data} side={side} />
          {data.state === 'open' ? (
            <>
              <Composer onSend={(text) => send.mutateAsync(text).then(() => undefined)} />
              {side === 'buyer' && <EndControl onEnd={() => end.mutateAsync()} />}
            </>
          ) : (
            <p className="mt-4 rounded-md bg-surface-alt px-3 py-2 text-sm text-ink-body">
              {CLOSED_TEXT[side][data.state]}
            </p>
          )}
        </>
      )}
      <p className="mt-4 text-xs text-ink-muted">{RECORD_NOTICE}</p>
    </section>
  );
}
