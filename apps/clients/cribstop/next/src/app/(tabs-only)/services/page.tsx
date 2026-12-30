'use client';

import Link from 'next/link';
import { Check, ClipboardList } from 'lucide-react';
import Link from 'next/link';
import { BRAND } from '@/lib/brand';
import { SERVICE_CATEGORIES } from '@/lib/services/categories';
import { useWaitlist } from '@/lib/useWaitlist';
import type { WaitlistInterest } from '@/lib/api/waitlist';

const PILLAR = BRAND.pillars.services;

type Waitlist = ReturnType<typeof useWaitlist>;

function WaitlistButton({
  waitlist,
  kind,
  idleLabel,
  describedBy,
}: {
  waitlist: Waitlist;
  kind: WaitlistInterest;
  idleLabel: string;
  describedBy: string;
}) {
  const joined = waitlist.isJoined(kind);
  return (
    <>
      <button
        type="button"
        className={`${joined ? 'btn-secondary' : 'btn-primary'} min-h-11 w-full sm:w-auto`}
        disabled={!waitlist.ready || waitlist.isBusy(kind)}
        aria-pressed={joined}
        aria-describedby={describedBy}
        onClick={() => waitlist.toggle(kind)}
      >
        {joined ? (
          <>
            <Check className="mr-2 h-4 w-4" aria-hidden="true" />
            You&apos;re on the list
          </>
        ) : (
          idleLabel
        )}
      </button>
      {joined && (
        <p className="mt-3 text-sm text-ink-muted">Tap the button again to leave the list.</p>
      )}
    </>
  );
}

export default function ServicesPage() {
  // One hook instance: one session read and one list fetch for both buttons.
  const waitlist = useWaitlist();

  return (
    <div className="min-h-screen bg-white">
      <section className="bg-gradient-to-b from-surface-soft to-white">
        <div className="page-gutter mx-auto max-w-6xl pb-2 pt-12 text-center sm:pt-16">
          <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-brand/20 bg-brand-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-700">
            <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
            Home brief
          </span>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            Describe the job once. Begin with your home.
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-lg text-ink-muted">
            Pick a kind of work. {BRAND.siteName} fills in the facts it holds about your home, so
            you do not type them again. Copy the brief or print it, then send it to any professional
            you choose.
          </p>
        </div>
      </section>

      <section
        aria-labelledby="services-categories-heading"
        className="page-gutter mx-auto max-w-6xl py-10 sm:py-14"
      >
        <h2 id="services-categories-heading" className="sr-only">
          Kinds of work
        </h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {SERVICE_CATEGORIES.map((c) => (
            <li key={c.id}>
              <div className="flex h-full flex-col rounded-lg border border-surface-border bg-white p-5">
                <Link
                  href={`/services/${c.id}`}
                  className="flex min-h-11 flex-col focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                >
                  <span className="text-base font-semibold text-ink">{c.label}</span>
                  <span className="mt-1 text-sm text-ink-muted">{c.summary}</span>
                </Link>
                <Link
                  href={`/services/brief?category=${c.id}`}
                  aria-label={`Open a brief for ${c.label.toLowerCase()}`}
                  className="mt-4 inline-flex min-h-11 items-center text-sm font-medium text-brand-700 hover:underline"
                >
                  Open a brief
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="services-consumer-heading"
        className="border-t border-surface-border bg-surface-soft"
      >
        <div className="page-gutter mx-auto max-w-3xl py-12 text-center sm:py-14">
          <h2 id="services-consumer-heading" className="mb-2 text-2xl font-bold text-ink">
            Be the first to know
          </h2>
          <p className="mb-6 text-[15px] text-ink-muted">
            Join the waitlist to hear when professionals can answer your brief on {PILLAR}. You need
            a {BRAND.siteName} account.
          </p>
          <WaitlistButton
            waitlist={waitlist}
            kind="services-consumer"
            idleLabel="Join the Waitlist"
            describedBy="services-consumer-consent"
          />
          <p
            id="services-consumer-consent"
            className="mx-auto mt-4 max-w-md text-xs text-ink-muted"
          >
            We use your account email only to tell you when {PILLAR} opens. You can leave the list
            at any time.
          </p>
        </div>
      </section>

      <section
        aria-labelledby="services-provider-heading"
        className="border-t border-surface-border"
      >
        <div className="page-gutter mx-auto max-w-3xl py-12 text-center sm:py-14">
          <h2 id="services-provider-heading" className="mb-2 text-2xl font-bold text-ink">
            Do you offer a home service?
          </h2>
          <p className="mb-6 text-[15px] text-ink-muted">
            Tell us you want to be listed on {PILLAR} when it opens. This is not a sign-up for a
            business account. You need a {BRAND.siteName} account.
          </p>
          <WaitlistButton
            waitlist={waitlist}
            kind="services-provider"
            idleLabel="Register your interest"
            describedBy="services-provider-consent"
          />
          <p
            id="services-provider-consent"
            className="mx-auto mt-4 max-w-md text-xs text-ink-muted"
          >
            We use your account email only to tell you when {PILLAR} opens to providers. You can
            leave the list at any time.
          </p>
        </div>
      </section>
    </div>
  );
}
