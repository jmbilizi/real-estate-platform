'use strict';

/**
 * Detect an `NX_WORKSPACE_ROOT_PATH` that names a tree other than the one the command runs in.
 * Nx obeys the variable over `process.cwd()`, so `nx test` in a worktree then reads the primary
 * checkout and reports a pass for code it never read (#318).
 */

const fs = require('node:fs');
const path = require('node:path');

function normalize(p) {
  let resolved = path.resolve(p);
  try {
    resolved = fs.realpathSync.native(resolved);
  } catch {
    // Path absent: compare the resolved text.
  }
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Walk up from `start` to the nearest directory holding `nx.json`. Return null if none. */
function findWorkspaceRoot(start) {
  let dir = path.resolve(start);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'nx.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * @param {string | undefined} nxRoot value of NX_WORKSPACE_ROOT_PATH
 * @param {string} cwd directory the command runs in
 * @returns {string | null} an error message, or null when the root is safe
 */
function checkNxRootMismatch(nxRoot, cwd) {
  if (!nxRoot) return null;
  const actual = findWorkspaceRoot(cwd);
  if (!actual || normalize(actual) === normalize(nxRoot)) return null;
  return (
    `NX_WORKSPACE_ROOT_PATH points at ${nxRoot}, but this command runs in ${actual}. ` +
    'nx would validate the wrong tree and can report a pass for code it never read. ' +
    `Unset NX_WORKSPACE_ROOT_PATH or set it to "${actual}", then run again.`
  );
}

module.exports = { checkNxRootMismatch, findWorkspaceRoot };
