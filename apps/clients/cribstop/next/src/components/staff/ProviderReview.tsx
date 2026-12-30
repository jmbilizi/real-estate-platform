'use client';

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DecisionInput, StaffProfile } from '@services/contracts';
import Button from '@/components/Button';
import {
  checkLicense,
  decideProfile,
  fetchProviderProfile,
  fetchSubmittedProfiles,
} from '@/lib/api/staff-providers';
import { StaffApiError } from '@/lib/api/staff-leads';
import { registerForState } from '@/lib/services/license-registers';
import { SERVICE_CATEGORIES } from '@/lib/services/categories';
import { labelOfPlaceKey } from '@/lib/services/places';
import { formatWaiting } from '@/lib/services/waiting';
import { ErrorLine, FIELD, FIELD_TALL, Section } from './StaffFields';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUEUE_KEY = ['staff', 'providers', 'queue'] as const;
const profileKey = (id: string) => ['staff', 'providers', 'profile', id] as const;

const categoryLabel = (id: string): string =>
  SERVICE_CATEGORIES.find((c) => c.id === id)?.label ?? id;
const messageOf = (error: unknown): string =>
  error instanceof StaffApiError ? error.message : 'The review could not be reached. Try again.';

/** Submitted profiles, oldest first, and the review of the one that staff open (#1124). */
export default function ProviderReview() {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div>
        <h1 className="font-display text-2xl font-bold">Provider profiles</h1>
        <Queue openId={openId} onOpen={setOpenId} />
        <OpenById onOpen={setOpenId} />
      </div>
      <div>
        {openId ? (
          <Detail key={openId} id={openId} />
        ) : (
          <p className="rounded-lg border border-dashed border-surface-border p-6 text-sm text-ink-muted">
            Open a profile to review it.
          </p>
        )}
      </div>
    </div>
  );
}

