import { type NextFunction, type Request, type Response, Router } from 'express';
import {
  HOME_PLAN_NOT_FOUND_BODY,
  homePlanCreateRequestSchema,
  type HomePlanList,
  homePlanPatchRequestSchema,
  homePlanTaskCreateRequestSchema,
  homePlanTaskPatchRequestSchema,
  idSchema,
  SIGN_IN_REQUIRED_BODY,
} from '@cribstop/property-contracts';
import type { z } from 'zod';
import type { IntrospectionClient } from '../inquiries/account-introspection';
import type { ReadPool } from '../listings/repository';
import { authenticate, PRIVATE_CACHE_CONTROL } from '../saved/identity';
import {
  addHomePlanTask,
  createHomePlan,
  deleteHomePlanTask,
  getHomePlan,
  listHomePlans,
  patchHomePlan,
  patchHomePlanTask,
} from './store';

/**
 * The move plan resource of the Property API (#1092). It follows `src/looking-for/`: the account id
 * comes from account-service's introspection, never from the request. Every statement is scoped to
 * that account. A plan of another account, an unknown plan and a malformed id all answer the same
 * 404. Every response is `private, no-store`. No gateway route ships with this resource.
 */

const UNAVAILABLE = {
  error: { code: 'unavailable', message: 'Plans are briefly unavailable. Try again.' },
} as const;
const LIMIT_BODY = {
  error: { code: 'conflict', message: 'This plan holds the most tasks you can add.' },
} as const;

const asyncRoute =
  (handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    handler(req, res).catch(next);
  };

export interface HomePlansRouterDeps {
  pool: ReadPool;
  introspection: IntrospectionClient;
}

export function createHomePlansRouter(deps: HomePlansRouterDeps): Router {
  const router = Router();
  const { pool, introspection } = deps;

  async function requireAccount(req: Request, res: Response): Promise<string | null> {
    res.set('Cache-Control', PRIVATE_CACHE_CONTROL);
    const outcome = await authenticate(introspection, req);
    if (outcome.kind === 'account') return outcome.accountId;
    if (outcome.kind === 'unavailable') {
      res.set('Retry-After', '2').status(503).json(UNAVAILABLE);
    } else {
      res.status(401).json(SIGN_IN_REQUIRED_BODY);
    }
    return null;
  }

  const notFound = (res: Response): void => {
    res.status(404).json(HOME_PLAN_NOT_FOUND_BODY);
  };

  /** Field names only. A body value never reaches the message. */
  function parseBody<T extends z.ZodType>(
    schema: T,
    body: unknown,
    res: Response,
  ): z.infer<T> | null {
    const parsed = schema.safeParse(body);
    if (parsed.success) return parsed.data;
    const fields = new Set<string>();
    for (const issue of parsed.error.issues) {
      const path = issue.path[0];
      fields.add(path === undefined ? 'body' : String(path));
    }
    res.status(400).json({
      error: { code: 'invalid_request', message: `Invalid field(s): ${[...fields].join(', ')}.` },
    });
    return null;
  }

  const planIdOf = (req: Request): string | null => {
    const parsed = idSchema.safeParse(req.params.id);
    return parsed.success ? parsed.data.toLowerCase() : null;
  };

  router.get(
    '/home-plans',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const body: HomePlanList = { items: await listHomePlans(pool, accountId) };
      res.status(200).json(body);
    }),
  );

  router.post(
    '/home-plans',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const request = parseBody(homePlanCreateRequestSchema, req.body, res);
      if (request === null) return;
      const outcome = await createHomePlan(pool, accountId, {
        ...request,
        homeId: request.homeId.toLowerCase(),
      });
      if (outcome.kind === 'no_home') return notFound(res);
      res.status(outcome.kind === 'created' ? 201 : 200).json(outcome.plan);
    }),
  );

  router.get(
    '/home-plans/:id',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const id = planIdOf(req);
      const plan = id === null ? null : await getHomePlan(pool, accountId, id);
      if (plan === null) return notFound(res);
      res.status(200).json(plan);
    }),
  );

  router.patch(
    '/home-plans/:id',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const id = planIdOf(req);
      if (id === null) return notFound(res);
      const patch = parseBody(homePlanPatchRequestSchema, req.body, res);
      if (patch === null) return;
      const plan = await patchHomePlan(pool, accountId, id, patch);
      if (plan === null) return notFound(res);
      res.status(200).json(plan);
    }),
  );

  router.post(
    '/home-plans/:id/tasks',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const id = planIdOf(req);
      if (id === null) return notFound(res);
      const request = parseBody(homePlanTaskCreateRequestSchema, req.body, res);
      if (request === null) return;
      const plan = await addHomePlanTask(pool, accountId, id, request.title, request.stage);
      if (plan === null) return notFound(res);
      if (plan === 'limit_reached') {
        res.status(409).json(LIMIT_BODY);
        return;
      }
      res.status(201).json(plan);
    }),
  );

  router.patch(
    '/home-plans/:id/tasks/:taskId',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const id = planIdOf(req);
      if (id === null) return notFound(res);
      const patch = parseBody(homePlanTaskPatchRequestSchema, req.body, res);
      if (patch === null) return;
      const plan = await patchHomePlanTask(
        pool,
        accountId,
        id,
        String(req.params.taskId).toLowerCase(),
        patch,
      );
      if (plan === null) return notFound(res);
      res.status(200).json(plan);
    }),
  );

  router.delete(
    '/home-plans/:id/tasks/:taskId',
    asyncRoute(async (req, res) => {
      const accountId = await requireAccount(req, res);
      if (accountId === null) return;
      const id = planIdOf(req);
      const plan =
        id === null
          ? null
          : await deleteHomePlanTask(pool, accountId, id, String(req.params.taskId).toLowerCase());
      if (plan === null) return notFound(res);
      res.status(200).json(plan);
    }),
  );

  return router;
}
