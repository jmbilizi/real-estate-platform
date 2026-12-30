/**
 * The changed files of a commit range, read from git and not from the PR files API: that API
 * stops at 3000 files and does not report file modes. Nothing in the range is checked out or run.
 */

const { createHash } = require('crypto');

const { run } = require('./gh-client');

function git(args, cwd) {
  const result = run('git', args, { cwd, maxBuffer: 256 * 1024 * 1024 });
  if (!result.success) throw new Error(`git ${args[0]} failed: ${result.stderr}`);
  return result.stdout;
}

/** Parses `git diff --raw -z` and `git diff --numstat -z`. Throws when the two disagree. */
function parseDiff(raw, numstat) {
  const lines = new Map();
  for (const entry of numstat.split('\0').filter(Boolean)) {
    const match = /^\s*(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(entry);
    if (!match) throw new Error('unreadable numstat');
    lines.set(match[3], match[1] === '-' ? NaN : Number(match[1]) + Number(match[2]));
  }
  const fields = raw.split('\0').filter(Boolean);
  const files = [];
  for (let i = 0; i < fields.length; i += 2) {
    const match = /^:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])$/.exec(fields[i]);
    const path = fields[i + 1];
    if (!match || !path || !lines.has(path)) throw new Error('unreadable diff');
    files.push({
      path,
      status: match[3],
      oldMode: match[1],
      newMode: match[2],
      lines: lines.get(path),
    });
  }
  if (files.length !== lines.size) throw new Error('unreadable diff');
  return files;
}

/**
 * `--no-renames` lists a rename as a deletion and an addition, so both paths are rated.
 * With more than one merge base, git compares with one of them, and that can hide a revert.
 */
function mergeBase(base, head, cwd) {
  const bases = git(['merge-base', '--all', base, head], cwd).split('\n');
  if (bases.length !== 1) throw new Error('more than one merge base');
  return bases[0];
}

const DIFF_OPTIONS = ['--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none'];

function changedFiles(base, head, cwd) {
  const from = mergeBase(base, head, cwd);
  const diff = (format) => git(['diff', format, '-z', ...DIFF_OPTIONS, from, head], cwd);
  return parseDiff(diff('--raw'), diff('--numstat'));
}

/**
 * A hash of what the PR changes. Blob ids and line numbers are left out, so an update from the
 * base branch keeps the hash. Any other edit, also one of white space, gives a new hash.
 */
function patchHash(base, head, cwd) {
  const from = mergeBase(base, head, cwd);
  const text = git(
    [
      'diff',
      '--binary',
      '--no-color',
      '--diff-algorithm=myers',
      '-U3',
      ...DIFF_OPTIONS,
      from,
      head,
    ],
    cwd,
  )
    .split('\n')
    .filter((line) => !/^index [0-9a-f]+\.\.[0-9a-f]+/.test(line))
    .map((line) => (line.startsWith('@@ ') ? '@@' : line))
    .join('\n');
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The lines that the author changed after `since`, without updates from the base branch. Null when
 * `since` is not in the history of `head`, for example after a rebase.
 */
function linesSince(since, head, cwd) {
  if (!run('git', ['merge-base', '--is-ancestor', since, head], { cwd }).success) return null;
  const text = git(
    ['log', '--first-parent', '--no-merges', '--format=', '--numstat', `${since}..${head}`],
    cwd,
  );
  return text.split('\n').reduce((sum, line) => {
    const [added, deleted] = line.split('\t').map(Number);
    return sum + (added || 0) + (deleted || 0);
  }, 0);
}

module.exports = { git, parseDiff, changedFiles, patchHash, linesSince };
