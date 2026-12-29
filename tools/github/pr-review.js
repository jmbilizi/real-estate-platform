#!/usr/bin/env node

/**
 * PR review levels (#1088). The rules are in lib/review-level.js. The process is in the
 * `review-pr` skill.
 *
 *   pnpm run gh:pr:review -- classify [--head <ref>]     Rate a branch before the PR opens
 *   pnpm run gh:pr:review -- classify --last 60          Rate the last merged PRs. Writes nothing
 *   pnpm run gh:pr:review -- raise --pr 42 --level high --reason "..."
 *   pnpm run gh:pr:review -- record --pr 42 --head <sha> --verdict approve|changes \
 *       --reviewer "<agent, model>" --author "<agent, model>" --body-file ./review.md
 *   node tools/github/pr-review.js sweep                 The workflow only
 *
 * `sweep` labels each open PR and names at most one PR to merge. It does not merge.
 */

const fs = require('fs');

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
const { readBodyFile } = require('./comment');
const { git, changedFiles } = require('./lib/pr-diff');
const rules = require('./lib/review-level');

/** `gh api`, but an error throws, so one bad PR cannot stop the sweep or pass as empty data. */
function ghApi(path, { method, body, paginate } = {}) {
  const args = ['api', path];
  if (paginate) args.push('--paginate', '--slurp');
  if (method) args.push('--method', method);
  if (body) args.push('--input', '-');
  const result = run('gh', args, {
    input: body && JSON.stringify(body),
    maxBuffer: 256 * 1024 * 1024,
  });
  if (!result.success) throw new Error(`gh api ${path}: ${result.stderr || result.stdout}`);
  if (method === 'DELETE') return null;
  const data = JSON.parse(result.stdout);
  return paginate ? data.flat() : data;
}

/** Leaves exactly one review label on the PR. */
function syncLabel(api, pr, level) {
  const wanted = rules.labelOf(level);
  const present = pr.labels.map((label) => label.name).filter((name) => rules.levelOf(name));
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
 * Labels every open PR to dev and returns the first one that qualifies to merge, or null.
 * One merge for each run: the next PR is then judged against the new dev.
 */
function sweep({ api, filesOf, mode, sleep, report }) {
  const open = api(`pulls?state=open&base=${rules.BASE_BRANCH}&per_page=100`, { paginate: true });
  let candidate = null;
  let failed = false;
  for (const listed of open) {
    const { number } = listed;
    try {
      const sha = listed.head.sha;
      let rating;
      try {
        rating = rules.classify(filesOf(number, sha));
      } catch (error) {
        log(`#${number}: ${error.message}`);
        rating = rules.classify([]);
      }
      const events = api(`issues/${number}/events?per_page=100`, { paginate: true });
      const level = rules.effectiveLevel(rating.level, events);
      syncLabel(api, listed, level);

      let blockers = [`level ${level} needs a person`];
      const mayMerge = level === 'low' || (level === 'medium' && mode === 'medium');
      if (mode === 'off') blockers = ['automatic merging is off'];
      else if (mayMerge && candidate) blockers = ['another PR merges first'];
      else if (mayMerge) {
        const facts = gatherFacts(api, number, { sleep });
        blockers = rules.mergeBlockers({
          ...facts,
          level: rules.effectiveLevel(rating.level, facts.events),
          docsOnly: rating.docsOnly,
          mode,
        });
        if (facts.pr.head.sha !== sha) blockers.push('a new push arrived');
        if (!blockers.length) candidate = { number, sha };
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
    filesOf: (number, sha) => {
      git(['fetch', '--quiet', '--no-tags', 'origin', `refs/pull/${number}/head`]);
      return changedFiles(`origin/${rules.BASE_BRANCH}`, sha);
    },
    mode,
    sleep: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
    report: ({ number, level, rating, blockers }) => {
      const why = rating ? rating.reasons[0].reason : 'not rated';
      const next = blockers.length ? `waits: ${blockers.join('; ')}` : 'merges now';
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

function classifyCommand(args) {
  const devRef = `origin/${rules.BASE_BRANCH}`;
  if (!args.last) {
    const head = args.head || 'HEAD';
    printRating(`${devRef}...${head}`, rules.classify(changedFiles(devRef, head)));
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
    devRef,
  ]);
  for (const line of merges.split('\0')) {
    const match = /^\s*([0-9a-f]{40}) Merge pull request #(\d+) from \S+\s*(.*)/.exec(line);
    if (!match) continue;
    let rating;
    try {
      rating = rules.classify(changedFiles(`${match[1]}^1`, `${match[1]}^2`));
    } catch {
      rating = rules.classify([]);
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

function recordCommand(args) {
  for (const key of ['pr', 'head', 'verdict', 'reviewer', 'author', 'body-file']) {
    if (!args[key]) die(`--${key} is required`);
  }
  if (!rules.VERDICTS.includes(args.verdict)) die(`--verdict: ${rules.VERDICTS.join(' | ')}`);
  if (args.reviewer === args.author) die('The reviewer must not be the author');
  let review;
  try {
    review = readBodyFile(args['body-file']);
  } catch (error) {
    die(error.message);
  }
  const { owner, repo } = requireConfig();
  const target = `repos/${owner}/${repo}`;
  const head = ghApi(`${target}/pulls/${Number(args.pr)}`).head.sha;
  if (args.head !== head) {
    die(`The PR head is ${head}. The review read ${args.head}. Review the new commits first.`);
  }
  const { verdict, reviewer, author } = args;
  const body = [
    rules.recordMarker({ head, verdict, reviewer, author }),
    `**Agent review of ${head}: ${verdict}**`,
    `Reviewer: ${reviewer}. Author: ${author}.`,
    review,
  ].join('\n\n');
  const comment = ghApi(`${target}/issues/${Number(args.pr)}/comments`, {
    method: 'POST',
    body: { body },
  });
  ok(`Recorded: ${comment.html_url}`);
  // The comment starts no workflow, and CI may have finished before the review.
  const started = run('gh', ['workflow', 'run', 'pr-review.yml', '--repo', `${owner}/${repo}`]);
  if (!started.success) warn(`PR Review Level did not start: ${started.stderr}`);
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
  if (command === 'raise') return raiseCommand(args);
  if (command === 'record') return recordCommand(args);
  return die('Use: classify | raise | record');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    die(error.message);
  }
}

module.exports = { sweep, syncLabel };
