'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, Copy, Printer, RotateCcw, X } from 'lucide-react';
import { idSchema } from '@cribstop/property-contracts';
import EmptyState from '@/components/EmptyState';
import { ListingsApiError } from '@/lib/api/listings';
import { copyToClipboard } from '@/lib/clipboard';
import { listingDetailOptions } from '@/lib/query/listings';
import { getCategory, NOTES_MAX, SERVICE_CATEGORIES } from '@/lib/services/categories';
import {
  type BriefDraft,
  type BriefFact,
  briefHref,
  buildBriefText,
  clearDraft,
  EMPTY_DRAFT,
  FACTS_DISCLAIMER,
  loadDraft,
  mapListingToHome,
  NO_HOME,
  saveDraft,
} from '@/lib/services/brief';
import SendBrief from '@/components/services/SendBrief';
import HomePicker from './HomePicker';

// Keeps only the brief and its ancestors in the layout. A hidden page still takes space, and then the
// printer adds blank pages.
const PRINT_CSS = `@media print {
  body *:not(:has(#brief-print)):not(#brief-print):not(#brief-print *) { display: none !important; }
  body, body *:has(#brief-print) { min-height: 0 !important; margin: 0 !important; padding: 0 !important; }
  #brief-print { font-size: 11pt; border: 0; padding: 0; background: none; }
}`;

