import type {
  CreateCategoryBody,
  publicCategorySchema,
  staffCategorySchema,
  UpdateCategoryBody,
} from '@services/contracts';
import type { z } from 'zod';
import type { Queryable } from '../shared/db';

type PublicCategory = z.infer<typeof publicCategorySchema>;
type StaffCategory = z.infer<typeof staffCategorySchema>;

const TABLE = 'services.service_categories';
const COLUMNS = `id, slug, name, summary, icon, parent_id, sort_order, engagement_model,
  licence_rule, settlement_service, open_for_providers, open_for_consumers, created_at,
  updated_at`;

/**
 * The one rule for "a consumer can use this category". `c` is the category. A closed parent hides
 * its children. Search and read share it with the public category list.
 */
export const OPEN_FOR_CONSUMERS = `c.open_for_consumers AND (c.parent_id IS NULL OR EXISTS (
  SELECT 1 FROM services.service_categories pa WHERE pa.id = c.parent_id AND pa.open_for_consumers))`;

interface Row {
  id: string;
  slug: string;
  name: string;
  summary: string;
  icon: string;
  parent_id: string | null;
  sort_order: number;
  engagement_model: StaffCategory['engagementModel'];
  licence_rule: StaffCategory['licenceRule'];
  settlement_service: boolean;
  open_for_providers: boolean;
  open_for_consumers: boolean;
  created_at: Date;
  updated_at: Date;
}

const toStaff = (row: Row): StaffCategory => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  summary: row.summary,
  icon: row.icon,
  parentId: row.parent_id,
  sortOrder: row.sort_order,
  engagementModel: row.engagement_model,
  licenceRule: row.licence_rule,
  settlementService: row.settlement_service,
  openForProviders: row.open_for_providers,
  openForConsumers: row.open_for_consumers,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString(),
});

const toPublic = (row: Row): Omit<PublicCategory, 'children'> => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  summary: row.summary,
  icon: row.icon,
  engagementModel: row.engagement_model,
  licenceRule: row.licence_rule,
  settlementService: row.settlement_service,
});

/** Categories that consumers can use, with their open children. A closed parent hides its children. */
export async function listPublic(pool: Queryable): Promise<PublicCategory[]> {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM ${TABLE} c WHERE ${OPEN_FOR_CONSUMERS} ORDER BY sort_order, name, id`,
  );
  const all = rows as Row[];
  return all
    .filter((row) => row.parent_id === null)
    .map((parent) => ({
      ...toPublic(parent),
      children: all.filter((row) => row.parent_id === parent.id).map(toPublic),
    }));
}

export async function listStaff(pool: Queryable): Promise<StaffCategory[]> {
  const { rows } = await pool.query(
    `SELECT ${COLUMNS} FROM ${TABLE} ORDER BY parent_id NULLS FIRST, sort_order, name, id`,
  );
  return (rows as Row[]).map(toStaff);
}

/** One statement: the row and its audit row commit together or not at all. */
export async function createCategory(
  pool: Queryable,
  actorId: string,
  body: CreateCategoryBody,
): Promise<StaffCategory> {
  const { rows } = await pool.query(
    `WITH created AS (
       INSERT INTO ${TABLE} (slug, name, summary, icon, parent_id, sort_order, engagement_model,
         licence_rule, settlement_service, open_for_providers, open_for_consumers)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *),
     audit AS (
       INSERT INTO services.service_category_audit (category_id, actor_account_id, action, new_values)
       SELECT id, $12, 'create', to_jsonb(created.*) FROM created)
     SELECT ${COLUMNS} FROM created`,
    [
      body.slug,
      body.name,
      body.summary,
      body.icon,
      body.parentId,
      body.sortOrder,
      body.engagementModel,
      body.licenceRule,
      body.settlementService,
      body.openForProviders,
      body.openForConsumers,
      actorId,
    ],
  );
  return toStaff(rows[0] as Row);
}

const SETTABLE = {
  name: 'name',
  summary: 'summary',
  icon: 'icon',
  parentId: 'parent_id',
  sortOrder: 'sort_order',
  engagementModel: 'engagement_model',
  licenceRule: 'licence_rule',
  settlementService: 'settlement_service',
  openForProviders: 'open_for_providers',
  openForConsumers: 'open_for_consumers',
} as const;

export type UpdateOutcome =
  | { kind: 'updated'; category: StaffCategory }
  | { kind: 'conflict' }
  | { kind: 'not-found' };

/**
 * Changes a category only when `updatedAt` still matches, so a second staff member's change is
 * never lost without notice. The new `updated_at` is always later than the old one.
 */
export async function updateCategory(
  pool: Queryable,
  actorId: string,
  id: string,
  body: UpdateCategoryBody,
): Promise<UpdateOutcome> {
  const values: unknown[] = [id, body.updatedAt, actorId];
  const assignments = (Object.keys(SETTABLE) as (keyof typeof SETTABLE)[])
    .filter((key) => body[key] !== undefined)
    .map((key) => {
      values.push(body[key]);
      return `${SETTABLE[key]} = $${values.length}`;
    });
  assignments.push(
    "updated_at = GREATEST(date_trunc('milliseconds', clock_timestamp()), c.updated_at + interval '1 millisecond')",
  );
  const { rows } = await pool.query(
    `WITH old AS (SELECT * FROM ${TABLE} WHERE id = $1),
     changed AS (
       UPDATE ${TABLE} c SET ${assignments.join(', ')}
       WHERE c.id = $1 AND c.updated_at = $2 RETURNING c.*),
     audit AS (
       INSERT INTO services.service_category_audit
         (category_id, actor_account_id, action, old_values, new_values)
       SELECT changed.id, $3, 'update', to_jsonb(old.*), to_jsonb(changed.*)
       FROM changed JOIN old ON old.id = changed.id)
     SELECT ${COLUMNS} FROM changed`,
    values,
  );
  if (rows.length > 0) return { kind: 'updated', category: toStaff(rows[0] as Row) };
  const exists = await pool.query(`SELECT 1 FROM ${TABLE} WHERE id = $1`, [id]);
  return { kind: exists.rows.length > 0 ? 'conflict' : 'not-found' };
}
