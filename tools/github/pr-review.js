#!/usr/bin/env node

/**
 * PR reviews (#1088). The rules are in lib/review-level.js, what is specific to a project is in its
 * review.json, and the process is in the `review-pr` skill.
 *
 *   pnpm run gh:pr:review -- classify [--base <ref>] [--head <ref>]    Rate a branch before the PR opens
 *   pnpm run gh:pr:review -- classify --last 60          Rate the last merged PRs. Writes nothing
 *   pnpm run gh:pr:review -- next --pr 42                Print the one next step for the PR
 *   pnpm run gh:pr:review -- record --pr 42 --head <sha> --file <review.json or -> \
 *       --reviewer "<agent, model>" --author "<agent, model>"      The reviewer only
 *   pnpm run gh:pr:review -- answer --pr 42 --file <answer.json or ->     The author only
 *   pnpm run gh:pr:review -- raise --pr 42 --level medium --reason "..."
 *   node tools/github/pr-review.js sweep                 The workflow only
 *
 * `record` refuses a review that `next` does not ask for, so a PR gets two reviews at most.
 * `sweep` labels each open PR and names at most one PR to merge. It does not merge.
 */

const fs = require('fs');
const path = require('path');

const {
  cliArgv,
  die,
  ensureGhReady,
  log,
  ok,
  requireConfig,
  run,
  warn,
} = require('./lib/gh-client');
const { parseArgs } = require('./lib/args');
const { git, changedFiles, patchHash, linesSince } = require('./lib/pr-diff');
const { loadProjects } = require('./lib/review-projects');
const findings = require('./lib/review-findings');
const rules = require('./lib/review-level');

const DEV = `origin/${rules.BASE_BRANCH}`;
const projectsHere = () => loadProjects(path.resolve(__dirname, '../..'));

/** Fetches the PR head and the branch that the PR goes to. Returns the local name of that branch. */
function fetchPr(number, baseRef) {
  const base = `refs/remotes/origin/${baseRef}`;
  const refs = [`+refs/heads/${baseRef}:${base}`, `refs/pull/${number}/head`];
  git(['fetch', '--quiet', '--no-tags', 'origin', ...refs]);
  return base;
}

/** `gh api`, but an error throws, so one bad PR cannot stop the sweep or pass as empty data. */
function ghApi(url, { method, body, paginate } = {}) {
  const args = ['api', url];
  if (paginate) args.push('--paginate', '--slurp');
  if (method) args.push('--method', method);
  if (body) args.push('--input', '-');
  const result = run('gh', args, {
    input: body && JSON.stringify(body),
    maxBuffer: 256 * 1024 * 1024,
  });
  if (!result.success) throw new Error(`gh api ${url}: ${result.stderr || result.stdout}`);
  if (method === 'DELETE') return null;
  const data = JSON.parse(result.stdout);
  return paginate ? data.flat() : data;
}

/** Leaves exactly one review label on the PR. */
function syncLabel(api, pr, level) {
  const wanted = rules.labelOf(level);
  const present = pr.labels.map((label) => label.name).filter(rules.isReviewLabel);
  if (!present.includes(wanted)) {
    api(`issues/${pr.number}/labels`, { method: 'POST', body: { labels: [wanted] } });
  }
  for (const name of present.filter((label) => label !== wanted)) {
    try {
      api(`issues/${pr.number}/labels/${encodeURIComponent(name)}`, { method: 'DELETE' });
    } catch (error) {
      // Someone removed it after the PR list was read.
      if (!/HTTP 404/.test(error.message)) throw error;
    }
  }
}

