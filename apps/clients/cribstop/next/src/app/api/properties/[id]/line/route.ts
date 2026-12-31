import { NextRequest, NextResponse } from 'next/server';
import { idSchema, propertyPageSchema } from '@cribstop/property-contracts';
import { fetchGateway } from '@/app/api/_lib/gateway';
import { formatCardAddress } from '@/lib/listing-format';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

/**
 * The line a plan card needs about its home (#1167): the address as the property page masks it,
 * and whether the home still displays. A failed read is a 503, never "gone".
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!idSchema.safeParse(id).success) {
    return NextResponse.json({ state: 'gone' }, { headers: NO_STORE });
  }
  const upstream = await fetchGateway(`/property/properties/${id}/page`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  }).catch(() => null);
  if (upstream?.status === 404) return NextResponse.json({ state: 'gone' }, { headers: NO_STORE });
  const page = upstream?.ok
    ? propertyPageSchema.safeParse(await upstream.json().catch(() => null))
    : null;
  if (!page?.success) {
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE });
  }
  const record = page.data.propertyRecord;
  return NextResponse.json(
    {
      state: page.data.listingDataDisplayable ? 'shown' : 'gone',
      title: formatCardAddress(record),
    },
    { headers: NO_STORE },
  );
}
