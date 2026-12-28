'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { checkNxRootMismatch, findWorkspaceRoot } = require('./root-guard');

function tree() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-root-guard-'));
  const primary = path.join(base, 'primary');
  const worktree = path.join(primary, '.claude', 'worktrees', 'lane');
  const sub = path.join(worktree, 'apps', 'x');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(primary, 'nx.json'), '{}');
  fs.writeFileSync(path.join(worktree, 'nx.json'), '{}');
  return { base, primary, worktree, sub };
}

test('findWorkspaceRoot picks the nearest nx.json, not the primary above', () => {
  const t = tree();
  assert.equal(findWorkspaceRoot(t.sub), t.worktree);
  fs.rmSync(t.base, { recursive: true, force: true });
});

test('no override is safe', () => {
  const t = tree();
  assert.equal(checkNxRootMismatch(undefined, t.worktree), null);
  fs.rmSync(t.base, { recursive: true, force: true });
});

test('override equal to the worktree is safe', () => {
  const t = tree();
  assert.equal(checkNxRootMismatch(t.worktree, t.sub), null);
  fs.rmSync(t.base, { recursive: true, force: true });
});

test('override naming the primary checkout from a worktree fails loudly', () => {
  const t = tree();
  const message = checkNxRootMismatch(t.primary, t.sub);
  assert.match(message, /NX_WORKSPACE_ROOT_PATH points at/);
  assert.ok(message.includes(t.worktree));
  fs.rmSync(t.base, { recursive: true, force: true });
});

test('a directory with no nx.json above it is not judged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-root-guard-none-'));
  assert.equal(checkNxRootMismatch('/somewhere', dir), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
