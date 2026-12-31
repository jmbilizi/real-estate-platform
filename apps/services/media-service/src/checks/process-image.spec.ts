import sharp from 'sharp';
import { limitsFromEnv } from '../shared/config';
import { processImage, VARIANTS } from './process-image';

const LIMIT = {
  jpeg: 50_000_000,
  jpegProgressive: 36_000_000,
  png: 24_000_000,
  pngInterlaced: 10_000_000,
  webp: 24_000_000,
};
const photo = (width = 2000, height = 1000): sharp.Sharp =>
  sharp({ create: { width, height, channels: 3, background: '#c33' } });

/** A JPEG that holds the GPS position of a home. */
const jpegWithGps = (): Promise<Buffer> =>
  photo()
    .jpeg()
    .withExif({
      IFD0: { Make: 'TestCam' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '38/1 53/1 23/1',
        GPSLongitudeRef: 'W',
        GPSLongitude: '77/1 2/1 11/1',
      },
    })
    .toBuffer();

describe('processImage', () => {
  it('makes three sizes and removes all metadata, GPS included', async () => {
    const input = await jpegWithGps();
    expect((await sharp(input).metadata()).exif).toBeDefined();

    const result = await processImage(input, 'image/jpeg', LIMIT);
    if (!result.ok) throw new Error(result.reason);
    expect([result.width, result.height]).toEqual([2000, 1000]);
    for (const [name, side] of Object.entries(VARIANTS)) {
      const copy = result.copies[name as keyof typeof VARIANTS];
      const meta = await sharp(copy).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.width).toBe(Math.min(side, 2000));
      expect(meta.exif).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(copy.includes('GPS')).toBe(false);
      expect(copy.includes('TestCam')).toBe(false);
    }
  });

  it('does not enlarge a small image', async () => {
    const result = await processImage(await photo(100, 50).png().toBuffer(), 'image/png', LIMIT);
    if (!result.ok) throw new Error(result.reason);
    expect((await sharp(result.copies.large).metadata()).width).toBe(100);
  });

  it('rejects a real type that differs from the declared type', async () => {
    const png = await photo(10, 10).png().toBuffer();
    expect(await processImage(png, 'image/jpeg', LIMIT)).toEqual({
      ok: false,
      reason: 'type_mismatch',
    });
  });

  it('rejects a file that is not an image, whatever its name says', async () => {
    const result = await processImage(Buffer.from('<?php echo 1; ?>'), 'image/jpeg', LIMIT);
    expect(result).toEqual({ ok: false, reason: 'not_an_image' });
  });

  it('rejects a type that is not on the list', async () => {
    const gif = await photo(10, 10).gif().toBuffer();
    expect(await processImage(gif, 'image/jpeg', LIMIT)).toEqual({
      ok: false,
      reason: 'unsupported_type',
    });
  });

  it('rejects a truncated image', async () => {
    const jpeg = await photo(500, 500).jpeg().toBuffer();
    const result = await processImage(jpeg.subarray(0, jpeg.length / 2), 'image/jpeg', LIMIT);
    expect(result.ok).toBe(false);
  });

  it('refuses an image over the pixel limit before it decodes it', async () => {
    const input = await photo(100, 100).png().toBuffer();
    expect(await processImage(input, 'image/png', { ...LIMIT, png: 5000 })).toEqual({
      ok: false,
      reason: 'too_many_pixels',
    });
  });

  it('refuses a 144 million pixel image at the default limit and stays small in memory', async () => {
    // A flat PNG: small in bytes, huge when decoded. This is the shape of a memory attack.
    const huge = await photo(12000, 12000).png({ compressionLevel: 9 }).toBuffer();
    expect(huge.length).toBeLessThan(15 * 1024 * 1024);
    const before = process.memoryUsage().rss;
    expect(await processImage(huge, 'image/png', LIMIT)).toEqual({
      ok: false,
      reason: 'too_many_pixels',
    });
    expect(process.memoryUsage().rss - before).toBeLessThan(100 * 1024 * 1024);
  }, 60_000);

  it('accepts a 24 MP phone photo (5712 x 4284) at the default limits', async () => {
    const phone = await photo(5712, 4284).jpeg({ quality: 50 }).toBuffer();
    const result = await processImage(phone, 'image/jpeg', limitsFromEnv({}).maxPixels);
    expect(result.ok).toBe(true);
  }, 60_000);

  it('stores the size after the EXIF rotation: orientation 6 swaps width and height', async () => {
    const portrait = await photo(300, 200).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const result = await processImage(portrait, 'image/jpeg', LIMIT);
    if (!result.ok) throw new Error(result.reason);
    expect([result.width, result.height]).toEqual([200, 300]);
    const meta = await sharp(result.copies.large).metadata();
    expect([meta.width, meta.height]).toEqual([200, 300]);
  });

  it('keeps the size when the orientation is 1 or 3', async () => {
    for (const orientation of [1, 3]) {
      const input = await photo(300, 200).jpeg().withMetadata({ orientation }).toBuffer();
      const result = await processImage(input, 'image/jpeg', LIMIT);
      if (!result.ok) throw new Error(result.reason);
      expect([result.width, result.height]).toEqual([300, 200]);
    }
  });

  it('gives a progressive JPEG and an interlaced PNG a lower limit than a baseline file', async () => {
    const limits = { ...LIMIT, jpegProgressive: 5000, pngInterlaced: 5000 };
    const base = await photo(100, 100).jpeg().toBuffer();
    const progressive = await photo(100, 100).jpeg({ progressive: true }).toBuffer();
    const interlaced = await photo(100, 100).png({ progressive: true }).toBuffer();
    expect((await processImage(base, 'image/jpeg', limits)).ok).toBe(true);
    expect(await processImage(progressive, 'image/jpeg', limits)).toEqual({
      ok: false,
      reason: 'too_many_pixels',
    });
    expect(await processImage(interlaced, 'image/png', limits)).toEqual({
      ok: false,
      reason: 'too_many_pixels',
    });
  });

  it.each([
    ['a truncated JPEG', async () => (await photo(300, 300).jpeg().toBuffer()).subarray(0, 700)],
    ['a truncated PNG', async () => (await photo(300, 300).png().toBuffer()).subarray(0, 300)],
    ['a damaged WebP', async () => (await photo(300, 300).webp().toBuffer()).subarray(0, 60)],
  ])('rejects %s as not_an_image', async (_name, make) => {
    const type = _name.includes('PNG')
      ? 'image/png'
      : _name.includes('WebP')
        ? 'image/webp'
        : 'image/jpeg';
    expect(await processImage(await make(), type, LIMIT)).toEqual({
      ok: false,
      reason: 'not_an_image',
    });
  });

  it('rethrows an error that is not a decode error, so a retry can handle it', async () => {
    const input = await photo(10, 10).png().toBuffer();
    await expect(processImage(input, 'image/png', { ...LIMIT, png: Number.NaN })).rejects.toThrow();
  });
});
