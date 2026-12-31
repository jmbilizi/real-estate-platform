import sharp from 'sharp';
import { processImage, VARIANTS } from './process-image';

const LIMIT = 24_000_000;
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
    expect(await processImage(input, 'image/png', 5000)).toEqual({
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
});
