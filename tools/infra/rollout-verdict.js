'use strict';

/**
 * Decides whether a deploy failed (#320). "Conditional rollback" and "Mark failure" both gate on it.
 *
 * A deploy failed when failed-workloads.txt has content. The StatefulSet restart step writes
 * that file before PVC cleanup's skip decision matters, so it counts even after a PVC cleanup.
 * Without a PVC cleanup, the rollout wait step also decides: any value but `true` is a failure.
 * With a PVC cleanup the wait step is skipped, so its empty output is not a failure.
 *
 * Usage: node rollout-verdict.js --failed-file <f> --pvc-cleanup-ran <v> --rollout-success <v>
 * Output: one line, `failed=true` or `failed=false`.
 */

const fs = require('node:fs');

function hasFailedWorkloads(file) {
  try {
    return fs.statSync(file).size > 0;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

function verdict({ failedWorkloads, pvcCleanupRan, rolloutSuccess }) {
  if (failedWorkloads) return true;
  if (pvcCleanupRan === 'true') return false;
  return rolloutSuccess !== 'true';
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const get = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? (args[i + 1] ?? '') : '';
  };
  const failedFile = get('failed-file');
  if (!failedFile) {
    console.error('rollout-verdict: --failed-file is required');
    process.exit(2);
  }
  const failed = verdict({
    failedWorkloads: hasFailedWorkloads(failedFile),
    pvcCleanupRan: get('pvc-cleanup-ran'),
    rolloutSuccess: get('rollout-success'),
  });
  console.log(`failed=${failed}`);
}

module.exports = { verdict, hasFailedWorkloads };