/** Reads the PR again, so the label, head and state are current when the decision is made. */
function gatherFacts(api, number, { sleep }) {
  let pr = api(`pulls/${number}`);
  // GitHub computes `mergeable` after the first read.
  for (let i = 0; i < 5 && pr.mergeable === null; i++) {
    sleep(2000);
    pr = api(`pulls/${number}`);
  }
  const sha = pr.head.sha;
  return {
    pr,
    ciRuns: api(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=20`)
      .workflow_runs,
    checks: api(`commits/${sha}/check-runs?per_page=100`, { paginate: true }).flatMap(
      (page) => page.check_runs,
    ),
    status: api(`commits/${sha}/status`),
    behindBy: api(`compare/${rules.BASE_BRANCH}...${sha}?per_page=1`).behind_by,
    comments: api(`issues/${number}/comments?per_page=100`, { paginate: true }),
    reviews: api(`pulls/${number}/reviews?per_page=100`, { paginate: true }),
    events: api(`issues/${number}/events?per_page=100`, { paginate: true }),
  };
}

/**
 * Labels every open PR and returns the first one that qualifies to merge, or null. A stacked PR is
 * rated against the branch that it goes to, and never qualifies.
 * One merge for each run: the next PR is then judged against the new dev.
 */
function sweep({ api, diffOf, projects, mode, sleep, report }) {
  const open = api('pulls?state=open&per_page=100', { paginate: true }).filter(
    (pr) => !rules.RELEASE_BRANCHES.includes(pr.base.ref),
  );
  let candidate = null;
  let failed = false;
  for (const listed of open) {
    const { number } = listed;
    try {
      const sha = listed.head.sha;
      let rating;
      let patch = null;
      try {
        const diff = diffOf(number, sha, listed.base.ref);
        rating = rules.classify(diff.files, projects);
        patch = diff.patch;
      } catch (error) {
        log(`#${number}: ${error.message}`);
        rating = rules.classify([], projects);
      }
      const events = api(`issues/${number}/events?per_page=100`, { paginate: true });
      const level = rules.effectiveLevel(rating.level, events);
      syncLabel(api, listed, level);

      let blockers = [`level ${level} needs a person`];
      if (level === 'low' && candidate) blockers = ['another PR merges first'];
      else if (level === 'low') {
        const facts = gatherFacts(api, number, { sleep });
        blockers = rules.mergeBlockers({
          ...facts,
          level: rules.effectiveLevel(rating.level, facts.events),
          docsOnly: rating.docsOnly,
          patch,
        });
        if (facts.pr.head.sha !== sha) blockers.push('a new push arrived');
        if (!blockers.length && mode === 'low') candidate = { number, sha };
      }
      report({ number, level, rating, blockers });
    } catch (error) {
      failed = true;
      report({ number, level: 'error', rating: null, blockers: [error.message] });
    }
  }
  return { candidate, failed };
}

function runSweep() {
  const repo = process.env.GITHUB_REPOSITORY;
  const mode = rules.autoMergeMode(process.env.REVIEW_AUTO_MERGE);
  const lines = [`Automatic merging: ${mode}`];
  const { candidate, failed } = sweep({
    api: (path, options) => ghApi(`repos/${repo}/${path}`, options),
    diffOf: (number, sha, baseRef) => {
      const base = fetchPr(number, baseRef);
      return { files: changedFiles(base, sha), patch: patchHash(base, sha) };
    },
    // The workflow checks out the default branch, so a PR cannot change its own rules.
    projects: projectsHere(),
    mode,
    sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
    report: ({ number, level, rating, blockers }) => {
      const why = rating ? rating.reasons[0].reason : 'not rated';
      const ready = mode === 'low' ? 'merges now' : 'would merge. Automatic merging is off';
      const next = blockers.length ? `waits: ${blockers.join('; ')}` : ready;
      lines.push(`#${number} ${level} (${why}). ${next}`);
    },
  });
  // Check names are PR text. The indent keeps them out of Markdown.
  const text = lines.map((line) => `    ${line.replace(/[\r\n]+/g, ' ')}`).join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
  if (candidate && process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `pr=${candidate.number}\nsha=${candidate.sha}\n`);
  }
  if (failed) process.exitCode = 1;
}

function printRating(title, { level, reasons }) {
  log(`${level.padEnd(8)} ${title}`);
  for (const entry of reasons) {
    const more = entry.paths.length > 3 ? ` and ${entry.paths.length - 3} more` : '';
    log(`  ${entry.level}: ${entry.reason}. ${entry.paths.slice(0, 3).join(', ')}${more}`);
  }
}

