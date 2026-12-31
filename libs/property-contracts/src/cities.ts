import { z } from 'zod';
import { NEIGHBORHOODS_LIMIT_MAX, NEIGHBORHOODS_MIN_COUNT_MAX } from './neighborhoods';
import { LISTING_TYPES } from './common';
import { MAX_RESULT_OFFSET, stateCode } from './search-request';

/**
 * #1264. `GET /listings/cities`: the cities of one or more states, with the number of listing
 * cards in each, highest count first. A city count equals `total` of `GET /listings` for the same
 * city and `listingType`, because both read one filter and one collapse (#716). The read ranks by
 * count only. It never features or describes a city.
 */

export const CITIES_STATE_MAX = 10;
export const CITIES_MIN_COUNT_DEFAULT = 1;
export const CITIES_LIMIT_DEFAULT = 24;

const queryMinCount = z
  .string()
  .regex(/^([1-9]\d{0,2}|1000)$/, `must be a whole number from 1 to ${NEIGHBORHOODS_MIN_COUNT_MAX}`)
  .transform(Number)
  .pipe(z.number().int().min(1).max(NEIGHBORHOODS_MIN_COUNT_MAX))
  .describe(
    `Whole number from 1 to ${NEIGHBORHOODS_MIN_COUNT_MAX}. Default ${CITIES_MIN_COUNT_DEFAULT}. ` +
      'A city with fewer listings is omitted.',
  );

const queryLimit = z
  .string()
  .regex(/^([1-9][0-9]?|100)$/, `must be a whole number from 1 to ${NEIGHBORHOODS_LIMIT_MAX}`)
  .transform(Number)
  .pipe(z.number().int().min(1).max(NEIGHBORHOODS_LIMIT_MAX))
  .describe(`Whole number from 1 to ${NEIGHBORHOODS_LIMIT_MAX}. Default ${CITIES_LIMIT_DEFAULT}.`);

const queryOffset = z
  .string()
  .regex(/^\d{1,5}$/, `must be a whole number from 0 to ${MAX_RESULT_OFFSET}`)
  .transform(Number)
  .pipe(z.number().int().min(0).max(MAX_RESULT_OFFSET))
  .describe(`Whole number from 0 to ${MAX_RESULT_OFFSET}. Default 0. Skips this many cities.`);

/** Repeatable (`?state=MD&state=VA`). One occurrence is a one-item list. */
const queryStates = z
  .union([stateCode, z.array(stateCode).min(1).max(CITIES_STATE_MAX)])
  .transform((value) =>
    [
      ...new Set((Array.isArray(value) ? value : [value]).map((state) => state.toUpperCase())),
    ].sort(),
  )
  .describe(
    `Required. Repeatable two-letter state code, 1 to ${CITIES_STATE_MAX} states, case-insensitive.`,
  );

export const citiesRequestSchema = z.strictObject({
  state: queryStates,
  listingType: z
    .enum([...LISTING_TYPES, 'all'] as const)
    .default('all')
    .describe('Same meaning as on `GET /listings`. Default `all` (sale and rent, never sold).'),
  minCount: queryMinCount.default(CITIES_MIN_COUNT_DEFAULT),
  limit: queryLimit.default(CITIES_LIMIT_DEFAULT),
  offset: queryOffset.default(0),
});
export type CitiesRequest = z.infer<typeof citiesRequestSchema>;

export const cityCountSchema = z.object({
  city: z.string().describe('The city name as the most listings of the city spell it.'),
  state: z.string().describe('Two-letter state code, upper case.'),
  count: z.number().int().positive().describe('Listing cards in the city.'),
});
export type CityCount = z.infer<typeof cityCountSchema>;

export const citiesResponseSchema = z.object({
  cities: z.array(cityCountSchema),
  total: z.number().int().nonnegative().describe('Exact count of cities at or above `minCount`.'),
});
export type CitiesResponse = z.infer<typeof citiesResponseSchema>;
