import Link from 'next/link';
import { Home, Mail } from 'lucide-react';
import {
  BUYER_REQUEST_STATUS_LABEL,
  type BuyerRequest,
  type BuyerRequestAgent,
  type BuyerRequestStatus,
  type InquiryKind,
} from '@cribstop/property-contracts';
import ListingImage from '@/components/listing/ListingImage';
import { SampleBadge } from '@/components/listing/ListingBadges';
import {
  formatCardAddress,
  formatClosePrice,
  formatDwellingStats,
  formatListingPrice,
  formatLotSize,
  listingPhotoAlt,
} from '@/lib/listing-format';
import type { ListingCardRow } from '@/lib/types';

/** Statuses with an agent on the request. A closed request has no open assignment, so no link. */
const TALK_STATUSES: readonly BuyerRequestStatus[] = ['agent_accepted', 'under_contract'];

const KIND_LABEL: Record<InquiryKind, string> = {
  tour_request: 'Tour request',
  message: 'Message',
};

/** What each status means. Each sentence states only what the stored status proves. */
const STATUS_TEXT: Record<Exclude<BuyerRequestStatus, 'agent_accepted'>, string> = {
  received: 'We have your request.',
  finding_agent: 'We are looking for an agent for your request.',
  under_contract: 'This request is marked under contract.',
  closed: 'This request is closed.',
};

function statusText({ status, agent }: BuyerRequest): string {
  if (status !== 'agent_accepted') return STATUS_TEXT[status];
  return agent
    ? 'This agent accepted your request.'
    : 'An agent accepted your request. We cannot show the contact details.';
}

/** The home as the search card shows it: same masking, same withheld price, same attribution. */
function HomeSummary({ listing }: { listing: ListingCardRow }) {
  const isSold = listing.listingType === 'sold' || listing.status === 'Sold';
  const price =
    (isSold && formatClosePrice(listing.closePrice, listing.closeDate)) ||
    formatListingPrice(listing.price, listing.listingType).text;
  const stats =
    listing.propertyType === 'Land'
      ? formatLotSize(listing.lotSqft)
      : formatDwellingStats(listing.beds, listing.baths, listing.sqft);
  return (
    <Link
      href={listing.propertyPath}
      className="flex min-w-0 gap-3 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      <span className="block h-[72px] w-24 shrink-0 overflow-hidden rounded-md bg-surface-soft">
        <ListingImage
          media={listing.primaryMedia}
          fallbackAlt={listingPhotoAlt(listing)}
          className="h-full w-full object-contain"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block break-words text-[15px] font-semibold text-ink">
          {formatCardAddress(listing)}
        </span>
        <span className="block text-sm text-ink-body">{price}</span>
        {stats && <span className="block text-[13px] text-ink-muted">{stats}</span>}
        <span className="block break-words text-[13px] text-ink-muted">
          Listing courtesy of {listing.officeName}
        </span>
        {listing.isSample && <SampleBadge className="mt-1" />}
      </span>
    </Link>
  );
}

function AgentBlock({ agent }: { agent: BuyerRequestAgent }) {
  return (
    <div className="mt-3 rounded-md bg-surface-alt px-4 py-3">
      <p className="break-words text-[15px] font-semibold text-ink">{agent.name}</p>
      <p className="text-sm font-semibold text-ink-body">{agent.brokerage}</p>
      <p className="break-words text-[13px] text-ink-muted">
        License {agent.licenceNumber} · Licensed in {agent.licenceStates.join(', ')}
      </p>
      <a
        href={`mailto:${agent.email}`}
        className="mt-1 inline-flex min-h-11 max-w-full items-center gap-2 text-sm font-medium text-brand underline"
      >
        <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-all">{agent.email}</span>
      </a>
    </div>
  );
}

/** One request of the signed-in buyer (#1077). */
export default function RequestCard({ request }: { request: BuyerRequest }) {
  const sent = new Date(request.sentAt).toLocaleDateString('en-US', { dateStyle: 'medium' });
  return (
    <li className="rounded-lg border border-surface-border bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="text-[13px] text-ink-muted">
          {KIND_LABEL[request.kind]} · Sent <time dateTime={request.sentAt}>{sent}</time>
        </p>
        <span className="badge bg-surface-alt text-ink">
          {BUYER_REQUEST_STATUS_LABEL[request.status]}
        </span>
      </div>

      <div className="mt-3">
        {request.listing ? (
          <HomeSummary listing={request.listing} />
        ) : (
          <p className="flex items-center gap-3 text-sm text-ink-muted">
            <span className="flex h-[72px] w-24 shrink-0 items-center justify-center rounded-md bg-surface-alt">
              <Home className="h-6 w-6" aria-hidden="true" />
            </span>
            This listing is no longer shown
          </p>
        )}
      </div>

      {request.message && (
        <div className="mt-3">
          <p className="text-[13px] font-medium text-ink-muted">Your message</p>
          <p className="whitespace-pre-wrap break-words text-sm text-ink-body">{request.message}</p>
        </div>
      )}

      <p className="mt-3 text-sm text-ink">{statusText(request)}</p>
      {request.agent && <AgentBlock agent={request.agent} />}
      {TALK_STATUSES.includes(request.status) && (
        <Link
          href={`/account/requests/${request.id}`}
          className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-ink underline underline-offset-2"
        >
          Messages
          {request.unreadMessages > 0 && (
            <span className="badge bg-brand text-white">{request.unreadMessages} new</span>
          )}
        </Link>
      )}
    </li>
  );
}
