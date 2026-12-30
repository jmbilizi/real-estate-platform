'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, Copy, Printer, RotateCcw } from 'lucide-react';
import { copyToClipboard } from '@/lib/clipboard';
import { getCategory, NOTES_MAX, SERVICE_CATEGORIES } from '@/lib/services/categories';
import {
  type BriefDraft,
  buildBriefText,
  clearDraft,
  EMPTY_DRAFT,
  loadDraft,
  saveDraft,
} from '@/lib/services/brief';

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

  const [draft, setDraft] = useState<BriefDraft>(EMPTY_DRAFT);
  const [loaded, setLoaded] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimer = useRef<number | undefined>(undefined);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  useEffect(() => {
    setDraft(loadDraft(categoryId));
    setLoaded(true);
  }, [categoryId]);

  useEffect(() => {
    if (loaded) saveDraft(categoryId, draft);
  }, [loaded, categoryId, draft]);

  const startOver = () => {
    clearDraft(categoryId);
    setDraft(EMPTY_DRAFT);
    router.replace(`/services/brief?category=${categoryId}`, { scroll: false });
    titleRef.current?.focus();
  };

  const briefText = buildBriefText({ category, draft });

  const copy = async () => {
    setCopyState((await copyToClipboard(briefText)) ? 'copied' : 'failed');
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopyState('idle'), 3000);
  };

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
        professional you choose. Nothing is saved on our servers.
      </p>
    </div>
  );

  let body: React.ReactNode;
  if (!loaded) {
    body = (
      <div role="status" className="mt-8 space-y-3">
        <span className="sr-only">Loading your brief</span>
        <div className="h-10 animate-pulse rounded-md bg-surface-soft" />
        <div className="h-10 animate-pulse rounded-md bg-surface-soft" />
        <div className="h-10 animate-pulse rounded-md bg-surface-soft" />
      </div>
    );
  } else {
    body = (
      <form className="mt-8 space-y-10" onSubmit={(e) => e.preventDefault()}>
        <section aria-labelledby="brief-home" className="space-y-4">
          <h2 id="brief-home" className="text-lg font-semibold text-ink">
            Your home
          </h2>
          <div>
            <label htmlFor="brief-address" className="mb-1 block text-sm font-medium text-ink">
              Address
            </label>
            <input
              id="brief-address"
              className="input-field min-h-11"
              value={draft.address}
              autoComplete="off"
              onChange={(e) => setDraft((d) => ({ ...d, address: e.target.value }))}
            />
          </div>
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
            The brief stays in this browser tab until you close it. No professionals are listed yet.
          </p>
        </section>
      </form>
    );
  }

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
