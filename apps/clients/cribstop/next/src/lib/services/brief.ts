import type { ListingDetailView } from '@/lib/api/listings';
import { BRAND } from '@/lib/brand';
import { formatNumber } from '@/lib/format';
import { formatLotSize, formatStreetAddress } from '@/lib/listing-format';
import { NOTES_MAX, type ServiceCategory } from './categories';

/**
 * The home brief (#1075). The mapper reads a fixed list of listing fields. It never reads price,
 * the listing agent, the description, photos, seller data or an MLS number, so a brief cannot hold
 * them.
 */

export type FactKey =
  | 'homeType'
  | 'yearBuilt'
  | 'floorArea'
  | 'beds'
  | 'baths'
  | 'lotSize'
  | 'heating'
  | 'cooling'
  | 'basement'
  | 'flooring';

export interface BriefFact {
  key: FactKey;
  label: string;
  value: string;
  /** False once the visitor changes the value. Then the brief no longer credits the listing. */
  fromListing: boolean;
}

/** The only listing fields the mapper reads. */
export type BriefListing = Pick<
  ListingDetailView,
  | 'address'
  | 'city'
  | 'state'
  | 'zip'
  | 'propertyType'
  | 'isParcel'
  | 'yearBuilt'
  | 'sqft'
  | 'beds'
  | 'baths'
  | 'lotSqft'
  | 'source'
  | 'isSample'
  | 'facts'
>;

export interface BriefHome {
  /** Empty when the seller withheld the address. The visitor types one. */
  address: string;
  addressWithheld: boolean;
  facts: BriefFact[];
  source: BriefListing['source'];
  isSample: boolean;
}

function listValue(values: string[] | null): string | null {
  const kept = (values ?? []).map((v) => v.trim()).filter(Boolean);
  return kept.length > 0 ? kept.join(', ') : null;
}

export function mapListingToHome(listing: BriefListing): BriefHome {
  const address = formatStreetAddress(listing.address, listing.city, listing.state, listing.zip);
  const rows: Array<[FactKey, string, string | null]> = [
    ['homeType', 'Home type', listing.propertyType],
    ['yearBuilt', 'Year built', listing.yearBuilt !== null ? String(listing.yearBuilt) : null],
    [
      'floorArea',
      'Floor area',
      !listing.isParcel && listing.sqft !== null ? `${formatNumber(listing.sqft)} sqft` : null,
    ],
    ['beds', 'Bedrooms', !listing.isParcel && listing.beds !== null ? String(listing.beds) : null],
    [
      'baths',
      'Bathrooms',
      !listing.isParcel && listing.baths !== null ? String(listing.baths) : null,
    ],
    ['lotSize', 'Lot size', formatLotSize(listing.lotSqft)?.replace(/ lot$/, '') ?? null],
    ['heating', 'Heating', listValue(listing.facts.heating)],
    ['cooling', 'Cooling', listValue(listing.facts.cooling)],
    ['basement', 'Basement', listValue(listing.facts.basement)],
    ['flooring', 'Flooring', listValue(listing.facts.flooring)],
  ];
  return {
    address: address ?? '',
    addressWithheld: address === null,
    facts: rows.flatMap(([key, label, value]) =>
      value ? [{ key, label, value, fromListing: true }] : [],
    ),
    source: listing.source,
    isSample: listing.isSample,
  };
}

export interface BriefDraft {
  /** Listing id of the chosen home, `NO_HOME`, or null while the visitor has not chosen. */
  homeId: string | null;
  address: string;
  /** Null until a home loads. Then the visitor's edited copy of the mapped facts. */
  facts: BriefFact[] | null;
  answers: Record<string, string>;
  notes: string;
}

/** The visitor chose to continue with no home. It is never a valid listing id. */
export const NO_HOME = 'none';

export const EMPTY_DRAFT: BriefDraft = {
  homeId: null,
  address: '',
  facts: null,
  answers: {},
  notes: '',
};

