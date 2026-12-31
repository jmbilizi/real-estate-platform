import { type VariantName, VARIANTS } from './process-image';

/** The key of one served copy. The check writes it and the media address reads it. */
export const variantKey = (accountId: string, id: string, name: VariantName): string =>
  `ready/${accountId}/${id}/${name}.webp`;

/** Every key that can hold bytes of a file. A clean-up deletes all of them. */
export const allKeys = (accountId: string, id: string, uploadKey: string): string[] => [
  uploadKey,
  ...(Object.keys(VARIANTS) as VariantName[]).map((name) => variantKey(accountId, id, name)),
];
