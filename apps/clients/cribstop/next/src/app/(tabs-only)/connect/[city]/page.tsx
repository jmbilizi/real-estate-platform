import { PlaceRoute, placeMetadata } from '@/lib/connect/route';

type Props = { params: Promise<{ city: string }> };

export async function generateMetadata({ params }: Props) {
  return placeMetadata((await params).city);
}

export default async function ConnectCityPage({ params }: Props) {
  return <PlaceRoute city={(await params).city} />;
}
