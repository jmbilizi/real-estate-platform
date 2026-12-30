import { isStreetDirection, streetSuffixForms } from '@cribstop/property-contracts';

/** What can follow a suffix: a direction, a unit, or nothing. In "Old St Michaels", "St" is a name. */
const UNIT = /^(?:unit|apt|apartment|suite|ste|[a-z]|.*[\d#].*)$/i;

const escapeRegex = (text: string): string => text.replace(/[^\p{L}\p{N}\s]/gu, '\\$&');

/**
 * #1070. A Postgres regular expression that matches `text` with each street suffix in any of its
 * forms, as a whole word: "Main St" and "Main Street" give the same pattern, and neither matches
 * "Main Station". `null` when the text holds no suffix. The caller then matches the text as is.
 */
export function streetPattern(text: string): string | null {
  const words = text.trim().split(/\s+/);
  let found = false;
  const parts = words.map((word, index) => {
    const bare = word.replace(/,$/, '');
    const forms = index > 0 ? streetSuffixForms(bare) : undefined;
    const next = words[index + 1];
    const endsName =
      next === undefined || bare !== word || isStreetDirection(next) || UNIT.test(next);
    if (forms === undefined || !endsName) {
      return escapeRegex(word);
    }
    found = true;
    return `(?:${forms.join('|')})\\M\\.?${bare === word ? '' : ','}`;
  });
  return found ? parts.join(' ') : null;
}
