import sharp from 'sharp';

/** The copies that the service serves. Widths are the longest side, never enlarged. */
export const VARIANTS = { small: 320, medium: 800, large: 1600 } as const;
export type VariantName = keyof typeof VARIANTS;

const FORMAT_TO_TYPE: Record<string, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/**
 * The most pixels that the check decodes. The numbers come from a measurement of peak memory (see
 * AGENTS.md). A baseline JPEG is shrunk while it is read, so it costs little. A progressive JPEG
 * and an interlaced PNG need the whole image in memory, so they get a lower limit.
 */
export interface PixelLimits {
  jpeg: number;
  jpegProgressive: number;
  png: number;
  pngInterlaced: number;
  webp: number;
}

function limitFor(type: string, progressive: boolean, limits: PixelLimits): number {
  if (type === 'image/jpeg') return progressive ? limits.jpegProgressive : limits.jpeg;
  if (type === 'image/png') return progressive ? limits.pngInterlaced : limits.png;
  return limits.webp;
}

export type ProcessResult =
  | {
      ok: true;
      width: number;
      height: number;
      copies: Record<VariantName, Buffer>;
    }
  | { ok: false; reason: string };

/** The messages of libvips for a file that is damaged or is not an image. */
const DECODE_ERROR =
  /^Input |vips|^\w+load\w*:|2vips|^webp:|premature end|end of stream|corrupt|unable to (parse|read)|unsupported image format/i;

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
  maxPixels: PixelLimits,
): Promise<ProcessResult> {
  try {
    // `metadata` reads the header only, so it needs no pixel limit. The limit comes after it.
    const meta = await sharp(input, { limitInputPixels: false }).metadata();
    const realType = FORMAT_TO_TYPE[meta.format ?? ''];
    if (realType === undefined) return { ok: false, reason: 'unsupported_type' };
    if (realType !== declaredType) return { ok: false, reason: 'type_mismatch' };
    if (!meta.width || !meta.height) return { ok: false, reason: 'not_an_image' };
    const limit = limitFor(realType, meta.isProgressive === true, maxPixels);
    if (meta.width * meta.height > limit) return { ok: false, reason: 'too_many_pixels' };

    const copies = {} as Record<VariantName, Buffer>;
    for (const [name, side] of Object.entries(VARIANTS) as [VariantName, number][]) {
      copies[name] = await sharp(input, { limitInputPixels: limit, failOn: 'error' })
        .rotate() // Applies the EXIF orientation, so the copy needs no tag.
        .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
    }
    // Orientation 5 to 8 turns the image by a quarter, so the stored size swaps too.
    const turned = (meta.orientation ?? 1) >= 5;
    const [width, height] = turned ? [meta.height, meta.width] : [meta.width, meta.height];
    return { ok: true, width, height, copies };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/pixel limit/i.test(message)) return { ok: false, reason: 'too_many_pixels' };
    // Only a decode error rejects the file. Any other error (memory, a bug) is rethrown, so the
    // retry of `checkFile` handles it and a good photo is not rejected for a fault of the service.
    if (DECODE_ERROR.test(message)) return { ok: false, reason: 'not_an_image' };
    throw error;
  }
}
