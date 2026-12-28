'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HOOK = path.join(__dirname, 'enforce-pnpm-wrappers.js');

function runHook(cwd, projectDir, nxRoot) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: projectDir };
  delete env.NX_WORKSPACE_ROOT_PATH;
  if (nxRoot) env.NX_WORKSPACE_ROOT_PATH = nxRoot;
  return spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ cwd, tool_input: { command: 'pnpm exec nx test foo' } }),
    env,
    encoding: 'utf8',
  });
}

test('nx root override is judged against the payload cwd, not CLAUDE_PROJECT_DIR', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'nx-hook-'));
  const primary = path.join(base, 'primary');
  const worktree = path.join(primary, '.claude', 'worktrees', 'lane');
  fs.mkdirSync(worktree, { recursive: true });
  fs.writeFileSync(path.join(primary, 'nx.json'), '{}');
  fs.writeFileSync(path.join(worktree, 'nx.json'), '{}');
  try {
    const blocked = runHook(worktree, primary, primary);
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /NX_WORKSPACE_ROOT_PATH points at/);
    assert.equal(runHook(worktree, primary, worktree).status, 0);
    assert.equal(runHook(worktree, primary, undefined).status, 0);
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
