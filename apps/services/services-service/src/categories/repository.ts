import type { publicCategorySchema } from '@services/contracts';
import type { z } from 'zod';
import type { Queryable } from '../shared/db';

type PublicCategory = z.infer<typeof publicCategorySchema>;

interface Row {
  id: string;
  slug: string;
  name: string;
  summary: string;
  icon: string;
  parent_id: string | null;
  engagement_model: PublicCategory['engagementModel'];
  licence_rule: PublicCategory['licenceRule'];
  settlement_service: boolean;
}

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
    `SELECT id, slug, name, summary, icon, parent_id, engagement_model, licence_rule,
       settlement_service
     FROM services.service_categories WHERE open_for_consumers ORDER BY sort_order, name, id`,
  );
  const all = rows as Row[];
  return all
    .filter((row) => row.parent_id === null)
    .map((parent) => ({
      ...toPublic(parent),
      children: all.filter((row) => row.parent_id === parent.id).map(toPublic),
    }));
}
