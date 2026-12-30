import { parsePlaceKey } from '../places/place-key';

/** A professional or topic key: lower case words joined by single hyphens. It never holds `|`. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A city or neighborhood key is a place key of the listing data. It always holds `|`. */
export const isLocalKey = (key: string): boolean => key.includes('|');

/** True when the key can name a group. It does not say that the group exists. */
export function isValidGroupKey(key: string): boolean {
  if (key.length > 200) return false;
  return isLocalKey(key) ? parsePlaceKey(key) !== null : SLUG.test(key);
}
