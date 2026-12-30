import list from './phrases/housing-phrases.json';

/** The ids of the personal details checks. Housing classes take their ids from the list. */
export const PERSONAL_CLASSES = [
  'personal_phone',
  'personal_email',
  'personal_address_and_name',
] as const;

export const HOUSING_NOTICE =
  'Staff check this text before others see it. Some words may read as a preference or a limit on who can live somewhere. Fair housing law limits that kind of statement. Your text is unchanged. Staff decide.';
export const PERSONAL_NOTICE =
  'Staff check this text before others see it. It may hold a phone number, an email address, or a street address with a name. This protects the privacy of people. Your text is unchanged. Staff decide.';

export interface HoldResult {
  held: boolean;
  /** Ids of the matched classes. A class id that starts with `personal_` is a personal details check. */
  classes: string[];
  /** Plain words for the author. Null when nothing matched. */
  notice: string | null;
}

export const isPersonalClass = (id: string): boolean => id.startsWith('personal_');

interface Rule {
  classId: string;
  regex: RegExp;
}

const GAP = '(?:[a-z0-9]+ ){0,2}';

/** Splits on `|` outside parentheses. */
function splitAlternatives(token: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of token) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === '|' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

const alternativeToRegex = (alternative: string): string =>
  alternative.replace(/\(s\)/g, 's?').replace(/\(([a-z|]+)\)/g, '(?:$1)');

/** Expands `{name}` macros. A macro with `;` makes one phrase for each part. */
function expand(phrase: string, macros: Record<string, string>): string[] {
  const match = /\{([A-Za-z]+)\}/.exec(phrase);
  if (match === null) return [phrase];
  const body = macros[match[1] as string];
  if (body === undefined) throw new Error(`Unknown macro ${match[0]}`);
  return body.split(';').flatMap((part) => expand(phrase.replace(match[0], part), macros));
}

function compile(phrase: string): RegExp {
  let out = ' ';
  for (const token of phrase.split(' ')) {
    out +=
      token === '~' ? GAP : `(?:${splitAlternatives(token).map(alternativeToRegex).join('|')}) `;
  }
  return new RegExp(`${out.slice(0, -1)}(?= )`);
}

const RULES: Rule[] = list.classes.flatMap((housingClass) =>
  housingClass.phrases
    .flatMap((phrase) => expand(phrase, list.macros))
    .map((phrase) => ({ classId: housingClass.id, regex: compile(phrase) })),
);

/** Letters that a writer spaced out ("n o  k i d s", "k.i.d.s") join into one word. */
const SPACED_LETTERS = /(?<![a-z0-9])[a-z](?:[ .\-_*][a-z])+(?![a-z0-9])/g;

/** Lower case words, one space apart, with a space at each end. Punctuation and marks go. */
export function normalizeWords(text: string): string {
  const words = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(SPACED_LETTERS, (run) => run.replace(/[ .\-_*]/g, ''))
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return ` ${words} `;
}

const EMAIL =
  /[a-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[a-z0-9-]+(?:\s*(?:\.|\(dot\)|\[dot\])\s*[a-z0-9-]+)+/i;
const PHONE = /(?<!\d)(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)/;

const personal = list.personalDetails;
const SUFFIX = personal.streetSuffixes.join('|');
const ADDRESS = new RegExp(
  `\\b\\d{1,6}\\s+((?:[A-Za-z0-9.'’-]+\\s+){1,3}?)(?:${SUFFIX})\\b\\.?`,
  'gi',
);
/** Words that show a distance or a size, not a street, between the number and the suffix. */
const NOT_STREET_WORDS = new Set([
  'min',
  'mins',
  'minute',
  'minutes',
  'mile',
  'miles',
  'block',
  'blocks',
  'from',
  'near',
  'off',
  'to',
  'bed',
  'beds',
  'bedroom',
  'bedrooms',
  'bath',
  'baths',
  'hour',
  'hours',
  'away',
  'of',
  'the',
  'and',
  'sq',
  'ft',
  'feet',
  'foot',
  'car',
  'cars',
]);
const NOT_NAMES = new Set(personal.notNames);
const TITLE_NAME = new RegExp(`\\b(?:${personal.titles.join('|')})\\.?\\s+[A-Z][a-z]+`);
const CAPITAL_PAIR = /\b([A-Z][a-z]+)\s+([A-Z][a-z]+)\b/g;

function streetAddress(text: string): { found: boolean; rest: string } {
  let rest = text;
  let found = false;
  for (const match of text.matchAll(ADDRESS)) {
    const between = (match[1] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (between.some((word) => NOT_STREET_WORDS.has(word.replace(/[^a-z]/g, '')))) continue;
    found = true;
    rest = rest.replace(match[0], ' ');
  }
  return { found, rest };
}

function hasName(text: string): boolean {
  if (TITLE_NAME.test(text)) return true;
  for (const match of text.matchAll(CAPITAL_PAIR)) {
    const [first, second] = [match[1] as string, match[2] as string];
    if (!NOT_NAMES.has(first.toLowerCase()) && !NOT_NAMES.has(second.toLowerCase())) return true;
  }
  return false;
}

/**
 * Checks text for the housing phrase list and for personal details. It never changes the text.
 * A match is a hold for staff, not a verdict. The check does not catch every violation.
 */
export function checkText(text: string): HoldResult {
  const classes = new Set<string>();
  const words = normalizeWords(text);
  for (const rule of RULES) {
    if (!classes.has(rule.classId) && rule.regex.test(words)) classes.add(rule.classId);
  }
  if (EMAIL.test(text)) classes.add('personal_email');
  if (PHONE.test(text)) classes.add('personal_phone');
  const address = streetAddress(text);
  if (address.found && hasName(address.rest)) classes.add('personal_address_and_name');

  const found = [...classes];
  const housing = found.some((id) => !isPersonalClass(id));
  const personalFound = found.some(isPersonalClass);
  const notice =
    found.length === 0
      ? null
      : [housing ? HOUSING_NOTICE : null, personalFound ? PERSONAL_NOTICE : null]
          .filter(Boolean)
          .join(' ');
  return { held: found.length > 0, classes: found, notice };
}