function Queue({ openId, onOpen }: { openId: string | null; onOpen: (id: string) => void }) {
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: QUEUE_KEY,
    queryFn: fetchSubmittedProfiles,
    staleTime: 0,
  });
  if (isPending) {
    return (
      <div role="status" aria-label="Loading profiles" className="mt-4 space-y-2">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-lg bg-surface-alt" />
        ))}
      </div>
    );
  }
  if (isError) {
    return (
      <div className="mt-4">
        <ErrorLine message="We could not load the profiles. Try again." />
        <Button variant="secondary" className="mt-2 min-h-11" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (data.length === 0)
    return <p className="mt-4 text-sm text-ink-muted">No profiles to review.</p>;
  return (
    <ul className="mt-4 space-y-2" aria-label="Submitted profiles, oldest first">
      {data.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            onClick={() => onOpen(item.id)}
            aria-current={openId === item.id}
            className={`min-h-11 w-full rounded-lg border px-4 py-3 text-left ${
              openId === item.id ? 'border-brand bg-brand-50' : 'border-surface-border bg-white'
            }`}
          >
            <span className="block text-sm font-semibold">{item.businessName}</span>
            <span className="block text-xs text-ink-muted">
              {item.categories.map(categoryLabel).join(', ')}
            </span>
            <span className="block text-xs text-ink-muted">
              Waiting {formatWaiting(item.waitingSeconds)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A profile that is public is not in the queue. Staff reach it by its id, which the public page shows. */
function OpenById({ onOpen }: { onOpen: (id: string) => void }) {
  const id = useId();
  const [value, setValue] = useState('');
  const valid = UUID.test(value.trim());
  return (
    <form
      className="mt-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onOpen(value.trim());
      }}
    >
      <label htmlFor={id} className="text-sm font-semibold">
        Open a profile by id
      </label>
      <div className="mt-1 flex gap-2">
        <input
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={FIELD_TALL}
        />
        <Button type="submit" variant="secondary" className="min-h-11" disabled={!valid}>
          Open
        </Button>
      </div>
    </form>
  );
}

function Detail({ id }: { id: string }) {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: profileKey(id),
    queryFn: () => fetchProviderProfile(id),
    staleTime: 0,
    retry: false,
  });
  if (isPending)
    return (
      <div
        role="status"
        aria-label="Loading the profile"
        className="h-64 animate-pulse rounded-lg bg-surface-alt"
      />
    );
  if (isError) {
    return (
      <div>
        <ErrorLine message={messageOf(error)} />
        <Button variant="secondary" className="mt-2 min-h-11" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  return <Review profile={data} />;
}

function Review({ profile }: { profile: StaffProfile }) {
  const { profile: p } = profile;
  return (
    <div className="space-y-4">
      <Section title={p.businessName}>
        <p className="text-xs text-ink-muted">
          State: {profile.state}
          {profile.isPublic ? '. An approved version is public.' : '.'}
        </p>
        <p className="mt-3 whitespace-pre-wrap text-sm">{p.about}</p>
        <dl className="mt-3 space-y-1 text-sm">
          <Row term="Categories" value={p.categories.map(categoryLabel).join(', ')} />
          <Row term="Places" value={p.servicePlaces.map(labelOfPlaceKey).join('; ')} />
          <Row
            term="License"
            value={
              p.license
                ? [p.license.type, p.license.number, p.license.state].filter(Boolean).join(', ')
                : 'None given'
            }
          />
          <Row term="Website" value={p.website ?? 'None given'} />
        </dl>
        {profile.published && profile.state === 'submitted' ? (
          <p className="mt-3 text-xs text-ink-muted">
            This is a change. The last approved version stays public until you decide.
          </p>
        ) : null}
      </Section>
      <LicenseSection profile={profile} />
      <DecisionSection profile={profile} />
      {profile.decisions.length > 0 ? (
        <Section title="Decisions">
          <ul className="space-y-2 text-sm">
            {profile.decisions.map((d) => (
              <li key={`${d.createdAt}-${d.action}`}>
                {d.createdAt.slice(0, 10)}: {d.action.replace('_', ' ')}. {d.reason}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-24 shrink-0 font-semibold">{term}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}

function useRefresh(id: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: profileKey(id) }),
      queryClient.invalidateQueries({ queryKey: QUEUE_KEY }),
    ]);
}

function LicenseSection({ profile }: { profile: StaffProfile }) {
  const id = useId();
  const refresh = useRefresh(profile.id);
  const license = profile.profile.license;
  const register = registerForState(license?.state);
  const [checkedOn, setCheckedOn] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!license) return null;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <Section title="License check">
      {profile.licenseChecked ? (
        <p className="text-sm">
          Checked on {profile.licenseChecked.checkedOn} in {profile.licenseChecked.register}.
        </p>
      ) : (
        <p className="text-sm text-ink-muted">No check recorded.</p>
      )}
      <p className="mt-2 text-sm">
        {register ? (
          <a
            href={register.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline"
          >
            {register.name}
          </a>
        ) : (
          'This state has no register link here. Type the register you used.'
        )}
      </p>
      <form
        className="mt-3 grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await checkLicense(profile.id, { checkedOn, register: name.trim() });
            setCheckedOn('');
            setName('');
            await refresh();
          } catch (err) {
            setError(messageOf(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div>
          <label htmlFor={`${id}-d`} className="text-sm font-semibold">
            Date checked
          </label>
          <input
            id={`${id}-d`}
            type="date"
            max={today}
            required
            value={checkedOn}
            onChange={(e) => setCheckedOn(e.target.value)}
            className={FIELD_TALL}
          />
        </div>
        <div>
          <label htmlFor={`${id}-r`} className="text-sm font-semibold">
            Register used
          </label>
          <input
            id={`${id}-r`}
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={FIELD_TALL}
          />
        </div>
        <div className="sm:col-span-2">
          <ErrorLine message={error} />
          <Button
            type="submit"
            variant="secondary"
            className="mt-2 min-h-11"
            disabled={busy || !checkedOn || !name.trim()}
          >
            Record the check
          </Button>
        </div>
      </form>
    </Section>
  );
}

function DecisionSection({ profile }: { profile: StaffProfile }) {
  const id = useId();
  const refresh = useRefresh(profile.id);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const waiting = profile.state === 'submitted';
  const decisions: { decision: DecisionInput['decision']; label: string; show: boolean }[] = [
    { decision: 'publish', label: 'Publish', show: waiting },
    { decision: 'request_changes', label: 'Request changes', show: waiting },
    { decision: 'unpublish', label: 'Unpublish', show: profile.isPublic },
  ];
  const shown = decisions.filter((d) => d.show);
  if (shown.length === 0) {
    return (
      <Section title="Decision">
        <p className="text-sm text-ink-muted">This profile waits for the owner. No decision now.</p>
      </Section>
    );
  }

  const run = async (decision: DecisionInput['decision'], label: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await decideProfile(profile.id, { decision, reason: reason.trim() });
      setReason('');
      setDone(`${label}: done.`);
      await refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Decision">
      <p className="mb-2 text-sm text-ink-muted">
        Before you publish, read the name and the text. Do not publish text that prefers or limits
        people by a protected class.
      </p>
      <label htmlFor={id} className="text-sm font-semibold">
        Reason <span className="font-normal text-ink-muted">(required, the owner reads it)</span>
      </label>
      <textarea
        id={id}
        rows={3}
        maxLength={1000}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className={`${FIELD} mt-1`}
      />
      <ErrorLine message={error} />
      {done ? (
        <p role="status" className="mt-2 text-sm">
          {done}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {shown.map((d) => (
          <Button
            key={d.decision}
            variant={d.decision === 'publish' ? 'primary' : 'secondary'}
            className="min-h-11"
            disabled={busy || !reason.trim()}
            onClick={() => void run(d.decision, d.label)}
          >
            {d.label}
          </Button>
        ))}
      </div>
    </Section>
  );
}
