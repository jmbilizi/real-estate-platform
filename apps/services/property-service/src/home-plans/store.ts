import {
  HOME_PLAN_CUSTOM_TASKS_MAX,
  HOME_PLAN_STAGES,
  type HomePlan,
  type HomePlanCreateRequest,
  type HomePlanPatchRequest,
  type HomePlanStage,
  type HomePlanTask,
  type HomePlanTaskPatchRequest,
} from '@cribstop/property-contracts';
import type { ReadClient, ReadPool } from '../listings/repository';

/**
 * THE ONLY MODULE THAT TOUCHES `home_plans` AND `home_plan_tasks` (#1092). Every statement is scoped
 * by `account_id`, so no caller reads or changes the plan of another account.
 *
 * The task list is data. `plan_task_templates` decides which template tasks a plan shows, by stage,
 * buy or rent, and the state of the home. This module never holds task text.
 */

interface PlanRow {
  id: string;
  home_id: string;
  intent: 'buy' | 'rent';
  state: string;
  stage: HomePlanStage | null;
  move_date: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface TaskRow {
  plan_id: string;
  pos: number;
  id: string;
  kind: 'template' | 'custom';
  stage: HomePlanStage;
  title: string;
  detail: string | null;
  source_url: string | null;
  service_slug: string | null;
  done: boolean;
  hidden: boolean;
}

const PLAN_COLUMNS = `id, home_id, intent, state, stage,
  to_char(move_date, 'YYYY-MM-DD') AS move_date, created_at, updated_at`;

const iso = (value: Date | string): string => new Date(value).toISOString();
const stageRank = (stage: HomePlanStage): number => HOME_PLAN_STAGES.indexOf(stage);

/** The tasks of every plan in `plans`, in one query. A plan keeps only its own rows. */
async function tasksOfPlans(
  db: ReadClient,
  plans: readonly PlanRow[],
): Promise<Map<string, HomePlanTask[]>> {
  const byPlan = new Map<string, HomePlanTask[]>(plans.map((plan) => [plan.id, []]));
  if (plans.length === 0) return byPlan;
  const result = await db.query<TaskRow>(
    `SELECT p.id AS plan_id, t.id, 'template' AS kind, t.stage, t.title, t.detail, t.source_url,
            t.service_slug, COALESCE(s.done, false) AS done, COALESCE(s.hidden, false) AS hidden,
            t.position AS pos
       FROM home_plans p
       JOIN plan_task_templates t
         ON t.active
        AND (t.intent IS NULL OR t.intent = p.intent)
        AND (cardinality(t.states) = 0 OR p.state = ANY(t.states))
       LEFT JOIN home_plan_tasks s ON s.plan_id = p.id AND s.template_id = t.id
      WHERE p.id = ANY($1::uuid[])
     UNION ALL
     SELECT c.plan_id, c.id::text, 'custom', c.stage, c.title, NULL, NULL, NULL, c.done, c.hidden,
            1000
       FROM home_plan_tasks c
      WHERE c.plan_id = ANY($1::uuid[]) AND c.template_id IS NULL`,
    [plans.map((plan) => plan.id)],
  );
  const rows = [...result.rows].sort(
    (a, b) => stageRank(a.stage) - stageRank(b.stage) || a.pos - b.pos || a.id.localeCompare(b.id),
  );
  for (const row of rows) {
    byPlan.get(row.plan_id)?.push({
      id: row.id,
      kind: row.kind,
      stage: row.stage,
      title: row.title,
      detail: row.detail,
      sourceUrl: row.source_url,
      serviceSlug: row.service_slug,
      done: row.done,
      hidden: row.hidden,
    });
  }
  return byPlan;
}

async function toPlans(db: ReadClient, rows: readonly PlanRow[]): Promise<HomePlan[]> {
  const tasks = await tasksOfPlans(db, rows);
  return rows.map((row) => ({
    id: row.id,
    homeId: row.home_id,
    intent: row.intent,
    state: row.state,
    stage: row.stage ?? 'looking',
    stageSetByUser: row.stage !== null,
    moveDate: row.move_date,
    tasks: tasks.get(row.id) ?? [],
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  }));
}

async function toPlan(db: ReadClient, row: PlanRow): Promise<HomePlan> {
  return (await toPlans(db, [row]))[0] as HomePlan;
}

async function planRow(db: ReadClient, accountId: string, id: string): Promise<PlanRow | null> {
  const result = await db.query<PlanRow>(
    `SELECT ${PLAN_COLUMNS} FROM home_plans WHERE account_id = $1 AND id = $2`,
    [accountId, id],
  );
  return result.rows[0] ?? null;
}

export async function listHomePlans(db: ReadClient, accountId: string): Promise<HomePlan[]> {
  const result = await db.query<PlanRow>(
    `SELECT ${PLAN_COLUMNS} FROM home_plans WHERE account_id = $1
      ORDER BY updated_at DESC, id DESC`,
    [accountId],
  );
  return toPlans(db, result.rows);
}

export async function getHomePlan(
  db: ReadClient,
  accountId: string,
  id: string,
): Promise<HomePlan | null> {
  const row = await planRow(db, accountId, id);
  return row === null ? null : toPlan(db, row);
}

/**
 * The state of a home the account may plan for: a saved home, or a home with a request of the
 * account. Null for any other home, so the route answers 404 and confirms nothing. The home id is
 * the unit id in a subdivided building, else the property id.
 */
async function eligibleHomeState(
  db: ReadClient,
  accountId: string,
  homeId: string,
): Promise<string | null> {
  const result = await db.query<{ state: string }>(
    `SELECT p.state
       FROM properties p
      WHERE p.id = COALESCE((SELECT u.property_id FROM units u WHERE u.id = $2), $2)
        AND (EXISTS (SELECT 1 FROM saved_homes sh WHERE sh.account_id = $1 AND sh.property_id = $2)
          OR EXISTS (SELECT 1 FROM listing_inquiries i
                       JOIN listings l ON l.id = i.listing_id
                      WHERE i.account_id = $1 AND COALESCE(l.unit_id, l.property_id) = $2))`,
    [accountId, homeId],
  );
  return result.rows[0]?.state.toUpperCase() ?? null;
}

export type CreateOutcome = { kind: 'created' | 'existing'; plan: HomePlan } | { kind: 'no_home' };

/** Idempotent: a repeat create returns the plan that exists. The intent of the first create stays. */
export async function createHomePlan(
  db: ReadClient,
  accountId: string,
  request: HomePlanCreateRequest,
): Promise<CreateOutcome> {
  const state = await eligibleHomeState(db, accountId, request.homeId);
  if (state === null) return { kind: 'no_home' };
  const inserted = await db.query<PlanRow>(
    `INSERT INTO home_plans (account_id, home_id, intent, state)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (account_id, home_id) DO NOTHING
     RETURNING ${PLAN_COLUMNS}`,
    [accountId, request.homeId, request.intent, state],
  );
  const row =
    inserted.rows[0] ??
    (
      await db.query<PlanRow>(
        `SELECT ${PLAN_COLUMNS} FROM home_plans WHERE account_id = $1 AND home_id = $2`,
        [accountId, request.homeId],
      )
    ).rows[0];
  if (row === undefined) return { kind: 'no_home' };
  return { kind: inserted.rows.length > 0 ? 'created' : 'existing', plan: await toPlan(db, row) };
}

export async function patchHomePlan(
  db: ReadClient,
  accountId: string,
  id: string,
  patch: HomePlanPatchRequest,
): Promise<HomePlan | null> {
  const result = await db.query<PlanRow>(
    `UPDATE home_plans
        SET stage = CASE WHEN $3 THEN $4 ELSE stage END,
            move_date = CASE WHEN $5 THEN $6::date ELSE move_date END
      WHERE account_id = $1 AND id = $2
      RETURNING ${PLAN_COLUMNS}`,
    [
      accountId,
      id,
      patch.stage !== undefined,
      patch.stage ?? null,
      patch.moveDate !== undefined,
      patch.moveDate ?? null,
    ],
  );
  const row = result.rows[0];
  return row === undefined ? null : toPlan(db, row);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A mark on a template task or on a task the user added. Null when the plan or the task is not found. */
export async function patchHomePlanTask(
  db: ReadClient,
  accountId: string,
  planId: string,
  taskId: string,
  patch: HomePlanTaskPatchRequest,
): Promise<HomePlan | null> {
  const plan = await planRow(db, accountId, planId);
  if (plan === null) return null;
  const values = [planId, taskId, patch.done ?? null, patch.hidden ?? null];
  if (UUID.test(taskId)) {
    const updated = await db.query(
      `UPDATE home_plan_tasks SET done = COALESCE($3::boolean, done), hidden = COALESCE($4::boolean, hidden)
        WHERE plan_id = $1 AND id = $2 AND template_id IS NULL
        RETURNING 1`,
      values,
    );
    if (updated.rows.length === 0) return null;
  } else {
    const written = await db.query(
      `INSERT INTO home_plan_tasks (plan_id, template_id, done, hidden)
       SELECT $1::uuid, t.id, COALESCE($3::boolean, false), COALESCE($4::boolean, false)
         FROM plan_task_templates t
        WHERE t.id = $2 AND t.active
          AND (t.intent IS NULL OR t.intent = $5)
          AND (cardinality(t.states) = 0 OR $6 = ANY(t.states))
       ON CONFLICT (plan_id, template_id) WHERE template_id IS NOT NULL
       DO UPDATE SET done = COALESCE($3::boolean, home_plan_tasks.done),
                     hidden = COALESCE($4::boolean, home_plan_tasks.hidden)
       RETURNING 1`,
      [...values, plan.intent, plan.state],
    );
    if (written.rows.length === 0) return null;
  }
  return toPlan(db, plan);
}

/** Null when the plan is not found. `limit_reached` past the cap of tasks the user added. */
export async function addHomePlanTask(
  pool: ReadPool,
  accountId: string,
  planId: string,
  title: string,
  stage: HomePlanStage | undefined,
): Promise<HomePlan | 'limit_reached' | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // The row lock makes parallel adds of one plan wait. Each count then sees the earlier inserts.
    const locked = await client.query<PlanRow>(
      `SELECT ${PLAN_COLUMNS} FROM home_plans WHERE account_id = $1 AND id = $2 FOR UPDATE`,
      [accountId, planId],
    );
    const plan = locked.rows[0];
    if (plan === undefined) {
      await client.query('ROLLBACK');
      return null;
    }
    const inserted = await client.query(
      `INSERT INTO home_plan_tasks (plan_id, title, stage)
       SELECT $1::uuid, $2::text, $3::text
        WHERE (SELECT count(*) FROM home_plan_tasks WHERE plan_id = $1 AND template_id IS NULL) < $4
       RETURNING 1`,
      [planId, title, stage ?? plan.stage ?? 'looking', HOME_PLAN_CUSTOM_TASKS_MAX],
    );
    if (inserted.rows.length === 0) {
      await client.query('ROLLBACK');
      return 'limit_reached';
    }
    await client.query('UPDATE home_plans SET updated_at = now() WHERE id = $1', [planId]);
    await client.query('COMMIT');
    return toPlan(client, plan);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Only a task the user added can go. A template task is hidden instead. */
export async function deleteHomePlanTask(
  db: ReadClient,
  accountId: string,
  planId: string,
  taskId: string,
): Promise<HomePlan | null> {
  const plan = await planRow(db, accountId, planId);
  if (plan === null || !UUID.test(taskId)) return null;
  const removed = await db.query(
    'DELETE FROM home_plan_tasks WHERE plan_id = $1 AND id = $2 AND template_id IS NULL RETURNING 1',
    [planId, taskId],
  );
  return removed.rows.length === 0 ? null : toPlan(db, plan);
}

/** Account deletion (#803). The tasks go with the plan. Idempotent. */
export async function eraseAccountHomePlans(db: ReadClient, accountId: string): Promise<number> {
  const result = await db.query<{ id: string }>(
    'DELETE FROM home_plans WHERE account_id = $1 RETURNING id',
    [accountId],
  );
  return result.rows.length;
}
