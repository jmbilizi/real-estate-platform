import { z } from 'zod';
import { idSchema } from './common';

/**
 * #1092. One move plan for each account and home. The task list is data: rows of
 * `plan_task_templates` in property-service decide it, so staff add a task, or change one by state
 * or by buy or rent, with a row and no release. This file holds only the shapes. A task names no
 * business and gives no advice on price, contract terms or whether to buy.
 */

export const HOME_PLAN_STAGES = [
  'looking',
  'touring',
  'under_contract',
  'moving',
  'settled',
] as const;
export const homePlanStageSchema = z.enum(HOME_PLAN_STAGES);
export type HomePlanStage = z.infer<typeof homePlanStageSchema>;

export const HOME_PLAN_CUSTOM_TASKS_MAX = 30;
export const HOME_PLAN_TASK_TITLE_MAX = 120;

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'must be a real date');

/** `homeId` is the home id of #386: the unit id in a subdivided building, else the property id. */
export const homePlanCreateRequestSchema = z.strictObject({
  homeId: idSchema,
  intent: z.enum(['buy', 'rent']),
});
export type HomePlanCreateRequest = z.infer<typeof homePlanCreateRequestSchema>;

/** `stage: null` clears a hand-set stage. `moveDate: null` clears the date. */
export const homePlanPatchRequestSchema = z
  .strictObject({
    stage: homePlanStageSchema.nullable().optional(),
    moveDate: isoDate.nullable().optional(),
  })
  .refine((body) => body.stage !== undefined || body.moveDate !== undefined, 'send a field');
export type HomePlanPatchRequest = z.infer<typeof homePlanPatchRequestSchema>;

export const homePlanTaskCreateRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(HOME_PLAN_TASK_TITLE_MAX),
  /** Defaults to the stage of the plan. */
  stage: homePlanStageSchema.optional(),
});
export type HomePlanTaskCreateRequest = z.infer<typeof homePlanTaskCreateRequestSchema>;

export const homePlanTaskPatchRequestSchema = z
  .strictObject({ done: z.boolean().optional(), hidden: z.boolean().optional() })
  .refine((body) => body.done !== undefined || body.hidden !== undefined, 'send a field');
export type HomePlanTaskPatchRequest = z.infer<typeof homePlanTaskPatchRequestSchema>;

export const homePlanTaskSchema = z.strictObject({
  /** The template id (a stable slug) for a template task, else a UUID for a task the user added. */
  id: z.string(),
  kind: z.enum(['template', 'custom']),
  stage: homePlanStageSchema,
  title: z.string(),
  detail: z.string().nullable(),
  /** An official source. Never a business. */
  sourceUrl: z.url().nullable(),
  /** The slug of a Services category. The Services API owns the list. */
  serviceSlug: z.string().nullable(),
  done: z.boolean(),
  hidden: z.boolean(),
});
export type HomePlanTask = z.infer<typeof homePlanTaskSchema>;

export const homePlanSchema = z.strictObject({
  id: idSchema,
  homeId: idSchema,
  intent: z.enum(['buy', 'rent']),
  state: z.string().regex(/^[A-Z]{2}$/),
  /** The hand-set stage, else `looking`. */
  stage: homePlanStageSchema,
  stageSetByUser: z.boolean(),
  moveDate: isoDate.nullable(),
  tasks: z.array(homePlanTaskSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type HomePlan = z.infer<typeof homePlanSchema>;

export const homePlanListSchema = z.strictObject({ items: z.array(homePlanSchema) });
export type HomePlanList = z.infer<typeof homePlanListSchema>;

export const HOME_PLAN_NOT_FOUND_BODY = Object.freeze({
  error: Object.freeze({ code: 'not_found', message: 'Plan not found.' } as const),
} as const);
