'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { verdict, hasFailedWorkloads } = require('./rollout-verdict');

const SCRIPT = path.join(__dirname, 'rollout-verdict.js');

// [failedWorkloads, pvcCleanupRan, rolloutSuccess, expected failed]
const TABLE = [
  [false, '', 'true', false],
  [false, '', 'false', true],
  [false, '', '', true],
  [true, '', 'true', true],
  [true, '', 'false', true],
  [false, 'true', '', false],
  [false, 'true', 'true', false],
  [true, 'true', '', true],
  [true, 'true', 'true', true],
];

for (const [failedWorkloads, pvcCleanupRan, rolloutSuccess, expected] of TABLE) {
  test(`verdict failed=${expected} for file=${failedWorkloads} pvc=${pvcCleanupRan || '-'} rollout=${rolloutSuccess || '-'}`, () => {
    assert.equal(verdict({ failedWorkloads, pvcCleanupRan, rolloutSuccess }), expected);
  });
}

function run(content, pvc, rollout) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verdict-'));
  const file = path.join(dir, 'failed-workloads.txt');
  if (content !== null) fs.writeFileSync(file, content);
  const r = spawnSync(
    process.execPath,
    [SCRIPT, '--failed-file', file, '--pvc-cleanup-ran', pvc, '--rollout-success', rollout],
    { encoding: 'utf8' },
  );
  fs.rmSync(dir, { recursive: true, force: true });
  return r;
}

test('CLI: failed workload after PVC cleanup fails the deploy', () => {
  assert.equal(run('StatefulSet|default|jaeger\n', 'true', '').stdout.trim(), 'failed=true');
});

test('CLI: missing failed-workloads.txt after PVC cleanup stays green', () => {
  assert.equal(run(null, 'true', '').stdout.trim(), 'failed=false');
});

test('CLI: empty file with a successful rollout stays green', () => {
  assert.equal(run('', '', 'true').stdout.trim(), 'failed=false');
});

test('CLI: a failed rollout wait fails the deploy', () => {
  assert.equal(run('', '', 'false').stdout.trim(), 'failed=true');
});

test('CLI: missing --failed-file exits non-zero with no verdict line', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.equal(r.stdout, '');
});

test('hasFailedWorkloads rethrows errors other than a missing file', () => {
  assert.throws(() => hasFailedWorkloads(path.join(__filename, 'x')), { code: 'ENOTDIR' });
});
