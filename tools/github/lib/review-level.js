/**
 * The PR review rules (#1088). Pure: data in, decision out. pr-review.js does the I/O.
 *
 * Every matching rule is read and the highest level wins. A path that no rule matches is `high`.
 * Anything this file cannot judge is `high`, never lower.
 */

const LEVELS = ['low', 'medium', 'high', 'critical'];
const LABEL_PREFIX = 'review:';
const STOP_LABEL = 'do-not-merge';
const BASE_BRANCH = 'dev';
const ALLOWED_AUTHORS = ['jmbilizi'];
/** The account behind GITHUB_TOKEN. Its labels are the computed level, not a raise. */
const BOT = 'github-actions[bot]';
/** The job name in pr-review.yml. The job must not wait for its own check run. */
const OWN_CHECK = 'pr-review';

/** A diff above either limit goes up one level. */
const LARGE_DIFF = { lines: 600, files: 25 };

const PROJECT = /^(apps\/clients\/[^/]+|apps\/services\/[^/]+|apps\/[^/]+|libs\/[^/]+)\//;
const WEB = 'apps/clients/cribstop/next/src/';
const PROPERTY = 'apps/services/property-service/src/';
const INFERENCE = 'apps/services/multi-model-inference/multi_model_inference/';

const starts = (...prefixes) => {
  return (path) => prefixes.some((prefix) => path.startsWith(prefix));
};

const TEST_FILE = [
  /\.(spec|test)\.(ts|tsx|js|jsx)$/,
  /\/Tests\/.*Tests\.cs$/,
  /\/tests\/(.*\/)?test_[^/]+\.py$/,
];
const isTest = (path) => TEST_FILE.some((pattern) => pattern.test(path));

/** Docs for people. A Markdown file that agents obey (AGENTS.md, PRD.md, plans) has no low rule. */
const isDoc = (path) =>
  /^(README\.md|docs\/(?!agent)[^/]+\.md)$/.test(path) ||
  /^(apps|libs)\/([^.][^/]*\/)*README\.md$/.test(path);

/** Files that handle the session, the visitor id or per-account responses under a plain name. */
const IDENTITY_FILES = [
  `${WEB}components/HomePageContent.tsx`,
  `${WEB}components/NavBar.tsx`,
  `${WEB}components/PersonaliseSwitch.tsx`,
  `${WEB}components/SettingsSheet.tsx`,
  `${WEB}lib/api/home-feed.ts`,
  `${WEB}lib/context.tsx`,
  `${WEB}lib/home-feed.ts`,
  `${WEB}lib/query/query-client.ts`,
  `${WEB}lib/useHomeFeed.ts`,
  `${WEB}lib/useHomeTarget.ts`,
  `${PROPERTY}home-feed/routes.ts`,
  `${PROPERTY}home-feed/service.ts`,
  `${PROPERTY}listings/routes.ts`,
];

/** Names that mean auth, accounts, permissions, leads, or personal data, in any project. */
const SENSITIVE =
  /auth|log-?in|sign-?(in|up|out)|password|session|account|secur|secret|token|credential|permission|introspect|identi(ty|fy)|role|staff|admin|agent|lead|inquir|contact|consent|waitlist|saved|looking-?for|recently-?viewed|notification|e-?mail|phone|anon-?id|erasure|privacy|onboarding|device|google|cookie|analytics|funnel|events|feed-?profile|redact|middleware|(^|[/.-])env([/.-]|$)|store\//i;

const LEGAL =
  /legal|privacy|terms|fair-housing|accessibility|licensed-markets|attribution|provenance|disclos|sponsor|mortgage|brand|footer|\/about\/|\/business\/|suppression|sold-gate|listings\/columns|llms\.txt/i;

/**
 * `guarded` rules also hold for docs and added tests. Those paths are agent instructions or
 * programs that CI and deploys run.
 */
