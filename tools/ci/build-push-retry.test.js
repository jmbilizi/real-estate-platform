'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const action = yaml.load(
  fs.readFileSync(
    path.join(__dirname, '../../.github/actions/build-push-image/action.yml'),
    'utf8',
  ),
);
const step = (id) => action.runs.steps.find((candidate) => candidate.id === id);

test('the second attempt builds and pushes the same image as the first', () => {
  assert.equal(step('retry').uses, step('build').uses);
  assert.deepEqual(step('retry').with, step('build').with);
});

test('the first failure is ignored only for a push, and the second failure fails the job', () => {
  assert.equal(step('build')['continue-on-error'], "${{ inputs.push == 'true' }}");
  assert.equal(step('retry').if, "steps.build.outcome == 'failure'");
  assert.equal(step('retry')['continue-on-error'], undefined);
});

test('the reported digest is the one of the attempt that pushed', () => {
  assert.equal(
    action.outputs.digest.value,
    '${{ steps.retry.outputs.digest || steps.build.outputs.digest }}',
  );
});
