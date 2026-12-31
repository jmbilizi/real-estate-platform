import { envInt } from './env';

export interface UploadLimits {
  maxBytes: number;
  linkTtlSeconds: number;
  maxOpenUploads: number;
  maxFiles: number;
  /** The largest image that the check decodes. A 256 Mi pod needs a low number. */
  maxPixels: number;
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
    maxPixels: envInt('MEDIA_MAX_PIXELS', 24_000_000),
    purposes: env['MEDIA_ALLOWED_PURPOSES']?.split(',').map((p) => p.trim()) ?? DEFAULT_PURPOSES,
  };
}
