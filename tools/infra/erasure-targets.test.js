'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

/**
 * Account deletion (#1090, #1139). A service that account-service may reach holds account data, so
 * its NetworkPolicy marks it. When an environment runs such a service, account-service must call it
 * on a deletion. The opposite is also a fault: a target that is switched off never answers.
 */
const ROOT = path.join(__dirname, '../..');
const K8S = path.join(ROOT, 'infra/k8s');
const DEFAULT_TARGETS = [
  { Name: 'property-service', BaseUrl: 'http://property-service-svc:3002/' },
];

const load = (file) => yaml.load(fs.readFileSync(file, 'utf8'));

const holdsAccountData = fs
  .readdirSync(path.join(K8S, 'base/networkpolicies'))
  .filter((file) => file.endsWith('.networkpolicy.yaml'))
  .map((file) => load(path.join(K8S, 'base/networkpolicies', file)))
  .filter((policy) =>
    (policy.spec.ingress ?? [])
      .flatMap((rule) => rule.from ?? [])
      .some((from) => from.podSelector?.matchLabels?.app === 'account-service'),
  )
  .map((policy) => policy.spec.podSelector.matchLabels.app);

function targetsOf(environment) {
  const patch = load(
    path.join(K8S, `hetzner/${environment}/patches/deployments/account-service.deployment.yaml`),
  );
  const api = patch.spec.template.spec.containers.find((container) => container.name === 'api');
  const targets = [];
  for (const { name, value } of api.env ?? []) {
    const match = /^AccountErasure__Targets__(\d+)__(Name|BaseUrl)$/.exec(name);
    if (match) (targets[Number(match[1])] ??= {})[match[2]] = value;
  }
  return targets.length > 0 ? targets : DEFAULT_TARGETS;
}

const { environments } = load(path.join(ROOT, 'infra/deploy-control.yaml'));

test('the policies name property-service and services-service as holders of account data', () => {
  assert.ok(holdsAccountData.includes('property-service'));
  assert.ok(holdsAccountData.includes('services-service'));
});

// An environment that does not run account-service deletes no account.
const active = Object.keys(environments).filter(
  (name) => environments[name].services['account-service']?.enabled === true,
);

for (const environment of active) {
  test(`${environment}: account deletion calls each running service that holds account data`, () => {
    const running = holdsAccountData.filter(
      (name) => environments[environment].services[name]?.enabled === true,
    );
    assert.deepEqual(
      targetsOf(environment)
        .map((target) => target.Name)
        .sort(),
      running.sort(),
    );
  });

  test(`${environment}: each target address is the Service and port of its name`, () => {
    for (const { Name, BaseUrl } of targetsOf(environment)) {
      const service = load(path.join(K8S, `base/services/${Name}.service.yaml`));
      assert.equal(
        BaseUrl,
        `http://${service.metadata.name}:${service.spec.ports[0].port}/`,
        `${environment} ${Name}`,
      );
    }
  });
}
