import { BRAND } from '@/lib/brand';
import { NOTES_MAX, type ServiceCategory } from './categories';

/** The home brief (#1116). The visitor types every field. Nothing goes to a server. */

export interface BriefDraft {
  address: string;
  answers: Record<string, string>;
  notes: string;
}

export const EMPTY_DRAFT: BriefDraft = {
  address: '',
  answers: {},
  notes: '',
};

const storageKey = (categoryId: string) => `cribstop.services-brief.${categoryId}`;

/** Session storage only. Nothing goes to a server. */
export function loadDraft(categoryId: string): BriefDraft {
  try {
    const raw = window.sessionStorage.getItem(storageKey(categoryId));
    if (!raw) return EMPTY_DRAFT;
    const parsed = JSON.parse(raw) as Partial<BriefDraft>;
    return {
      address: typeof parsed.address === 'string' ? parsed.address : '',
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

export interface BriefView {
  category: ServiceCategory;
  draft: BriefDraft;
}

export const BRIEF_FOOTER = `Made at ${BRAND.siteDomain}, brokered by ${BRAND.brokerage}.`;

/** The text for Copy and Print. Blank fields give no line. */
export function buildBriefText({ category, draft }: BriefView): string {
  const lines: string[] = [`Home brief: ${category.label}`, ''];
  const address = draft.address.trim();
  if (address) lines.push(`Address: ${address}`);

  const answered = category.questions.filter((q) => draft.answers[q.id]?.trim());
  if (answered.length > 0) {
    lines.push('', 'Job details');
    for (const q of answered) lines.push(`- ${q.label}: ${draft.answers[q.id].trim()}`);
  }

  const notes = draft.notes.trim();
  if (notes) lines.push('', 'Notes', notes);

  lines.push('', BRIEF_FOOTER);
  return lines.join('\n');
}
