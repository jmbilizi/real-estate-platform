/**
 * The changed files of a commit range, read from git and not from the PR files API: that API
 * stops at 3000 files and does not report file modes. Nothing in the range is checked out or run.
 */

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
function changedFiles(base, head, cwd) {
  const bases = git(['merge-base', '--all', base, head], cwd).split('\n');
  if (bases.length !== 1) throw new Error('more than one merge base');
  const diff = (format) =>
    git(
      [
        'diff',
        format,
        '-z',
        '--no-renames',
        '--no-ext-diff',
        '--no-textconv',
        '--ignore-submodules=none',
        bases[0],
        head,
      ],
      cwd,
    );
  return parseDiff(diff('--raw'), diff('--numstat'));
}

module.exports = { git, parseDiff, changedFiles };
