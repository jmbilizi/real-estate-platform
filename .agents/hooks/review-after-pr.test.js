const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { spawnSync } = require('child_process');

const { openedPr } = require('./review-after-pr');

const URL = 'https://github.com/o/r/pull/42\n';
const call = (command, stdout = URL) => ({ tool_input: { command }, tool_response: { stdout } });

test('finds the PR that gh pr create opened', () => {
  assert.equal(openedPr(call('gh pr create --title x')), 42);
  assert.equal(openedPr(call('git push && GH_TOKEN=x gh pr create \\\n --title x')), 42);
  assert.equal(openedPr({ tool_input: { command: 'gh pr create' }, tool_response: URL }), 42);
});

test('stays silent for a failed create and for other commands', () => {
  assert.equal(openedPr(call('gh pr create', 'error: no commits')), null);
  assert.equal(openedPr(call('gh pr view 42')), null);
  assert.equal(openedPr(call('git commit -m "use gh pr create"')), null);
  assert.equal(openedPr({}), null);
});

test('prints the next command on stderr, and never fails on bad input', () => {
  const run = (input) =>
    spawnSync(process.execPath, [path.join(__dirname, 'review-after-pr.js')], {
      input,
      encoding: 'utf-8',
    });
  const opened = run(JSON.stringify(call('gh pr create')));
  assert.equal(opened.status, 2);
  assert.match(opened.stderr, /next --pr 42/);
  assert.equal(run('not json').status, 0);
  assert.equal(run(JSON.stringify(call('ls'))).status, 0);
});
