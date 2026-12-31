import type { Storage } from '../../src/storage/storage';

/** A storage for route tests that must not reach any object. Each call is a mock. */
export function stubStorage(overrides: Partial<Storage> = {}): Storage {
  return {
    uploadUrl: jest.fn(async (key: string) => `https://storage.test/${key}?sig=1`),
    downloadUrl: jest.fn(async (key: string) => `https://storage.test/get/${key}?sig=1`),
    size: jest.fn(async () => null),
    get: jest.fn(async () => Buffer.alloc(0)),
    put: jest.fn(async () => undefined),
    delete: jest.fn(async () => undefined),
    ...overrides,
  };
}

/** One pixel limit for every type, for tests. */
export const allPixels = (limit: number) => ({
  jpeg: limit,
  jpegProgressive: limit,
  png: limit,
  pngInterlaced: limit,
  webp: limit,
});
