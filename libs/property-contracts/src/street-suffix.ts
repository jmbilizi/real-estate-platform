/**
 * Street suffixes in search text (#1070). The feed mapper stores "Main St", and people also type
 * "Main Street". A search treats the two as one word.
 *
 * Each row holds the full word, the USPS abbreviation (Publication 28, C1), then other forms in
 * common use. Suffixes that are also city words (Hill, Grove, Heights, Park) stay out, so that a
 * search for "Cherry Hill" does not change. "Wy" stays out: USPS does not list it, and it is Wyoming.
 *
 * This is not the table in `address-slug.ts`. That table sets property identity and must not change.
 */
const SUFFIX_FORMS: readonly (readonly string[])[] = [
  ['alley', 'aly'],
  ['avenue', 'ave', 'av'],
  ['boulevard', 'blvd'],
  ['circle', 'cir'],
  ['court', 'ct'],
  ['drive', 'dr'],
  ['expressway', 'expy'],
  ['highway', 'hwy'],
  ['lane', 'ln'],
  ['parkway', 'pkwy'],
  ['place', 'pl'],
  ['road', 'rd'],
  ['square', 'sq'],
  ['street', 'st'],
  ['terrace', 'ter', 'terr'],
  ['trail', 'trl'],
  ['turnpike', 'tpke'],
  ['way'],
];

const FORMS_BY_WORD = new Map(SUFFIX_FORMS.flatMap((forms) => forms.map((word) => [word, forms])));

const DIRECTION = /^(?:[nsew]|[ns][ew]|north|south|east|west|(?:north|south)(?:east|west))$/i;

/** Every form of a suffix word, or `undefined` when the word is not a suffix. */
export function streetSuffixForms(word: string): readonly string[] | undefined {
  return FORMS_BY_WORD.get(word.toLowerCase().replace(/\.$/, ''));
}

export function isStreetDirection(word: string): boolean {
  return DIRECTION.test(word);
}

/** True for "Main St". False for "St" and "St Michaels": a suffix follows a name. */
export function endsWithStreetSuffix(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return words.length > 1 && streetSuffixForms(words[words.length - 1] as string) !== undefined;
}

/**
 * True when the text is a street name and nothing else: "Main St", "14th Street NW". False for a
 * house address ("123 Main St") and for text that also names a place ("Main St, Frederick, MD").
 */
export function isStreetName(text: string): boolean {
  const words = text.trim().split(/\s+/);
  if (words.length > 2 && isStreetDirection(words[words.length - 1] as string)) words.pop();
  if (words.length > 2 && /^\d+[a-z]?$/i.test(words[0] as string)) return false;
  return !text.includes(',') && endsWithStreetSuffix(words.join(' '));
}
