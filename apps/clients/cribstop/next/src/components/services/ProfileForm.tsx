'use client';

import { useEffect, useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type OwnerProfile, type ProfileInput, profileInputSchema } from '@services/contracts';
import PlacePicker from '@/components/services/PlacePicker';
import { serviceKeys } from '@/lib/query/services';
import { SERVICE_CATEGORIES } from '@/lib/services/categories';
import {
  canSubmit,
  isEditable,
  saveMyProfile,
  stateCopy,
  submitMyProfile,
} from '@/lib/services/profile';
import { useUnsavedWarning } from '@/lib/useUnsavedWarning';

interface Values {
  businessName: string;
  about: string;
  categories: string[];
  servicePlaces: string[];
  licenseType: string;
  licenseNumber: string;
  licenseState: string;
  website: string;
}

const EMPTY: Values = {
  businessName: '',
  about: '',
  categories: [],
  servicePlaces: [],
  licenseType: '',
  licenseNumber: '',
  licenseState: '',
  website: '',
};

const ABOUT_MAX = 1000;

function valuesOf(profile: ProfileInput | undefined): Values {
  if (!profile) return EMPTY;
  return {
    businessName: profile.businessName,
    about: profile.about,
    categories: [...profile.categories],
    servicePlaces: [...profile.servicePlaces],
    licenseType: profile.license?.type ?? '',
    licenseNumber: profile.license?.number ?? '',
    licenseState: profile.license?.state ?? '',
    website: profile.website ?? '',
  };
}

/** Empty optional fields leave the body, so the service stores no empty license or website. */
function inputOf(v: Values): unknown {
  const license = v.licenseType.trim()
    ? {
        type: v.licenseType,
        ...(v.licenseNumber.trim() ? { number: v.licenseNumber } : {}),
        ...(v.licenseState.trim() ? { state: v.licenseState.trim().toUpperCase() } : {}),
      }
    : undefined;
  return {
    businessName: v.businessName,
    about: v.about,
    categories: v.categories,
    servicePlaces: v.servicePlaces,
    ...(license ? { license } : {}),
    ...(v.website.trim() ? { website: v.website } : {}),
  };
}

const FIELD_LABEL: Record<string, string> = {
  businessName: 'Business name',
  about: 'About',
  categories: 'Categories',
  servicePlaces: 'Places you serve',
  license: 'License',
  website: 'Website',
};

function problemsOf(values: Values): string[] {
  const parsed = profileInputSchema.safeParse(inputOf(values));
  if (parsed.success) return [];
  const names = parsed.error.issues.map((i) => FIELD_LABEL[String(i.path[0])] ?? 'A field');
  return [...new Set(names)];
}

