import Link from 'next/link';
import RetryButton from './RetryButton';
import { formatCount } from '@/lib/connect/copy';
import type { PlaceLinks } from '@/lib/connect/load';

/** The rest waits behind "Show all", so a long list does not push the page below it away. */
const FIRST_LINKS = 12;

type Links = Extract<PlaceLinks, { status: 'ok' }>['links'];

function LinkGrid({ links, showCounts }: { links: Links; showCounts: boolean }) {
  return (
    <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {links.map((link) => (
        <li key={link.key}>
          <Link
            href={link.path}
            className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-surface-border px-4 py-2.5 text-sm hover:bg-surface-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
          >
            <span className="min-w-0">
              <span className="block truncate font-semibold text-ink">{link.name}</span>
              {link.detail && (
                <span className="block truncate text-xs text-ink-muted">{link.detail}</span>
              )}
            </span>
            {showCounts && link.count !== null && (
              <span className="shrink-0 text-xs text-ink-muted">{formatCount(link.count)}</span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * Links to places, in the order the loader gives (active listing count, then name). A failed read
 * shows a retry, never an empty list.
 */
export default function PlaceLinkList({
  heading,
  note,
  links,
  navLabel,
  showCounts = true,
}: {
  heading: string;
  note: string;
  links: PlaceLinks;
  navLabel: string;
  /** False when no feed date is known. A count with no date is not shown. */
  showCounts?: boolean;
}) {
  if (links.status === 'ok' && links.links.length === 0) return null;
  return (
    <section className="page-gutter pt-8" aria-labelledby={`${navLabel}-h`}>
      <h2 id={`${navLabel}-h`} className="font-display text-xl font-semibold tracking-tight">
        {heading}
      </h2>
      {links.status === 'failed' ? (
        <div className="mt-3 flex flex-col items-start gap-3" role="alert">
          <p className="text-sm text-ink-muted">We could not load this list.</p>
          <RetryButton />
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm text-ink-muted">{note}</p>
          <nav aria-label={navLabel}>
            <LinkGrid links={links.links.slice(0, FIRST_LINKS)} showCounts={showCounts} />
            {links.links.length > FIRST_LINKS && (
              <details className="group mt-2">
                <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink underline">
                  <span className="group-open:hidden">{`Show all ${links.links.length}`}</span>
                  <span className="hidden group-open:inline">Show fewer</span>
                </summary>
                <LinkGrid links={links.links.slice(FIRST_LINKS)} showCounts={showCounts} />
              </details>
            )}
          </nav>
        </>
      )}
    </section>
  );
}
