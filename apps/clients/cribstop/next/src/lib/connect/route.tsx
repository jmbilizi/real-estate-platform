import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BRAND } from '@/lib/brand';
import { publishableOrigin } from '@/lib/publishable-origin';
import PlaceView, { PlaceError } from '@/components/connect/PlaceView';
import { CityNeighborhoodsSlot } from '@/components/connect/StreamedLists';
import { placeDescription, placeTitle } from './copy';
import { loadPlaceRows } from './load';
import { freshness, resolveRoute } from './page-data';

export async function placeMetadata(city: string, neighborhood?: string): Promise<Metadata> {
  const resolved = await resolveRoute(city, neighborhood);
  if (resolved.status !== 'found') {
    return { title: `${BRAND.brokerage} — ${BRAND.titleSuffix}`, robots: { index: false } };
  }
  const { place, activeCount } = resolved;
  const fresh = await freshness();
  const origin = publishableOrigin();
  const title = placeTitle(place);
  const description = placeDescription(place, fresh);
  return {
    title,
    description,
    // A place with no active listing, or an unknown count, stays out of the index.
    robots: { index: activeCount !== null && activeCount > 0, follow: true },
    ...(origin ? { alternates: { canonical: `${origin}${place.path}` } } : {}),
    openGraph: { type: 'website', siteName: BRAND.brokerage, title, description },
    twitter: { card: 'summary', title, description },
  };
}

export async function PlaceRoute({ city, neighborhood }: { city: string; neighborhood?: string }) {
  const resolved = await resolveRoute(city, neighborhood);
  if (resolved.status === 'not-found') notFound();
  if (resolved.status === 'error') return <PlaceError />;
  const { place, activeCount } = resolved;
  const [rows, fresh] = await Promise.all([loadPlaceRows(place), freshness()]);
  return (
    <PlaceView
      place={place}
      activeCount={activeCount}
      freshness={fresh}
      rows={rows}
      neighborhoodsSlot={place.kind === 'city' ? <CityNeighborhoodsSlot place={place} /> : null}
    />
  );
}
