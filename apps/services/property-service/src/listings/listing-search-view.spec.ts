import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { COUNT_COLUMNS } from './count-source';

/**
 * Structural guards on `listing_search_v` itself, asserted against the SQL the NEWEST view migration
 * actually emits.
 *
 * WHY THIS EXISTS ALONGSIDE THE e2e SUITE. The behavioural proof that the seller address opt-out
 * holds is `tests/listing-search-view.e2e.spec.ts`, which queries the real view in a real database.
 * But CI never runs `nx e2e` for this project (verified in `.github/workflows/ci.yml`), so an
 * e2e-only guard has ZERO enforcement on the path that actually gates a merge. This file is the
 * half that runs in `nx test`, and therefore in CI, on every change.
 *
 * WHY IT RESOLVES THE MIGRATION DYNAMICALLY. Migration files are immutable once merged, so the view
 * is replaced by appending a new migration rather than editing an old one. A test hard-coded to one
 * filename would keep passing against a superseded definition while the live view drifted — the
 * exact silent failure the immutability rule creates. So this discovers the highest-numbered
 * migration whose `up()` creates `listing_search_v` and asserts against that, meaning a future view
 * migration is automatically the one under test.
 *
 * WHY IT EXECUTES THE MIGRATION RATHER THAN GREPPING THE FILE. Every view migration also carries a
 * `down()` that restores the PREVIOUS definition verbatim — including, deliberately, the unmasked
 * projection this guard forbids. Grepping the file text would read both and could never tell them
 * apart. Running `up()` against a fake `pgm` captures exactly the SQL that will reach Postgres.
 */

interface CapturingMigrationBuilder {
  sql: (statement: string) => void;
}

interface ViewMigration {
  up: (pgm: CapturingMigrationBuilder) => void;
}

/**
 * The newest view migration's `up()` may also call other `pgm` methods (`addColumn`,
 * `addConstraint`, `createIndex`, ...) to make schema changes alongside replacing the view — a
 * real `MigrationBuilder` supports all of them, but this spec only cares about the `sql()` calls
 * that build `CREATE VIEW`. A `Proxy` answering every other method with a no-op means a future
 * migration is free to call any real `pgm` method without this guard needing to grow a matching
 * stub for each one.
 */
function fakePgm(statements: string[]): CapturingMigrationBuilder {
  return new Proxy(
    { sql: (statement: string) => statements.push(statement) },
    {
      get: (target, property) =>
        property in target ? Reflect.get(target, property) : () => undefined,
    },
  ) as CapturingMigrationBuilder;
}

const MIGRATIONS_DIR = join(__dirname, '..', '..', 'migrations');

/** The `CREATE VIEW` statement of `view`, as the newest migration that creates it emits it. */
function newestCreateViewSql(view = 'listing_search_v'): string {
  const requireMigration = createRequire(__filename);
  const createsView = new RegExp(`CREATE VIEW\\s+${view}\\b`, 'i');

  const candidates = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.js'))
    .filter((file) => createsView.test(readFileSync(join(MIGRATIONS_DIR, file), 'utf8')))
    // node-pg-migrate orders by filename and `checkOrder` enforces it, so lexicographic sort over
    // the zero-padded numeric prefix is the same order Postgres will see them applied in.
    .sort();

  const newest = candidates.at(-1);
  if (!newest) {
    throw new Error(
      `listing-search-view.spec: found no migration creating a view in ${MIGRATIONS_DIR}. This ` +
        'guard cannot be allowed to pass vacuously — if the view moved, point this test at it.',
    );
  }

  const statements: string[] = [];
  const migration = requireMigration(join(MIGRATIONS_DIR, newest)) as ViewMigration;
  migration.up(fakePgm(statements));

  const createView = statements.find((statement) => createsView.test(statement));
  if (!createView) {
    throw new Error(
      `listing-search-view.spec: ${newest} is the newest migration containing "CREATE VIEW", but ` +
        `its up() emitted no \`CREATE VIEW ${view}\`. Either the view was renamed or a ` +
        'newer migration creates an unrelated view; fix the discovery above rather than deleting ' +
        'this guard.',
    );
  }
  return createView;
}

interface Projection {
  /** The full SQL expression, comments stripped. */
  readonly expression: string;
  /** The column name the view exposes — the `AS` alias, or the trailing identifier. */
  readonly outputName: string;
}

