import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { PublicProfile, ServiceCategoryId } from '@services/contracts';
import PlaceSearch from '@/components/services/PlaceSearch';
import { loadProfessionals } from '@/lib/api/services-server';
import { briefHref } from '@/lib/services/brief';
import { SERVICE_CATEGORIES } from '@/lib/services/categories';
import { labelOfPlaceKey } from '@/lib/services/places';

interface Props {
  params: Promise<{ category: string }>;
  searchParams: Promise<{ place?: string; cursor?: string }>;
}

const categoryOf = (id: string) => SERVICE_CATEGORIES.find((c) => c.id === id);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const category = categoryOf((await params).category);
  return category ? { title: `${category.label} professionals` } : { title: 'Services' };
}

const MAX_PLACES_SHOWN = 4;

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function Card({ pro }: { pro: PublicProfile }) {
  const names = pro.categories.flatMap((id) => categoryOf(id)?.label ?? []);
  const places = pro.servicePlaces.map(labelOfPlaceKey);
  const more = places.length - MAX_PLACES_SHOWN;
  return (
    <li className="rounded-lg border border-surface-border bg-white p-5">
      <h2 className="text-lg font-semibold text-ink">
        <Link href={`/services/pro/${pro.id}`} className="hover:underline">
          {pro.businessName}
        </Link>
      </h2>
      <p className="mt-1 text-sm text-ink-muted">{names.join(', ')}</p>
      <p className="mt-1 text-sm text-ink-muted">
        {places.slice(0, MAX_PLACES_SHOWN).join('; ')}
        {more > 0 ? ` and ${more} more` : ''}
      </p>
      {pro.licenseChecked && (
        <p className="mt-2 text-sm text-ink">
          License checked by Cribstop staff on {formatDate(pro.licenseChecked.checkedOn)}.
        </p>
      )}
    </li>
  );
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const category = categoryOf((await params).category);
  if (!category) notFound();
  const { place, cursor } = await searchParams;
  const state = place
    ? await loadProfessionals({ category: category.id as ServiceCategoryId, place, cursor })
    : null;

  return (
    <div className="min-h-screen bg-white">
      <div className="page-gutter mx-auto max-w-3xl py-10 sm:py-14">
        <h1 className="font-display text-3xl font-bold text-ink">{category.label}</h1>
        <p className="mt-2 text-ink-muted">{category.summary}</p>
        <p className="mt-3 text-sm text-ink">
          The order changes every day. Nobody can pay for a place in this list.
        </p>

        <div className="mt-6">
          <PlaceSearch category={category.id} />
        </div>

        {state === null && (
          <p className="mt-6 text-ink-muted">Choose a city or neighborhood to see the list.</p>
        )}
        {state?.status === 'bad-place' && (
          <p className="mt-6 text-ink-muted">That place is not valid. Choose one from the list.</p>
        )}
        {state?.status === 'error' && (
          <p className="mt-6 text-ink-muted">We could not load the list. Try again in a moment.</p>
        )}
        {state?.status === 'ready' && place && (
          <section aria-label="Professionals" className="mt-6">
            <p className="mb-3 text-sm text-ink-muted">
              {category.label} in {labelOfPlaceKey(place)}
            </p>
            {state.list.items.length === 0 ? (
              <div>
                <p className="text-ink">No professional is listed for this job and place yet.</p>
                <Link
                  href={briefHref(category.id)}
                  className="btn-secondary mt-3 inline-flex min-h-11 items-center"
                >
                  Write a home brief for {category.label.toLowerCase()}
                </Link>
              </div>
            ) : (
              <ul className="space-y-3">
                {state.list.items.map((pro) => (
                  <Card key={pro.id} pro={pro} />
                ))}
              </ul>
            )}
            {state.list.nextCursor && (
              <Link
                href={`/services/${category.id}?place=${encodeURIComponent(place)}&cursor=${encodeURIComponent(state.list.nextCursor)}`}
                className="btn-secondary mt-4 inline-flex min-h-11 items-center"
              >
                Show more
              </Link>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
