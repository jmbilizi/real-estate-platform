import { placeMetadata, PlaceRoute } from '@/lib/connect/route';

type Props = { params: Promise<{ city: string; neighborhood: string }> };

export async function generateMetadata({ params }: Props) {
  const { city, neighborhood } = await params;
  return placeMetadata(city, neighborhood);
}

export default async function ConnectNeighborhoodPage({ params }: Props) {
  const { city, neighborhood } = await params;
  return <PlaceRoute city={city} neighborhood={neighborhood} />;
}
