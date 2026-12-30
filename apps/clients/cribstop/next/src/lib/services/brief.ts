/**
 * Where the home brief of a category starts. The brief and its send ship in #1127. Until then the
 * link opens the Services page. Change this one function when the brief page exists.
 */
export function briefHref(categoryId: string): string {
  return `/services?category=${encodeURIComponent(categoryId)}`;
}
