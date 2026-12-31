import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * #1092. The seed rows of `plan_task_templates` are text that staff and the migration publish. This
 * guard reads the migration and holds the rules: no business, no advice on price, contract terms or
 * whether to buy, no Fair Housing steering word, and an official source or none.
 */
const migration = join(__dirname, '../../migrations/1785801600078_create-home-plans.js');

interface Seed {
  id: string;
  title: string;
  url: string | null;
  slug: string | null;
}

function seeds(): Seed[] {
  const sql: string[] = [];
  const pgm = {
    func: (value: string) => value,
    createTable: () => undefined,
    addConstraint: () => undefined,
    createTrigger: () => undefined,
    createIndex: () => undefined,
    sql: (text: string) => sql.push(text),
  };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  (require(migration) as { up: (pgm: unknown) => void }).up(pgm);
  return sql.map((text) => {
    const values = [...text.matchAll(/'((?:[^']|'')*)'|NULL/g)].map((m) => m[1] ?? null);
    // values: id, stage, intent?, states, title, url?, slug?  (NULL entries keep their place)
    const [id, , , , title, url, slug] = values;
    return { id: id ?? '', title: title ?? '', url: url ?? null, slug: slug ?? null };
  });
}

describe('the seed task text (#1092)', () => {
  const rows = seeds();

  it('seeds the rows', () => {
    expect(rows.length).toBeGreaterThan(15);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  it('is short, plain and gives no advice', () => {
    for (const row of rows) {
      expect(row.title.length).toBeLessThanOrEqual(100);
      expect(row.title).not.toMatch(
        /\b(should|must|best|cheap|afford|negotiate|offer|waive|contingenc|mortgage rate|invest|worth|legal|lawyer|attorney|tax)\b/i,
      );
    }
  });

  it('holds no Fair Housing steering word', () => {
    for (const row of rows) {
      expect(row.title).not.toMatch(
        /\b(famil|child|kid|school|safe|crime|neighbo|church|religio|race|ethnic|singles?|elderly|disab|walkable)\w*/i,
      );
    }
  });

  it('links only to an official source, and names a Services category by slug only', () => {
    for (const row of rows) {
      if (row.url !== null) {
        expect(new URL(row.url).hostname).toMatch(/\.gov$|^www\.usps\.com$/);
      }
      if (row.slug !== null) expect(row.slug).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(readFileSync(migration, 'utf8')).not.toMatch(
        /service_categories|REFERENCES\s+categor/i,
      );
    }
  });
});
