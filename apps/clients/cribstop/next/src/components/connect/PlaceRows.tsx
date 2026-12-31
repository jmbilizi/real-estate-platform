'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import ListingRow from '@/components/ListingRow';
import { ROW_PAGE_SIZE } from '@/lib/connect/place';
import type { PlaceRow } from '@/lib/connect/load';

/**
 * The listing rows of a place. A row with no listing does not render. A failed row shows the retry
 * card of the home rows, and the retry reads the page again.
 */
export default function PlaceRows({ rows }: { rows: readonly PlaceRow[] }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const retry = () => startTransition(() => router.refresh());
  return (
    <>
      {rows.map((row) => {
        if (row.status === 'ok' && row.listings.length === 0) return null;
        return (
          <ListingRow
            key={row.id}
            rowId={row.id}
            title={row.title}
            listings={row.status === 'ok' ? row.listings : []}
            failed={row.status === 'failed'}
            onRetry={retry}
            max={ROW_PAGE_SIZE}
            sectionClassName="page-gutter pt-8"
          />
        );
      })}
    </>
  );
}
