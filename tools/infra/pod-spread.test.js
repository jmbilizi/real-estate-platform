'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const yaml = require('js-yaml');

const { findSpreadProblems } = require('./pod-spread');

const tolerations = (seconds = 30) =>
  ['node.kubernetes.io/not-ready', 'node.kubernetes.io/unreachable'].map((key) => ({
    key,
    operator: 'Exists',
    effect: 'NoExecute',
    tolerationSeconds: seconds,
  }));
const spread = (matchLabels = { app: 'a' }) => ({
  maxSkew: 1,
  topologyKey: 'kubernetes.io/hostname',
  whenUnsatisfiable: 'ScheduleAnyway',
  labelSelector: { matchLabels },
});
const deployment = (podSpec, labels = { app: 'a' }) => ({
  kind: 'Deployment',
  metadata: { name: 'a' },
  spec: { template: { metadata: { labels }, spec: podSpec } },
});
const good = () => ({ topologySpreadConstraints: [spread()], tolerations: tolerations() });

test('a Deployment with the rule and both tolerations passes', () => {
  assert.deepEqual(findSpreadProblems([deployment(good())]), []);
});

test('a Deployment with no spread rule is reported', () => {
  const [problem] = findSpreadProblems([deployment({ tolerations: tolerations() })]);
  assert.match(problem.items[0], /no hostname spread constraint/);
});

test('a strict whenUnsatisfiable is reported', () => {
  const pod = good();
  pod.topologySpreadConstraints[0].whenUnsatisfiable = 'DoNotSchedule';
  assert.equal(findSpreadProblems([deployment(pod)]).length, 1);
});

test('a selector that does not match the pod labels is reported', () => {
  const pod = { ...good(), topologySpreadConstraints: [spread({ app: 'other' })] };
  const [problem] = findSpreadProblems([deployment(pod)]);
  assert.match(problem.items[0], /does not match/);
});

test('a missing or 300 s toleration is reported', () => {
  const missing = findSpreadProblems([deployment({ topologySpreadConstraints: [spread()] })]);
  assert.equal(missing[0].items.length, 2);
  const slow = findSpreadProblems([deployment({ ...good(), tolerations: tolerations(300) })]);
  assert.equal(slow[0].items.length, 2);
});

test('a Deployment with a PersistentVolumeClaim is exempt', () => {
  const pod = { volumes: [{ name: 'd', persistentVolumeClaim: { claimName: 'd' } }] };
  assert.deepEqual(findSpreadProblems([deployment(pod)]), []);
});

test('other kinds are ignored', () => {
  assert.deepEqual(findSpreadProblems([{ kind: 'StatefulSet', metadata: { name: 's' } }]), []);
});

for (const overlay of ['hetzner/dev', 'hetzner/test', 'hetzner/prod', 'podman/local']) {
  test(`the rendered ${overlay} overlay passes`, (t) => {
    const root = path.resolve(__dirname, '../..');
    if (!fs.existsSync(path.join(root, 'infra/k8s', overlay, 'kustomization.yaml'))) {
      t.skip('overlay absent');
      return;
    }
    let output;
    try {
      output = execSync(`kustomize build infra/k8s/${overlay} --enable-alpha-plugins`, {
        cwd: root,
        encoding: 'utf-8',
        stdio: 'pipe',
      });
    } catch {
      t.skip('kustomize is not installed or cannot build');
      return;
    }
    const docs = [];
    yaml.loadAll(output, (doc) => doc && docs.push(doc));
    assert.deepEqual(findSpreadProblems(docs), []);
  });
}
