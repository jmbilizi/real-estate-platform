import { MEDIA_STATES, mediaFileSchema, purposeSchema } from './index';

describe('media file contract', () => {
  const file = {
    id: '0190a000-0000-7000-8000-00000000000a',
    ownerAccountId: '0190a000-0000-7000-8000-00000000000b',
    purpose: 'services_profile_photo',
    state: 'pending',
    contentType: 'image/jpeg',
    sizeBytes: 1024,
    width: null,
    height: null,
    createdAt: '2026-12-30T10:00:00Z',
    checkedAt: null,
  };

  it('accepts a valid file and carries no storage key', () => {
    expect(mediaFileSchema.parse(file)).toEqual(file);
    expect(Object.keys(mediaFileSchema.shape)).not.toContain('storageKey');
  });

  it.each(['homes_listing_photo', 'connect_post_image', 'a'])('accepts the purpose %s', (value) => {
    expect(purposeSchema.safeParse(value).success).toBe(true);
  });

  it.each(['', 'Upper', '1x', 'has space', 'a'.repeat(65)])('rejects the purpose %j', (value) => {
    expect(purposeSchema.safeParse(value).success).toBe(false);
  });

  it('rejects an unknown state', () => {
    expect(mediaFileSchema.safeParse({ ...file, state: 'lost' }).success).toBe(false);
    expect(MEDIA_STATES).toContain('deleting');
  });
});