function CategoryChooser() {
  return (
    <div className="page-gutter mx-auto max-w-3xl py-10">
      <h1 className="font-display text-2xl font-bold text-ink">Start a home brief</h1>
      <p className="mt-2 text-ink-muted">Pick the kind of work first.</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {SERVICE_CATEGORIES.map((c) => (
          <li key={c.id}>
            <Link
              href={`/services/brief?category=${c.id}`}
              className="flex min-h-11 flex-col rounded-md border border-surface-border p-4 hover:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              <span className="font-semibold text-ink">{c.label}</span>
              <span className="text-sm text-ink-muted">{c.summary}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function BriefClient() {
  const params = useSearchParams();
  const category = getCategory(params.get('category'));
  if (!category) return <CategoryChooser />;
  return <Brief key={category.id} categoryId={category.id} />;
}

function Brief({ categoryId }: { categoryId: string }) {
  const category = getCategory(categoryId)!;
  const router = useRouter();
  const params = useSearchParams();
  const urlHome = params.get('home');
  const proId = params.get('pro');

  const [draft, setDraft] = useState<BriefDraft>(EMPTY_DRAFT);
  const [loaded, setLoaded] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<number | undefined>(undefined);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const factsRef = useRef<HTMLHeadingElement>(null);
  const lastView = useRef<string | null>(null);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  useEffect(() => {
    setDraft(loadDraft(categoryId));
    setLoaded(true);
  }, [categoryId]);

  useEffect(() => {
    if (loaded) saveDraft(categoryId, draft);
  }, [loaded, categoryId, draft]);

  // A home in the URL replaces the home in the draft. The visitor's answers stay.
  useEffect(() => {
    if (!loaded || !urlHome) return;
    setDraft((d) =>
      d.homeId === urlHome ? d : { ...d, homeId: urlHome, address: '', facts: null },
    );
  }, [loaded, urlHome]);

  const homeId = draft.homeId;
  const homeKnown = homeId !== null && homeId !== NO_HOME;
  const validId = homeKnown && idSchema.safeParse(homeId).success;

  const detail = useQuery({
    ...listingDetailOptions(validId ? homeId : ''),
    // Wait for the URL home to replace a restored draft home, so the old home is never fetched.
    enabled: loaded && validId && (!urlHome || draft.homeId === urlHome),
  });

  const mapped = useMemo(() => (detail.data ? mapListingToHome(detail.data) : null), [detail.data]);

  // Fill the facts once, when the home loads. A restored session keeps the visitor's edits.
  useEffect(() => {
    if (!mapped || draft.facts !== null) return;
    setDraft((d) =>
      d.facts !== null ? d : { ...d, address: mapped.address, facts: mapped.facts },
    );
  }, [mapped, draft.facts]);

  const unknownHome =
    homeKnown &&
    (!validId ||
      (detail.error instanceof ListingsApiError &&
        (detail.error.isNotFound || detail.error.code === 'invalid_request')));

  const pickHome = useCallback(
    (id: string) => {
      setDraft((d) => ({ ...d, homeId: id, address: '', facts: null }));
      router.replace(briefHref(categoryId, proId ?? undefined, id), {
        scroll: false,
      });
    },
    [router, categoryId, proId],
  );

  const leaveHome = useCallback(
    (next: string | null) => {
      setDraft((d) => ({ ...d, homeId: next, address: '', facts: null }));
      router.replace(briefHref(categoryId, proId ?? undefined), { scroll: false });
    },
    [router, categoryId, proId],
  );

  const startOver = () => {
    clearDraft(categoryId);
    setDraft(EMPTY_DRAFT);
    router.replace(briefHref(categoryId, proId ?? undefined), { scroll: false });
    titleRef.current?.focus();
  };

  const sourceInfo = mapped ? { source: mapped.source, isSample: mapped.isSample } : null;
  const briefText = buildBriefText({ category, draft, source: sourceInfo });

  const copy = async () => {
    setCopyState((await copyToClipboard(briefText)) ? 'copied' : 'failed');
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 3000);
  };

  const setFact = (fact: BriefFact, value: string) =>
    setDraft((d) => {
      const original = mapped?.facts.find((f) => f.key === fact.key)?.value;
      return {
        ...d,
        facts: (d.facts ?? []).map((f) =>
          f.key === fact.key ? { ...f, value, fromListing: value === original } : f,
        ),
      };
    });
  const removeFact = (key: string) => {
    setDraft((d) => ({ ...d, facts: (d.facts ?? []).filter((f) => f.key !== key) }));
    factsRef.current?.focus();
  };
  // A restored fact goes back to its place in the listing order.
  const restoreFact = (fact: BriefFact) =>
    setDraft((d) => {
      const order = (mapped?.facts ?? []).map((f) => f.key);
      const facts = [...(d.facts ?? []), fact].sort(
        (a, b) => order.indexOf(a.key) - order.indexOf(b.key),
      );
      return { ...d, facts };
    });
  const removed = (mapped?.facts ?? []).filter(
    (f) => !(draft.facts ?? []).some((x) => x.key === f.key),
  );

  const header = (
    <div>
      <Link
        href="/services"
        className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-ink-muted hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All services
      </Link>
      <h1
        ref={titleRef}
        tabIndex={-1}
        className="font-display text-2xl font-bold tracking-tight text-ink focus:outline-none sm:text-3xl"
      >
        Home brief: {category.label}
      </h1>
      <p className="mt-2 text-ink-muted">
        Fill in a short brief about your home and the job. Copy it or print it, then send it to any
        professional you choose. Nothing is saved on our servers until you send it.
      </p>
    </div>
  );

  let body: React.ReactNode;
  const waitingForHome =
    loaded &&
    ((urlHome !== null && draft.homeId !== urlHome) ||
      (validId && !detail.isError && (detail.isPending || draft.facts === null)));
  const view =
    !loaded || waitingForHome
      ? 'loading'
      : homeId === null || unknownHome
        ? 'picker'
        : detail.isError
          ? 'error'
          : 'form';

  if (!loaded || waitingForHome) {
    body = (
      <div role="status" className="mt-8 space-y-3">
        <span className="sr-only">Loading your brief</span>
        <div className="h-10 animate-pulse rounded-md bg-surface-soft" />
        <div className="h-10 animate-pulse rounded-md bg-surface-soft" />
        <div className="h-10 animate-pulse rounded-md bg-surface-soft" />
      </div>
    );
  } else if (homeId === null || unknownHome) {
    body = (
      <div className="mt-8">
        <HomePicker
          onPick={pickHome}
          onSkip={() => leaveHome(NO_HOME)}
          notice={unknownHome ? 'We could not find that home. Pick another home below.' : null}
        />
      </div>
    );
  } else if (detail.isError) {
    body = (
      <EmptyState
        variant="error"
        title="We could not load that home"
        description="Try again, or continue with no home."
        action={
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className="btn-primary min-h-11" onClick={() => detail.refetch()}>
              Try again
            </button>
            <button
              type="button"
              className="btn-secondary min-h-11"
              onClick={() => leaveHome(NO_HOME)}
            >
              Continue with no home
            </button>
          </div>
        }
      />
    );
  } else {
    body = (
      <form className="mt-8 space-y-10" onSubmit={(e) => e.preventDefault()}>
        <section aria-labelledby="brief-home" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="brief-home" className="text-lg font-semibold text-ink">
              Your home
            </h2>
            <button
              type="button"
              onClick={() => leaveHome(null)}
              className="min-h-11 text-sm font-medium text-ink underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
            >
              {homeKnown ? 'Change home' : 'Pick a home'}
            </button>
          </div>
          <div>
            <label htmlFor="brief-address" className="mb-1 block text-sm font-medium text-ink">
              Address
            </label>
            <input
              id="brief-address"
              className="input-field min-h-11"
              value={draft.address}
              autoComplete="off"
              aria-describedby={mapped?.addressWithheld ? 'brief-address-hint' : undefined}
              onChange={(e) => setDraft((d) => ({ ...d, address: e.target.value }))}
            />
            {mapped?.addressWithheld && (
              <p id="brief-address-hint" className="mt-1 text-xs text-ink-muted">
                The seller did not make the address public. Type it if you want it in the brief.
              </p>
            )}
          </div>

          {homeKnown && (
            <div>
              <h3
                ref={factsRef}
                tabIndex={-1}
                className="text-sm font-semibold text-ink focus:outline-none"
              >
                Home facts
              </h3>
              <p className="mt-1 text-xs text-ink-muted">{FACTS_DISCLAIMER}</p>
              {(draft.facts ?? []).length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">
                  {mapped && mapped.facts.length === 0
                    ? 'The listing has no facts to fill in.'
                    : 'No facts in the brief.'}
                </p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {(draft.facts ?? []).map((f) => (
                    <li key={f.key}>
                      <label
                        htmlFor={`fact-${f.key}`}
                        className="mb-1 block text-xs font-medium text-ink-muted"
                      >
                        {f.label}
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id={`fact-${f.key}`}
                          className="input-field min-h-11 min-w-0 flex-1"
                          value={f.value}
                          aria-describedby={f.fromListing ? `fact-${f.key}-src` : undefined}
                          onChange={(e) => setFact(f, e.target.value)}
                        />
                        <button
                          type="button"
                          aria-label={`Remove ${f.label}`}
                          onClick={() => removeFact(f.key)}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-surface-border text-ink-muted hover:border-ink hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      {f.fromListing && (
                        <p id={`fact-${f.key}-src`} className="mt-1 text-xs text-ink-muted">
                          From the listing
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {removed.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {removed.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => restoreFact(f)}
                      className="btn-secondary min-h-11 !px-4"
                    >
                      Add back {f.label.toLowerCase()}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="brief-job" className="space-y-4">
          <h2 id="brief-job" className="text-lg font-semibold text-ink">
            About the job
          </h2>
          {category.questions.map((q) => {
            const id = `q-${q.id}`;
            const value = draft.answers[q.id] ?? '';
            const set = (v: string) =>
              setDraft((d) => ({ ...d, answers: { ...d.answers, [q.id]: v } }));
            return (
              <div key={q.id}>
                <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
                  {q.label}
                </label>
                {q.kind === 'choice' ? (
                  <select
                    id={id}
                    className="input-field min-h-11"
                    value={value}
                    onChange={(e) => set(e.target.value)}
                  >
                    <option value="">Not stated</option>
                    {q.options?.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={id}
                    type={q.kind === 'date' ? 'date' : 'text'}
                    className="input-field min-h-11"
                    value={value}
                    placeholder={q.placeholder}
                    onChange={(e) => set(e.target.value)}
                  />
                )}
              </div>
            );
          })}
          <div>
            <label htmlFor="brief-notes" className="mb-1 block text-sm font-medium text-ink">
              Notes
            </label>
            <textarea
              id="brief-notes"
              rows={4}
              maxLength={NOTES_MAX}
              className="input-field"
              value={draft.notes}
              aria-describedby="brief-notes-hint"
              onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))}
            />
            <p id="brief-notes-hint" className="mt-1 text-xs text-ink-muted">
              {draft.notes.length} of {NOTES_MAX} characters. Describe the work only. Leave out
              details about the people who live in the home.
            </p>
          </div>
        </section>

        <section aria-labelledby="brief-preview" className="space-y-3">
          <h2 id="brief-preview" className="text-lg font-semibold text-ink">
            Your brief
          </h2>
          <pre
            id="brief-print"
            className="whitespace-pre-wrap break-words rounded-md border border-surface-border bg-surface-soft p-4 font-sans text-sm text-ink"
          >
            {briefText}
          </pre>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" onClick={copy} className="btn-primary min-h-11">
              {copyState === 'copied' ? (
                <Check className="mr-2 h-4 w-4" aria-hidden="true" />
              ) : (
                <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              Copy brief
            </button>
            <button type="button" onClick={() => window.print()} className="btn-secondary min-h-11">
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              Print brief
            </button>
            <button type="button" onClick={startOver} className="btn-secondary min-h-11">
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              Start over
            </button>
          </div>
          <p role="status" className="min-h-5 text-sm text-ink-muted">
            {copyState === 'copied' && 'Copied to your clipboard.'}
            {copyState === 'failed' && 'Copy did not work. Select the text above and copy it.'}
          </p>
          <p className="text-xs text-ink-muted">
            The brief stays in this browser tab until you close it.
          </p>
        </section>
        {proId && <SendBrief category={category} draft={draft} proId={proId} />}
      </form>
    );
  }

  // After the view swaps, the focused button is gone. Move focus to the page title.
  useEffect(() => {
    if (lastView.current !== null && lastView.current !== view && view !== 'loading') {
      titleRef.current?.focus();
    }
    if (view !== 'loading' || lastView.current === null) lastView.current = view;
  }, [view]);

  return (
    <div className="min-h-screen bg-white">
      <style>{PRINT_CSS}</style>
      <div className="page-gutter mx-auto max-w-3xl pb-16 pt-6">
        {header}
        {body}
      </div>
    </div>
  );
}