const RULES = [
  {
    level: 'critical',
    name: 'CI, deploy, hooks and the review rules',
    guarded: true,
    test: (p) =>
      starts(
        '.github/',
        '.husky/',
        '.agents/hooks/',
        '.agents/skills/review-pr/',
        '.claude/settings',
        '.claude/skills/review-pr/',
        'infra/',
        'scripts/',
        'tools/agents/',
        'tools/ci/',
        'tools/docker/',
        'tools/github/',
        'tools/hooks/',
        'tools/infra/',
        'tools/lib/',
        'tools/validation/',
      )(p) || ['.mcp.json', 'skaffold.yaml'].includes(p),
  },
  {
    level: 'critical',
    name: 'secrets and production config',
    guarded: true,
    test: (p) =>
      /(^|\/)(\.env[^/]*|Dockerfile[^/]*|\.dockerignore|appsettings[^/]*\.json|next\.config\.[^/]+)$/i.test(
        p,
      ),
  },
  {
    level: 'critical',
    name: 'account service: auth and personal data',
    test: starts('apps/services/account-service/'),
  },
  {
    level: 'critical',
    name: 'gateway: routes, auth header and rate limits',
    test: starts('apps/api-gateway/'),
  },
  {
    level: 'critical',
    name: 'auth, permissions, leads or personal data',
    // A path such as `<project>/AGENTS.md` is a guide, not lead code.
    test: (p) =>
      IDENTITY_FILES.includes(p) ||
      (PROJECT.test(p) && !/\.md$/i.test(p) && SENSITIVE.test(p.replace(PROJECT, ''))),
  },
  {
    level: 'high',
    name: 'instructions that agents obey',
    guarded: true,
    test: (p) =>
      starts('.agents/', '.claude/')(p) ||
      /(^|\/)(\.agents|\.claude)\//.test(p) ||
      /(^|\/)(AGENTS|CLAUDE)[^/]*\.md$/i.test(p),
  },
  { level: 'high', name: 'workspace tools', guarded: true, test: starts('tools/') },
  { level: 'high', name: 'contract library', test: starts('libs/') },
  {
    level: 'high',
    name: 'API contract',
    test: (p) => p.startsWith(`${PROPERTY}openapi/`) || p.startsWith(`${INFERENCE}schemas/`),
  },
  // The migrator runs every file in the directory, also one with a test name.
  {
    level: 'high',
    name: 'database migration',
    guarded: true,
    test: (p) => /\/migrations\//i.test(p),
  },
  {
    level: 'high',
    name: 'database writes and data jobs',
    test: starts(`${PROPERTY}db/`, `${PROPERTY}jobs/`),
  },
  { level: 'high', name: 'public web API route', test: starts(`${WEB}app/api/`) },
  {
    level: 'high',
    name: 'legal copy, brand or MLS display rules',
    test: (p) => PROJECT.test(p) && LEGAL.test(p.replace(PROJECT, '/')),
  },
  {
    level: 'medium',
    name: 'web page code',
    test: starts(`${WEB}app/`, `${WEB}components/`, `${WEB}lib/`, `${WEB}test/`),
  },
  {
    level: 'medium',
    name: 'property service code',
    test: starts(
      `${PROPERTY}listings/`,
      `${PROPERTY}home-feed/`,
      'apps/services/property-service/tests/',
    ),
  },
  {
    level: 'medium',
    name: 'inference service code',
    test: starts(
      `${INFERENCE}models/`,
      `${INFERENCE}routers/`,
      'apps/services/multi-model-inference/tests/',
    ),
  },
  { level: 'low', name: 'docs for people', test: isDoc },
];

const rank = (level) => LEVELS.indexOf(level);
const highest = (levels) => LEVELS[Math.max(...levels.map(rank))];

/** One changed file: { path, status: A|M|D|T, oldMode, newMode, lines }. A rename is a D and an A. */
function rateFile(file) {
  const { path, status, oldMode, newMode, lines } = file;
  const reasons = [];
  const add = (level, reason) => reasons.push({ level, reason });

  const plain = '100644';
  const wantOld = status === 'A' ? '000000' : plain;
  const wantNew = status === 'D' ? '000000' : plain;
  if (!'AMD'.includes(status) || oldMode !== wantOld || newMode !== wantNew) {
    add('high', 'symlink, submodule or file mode change');
  }
  if (!Number.isInteger(lines)) add('high', 'binary file');

  const matches = RULES.filter((rule) => rule.test(path));
  if (!matches.length) add('high', 'no rule for this path');

  const guarded = matches.some((rule) => rule.guarded);
  if (!guarded && matches.length && isDoc(path)) {
    add(status === 'D' ? 'medium' : 'low', 'docs for people');
  } else if (!guarded && matches.length && isTest(path) && status === 'A') {
    add('low', 'added test');
  } else {
    for (const rule of matches) add(rule.level, rule.name);
    if (isTest(path) && status !== 'A') add('medium', 'changed or deleted test');
  }

  const level = highest(reasons.map((entry) => entry.level));
  return { path, level, reason: reasons.find((entry) => entry.level === level).reason };
}

/** The minimum level for a diff: { level, reasons: [{ level, reason, paths }], docsOnly }. */
function classify(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return {
      level: 'high',
      docsOnly: false,
      reasons: [{ level: 'high', reason: 'no readable diff', paths: [] }],
    };
  }
  const rated = files.map(rateFile);
  let level = highest(rated.map((file) => file.level));
  const reasons = [];
  for (const { path, level: fileLevel, reason } of rated) {
    const known = reasons.find((entry) => entry.reason === reason && entry.level === fileLevel);
    if (known) known.paths.push(path);
    else reasons.push({ level: fileLevel, reason, paths: [path] });
  }

  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  if (
    rank(level) < rank('high') &&
    !(lines <= LARGE_DIFF.lines && files.length <= LARGE_DIFF.files)
  ) {
    level = LEVELS[rank(level) + 1];
    reasons.push({ level, reason: `large diff: ${files.length} files, ${lines} lines`, paths: [] });
  }

  const code = files.map((file) => file.path).filter((path) => !isDoc(path));
  const projects = new Set(code.map((path) => (path.match(PROJECT) || [null, path])[1]));
  if (projects.size > 1 && rank(level) < rank('high')) {
    level = 'high';
    reasons.push({ level, reason: 'more than one project', paths: [...projects] });
  }

  reasons.sort((a, b) => rank(b.level) - rank(a.level));
  return { level, reasons, docsOnly: code.length === 0 };
}

