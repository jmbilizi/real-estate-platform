import { PUBLIC_NAME_PATTERN } from '@social/contracts';

/**
 * The first name and the last initial of an account name: "Jane Marie Doe" gives "Jane D.".
 * Returns null for an empty name, an email address or a name that does not fit the rule.
 */
export function suggestPublicName(displayName: string | null | undefined): string | null {
  const words = (displayName ?? '').trim().split(/\s+/).filter(Boolean);
  const first = words[0];
  if (first === undefined || displayName?.includes('@')) return null;
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  const initial = last === undefined ? undefined : [...last][0];
  const candidate = initial === undefined ? first : `${first} ${initial.toUpperCase()}.`;
  return PUBLIC_NAME_PATTERN.test(candidate) ? candidate : null;
}
