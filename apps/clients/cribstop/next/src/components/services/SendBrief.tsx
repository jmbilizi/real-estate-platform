'use client';

import { useId, useState, useSyncExternalStore } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CONSENT_VERSION, CONSENT_WORDINGS } from '@services/contracts';
import { openAuthModal } from '@/lib/auth-modal';
import { useApp } from '@/lib/context';
import { profileOptions } from '@/lib/query/account';
import type { BriefDraft } from '@/lib/services/brief';
import type { ServiceCategory } from '@/lib/services/categories';
import { buildRequestInput, fetchProfessional, sendRequest } from '@/lib/services/send';

const noSubscription = () => () => undefined;

interface Props {
  category: ServiceCategory;
  draft: BriefDraft;
  proId: string;
}

/** Sends the brief to the one professional the visitor chose (#1127). Copy and print stay above. */
export default function SendBrief({ category, draft, proId }: Props) {
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const { user } = useApp();
  const pro = useQuery({
    queryKey: ['services', 'professional', proId],
    queryFn: ({ signal }) => fetchProfessional(proId, signal),
    retry: false,
  });

  return (
    <section
      aria-labelledby="brief-send"
      className="space-y-3 rounded-md border border-surface-border p-4"
    >
      <h2 id="brief-send" className="text-lg font-semibold text-ink">
        Send this brief
      </h2>
      {!hydrated || pro.isPending ? (
        <p role="status" className="text-sm text-ink-muted">
          Loading the professional.
        </p>
      ) : pro.isError ? (
        <p className="text-sm text-ink-muted">
          We could not load this professional. You can still copy or print the brief.
        </p>
      ) : pro.data === null ? (
        <p className="text-sm text-ink">
          This professional is not listed now. You can still copy or print the brief.
        </p>
      ) : !user ? (
        <div className="space-y-3">
          <p className="text-sm text-ink">Sign in to send this brief to {pro.data.businessName}.</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="btn-primary min-h-11"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => openAuthModal('signup')}
              className="btn-secondary min-h-11"
            >
              Create account
            </button>
          </div>
          <p className="text-xs text-ink-muted">Your brief stays in this tab while you sign in.</p>
        </div>
      ) : (
        <Ready
          key={user.email}
          account={user.email}
          business={pro.data.businessName}
          category={category}
          draft={draft}
          proId={proId}
        />
      )}
    </section>
  );
}

function Ready({
  account,
  business,
  category,
  draft,
  proId,
}: Props & { account: string; business: string }) {
  const id = useId();
  const profile = useQuery(profileOptions(account));
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const send = useMutation({
    mutationFn: sendRequest,
  });

  if (profile.isPending) {
    return (
      <p role="status" className="text-sm text-ink-muted">
        Loading your account.
      </p>
    );
  }
  if (profile.isError) {
    return (
      <p className="text-sm text-ink-muted">We could not load your account. Try again later.</p>
    );
  }
  if (!profile.data.emailConfirmed) {
    return (
      <p className="text-sm text-ink">
        Confirm your email address before you send a brief. Open the link in the email from sign-up,
        then come back to this page. Your brief stays in this tab.
      </p>
    );
  }
  if (send.data?.kind === 'sent') {
    return (
      <div role="status" className="space-y-1">
        <p className="font-semibold text-ink">Sent to {business}.</p>
        <p className="text-sm text-ink-muted">The answer shows in Cribstop. No email goes out.</p>
      </div>
    );
  }

  const contactName = name || profile.data.displayName || profile.data.firstName || '';
  const input = buildRequestInput({ category, draft, proId, contactName });
  const lines = [...input.facts, ...input.answers];
  const ready = agreed && contactName.trim().length > 0 && !send.isPending;

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-sm font-medium text-ink">
          Your name
        </label>
        <input
          id={`${id}-name`}
          className="input-field min-h-11"
          value={name || contactName}
          maxLength={80}
          autoComplete="name"
          onChange={(e) => setName(e.target.value)}
        />
      </div>

      <div>
        <h3 className="text-sm font-semibold text-ink">What {business} gets</h3>
        <dl className="mt-2 space-y-1 text-sm">
          <div>
            <dt className="inline text-ink-muted">Name: </dt>
            <dd className="inline text-ink">{contactName || 'Not entered'}</dd>
          </div>
          <div>
            <dt className="inline text-ink-muted">Email: </dt>
            <dd className="inline text-ink">{profile.data.email}</dd>
          </div>
          {input.address && (
            <div>
              <dt className="inline text-ink-muted">Address: </dt>
              <dd className="inline text-ink">{input.address}</dd>
            </div>
          )}
          {lines.map((line) => (
            <div key={`${line.label}:${line.value}`}>
              <dt className="inline text-ink-muted">{line.label}: </dt>
              <dd className="inline text-ink">{line.value}</dd>
            </div>
          ))}
          {input.notes && (
            <div>
              <dt className="inline text-ink-muted">Notes: </dt>
              <dd className="inline whitespace-pre-line text-ink">{input.notes}</dd>
            </div>
          )}
        </dl>
      </div>

      <label className="flex items-start gap-3 text-sm text-ink">
        <input
          type="checkbox"
          className="mt-1 h-5 w-5"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        <span>{CONSENT_WORDINGS[CONSENT_VERSION]}</span>
      </label>

      <p className="text-xs text-ink-muted">
        The answer shows in Cribstop. No email goes out. You can still copy or print the brief.
      </p>
      {send.data?.kind === 'refused' && (
        <p role="alert" className="text-sm text-red-700">
          {send.data.message}
        </p>
      )}
      {send.isError && (
        <p role="alert" className="text-sm text-red-700">
          We could not send the brief just now. Try again.
        </p>
      )}
      <button
        type="button"
        disabled={!ready}
        onClick={() => send.mutate(input)}
        className="btn-primary min-h-11"
      >
        {send.isPending ? 'Sending' : `Send to ${business}`}
      </button>
    </div>
  );
}