export default function ProfileForm({
  account,
  initial,
}: {
  account: string;
  initial: OwnerProfile | null;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [profile, setProfile] = useState<OwnerProfile | null>(initial);
  const [values, setValues] = useState<Values>(() => valuesOf(initial?.profile));
  const [saved, setSaved] = useState(() => JSON.stringify(valuesOf(initial?.profile)));
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [showProblems, setShowProblems] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const dirty = JSON.stringify(values) !== saved;

  // Staff decide while the owner is away. A newer profile from the server replaces the form unless
  // the owner has unsaved text. A save by this form sets the same `updatedAt`, so it never loops.
  useEffect(() => {
    if (initial === null || initial.updatedAt === profile?.updatedAt || dirty) return;
    setProfile(initial);
    setValues(valuesOf(initial.profile));
    setSaved(JSON.stringify(valuesOf(initial.profile)));
  }, [initial, profile?.updatedAt, dirty]);
  useUnsavedWarning(dirty);
  const state = profile?.state ?? null;
  const locked = state !== null && !isEditable(state);
  const problems = problemsOf(values);
  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  const apply = (next: OwnerProfile, from: Values) => {
    setProfile(next);
    setSaved(JSON.stringify(from));
    queryClient.setQueryData(serviceKeys.myProfile(account), next);
  };

  const save = useMutation({
    mutationFn: () => saveMyProfile(profileInputSchema.parse(inputOf(values))),
    onSuccess: (outcome) => {
      if (outcome.kind === 'locked') {
        setMessage({ kind: 'error', text: 'Staff are reviewing this profile. Reload the page.' });
        return;
      }
      apply(outcome.profile, values);
      setMessage({
        kind: 'ok',
        text:
          outcome.profile.state === 'submitted'
            ? 'Saved. This change goes to staff before it is public.'
            : 'Saved.',
      });
    },
    onError: () => setMessage({ kind: 'error', text: 'We could not save the profile. Try again.' }),
  });

  const send = useMutation({
    mutationFn: async () => {
      if (dirty || profile === null) {
        const outcome = await saveMyProfile(profileInputSchema.parse(inputOf(values)));
        if (outcome.kind === 'locked') throw new Error('locked');
        apply(outcome.profile, values);
        if (!canSubmit(outcome.profile.state)) return outcome.profile;
      }
      return submitMyProfile();
    },
    onSuccess: (next) => {
      apply(next, values);
      setMessage({ kind: 'ok', text: 'Sent to staff. The decision shows here.' });
    },
    onError: () => setMessage({ kind: 'error', text: 'We could not send the profile. Try again.' }),
  });

  const busy = save.isPending || send.isPending;
  const guard = (run: () => void) => () => {
    setMessage(null);
    if (problems.length > 0) {
      setShowProblems(true);
      return;
    }
    run();
  };

  const copy = profile ? stateCopy(profile.state, profile.isPublic) : null;
  const showReason =
    profile?.staffReason &&
    (profile.state === 'changes_requested' || profile.state === 'unpublished');
  const submittable = profile === null || canSubmit(profile.state);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        guard(() => save.mutate())();
      }}
      noValidate
      className="space-y-6"
    >
      <section aria-labelledby={`${id}-state`} className="rounded-2xl bg-brand-50 px-4 py-4">
        <h2 id={`${id}-state`} className="font-display text-lg font-bold">
          {copy ? copy.title : 'Not started'}
        </h2>
        <p className="mt-1 text-sm text-ink-body">
          {copy ? copy.body : 'Only you can see this profile until staff publish it.'}
        </p>
        {showReason ? (
          <p className="mt-2 rounded-lg bg-white px-3 py-2 text-sm text-ink-body">
            <span className="font-semibold">Staff reason: </span>
            {profile?.staffReason}
          </p>
        ) : null}
        <p className="mt-2 text-sm font-medium text-ink">
          Next: {copy ? copy.next : 'Fill in the form, save it and send it to staff.'}
        </p>
        <p className="mt-2 text-xs text-ink-muted">
          Staff review each profile before it goes public. A place in the list cannot be bought.
        </p>
      </section>

      <fieldset disabled={locked || busy} className="space-y-5">
        <div>
          <label htmlFor={`${id}-name`} className="text-sm font-semibold text-ink">
            Business name
          </label>
          <input
            id={`${id}-name`}
            value={values.businessName}
            maxLength={120}
            onChange={(e) => set('businessName', e.target.value)}
            className="input-field mt-1 min-h-11"
            autoComplete="organization"
          />
        </div>

        <div>
          <label htmlFor={`${id}-about`} className="text-sm font-semibold text-ink">
            About your business
          </label>
          <textarea
            id={`${id}-about`}
            value={values.about}
            maxLength={ABOUT_MAX}
            rows={6}
            onChange={(e) => set('about', e.target.value)}
            aria-describedby={`${id}-about-count`}
            className="input-field mt-1"
          />
          <p id={`${id}-about-count`} className="mt-1 text-xs text-ink-muted">
            {values.about.length} of {ABOUT_MAX} characters. Describe the work, not the people. Do
            not say who you prefer or who you will not serve.
          </p>
        </div>

        <div role="group" aria-labelledby={`${id}-cats`}>
          <p id={`${id}-cats`} className="text-sm font-semibold text-ink">
            Categories
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {SERVICE_CATEGORIES.map((c) => {
              const on = values.categories.includes(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    set(
                      'categories',
                      on
                        ? values.categories.filter((x) => x !== c.id)
                        : [...values.categories, c.id],
                    )
                  }
                  className={`min-h-11 rounded-full border px-4 text-sm ${
                    on
                      ? 'border-brand bg-brand-50 text-brand-700'
                      : 'border-surface-border bg-white text-ink'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        <PlacePicker
          value={values.servicePlaces}
          labels={labels}
          disabled={locked || busy}
          onAdd={(place) => {
            setLabels((l) => ({ ...l, [place.key]: place.label }));
            set('servicePlaces', [...values.servicePlaces, place.key]);
          }}
          onRemove={(key) =>
            set(
              'servicePlaces',
              values.servicePlaces.filter((k) => k !== key),
            )
          }
        />

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor={`${id}-lt`} className="text-sm font-semibold text-ink">
              License type <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <input
              id={`${id}-lt`}
              value={values.licenseType}
              maxLength={60}
              onChange={(e) => set('licenseType', e.target.value)}
              className="input-field mt-1 min-h-11"
            />
          </div>
          <div>
            <label htmlFor={`${id}-ln`} className="text-sm font-semibold text-ink">
              License number
            </label>
            <input
              id={`${id}-ln`}
              value={values.licenseNumber}
              maxLength={40}
              onChange={(e) => set('licenseNumber', e.target.value)}
              className="input-field mt-1 min-h-11"
            />
          </div>
          <div>
            <label htmlFor={`${id}-ls`} className="text-sm font-semibold text-ink">
              License state
            </label>
            <input
              id={`${id}-ls`}
              value={values.licenseState}
              maxLength={2}
              onChange={(e) => set('licenseState', e.target.value.toUpperCase())}
              placeholder="MD"
              className="input-field mt-1 min-h-11"
            />
          </div>
        </div>

        <div>
          <label htmlFor={`${id}-web`} className="text-sm font-semibold text-ink">
            Website <span className="font-normal text-ink-muted">(optional)</span>
          </label>
          <input
            id={`${id}-web`}
            type="url"
            inputMode="url"
            value={values.website}
            maxLength={200}
            onChange={(e) => set('website', e.target.value)}
            placeholder="https://"
            className="input-field mt-1 min-h-11"
          />
        </div>
      </fieldset>

      {showProblems && problems.length > 0 ? (
        <p role="alert" className="text-sm text-brand-700">
          Check these fields: {problems.join(', ')}.
        </p>
      ) : null}
      {message ? (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={`text-sm ${message.kind === 'error' ? 'text-brand-700' : 'text-ink-body'}`}
        >
          {message.text}
        </p>
      ) : null}
      {dirty && !locked ? (
        <p className="text-xs text-ink-muted">You have unsaved changes.</p>
      ) : null}

      {locked ? null : (
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={busy || !dirty} className="btn-secondary min-h-11">
            {save.isPending ? 'Saving' : 'Save'}
          </button>
          {submittable ? (
            <button
              type="button"
              disabled={busy}
              onClick={guard(() => send.mutate())}
              className="btn-primary min-h-11"
            >
              {send.isPending ? 'Sending' : 'Send to staff'}
            </button>
          ) : null}
        </div>
      )}
    </form>
  );
}
