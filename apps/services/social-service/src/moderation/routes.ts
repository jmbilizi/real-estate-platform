import { Router } from 'express';
import {
  errorBody,
  INVALID_REQUEST_BODY,
  NOT_FOUND_BODY,
  reportRequestSchema,
  type ReportResponse,
} from '@social/contracts';
import { ACCOUNT_ID_PATTERN } from '../shared/account-id';
import type { IntrospectionClient } from '../shared/account-introspection';
import { callerOf, requireAccount } from '../shared/caller';
import { asyncRoute } from '../shared/error-boundary';
import type { ContentKind, ReportsStore } from './reports';

export interface ModerationDeps {
  reports: ReportsStore;
  introspection: IntrospectionClient;
}

const EMAIL_FIRST = errorBody('forbidden', 'Confirm your email to report.');
const OWN_CONTENT = errorBody('forbidden', 'You cannot report your own content.');
const ALREADY = errorBody('conflict', 'You already reported this.');

/** A report works while posting is closed, so a reader can always report. */
export function createModerationRouter(deps: ModerationDeps): Router {
  const router = Router();
  const signedIn = requireAccount(deps.introspection);

  const reportRoute = (kind: ContentKind, path: string, param: string): void => {
    router.post(
      path,
      signedIn,
      asyncRoute(async (req, res) => {
        const id = req.params[param] ?? '';
        if (!ACCOUNT_ID_PATTERN.test(id)) return res.status(404).json(NOT_FOUND_BODY);
        const parsed = reportRequestSchema.safeParse(req.body);
        if (!parsed.success) return res.status(400).json(INVALID_REQUEST_BODY);
        const caller = callerOf(res);
        if (!caller.emailConfirmed) return res.status(403).json(EMAIL_FIRST);
        const result = await deps.reports.report(caller.accountId, kind, id, parsed.data.reason);
        if (result.kind === 'not-found') return res.status(404).json(NOT_FOUND_BODY);
        if (result.kind === 'own') return res.status(403).json(OWN_CONTENT);
        if (result.kind === 'already') return res.status(409).json(ALREADY);
        const body: ReportResponse = { reported: true };
        return res.status(201).json(body);
      }),
    );
  };
  reportRoute('post', '/connect/posts/:postId/report', 'postId');
  reportRoute('reply', '/connect/replies/:replyId/report', 'replyId');

  return router;
}
