/**
 * The PR review rules (#1088). Pure: data in, decision out. pr-review.js does the I/O.
 *
 * No project is named here. What is specific to a project is in its review.json, see
 * review-projects.js. The highest matching rule wins. Anything this file cannot judge is `high`.
 */

const { owner } = require('../project.config');
const { projectOf } = require('./review-projects');

const LEVELS = ['low', 'medium', 'high'];
const LABEL_PREFIX = 'review:';
const STOP_LABEL = 'do-not-merge';
const BASE_BRANCH = 'dev';
/** A PR to one of these promotes reviewed code. It gets no review and no label. */
const RELEASE_BRANCHES = ['test', 'main'];
const ALLOWED_AUTHORS = [owner];
/** The account behind GITHUB_TOKEN. Its labels are the computed level, not a raise. */
const BOT = 'github-actions[bot]';
/** The job name in pr-review.yml. The job must not wait for its own check run. */
const OWN_CHECK = 'pr-review';

/** The most agent reviews that one PR gets. */
const MAX_ROUNDS = 2;
/** A person reads a fix up to this size. A larger fix gets the second agent review. */
const SMALL_FIX_LINES = 100;
/** A `low` PR is not larger than this. Docs and new tests have more room than code. */
const LOW_LIMIT = { code: { lines: 200, files: 8 }, other: { lines: 600, files: 25 } };
/** A PR with more lines of code than this is too large to review well or to undo. */
const CODE_LIMIT = 500;

const CHECKLISTS = '.agents/skills/review-pr/checklists/';
const starts =
  (...prefixes) =>
  (path) =>
    prefixes.some((prefix) => path.startsWith(prefix));

const TEST_FILE = [
  /\.(spec|test)\.(ts|tsx|js|jsx)$/,
  /\/Tests\/.*Tests\.cs$/,
  /\/tests\/(.*\/)?test_[^/]+\.py$/,
];
const isTest = (path) => TEST_FILE.some((pattern) => pattern.test(path));

/** Docs for people. A Markdown file that agents obey (AGENTS.md, plans) has no low rule. */
const isDoc = (path) =>
  /^(README\.md|docs\/(?!agent)[^/]+\.md)$/.test(path) ||
  /^(apps|libs)\/([^.][^/]*\/)*README\.md$/.test(path);

/** Files that a tool writes, or that only tests read. */
const isGenerated = (path) =>
  /(^|\/)(pnpm-lock\.yaml|uv\.lock|__snapshots__|fixtures|\.claude)(\/|$)|\.Designer\.cs$|ModelSnapshot\.cs$/.test(
    path,
  );

/** The lines that a reviewer must read as code. A deleted file and a binary file count as zero. */
const codeLines = (files) =>
  files
    .filter(({ path, status }) => status !== 'D' && !/\.md$/i.test(path))
    .filter(({ path }) => !isTest(path) && !isGenerated(path))
    .reduce((sum, { lines }) => sum + (lines || 0), 0);

/** Names that mean auth, permissions, money or personal data in any project. */
const SENSITIVE =
  /auth|log-?in|sign-?(in|up|out)|password|session|account|secur|secret|token|credential|permission|identity|role|staff|admin|consent|e-?mail|phone|cookie|erasure|privacy|legal|payment|billing|checkout|invoice|middleware|(^|[/.-])env([/.-]|$)/i;

/**
 * `guarded` rules also hold for docs and added tests. Those paths are agent instructions or
 * programs that CI and deploys run.
 */
