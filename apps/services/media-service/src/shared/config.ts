import type { PixelLimits } from '../checks/process-image';
import { envInt } from './env';

export interface UploadLimits {
  maxBytes: number;
  linkTtlSeconds: number;
  maxOpenUploads: number;
  maxFiles: number;
  /** The largest image that the check decodes. A 256 Mi pod needs a low number. */
  maxPixels: PixelLimits;
  purposes: readonly string[];
}

const DEFAULT_PURPOSES = [
  'homes_listing_photo',
  'services_profile_photo',
  'services_offering_photo',
  'connect_post_image',
];

/** Every number is configuration (#1221). Limits apply per account. */
export function limitsFromEnv(env: NodeJS.ProcessEnv = process.env): UploadLimits {
  return {
    maxBytes: envInt('MEDIA_MAX_UPLOAD_BYTES', 15 * 1024 * 1024),
    linkTtlSeconds: envInt('MEDIA_UPLOAD_LINK_TTL_SECONDS', 600),
    maxOpenUploads: envInt('MEDIA_MAX_OPEN_UPLOADS', 20),
    maxFiles: envInt('MEDIA_MAX_FILES_PER_ACCOUNT', 500),
    // Measured: AGENTS.md, "Memory". A 24 MP phone photo is a baseline JPEG.
    maxPixels: {
      jpeg: envInt('MEDIA_MAX_PIXELS_JPEG', 50_000_000),
      jpegProgressive: envInt('MEDIA_MAX_PIXELS_JPEG_PROGRESSIVE', 36_000_000),
      png: envInt('MEDIA_MAX_PIXELS_PNG', 50_000_000),
      pngInterlaced: envInt('MEDIA_MAX_PIXELS_PNG_INTERLACED', 10_000_000),
      webp: envInt('MEDIA_MAX_PIXELS_WEBP', 50_000_000),
    },
    purposes: env['MEDIA_ALLOWED_PURPOSES']?.split(',').map((p) => p.trim()) ?? DEFAULT_PURPOSES,
  };
}
