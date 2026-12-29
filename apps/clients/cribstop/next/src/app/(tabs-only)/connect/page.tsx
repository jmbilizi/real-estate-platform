import type { Metadata } from 'next';
import Link from 'next/link';
import { Users } from 'lucide-react';
import { BRAND } from '@/lib/brand';
import ConnectWaitlist from '@/components/connect/ConnectWaitlist';
import PlaceLinkList from '@/components/connect/PlaceLinkList';
import SearchBarConnect from '@/components/SearchBarConnect';
import { formatDate } from '@/lib/format';
import { loadConnectIndex, loadFreshness } from '@/lib/connect/load';
import { attributionLine, FAIR_HOUSING_TEXT, POSTS_TEXT } from '@/lib/connect/copy';

const PILLAR = BRAND.pillars.connect;

export const metadata: Metadata = {
  title: `${PILLAR} · ${BRAND.brokerage}`,
  description: `Find a city or neighborhood and see its new listings, price cuts and open houses. Posting on ${PILLAR} is not open yet.`,
};

export default async function ConnectPage() {
  const [index, freshness] = await Promise.all([loadConnectIndex(), loadFreshness()]);
  const asOf = freshness ? formatDate(freshness.asOf) : null;
  const note = asOf
    ? `Highest count first, then by name. Counts are active listings as of ${asOf}, homes for sale and rentals together.`
    : 'Highest count first, then by name. Counts are active listings, homes for sale and rentals together.';

  return (
    <div className="min-h-screen bg-white pb-16">
      <section className="bg-gradient-to-b from-surface-soft to-white">
        <div className="page-gutter mx-auto max-w-6xl pb-8 pt-12 text-center sm:pt-16">
          <span className="mb-5 inline-flex items-center gap-2 rounded-full border border-brand/20 bg-brand-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-brand-700">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            Posting not open yet
          </span>
          <h1 className="font-display text-3xl font-bold tracking-tight text-ink">
            See what changed on the market in a place.
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-lg text-ink-muted">
            Find a city or a neighborhood. Its page shows new listings, price cuts and upcoming open
            houses from listing data. Posts on {PILLAR} open later.
          </p>
          <div className="mt-6">
            <SearchBarConnect />
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl">
        <PlaceLinkList
          heading="Cities with active listings"
          note={note}
          links={index.cities}
          navLabel="Cities"
        />
        <PlaceLinkList
          heading="Neighborhoods with active listings"
          note={note}
          links={index.neighborhoods}
          navLabel="Neighborhoods"
        />

        <section className="page-gutter pt-10" aria-labelledby="connect-posts-h">
          <h2 id="connect-posts-h" className="font-display text-xl font-semibold tracking-tight">
            Posts
          </h2>
          <p className="mb-4 mt-1 max-w-xl text-sm text-ink-muted">{POSTS_TEXT}</p>
          <ConnectWaitlist />
        </section>

        <footer className="page-gutter pt-10 text-xs text-ink-muted">
          <p>
            <span className="text-sm font-semibold text-ink-body">{BRAND.brokerage}</span>
            {` · ${attributionLine(freshness)}`}
          </p>
          <p className="mt-2">
            {FAIR_HOUSING_TEXT}{' '}
            <Link href="/fair-housing" className="underline hover:text-ink">
              Fair Housing statement
            </Link>
          </p>
        </footer>
      </div>
    </div>
  );
}
