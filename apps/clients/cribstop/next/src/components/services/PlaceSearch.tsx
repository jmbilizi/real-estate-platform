'use client';

import { useRouter } from 'next/navigation';
import PlacePicker from './PlacePicker';

/** Picks one place and opens the list for it. It shares the picker of the profile form. */
export default function PlaceSearch({ category }: { category: string }) {
  const router = useRouter();
  return (
    <PlacePicker
      label="Place"
      hint="Type a city or neighborhood and pick one."
      value={[]}
      labels={{}}
      onAdd={(place) => router.push(`/services/${category}?place=${encodeURIComponent(place.key)}`)}
      onRemove={() => undefined}
    />
  );
}