/**
 * Splits on commas at paren depth 0, so `COALESCE(' ' || u.unit_number, '')` stays one projection.
 *
 * `--` line comments are stripped BEFORE this runs: the view's own comments contain commas ("the
 * address, not separately"), which would otherwise split a projection in half. No string literal in
 * this view contains `--`, so stripping by regex is safe here; it would not be in general.
 */
function splitTopLevel(selectList: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let inString = false;
  let current = '';

  for (const char of selectList) {
    if (inString) {
      current += char;
      if (char === "'") {
        inString = false;
      }
      continue;
    }
    if (char === "'") {
      inString = true;
      current += char;
      continue;
    }
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (char === ',' && depth === 0) {
      items.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  items.push(current);

  return items.map((item) => item.trim()).filter((item) => item.length > 0);
}

function parseProjections(createViewSql: string): Projection[] {
  const withoutComments = createViewSql.replace(/--[^\n]*/g, '');
  const selectList = /\bSELECT\b([\s\S]*?)\bFROM\s+listings\s+l\b/i.exec(withoutComments)?.[1];
  if (!selectList) {
    throw new Error(
      'listing-search-view.spec: could not locate the SELECT list of listing_search_v. The parser ' +
        'below is the only thing standing between a suppressed address and a projected column, so ' +
        'this throws rather than returning an empty list that would make every assertion pass.',
    );
  }

  return splitTopLevel(selectList).map((expression) => {
    const alias = /\bAS\s+([a-z_][a-z0-9_]*)\s*$/i.exec(expression)?.[1];
    const trailingIdentifier = /([a-z_][a-z0-9_]*)\s*$/i.exec(expression)?.[1];
    const outputName = alias ?? trailingIdentifier;
    if (!outputName) {
      throw new Error(
        `listing-search-view.spec: could not derive an output column name from "${expression}".`,
      );
    }
    return { expression, outputName };
  });
}

const projections = parseProjections(newestCreateViewSql());
const outputNames = projections.map((projection) => projection.outputName);

/**
 * The daily key reconciliation (#331) soft-deletes a listing absent from Bright's live key set by
 * setting `deleted_at` (migration 003). That write only takes a listing out of search if the view's
 * own `WHERE` still excludes it — this guard is what makes that true independent of the
 * reconciliation code itself.
 */
describe('soft-deleted listings are excluded from search (#331)', () => {
  it('filters deleted_at IS NULL in the view WHERE clause', () => {
    const createView = newestCreateViewSql();
    const withoutComments = createView.replace(/--[^\n]*/g, '');
    const whereClause = /\bWHERE\b([\s\S]*?)(?:;\s*$|$)/i.exec(withoutComments)?.[1] ?? '';
    expect(whereClause).toMatch(/deleted_at\s+IS\s+NULL/i);
  });
});

describe('the parser these guards depend on', () => {
  // ANTI-VACUITY. Every assertion below is of the form "no projection does X". A parser that
  // silently returned nothing — or that split the SELECT list on a comma inside a comment and
  // produced fragments — would make all of them pass while testing nothing. These three assertions
  // are what make a green run mean something.
  it('found a full projection list, not a fragment of one', () => {
    expect(projections.length).toBeGreaterThan(30);
  });

  it('resolved the columns the read model is known to expose', () => {
    expect(outputNames).toEqual(
      expect.arrayContaining([
        'id',
        'title',
        'address',
        'latitude',
        'longitude',
        'city',
        'zip',
        'price',
        'description',
        'listed_by',
        'is_sample',
        'open_house_remarks',
      ]),
    );
  });

  it('derives every output name exactly once, so no projection was silently merged', () => {
    expect(new Set(outputNames).size).toBe(outputNames.length);
  });
});

describe('seller address suppression is structural, not a rule callers must remember (#48)', () => {
  it('projects no street_line column at all', () => {
    // The whole point of #48: the view masked `address` correctly and then handed out the raw line
    // three projections later. `SELECT *`, a logged row, or any caller forwarding the view's
    // columns got the exact address the seller withheld from internet display.
    expect(outputNames).not.toContain('street_line');
  });

  it('gates every projection that touches the street line on address_display_allowed', () => {
    // Stronger and more durable than the name check above: the street line may legitimately be an
    // INPUT (it is what the masked `address` is built from), so the rule is about the predicate,
    // not the identifier. A future `p.street_line AS street` or
    // `p.street_line || ', ' || l.city AS full_address` would fail here even though it projects no
    // column literally named street_line.
    const streetLineProjections = projections.filter((projection) =>
      projection.expression.includes('street_line'),
    );

    expect(streetLineProjections.length).toBeGreaterThan(0);
    for (const projection of streetLineProjections) {
      expect(projection.expression).toMatch(/CASE\s+WHEN[\s\S]*address_display_allowed/i);
    }
  });

  it('masks the coordinates on the same predicate as the address', () => {
    // The point re-identifies the address, so leaking either half defeats the opt-out. Asserted
    // here as well as in the e2e suite because this is the half that runs in CI.
    for (const name of ['address', 'latitude', 'longitude']) {
      const projection = projections.find((candidate) => candidate.outputName === name);
      expect(projection?.expression).toMatch(/CASE\s+WHEN[\s\S]*address_display_allowed/i);
    }
  });

  it('masks geog on the same predicate (#339): a boundary search must not re-disclose it', () => {
    // A boundary-polygon search (search-query.ts's ST_Intersects) is a location query. An
    // unmasked geog would answer it for a suppressed-address listing, defeating the opt-out the
    // same way an unmasked latitude/longitude would.
    const geog = projections.find((candidate) => candidate.outputName === 'geog');
    expect(geog).toBeDefined();
    expect(geog?.expression).toMatch(/CASE\s+WHEN[\s\S]*address_display_allowed/i);
  });
});

describe('county search support (#339)', () => {
  it('exposes county_fips unmasked', () => {
    // County-level granularity does not re-identify a specific address, unlike address/geog above.
    const countyFips = projections.find((candidate) => candidate.outputName === 'county_fips');
    expect(countyFips).toBeDefined();
    expect(countyFips?.expression).not.toMatch(/address_display_allowed/i);
  });
});

describe('the opt-out covers the free-text fields too (#59)', () => {
  /**
   * `title`, `description` and `open_house_remarks` were not conditioned on the opt-out at all —
   * `description` only on `description_moderation`, the other two on nothing. A feed-authored
   * title of the form "142 Oak St — Colonial" on a suppressed listing would both display the
   * withheld street line and restore the confirmation oracle that routing `street=` through the
   * masked `address` column was built to close.
   */
  it.each(['title', 'description', 'open_house_remarks'])(
    'gates %s on address_display_allowed',
    (name) => {
      const projection = projections.find((candidate) => candidate.outputName === name);

      expect(projection).toBeDefined();
      expect(projection?.expression).toMatch(/CASE\s+WHEN[\s\S]*address_display_allowed/i);
    },
  );

  it('keeps the moderation gate on description rather than replacing it', () => {
    // The two withhold copy for unrelated reasons — a seller's address opt-out and a moderation
    // verdict on third-party MLS remarks — so BOTH must hold before a description publishes.
    // Swapping one for the other would silently republish every unmoderated description.
    const description = projections.find((candidate) => candidate.outputName === 'description');

    expect(description?.expression).toMatch(/description_moderation\s*=\s*'approved'/i);
    expect(description?.expression).toMatch(/address_display_allowed/i);
  });

  it('substitutes the title rather than nulling it', () => {
    // The contract declares `title: z.string()` — NOT nullable — so a CASE with no ELSE would fail
    // listingCardSchema.parse() in map-row.ts and turn every suppressed listing into a 500. And a
    // card with no title does not render, which is why AC 2 required this decision to be explicit.
    const title = projections.find((candidate) => candidate.outputName === 'title');

    expect(title?.expression).toMatch(/\bELSE\b/i);
    // The substitute is built only from columns this same row already publishes unmasked, so it
    // discloses nothing new — and never from the street line, which would defeat the whole point.
    expect(title?.expression).not.toContain('street_line');
  });

  it('does NOT suppress the open-house times, only the remarks', () => {
    // A time does not identify an address, and withholding a showing a consumer can attend removes
    // inventory from the market rather than masking it. Asserted so a later "tighten the opt-out"
    // change has to argue with a test instead of silently going further than the rule requires.
    for (const name of ['open_house_starts_at', 'open_house_ends_at']) {
      const projection = projections.find((candidate) => candidate.outputName === name);

      expect(projection).toBeDefined();
      expect(projection?.expression).not.toContain('address_display_allowed');
    }
  });
});

describe('field-level seller suppression (#53)', () => {
  it('gates price on price_display_allowed', () => {
    const price = projections.find((candidate) => candidate.outputName === 'price');

    expect(price?.expression).toMatch(/CASE\s+WHEN[\s\S]*price_display_allowed/i);
  });

  it('gates days_on_market on days_on_market_display_allowed', () => {
    const daysOnMarket = projections.find((candidate) => candidate.outputName === 'days_on_market');

    expect(daysOnMarket).toBeDefined();
    expect(daysOnMarket?.expression).toMatch(/CASE\s+WHEN[\s\S]*days_on_market_display_allowed/i);
  });

  it('gates original_list_price and price_reduced on the SAME price_history_display_allowed predicate', () => {
    // The two travel together: an unmasked price_reduced next to a masked original price still
    // discloses that a price change happened, which is what this opt-out means to withhold.
    const originalListPrice = projections.find(
      (candidate) => candidate.outputName === 'original_list_price',
    );
    const priceReduced = projections.find((candidate) => candidate.outputName === 'price_reduced');

    expect(originalListPrice?.expression).toMatch(
      /CASE\s+WHEN[\s\S]*price_history_display_allowed/i,
    );
    expect(priceReduced?.expression).toMatch(/CASE\s+WHEN[\s\S]*price_history_display_allowed/i);
  });

  it('forces price_reduced to false, never to null, when price history is suppressed', () => {
    // Nulling it would still be a truthful "unknown" answer for most booleans, but the client's
    // contract declares priceReduced non-nullable — an ELSE-less CASE here would 500 the response
    // exactly like an ELSE-less title CASE would (see the #59 guard above).
    const priceReduced = projections.find((candidate) => candidate.outputName === 'price_reduced');

    expect(priceReduced?.expression).toMatch(/ELSE\s+false/i);
  });

  it('projects media_display_allowed as a plain passthrough, never itself masked', () => {
    // It is an INPUT to repository.ts's media-selection SQL, not a value the view withholds.
    const mediaDisplayAllowed = projections.find(
      (candidate) => candidate.outputName === 'media_display_allowed',
    );

    expect(mediaDisplayAllowed).toBeDefined();
    expect(mediaDisplayAllowed?.expression).not.toMatch(/CASE/i);
  });

  it('does not let the masked-value flags leak into a projection by name alone', () => {
    // Anti-regression for the columns.ts FORBIDDEN_COLUMNS list: none of these three flag names
    // may appear as an OUTPUT NAME (a caller-visible column), only as a predicate INPUT inside a
    // CASE. `media_display_allowed` is deliberately excluded here — it IS a plain output column
    // (see the test above), the intentional exception FORBIDDEN_COLUMNS documents.
    for (const flag of [
      'price_display_allowed',
      'price_history_display_allowed',
      'days_on_market_display_allowed',
    ]) {
      expect(outputNames).not.toContain(flag);
    }
  });
});

/**
 * #390. `getNeighborhoods()` (`repository.ts`) reads `listings` directly with
 * `LISTING_VISIBILITY_SQL` (`columns.ts`) instead of `listing_search_v`, for performance — see
 * that constant's doc comment. This is the guard that keeps the duplicate from drifting: it
 * resolves the SAME newest view migration every guard above does, and asserts each of the
 * duplicate's four conditions is still a substring of the view's actual WHERE clause. A future
 * suppression rule added to the view and missed in the duplicate fails here, not silently in
 * production.
 */
describe("the neighborhoods aggregate's visibility predicate matches the view's", () => {
  it('contains every condition LISTING_VISIBILITY_SQL asserts', () => {
    const createView = newestCreateViewSql();
    const withoutComments = createView.replace(/--[^\n]*/g, '');
    const whereClause = /\bWHERE\b([\s\S]*?)(?:;\s*$|$)/i.exec(withoutComments)?.[1] ?? '';

    expect(whereClause).toMatch(/l\.deleted_at\s+IS\s+NULL/i);
    expect(whereClause).toMatch(/l\.internet_display_allowed/i);
    expect(whereClause).toMatch(/l\.consumer_status\s+IS\s+NOT\s+NULL/i);
    expect(whereClause).toMatch(
      /l\.consumer_status\s*<>\s*'Sold'\s+OR\s+l\.close_date\s+IS\s+NOT\s+NULL/i,
    );
  });
});

/**
 * #1050. `count-source.ts` rebuilds some view columns over `listings` so the exact total skips the
 * view's joins. Each rebuilt column must stay the view's own expression, or the count and the cards
 * describe two result sets.
 */
describe("the count source's columns match the view's (#1050)", () => {
  const normalize = (sql: string): string => sql.replace(/\s+/g, ' ').trim();
  const viewExpressionOf = (name: string): string | undefined => {
    const projection = projections.find((item) => item.outputName === name);
    if (!projection) return undefined;
    // `l.zip5 AS zip` -> `l.zip5`. A bare `l.id` has no alias to strip.
    return normalize(projection.expression.replace(/\s+AS\s+[a-z_][a-z0-9_]*\s*$/i, ''));
  };

  it.each(COUNT_COLUMNS.map((column) => [column.name, column] as const))(
    'writes %s as the view does',
    (name, column) => {
      const viewSide = viewExpressionOf(name);
      expect(viewSide).toBeDefined();
      expect(viewSide).toBe(normalize(column.viewExpression ?? column.expression));
    },
  );

  it('keeps the view rows: an inner join to properties, so no listing drops out here', () => {
    const view = newestCreateViewSql().replace(/--[^\n]*/g, '');
    expect(view).toMatch(/\bJOIN\s+properties\s+p\s+ON\s+p\.id\s*=\s*l\.property_id/i);
    expect(view).not.toMatch(/LEFT\s+JOIN\s+properties/i);
  });
});

/**
 * #1065. `listing_text_v` serves a free-text search. It must hold the same rows and values as
 * `listing_search_v`. A difference in `title` or `address` could match a withheld address.
 */
describe('listing_text_v matches listing_search_v (#1065)', () => {
  const strip = (sql: string): string => sql.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
  const textView = newestCreateViewSql('listing_text_v');
  /** The text view looks up what the search view joins. This rewrites each lookup as the join column. */
  const asJoined = (sql: string): string =>
    strip(sql)
      .replace(/\(SELECT p\.(\w+) FROM properties p WHERE p\.id = l\.property_id\)/g, 'p.$1')
      .replace(/\(SELECT u\.(\w+) FROM units u WHERE u\.id = l\.unit_id\)/g, 'u.$1')
      .replace(
        '(SELECT oh.starts_at FROM listing_open_houses oh WHERE oh.listing_id = l.id' +
          ' AND NOT oh.is_cancelled AND oh.ends_at > now() ORDER BY oh.starts_at, oh.id LIMIT 1)',
        'upcoming_open_house.starts_at',
      )
      .trim();
  /** `p.county_fips AS county_fips` names the same column as `p.county_fips`. */
  const withoutOwnName = (sql: string): string => sql.replace(/^(\w+\.(\w+)) AS \2$/, '$1');
  const textProjections = parseProjections(textView);

  it('carries every light column, the title and the address, and nothing else', () => {
    expect(textProjections.map((item) => item.outputName).sort()).toEqual(
      [...COUNT_COLUMNS.map((column) => column.name), 'title', 'address'].sort(),
    );
  });

  it.each(textProjections.map((item) => [item.outputName, item.expression] as const))(
    'writes %s as listing_search_v does',
    (name, expression) => {
      const searchSide = projections.find((item) => item.outputName === name)?.expression ?? '';
      expect(withoutOwnName(asJoined(expression))).toBe(withoutOwnName(strip(searchSide).trim()));
    },
  );

  it('applies the same row filter', () => {
    const where = (sql: string): string => strip(sql).split(' FROM listings l ')[1] ?? '';
    const rowFilter = (sql: string): string => where(sql).slice(where(sql).lastIndexOf('WHERE'));
    expect(rowFilter(textView)).toContain('l.internet_display_allowed');
    expect(rowFilter(textView).trim()).toBe(rowFilter(newestCreateViewSql()).trim());
  });
});