function logSize(files) {
  const lines = rules.codeLines(files);
  const text = `Size: ${lines} lines of code, without tests, docs and generated files`;
  if (lines <= rules.CODE_LIMIT) log(text);
  else
    warn(`${text}. The limit is ${rules.CODE_LIMIT}. Split the PR, or say in it why you cannot.`);
}

function classifyCommand(args) {
  const projects = projectsHere();
  if (!args.last) {
    const head = args.head || 'HEAD';
    const base = args.base || DEV;
    const files = changedFiles(base, head);
    printRating(`${base}...${head}`, rules.classify(files, projects));
    logSize(files);
    return;
  }
  const counts = Object.fromEntries(rules.LEVELS.map((level) => [level, 0]));
  const merges = git([
    'log',
    '--first-parent',
    '--merges',
    '--grep=^Merge pull request #',
    `--max-count=${Number(args.last)}`,
    '--format=%H %s %b%x00',
    DEV,
  ]);
  for (const line of merges.split('\0')) {
    const match = /^\s*([0-9a-f]{40}) Merge pull request #(\d+) from \S+\s*(.*)/.exec(line);
    if (!match) continue;
    let rating;
    try {
      rating = rules.classify(changedFiles(`${match[1]}^1`, `${match[1]}^2`), projects);
    } catch {
      rating = rules.classify([], projects);
    }
    counts[rating.level]++;
    printRating(`#${match[2]} ${match[3]}`, rating);
  }
  log(JSON.stringify(counts));
}

function raiseCommand(args) {
  if (!args.pr) die('--pr <number> is required');
  if (!rules.LEVELS.includes(args.level)) die(`--level must be: ${rules.LEVELS.join(' | ')}`);
  if (!args.reason) die('--reason "<text>" is required');
  const { owner, repo } = requireConfig();
  const target = `repos/${owner}/${repo}/issues/${Number(args.pr)}`;
  const names = ghApi(`${target}/labels`).map((label) => label.name);
  const now = names.map(rules.levelOf).filter(Boolean);
  if (now.some((level) => rules.rank(level) > rules.rank(args.level))) {
    die(`PR #${args.pr} is already above ${args.level}. This command cannot lower a level.`);
  }
  const label = rules.labelOf(args.level);
  const events = ghApi(`${target}/events?per_page=100`, { paginate: true });
  if (!names.includes(label) || !rules.raisedLevels(events).includes(args.level)) {
    // Set a label that the bot added again, so the event names a person.
    if (names.includes(label)) {
      ghApi(`${target}/labels/${encodeURIComponent(label)}`, { method: 'DELETE' });
    }
    ghApi(`${target}/labels`, { method: 'POST', body: { labels: [label] } });
  }
  ghApi(`${target}/comments`, {
    method: 'POST',
    body: { body: `Review level raised to \`${args.level}\`: ${args.reason}` },
  });
  ok(`PR #${args.pr}: ${label}`);
}

/** Everything that decides the next step for a PR, read from GitHub and git. Writes nothing. */
function readPr(number) {
  const { owner, repo } = requireConfig();
  const target = `repos/${owner}/${repo}`;
  const pr = ghApi(`${target}/pulls/${number}`);
  if (rules.RELEASE_BRANCHES.includes(pr.base.ref)) die(`PR #${number} is a release, not a change`);
  const head = pr.head.sha;
  const base = fetchPr(number, pr.base.ref);
  const files = changedFiles(base, head);
  const patch = patchHash(base, head);
  const projects = projectsHere();
  const rating = rules.classify(files, projects);
  const events = ghApi(`${target}/issues/${number}/events?per_page=100`, { paginate: true });
  const level = rules.effectiveLevel(rating.level, events);
  const comments = ghApi(`${target}/issues/${number}/comments?per_page=100`, { paginate: true });
  const history = rules.readHistory(comments);
  const last = history.filter((entry) => entry.kind === 'record').pop();
  const changedLines = last ? linesSince(last.head, head) : null;
  const next = rules.nextStep({
    level,
    head,
    patch,
    history,
    changedLines,
  });
  return { target, number, base, head, patch, files, projects, rating, level, last, next };
}