function isFact(f: unknown): f is BriefFact {
  const v = f as Partial<BriefFact> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.key === 'string' &&
    typeof v.label === 'string' &&
    typeof v.value === 'string' &&
    typeof v.fromListing === 'boolean'
  );
}

const storageKey = (categoryId: string) => `cribstop.services-brief.${categoryId}`;

/** Session storage only. Nothing goes to a server. */
export function loadDraft(categoryId: string): BriefDraft {
  try {
    const raw = window.sessionStorage.getItem(storageKey(categoryId));
    if (!raw) return EMPTY_DRAFT;
    const parsed = JSON.parse(raw) as Partial<BriefDraft>;
    return {
      homeId: typeof parsed.homeId === 'string' ? parsed.homeId : null,
      address: typeof parsed.address === 'string' ? parsed.address : '',
      facts: Array.isArray(parsed.facts) ? parsed.facts.filter(isFact) : null,
      answers:
        parsed.answers && typeof parsed.answers === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.answers).filter(([, v]) => typeof v === 'string'),
            )
          : {},
      notes: typeof parsed.notes === 'string' ? parsed.notes.slice(0, NOTES_MAX) : '',
    };
  } catch {
    return EMPTY_DRAFT;
  }
}

export function saveDraft(categoryId: string, draft: BriefDraft): void {
  try {
    window.sessionStorage.setItem(storageKey(categoryId), JSON.stringify(draft));
  } catch {
    // Storage is full or blocked. The brief still works for this page view.
  }
}

export function clearDraft(categoryId: string): void {
  try {
    window.sessionStorage.removeItem(storageKey(categoryId));
  } catch {
    // Nothing to clear.
  }
}

export const FACTS_DISCLAIMER =
  'Home facts come from listing records and can be wrong or out of date. Check each one.';

/** Names the data source when at least one fact still comes from a listing. */
export function sourceLine(home: Pick<BriefHome, 'source' | 'isSample'>): string {
  const origin =
    home.source === 'brightMLS'
      ? 'Bright MLS listing data'
      : home.source === 'internal'
        ? `${BRAND.siteDomain} listing data`
        : 'listing records';
  const sample = home.isSample ? ' This home is sample data, an illustration only.' : '';
  return `Home facts from ${origin}. They can be wrong or out of date.${sample}`;
}

export interface BriefView {
  category: ServiceCategory;
  draft: BriefDraft;
  source: Pick<BriefHome, 'source' | 'isSample'> | null;
}

export const BRIEF_FOOTER = `Made at ${BRAND.siteDomain}, brokered by ${BRAND.brokerage}.`;

/** The text for Copy and Print. Blank fields give no line. */
export function buildBriefText({ category, draft, source }: BriefView): string {
  const lines: string[] = [`Home brief: ${category.label}`, ''];
  const address = draft.address.trim();
  if (address) lines.push(`Address: ${address}`);

  const facts = (draft.facts ?? []).filter((f) => f.value.trim());
  if (facts.length > 0) {
    lines.push('', 'Home facts');
    for (const f of facts) lines.push(`- ${f.label}: ${f.value.trim()}`);
  }

  const answered = category.questions.filter((q) => draft.answers[q.id]?.trim());
  if (answered.length > 0) {
    lines.push('', 'Job details');
    for (const q of answered) lines.push(`- ${q.label}: ${draft.answers[q.id].trim()}`);
  }

  const notes = draft.notes.trim();
  if (notes) lines.push('', 'Notes', notes);

  if (source && facts.some((f) => f.fromListing)) lines.push('', sourceLine(source));
  lines.push('', BRIEF_FOOTER);
  return lines.join('\n');
}

/** The brief page of a category. `proId` names the professional who gets the send (#1127). */
export function briefHref(categoryId: string, proId?: string, homeId?: string): string {
  const query = new URLSearchParams({ category: categoryId });
  if (proId) query.set('pro', proId);
  if (homeId) query.set('home', homeId);
  return `/services/brief?${query.toString()}`;
}