const labelOf = (level) => `${LABEL_PREFIX}${level}`;
const levelOf = (label) => {
  const level = String(label).startsWith(LABEL_PREFIX) && label.slice(LABEL_PREFIX.length);
  return LEVELS.includes(level) ? level : null;
};

/**
 * The levels that a person or an agent set, read from the issue events in time order. A label that
 * the bot added is computed. The bot also removes labels, and that does not cancel a raise.
 */
function raisedLevels(events) {
  const raised = new Set();
  for (const { event, label, actor } of events) {
    const level = levelOf(label && label.name);
    if (!level || (actor && actor.login === BOT)) continue;
    if (event === 'labeled') raised.add(level);
    if (event === 'unlabeled') raised.delete(level);
  }
  return [...raised];
}

const effectiveLevel = (computed, events) => highest([computed, ...raisedLevels(events)]);

/** `REVIEW_AUTO_MERGE`. Unset means low. A value that is not known means off. */
function autoMergeMode(value) {
  if (value === undefined || value === null || value === '') return 'low';
  return ['off', 'low', 'medium'].includes(value) ? value : 'off';
}

const RECORD = /^<!-- pr-review:record (\{[^\n]*\}) -->/;
const VERDICTS = ['approve', 'changes'];

const recordMarker = (record) => {
  // `--` closes an HTML comment, and a reviewer name can hold it.
  const json = JSON.stringify(record).replace(/-/g, '\\u002d');
  return `<!-- pr-review:record ${json} -->`;
};

/** The newest review record for this exact commit, from an allowed author, or null. */
function reviewFor(comments, headSha) {
  let found = null;
  for (const comment of comments) {
    if (!comment.user || !ALLOWED_AUTHORS.includes(comment.user.login)) continue;
    const match = RECORD.exec(comment.body || '');
    if (!match) continue;
    try {
      const record = JSON.parse(match[1]);
      if (record.head === headSha && VERDICTS.includes(record.verdict)) found = record;
    } catch {
      // Not a record.
    }
  }
  return found;
}

/**
 * Every reason not to merge. An empty list means merge.
 * `runs` are the CI workflow runs for the head commit, newest first.
 */
function mergeBlockers(facts) {
  const { pr, level, docsOnly, mode, ciRuns, checks, status, behindBy, comments, reviews } = facts;
  const blockers = [];
  const need = (condition, reason) => {
    if (condition !== true) blockers.push(reason);
  };
  const head = pr.head || {};
  const base = pr.base || {};
  const labels = (pr.labels || []).map((label) => label.name);

  need(mode === 'low' || mode === 'medium', 'automatic merging is off');
  need(
    level === 'low' || (level === 'medium' && mode === 'medium'),
    `level ${level} needs a person`,
  );
  need(pr.state === 'open', 'not open');
  need(pr.draft === false, 'draft');
  need(base.ref === BASE_BRANCH, `base is not ${BASE_BRANCH}`);
  need(Boolean(head.repo && base.repo) && head.repo.id === base.repo.id, 'fork');
  need(Boolean(pr.user) && ALLOWED_AUTHORS.includes(pr.user.login), 'author is not allowed');
  need(!labels.includes(STOP_LABEL), `label ${STOP_LABEL}`);
  need(pr.mergeable === true, 'conflicted, or GitHub has no merge result yet');
  need(docsOnly === true || behindBy === 0, `branch is behind ${BASE_BRANCH}: update it`);

  const ci = ciRuns[0];
  need(
    Boolean(ci) && ci.head_sha === head.sha && ci.conclusion === 'success',
    'CI has not passed for this commit',
  );
  const others = checks.filter(
    (check) => !(check.name === OWN_CHECK && check.app && check.app.slug === 'github-actions'),
  );
  need(others.length > 0, 'no checks');
  for (const check of others) {
    const passed =
      check.status === 'completed' && ['success', 'skipped'].includes(check.conclusion);
    need(passed, `check ${check.name}: ${check.conclusion || check.status}`);
  }
  need(status.total_count === 0 || status.state === 'success', `commit status ${status.state}`);

  const record = reviewFor(comments, head.sha);
  need(!record || record.verdict === 'approve', 'the agent review asks for changes');
  if (level === 'medium') need(Boolean(record), 'no agent review for this commit');
  need(
    !reviews.some((review) => review.state === 'CHANGES_REQUESTED'),
    'a review asks for changes',
  );
  return blockers;
}

module.exports = {
  LEVELS,
  BASE_BRANCH,
  STOP_LABEL,
  IDENTITY_FILES,
  VERDICTS,
  rank,
  rateFile,
  classify,
  labelOf,
  levelOf,
  raisedLevels,
  effectiveLevel,
  autoMergeMode,
  recordMarker,
  reviewFor,
  mergeBlockers,
};