const RULES = [
  {
    level: 'high',
    name: 'CI, deploy, hooks and the review rules',
    guarded: true,
    test: (p) =>
      starts(
        '.github/',
        '.husky/',
        '.agents/hooks/',
        '.agents/skills/review-pr/',
        '.agents/agents/pr-reviewer.md',
        '.claude/settings',
        '.claude/skills/review-pr/',
        '.claude/agents/pr-reviewer.md',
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
      )(p) ||
      ['.mcp.json', 'skaffold.yaml', 'REVIEW.md'].includes(p) ||
      /(^|\/)review\.json$/.test(p),
  },
  {
    level: 'high',
    name: 'secrets and production config',
    guarded: true,
    test: (p) =>
      /(^|\/)(\.env[^/]*|Dockerfile[^/]*|\.dockerignore|appsettings[^/]*\.json|next\.config\.[^/]+)$/i.test(
        p,
      ),
  },
  // The migrator runs every file in the directory, also one with a test name.
  {
    level: 'high',
    name: 'database migration',
    guarded: true,
    test: (p) => /\/migrations\//i.test(p),
  },
  {
    level: 'medium',
    name: 'instructions that agents obey',
    guarded: true,
    test: (p) =>
      /(^|\/)(\.agents|\.claude)\//.test(p) || /(^|\/)(AGENTS|CLAUDE)[^/]*\.md$/i.test(p),
  },
  { level: 'medium', name: 'workspace tools', guarded: true, test: starts('tools/') },
  {
    level: 'medium',
    name: 'dependencies',
    test: (p) =>
      /(^|\/)(package\.json|pnpm-lock\.yaml|pyproject\.toml|uv\.lock|Directory\.Packages\.props)$/.test(
        p,
      ),
  },
  { level: 'medium', name: 'server route', test: (p) => /\/api\//.test(p) },
  { level: 'medium', name: 'product spec or plan', test: (p) => /^([^/]+|docs\/.+)\.md$/.test(p) },
];

/** Which shared checklist a path needs. A project adds its own in review.json. */
const AREAS = [
  {
    read: 'security.md',
    test: (p) => (SENSITIVE.test(p) && !/\.md$/i.test(p)) || /gateway/i.test(p),
  },
  {
    read: 'data.md',
    test: (p) => /\/(migrations|db|jobs)\/|\.sql$|repositor|quer(y|ies)/i.test(p),
  },
  {
    read: 'api-contract.md',
    test: (p) =>
      /^libs\/|openapi|\/(api|routers?|routes|dtos|schemas|controllers)\/|\/routes?\./i.test(p),
  },
  { read: 'ui.md', test: (p) => /\.(tsx|jsx|css|scss)$/.test(p) && !isTest(p) },
  {
    read: 'infra.md',
    test: (p) =>
      starts('.github/', '.husky/', 'infra/', 'scripts/', 'tools/')(p) ||
      /(^|\/)(Dockerfile[^/]*|skaffold\.yaml|package\.json)$/.test(p),
  },
  {
    read: 'agent-rules.md',
    test: (p) =>
      starts('.agents/', '.claude/')(p) ||
      /(^|\/)(AGENTS|CLAUDE|REVIEW)\.md$|review\.json$/.test(p),
  },
];

const rank = (level) => LEVELS.indexOf(level);
const highest = (levels) => LEVELS[Math.max(...levels.map(rank))];

/**
 * One changed file: { path, status: A|M|D|T, oldMode, newMode, lines }. A rename is a D and an A.
 * `small` means: the project lets a small change here be low.
 */
function rateFile(file, projects) {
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

  const owned = projectOf(projects, path);
  const matches = RULES.filter((rule) => rule.test(path));
  const guarded = matches.some((rule) => rule.guarded);
  let small = false;

  if (!owned && !matches.length && !isDoc(path)) add('high', 'no rule for this path');
  else if (!guarded && isDoc(path)) add(status === 'D' ? 'medium' : 'low', 'docs for people');
  else if (!guarded && owned && isTest(path) && status === 'A') add('low', 'added test');
  else {
    for (const rule of matches) add(rule.level, rule.name);
    // A guide of a sensitive project is a guide, not sensitive code.
    if (owned && !/\.md$/i.test(path)) {
      const { project, inside } = owned;
      if (project.isHigh(inside)) add('high', `sensitive in ${project.dir}`);
      if (SENSITIVE.test(inside)) add('high', 'auth, permissions, money or personal data');
      if (!matches.length) add('medium', `code in ${project.dir}`);
      small = !matches.length && project.isLow(inside);
    } else if (!matches.length) add('medium', 'project document');
  }

  const level = highest(reasons.map((entry) => entry.level));
  return {
    path,
    level,
    small: small && level === 'medium',
    reason: reasons.find((entry) => entry.level === level).reason,
  };
}

/** The minimum level for a diff: { level, reasons: [{ level, reason, paths }], docsOnly }. */
function classify(files, projects) {
  if (!Array.isArray(files) || files.length === 0) {
    return {
      level: 'high',
      docsOnly: false,
      reasons: [{ level: 'high', reason: 'no readable diff', paths: [] }],
    };
  }
  const rated = files.map((file) => rateFile(file, projects));
  let level = highest(rated.map((file) => file.level));

  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  const hasCode = rated.some((file) => file.level !== 'low');
  const limit = hasCode ? LOW_LIMIT.code : LOW_LIMIT.other;
  const fits = lines <= limit.lines && files.length <= limit.files;
  const docsOnly = files.every((file) => isDoc(file.path));
  const touched = new Set(
    files
      .filter((file) => !isDoc(file.path))
      .map((file) => projectOf(projects, file.path)?.project.dir),
  );

  const reasons = [];
  if (
    level === 'medium' &&
    fits &&
    touched.size === 1 &&
    rated.every((f) => f.small || f.level === 'low')
  ) {
    level = 'low';
    reasons.push({
      level,
      reason: 'small change in a low-risk path',
      paths: files.map((f) => f.path),
    });
    return { level, reasons, docsOnly };
  }
  for (const { path, level: fileLevel, reason } of rated) {
    const known = reasons.find((entry) => entry.reason === reason && entry.level === fileLevel);
    if (known) known.paths.push(path);
    else reasons.push({ level: fileLevel, reason, paths: [path] });
  }
  if (level === 'low' && !fits) {
    level = 'medium';
    reasons.push({ level, reason: `large diff: ${files.length} files, ${lines} lines`, paths: [] });
  }
  if (level === 'low' && touched.size > 1) {
    level = 'medium';
    reasons.push({ level, reason: 'more than one project', paths: [...touched] });
  }
  reasons.sort((a, b) => rank(b.level) - rank(a.level));
  return { level, reasons, docsOnly };
}

/** What the reviewer must read for these files: { guides, docs, checklists }, from the repo root. */
function readingList(files, projects) {
  const guides = new Set(['REVIEW.md']);
  const docs = new Set();
  const checklists = new Set();
  for (const { path } of files) {
    for (const area of AREAS) if (area.test(path)) checklists.add(CHECKLISTS + area.read);
    const owned = projectOf(projects, path);
    if (!owned) continue;
    const { project, inside } = owned;
    guides.add(project.guide);
    project.docs.forEach((doc) => docs.add(doc));
    for (const entry of project.checklists) if (entry.test(inside)) checklists.add(entry.read);
  }
  return { guides: [...guides], docs: [...docs], checklists: [...checklists] };
}

const labelOf = (level) => `${LABEL_PREFIX}${level}`;
const isReviewLabel = (label) => String(label).startsWith(LABEL_PREFIX);
const levelOf = (label) => {
  const level = isReviewLabel(label) && label.slice(LABEL_PREFIX.length);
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

/** `REVIEW_AUTO_MERGE`. Only the exact value `low` merges. Every other value only observes. */
const autoMergeMode = (value) => (value === 'low' ? 'low' : 'observe');

const MARKER = /^<!-- pr-review:(record|answer) (\{[^\n]*\}) -->/;

const marker = (kind, data) => {
  // `--` closes an HTML comment, and a reviewer name can hold it.
  const json = JSON.stringify(data).replace(/-/g, '\\u002d');
  return `<!-- pr-review:${kind} ${json} -->`;
};

/** The reviews and answers on a PR, oldest first, from allowed authors: [{ kind, ...data }]. */
function readHistory(comments) {
  const history = [];
  for (const comment of comments) {
    if (!comment.user || !ALLOWED_AUTHORS.includes(comment.user.login)) continue;
    const match = MARKER.exec(comment.body || '');
    if (!match) continue;
    try {
      history.push({ ...JSON.parse(match[2]), kind: match[1] });
    } catch {
      // Not a marker.
    }
  }
  return history;
}

/** An update from the base branch changes the head but not the patch, so the review still holds. */
const covers = (record, { head, patch }) =>
  record.head === head || Boolean(patch && record.patch === patch);

/**
 * The one next step for a PR, and why: { step: review | fix | person | done, round, reason }.
 * `changedLines` counts the lines that the author pushed after the last review, or null.
 */
function nextStep({ level, head, patch, history, changedLines }) {
  const records = history.filter((entry) => entry.kind === 'record');
  const last = records[records.length - 1];
  const after = level === 'low' ? 'The workflow merges it.' : 'A person decides.';
  if (!last) return { step: 'review', round: 1, reason: 'No review yet.' };
  const current = covers(last, { head, patch });
  if (current && last.verdict === 'approve') return { step: 'done', reason: `Approved. ${after}` };
  if (records.length >= MAX_ROUNDS) {
    return { step: 'person', reason: `${MAX_ROUNDS} reviews are used. A person decides.` };
  }
  if (last.verdict === 'changes') {
    const answer = history.slice(history.indexOf(last)).find((entry) => entry.kind === 'answer');
    if (!answer) return { step: 'fix', reason: 'Findings wait for the author.' };
    if (answer.disputed) return { step: 'person', reason: 'The author disputes a finding.' };
    if (current) return { step: 'person', reason: 'The findings were answered without a change.' };
  }
  const secondReview = { step: 'review', round: records.length + 1 };
  if (level === 'low') return { ...secondReview, reason: 'No person reads this fix.' };
  if (!Number.isInteger(changedLines) || changedLines > SMALL_FIX_LINES) {
    return { ...secondReview, reason: `The new commits change over ${SMALL_FIX_LINES} lines.` };
  }
  return { step: 'person', reason: 'The fix is small. A person reads it.' };
}

/** Every reason not to merge a PR. An empty list means merge. */
function mergeBlockers(facts) {
  const { pr, level, docsOnly, patch, ciRuns, checks, status, behindBy, comments, reviews } = facts;
  const blockers = [];
  const need = (condition, reason) => {
    if (condition !== true) blockers.push(reason);
  };
  const head = pr.head || {};
  const base = pr.base || {};
  const labels = (pr.labels || []).map((label) => label.name);

  need(level === 'low', `level ${level} needs a person`);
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

  const history = readHistory(comments);
  const next = nextStep({ level, head: head.sha, patch, history, changedLines: null });
  need(next.step === 'done', `agent review: ${next.reason}`);
  need(
    !reviews.some((review) => review.state === 'CHANGES_REQUESTED'),
    'a review asks for changes',
  );
  return blockers;
}

module.exports = {
  LEVELS,
  BASE_BRANCH,
  RELEASE_BRANCHES,
  CODE_LIMIT,
  codeLines,
  MAX_ROUNDS,
  STOP_LABEL,
  rank,
  rateFile,
  classify,
  readingList,
  labelOf,
  levelOf,
  isReviewLabel,
  raisedLevels,
  effectiveLevel,
  autoMergeMode,
  marker,
  readHistory,
  nextStep,
  mergeBlockers,
};
