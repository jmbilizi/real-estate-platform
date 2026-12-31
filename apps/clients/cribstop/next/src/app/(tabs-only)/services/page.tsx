'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, Home } from 'lucide-react';
import type { PublicCategory } from '@services/contracts';
import { BRAND } from '@/lib/brand';
import { serviceCategoriesOptions } from '@/lib/query/services';
import ServiceCategoryIcon from '@/components/ServiceCategoryIcon';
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

function CategoryCard({ category }: { category: PublicCategory }) {
  return (
    <li className="rounded-lg border border-surface-border bg-white p-5">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-50 text-brand">
        <ServiceCategoryIcon name={category.icon} className="h-5 w-5" />
      </span>
      <h3 className="mt-4 text-base font-semibold text-ink">{category.name}</h3>
      <p className="mt-1 text-sm text-ink-muted">{category.summary}</p>
      {category.settlementService && (
        <p className="mt-3 text-xs text-ink-muted">
          Real estate settlement service. A referral disclosure shows here when professionals are
          listed.
        </p>
      )}
      {category.children.length > 0 && (
        <p className="mt-3 text-xs text-ink-muted">
          {category.children.map((child) => child.name).join(', ')}
        </p>
      )}
    </li>
  );
}

function CategoryList() {
  const categories = useQuery(serviceCategoriesOptions());

  if (categories.isPending) {
    return (
      <div role="status" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <span className="sr-only">Loading the kinds of work</span>
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-36 animate-pulse rounded-lg bg-surface-soft" />
        ))}
      </div>
    );
  }
  if (categories.isError) {
    return (
      <div role="alert" className="mx-auto max-w-md text-center">
        <p className="text-base font-semibold text-ink">We could not load the kinds of work</p>
        <p className="mt-1 text-sm text-ink-muted">Check your connection and try again.</p>
        <button
          type="button"
          className="btn-secondary mt-4 min-h-11"
          onClick={() => categories.refetch()}
        >
          Try again
        </button>
      </div>
    );
  }
  if (categories.data.length === 0) {
    return (
      <p className="text-center text-sm text-ink-muted">
        No kinds of work are listed yet. Join the waitlist below to hear when {PILLAR} opens.
      </p>
    );
  }
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {categories.data.map((category) => (
        <CategoryCard key={category.id} category={category} />
      ))}
    </ul>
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
            <Home className="h-3.5 w-3.5" aria-hidden="true" />
            Coming Soon
          </span>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            {BRAND.siteName} {PILLAR} is coming.
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-lg text-ink-muted">
            These are the kinds of home work that professionals will list on {PILLAR}. {PILLAR} is
            not open yet. No professionals are listed, and you cannot book or send a request today.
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
        <CategoryList />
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
            Join the waitlist for early access to {PILLAR}. You need a {BRAND.siteName} account.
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