function nextCommand(args) {
  const pr = readPr(prNumber(args));
  const { step, round, reason } = pr.next;
  log(`PR #${pr.number} at ${pr.head}`);
  log(`Level: ${pr.level} (${pr.rating.reasons[0].reason})`);
  logSize(pr.files);
  log(`Next: ${step}${round ? ` ${round} of ${rules.MAX_ROUNDS}` : ''}. ${reason}`);
  if (step !== 'review') return;
  // The log leaves out what the author merged from the base branch after the first review.
  const diff =
    round > 1 && linesSince(pr.last.head, pr.head) !== null
      ? `git log -p --first-parent --no-merges ${pr.last.head}..${pr.head}`
      : `git diff ${pr.base}...${pr.head}`;
  const reading = rules.readingList(pr.files, pr.projects);
  log(`Diff: ${diff}`);
  if (round > 1) log('Scope: the fix only. Check each answered finding and what the fix breaks.');
  log(`Read first: ${reading.guides.join(', ')}`);
  if (reading.docs.length) log(`Project docs: ${reading.docs.join(', ')}`);
  log(`Checklists: ${reading.checklists.join(', ') || 'none'}`);
}

const prNumber = (args) => {
  if (!/^\d+$/.test(args.pr || '')) die('--pr <number> is required');
  return Number(args.pr);
};

const readInput = (args) => {
  if (!args.file) die('--file <path or -> is required');
  return fs.readFileSync(args.file === '-' ? 0 : args.file, 'utf-8');
};

function postComment({ target, number }, body) {
  const url = `${target}/issues/${number}/comments`;
  ok(`Posted: ${ghApi(url, { method: 'POST', body: { body } }).html_url}`);
}

function recordCommand(args) {
  for (const key of ['head', 'reviewer', 'author']) if (!args[key]) die(`--${key} is required`);
  if (args.reviewer === args.author) die('The reviewer must not be the author');
  const pr = readPr(prNumber(args));
  if (args.head !== pr.head) {
    die(`The PR head is ${pr.head}. The review read ${args.head}. Review the new commits first.`);
  }
  if (pr.next.step !== 'review') die(`No review is due. ${pr.next.reason}`);
  const { head, patch } = pr;
  const { round } = pr.next;
  const review = findings.parseReview(readInput(args), round);
  // The raise goes first. A failure after it leaves the PR stricter, not looser.
  if (review.raise && rules.rank(review.raise.level) > rules.rank(pr.level)) {
    raiseCommand({ pr: args.pr, ...review.raise });
  }
  const { reviewer, author } = args;
  postComment(pr, findings.renderReview(review, { head, patch, round, reviewer, author }));
  // The end of CI starts the workflow. Start it here only when CI ended before the review.
  const { workflow_runs: ciRuns } = ghApi(
    `${pr.target}/actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=1`,
  );
  if (!ciRuns.length || ciRuns[0].status !== 'completed') return;
  const started = run('gh', ['workflow', 'run', 'pr-review.yml', '--repo', pr.target.slice(6)]);
  if (!started.success) warn(`PR Review Level did not start: ${started.stderr}`);
}

function answerCommand(args) {
  const pr = readPr(prNumber(args));
  if (!pr.last || pr.last.verdict !== 'changes') die('No review on this PR waits for an answer.');
  const answers = findings.parseAnswer(readInput(args), pr.last);
  postComment(pr, findings.renderAnswer(answers, { head: pr.head, round: pr.last.round }));
  nextCommand(args);
}

function main() {
  let args;
  try {
    args = parseArgs(cliArgv(), { positionals: true });
  } catch (error) {
    die(error.message);
  }
  const command = args._[0];
  if (command === 'classify') return classifyCommand(args);
  if (command === 'sweep') return runSweep();
  ensureGhReady();
  if (command === 'next') return nextCommand(args);
  if (command === 'answer') return answerCommand(args);
  if (command === 'raise') return raiseCommand(args);
  if (command === 'record') return recordCommand(args);
  return die('Use: classify | next | record | answer | raise');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    die(error.message);
  }
}

module.exports = { sweep, syncLabel };
