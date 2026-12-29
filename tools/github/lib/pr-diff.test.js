const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { changedFiles, patchHash, linesSince } = require('./pr-diff');

function repo(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-diff-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  // A git hook that runs this suite sets GIT_DIR, which would point at the real repo.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const git = (...args) =>
    execFileSync(
      'git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
      { cwd, env, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();
  const commit = (files) => {
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(cwd, name), text);
    git('add', '-A');
    git('commit', '--quiet', '--no-verify', '-m', 'x');
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  return { cwd, git, commit };
}

test('changedFiles: lists both paths of a rename and the mode of each entry', (t) => {
  const { cwd, git, commit } = repo(t);
  const base = commit({ 'a.md': 'same text\n' });
  git('mv', 'a.md', 'b.md');
  git('update-index', '--chmod=+x', 'b.md');
  git('commit', '--quiet', '--no-verify', '-m', 'x');
  assert.deepEqual(changedFiles(base, git('rev-parse', 'HEAD'), cwd), [
    { path: 'a.md', status: 'D', oldMode: '100644', newMode: '000000', lines: 1 },
    { path: 'b.md', status: 'A', oldMode: '000000', newMode: '100755', lines: 1 },
  ]);
});

test('patchHash: a stacked PR keeps it when its parent merges and it moves to dev', (t) => {
  const { cwd, git, commit } = repo(t);
  commit({ root: '1' });
  git('checkout', '--quiet', '-b', 'parent');
  commit({ parent: '1' });
  git('checkout', '--quiet', '-b', 'child');
  const child = commit({ child: '1' });
  const stacked = patchHash('parent', child, cwd);
  git('checkout', '--quiet', 'main');
  commit({ other: '1' });
  git('merge', '--quiet', '--no-ff', '-m', 'x', 'parent');
  assert.equal(patchHash('main', child, cwd), stacked);
  assert.deepEqual(
    changedFiles('main', child, cwd).map((file) => file.path),
    ['child'],
  );
});

test('changedFiles: refuses a range with two merge bases', (t) => {
  const { cwd, git, commit } = repo(t);
  commit({ root: '1' });
  git('checkout', '--quiet', '-b', 'side');
  const side = commit({ side: '1' });
  git('checkout', '--quiet', 'main');
  const main = commit({ main: '1' });
  git('merge', '--quiet', '--no-verify', '-m', 'x', side);
  git('checkout', '--quiet', 'side');
  git('merge', '--quiet', '--no-verify', '-m', 'x', main);
  assert.throws(() => changedFiles('main', 'side', cwd), /merge base/);
});

test('patchHash: an update from the base keeps it, and any edit of the PR changes it', (t) => {
  const { cwd, git, commit } = repo(t);
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const text = (edit = {}) => lines.map((line, i) => edit[i] ?? line).join('\n');
  commit({ 'a.txt': text() });
  git('checkout', '--quiet', '-b', 'pr');
  const reviewed = commit({ 'a.txt': text({ 25: 'changed' }) });
  const hash = patchHash('main', 'pr', cwd);

  git('checkout', '--quiet', 'main');
  commit({ 'a.txt': `new first line\n${text()}`, 'b.txt': 'other work' });
  git('checkout', '--quiet', 'pr');
  git('merge', '--quiet', '--no-verify', '-m', 'x', 'main');
  assert.equal(patchHash('main', 'pr', cwd), hash);
  assert.equal(linesSince(reviewed, 'pr', cwd), 0);

  commit({ 'a.txt': `new first line\n${text({ 25: 'changed ' })}` });
  assert.notEqual(patchHash('main', 'pr', cwd), hash);
  assert.equal(linesSince(reviewed, 'pr', cwd), 2);
  assert.equal(linesSince('main', reviewed, cwd), null);
});
