import sharp from 'sharp';

/** The copies that the service serves. Widths are the longest side, never enlarged. */
export const VARIANTS = { small: 320, medium: 800, large: 1600 } as const;
export type VariantName = keyof typeof VARIANTS;

const FORMAT_TO_TYPE: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export type ProcessResult =
  | {
      ok: true;
      width: number;
      height: number;
      copies: Record<VariantName, Buffer>;
    }
  | { ok: false; reason: string };

// One decode at a time with no cache keeps memory low in a 256 Mi pod.
sharp.cache(false);
sharp.concurrency(1);

/**
 * Reads the real type, decodes the image and makes new copies. A copy holds no metadata, GPS
 * included: sharp drops EXIF, XMP and ICC unless asked to keep them. `limitInputPixels` makes sharp
 * refuse a huge image before it decodes it.
 */
export async function processImage(
  input: Buffer,
  declaredType: string,
  maxPixels: number,
): Promise<ProcessResult> {
  try {
    const source = sharp(input, { limitInputPixels: maxPixels, failOn: 'error' });
    const meta = await source.metadata();
    const realType = FORMAT_TO_TYPE[meta.format ?? ''];
    if (realType === undefined) return { ok: false, reason: 'unsupported_type' };
    if (realType !== declaredType) return { ok: false, reason: 'type_mismatch' };
    if (!meta.width || !meta.height) return { ok: false, reason: 'not_an_image' };

    const copies = {} as Record<VariantName, Buffer>;
    for (const [name, side] of Object.entries(VARIANTS) as [VariantName, number][]) {
      copies[name] = await sharp(input, { limitInputPixels: maxPixels, failOn: 'error' })
        .rotate() // Applies the EXIF orientation, so the copy needs no tag.
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
    }
    return { ok: true, width: meta.width, height: meta.height, copies };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return { ok: false, reason: /pixel limit/i.test(message) ? 'too_many_pixels' : 'not_an_image' };
  }
}
