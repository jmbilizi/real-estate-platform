'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  check,
  clusterIsAbsent,
  dispatch,
  parseKubeconfigCertificates,
  parseNodeCertificates,
  parseNodes,
  redact,
  renew,
  renewScript,
} = require('./k3s-certificates');

const DAY = 24 * 60 * 60 * 1000;
// Public test certificates. LEAF expires on 2027-12-29T00:29:20Z, CA in 2036.
const LEAF_EXPIRES = Date.UTC(2027, 11, 29, 0, 29, 20);
const LEAF = `-----BEGIN CERTIFICATE-----
MIIBGzCBwqADAgECAgkAgYR2d13YkJQwCgYIKoZIzj0EAwIwDDEKMAgGA1UEAwwB
eDAeFw0yNjEyMjkwMDI5MjBaFw0yNzEyMjkwMDI5MjBaMAwxCjAIBgNVBAMMAXgw
WTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARBL7/j2xotJ6GEWDpj79nCz0bjhJSk
iOE9yiBTd4HDXkTxWMabOskisqlNwdJ8R90rcYwYeEmgm2GKDEhAJGuUow0wCzAJ
BgNVHRMEAjAAMAoGCCqGSM49BAMCA0gAMEUCIQCCodxeu5AAXF6ZqBlRzG8dgaVH
C9xLIFKNgKs7ypYOegIgO0XuPWqdJWrmIdJxe4ktyG60ehtK6MGQ/j3kiUqvnzs=
-----END CERTIFICATE-----`;
const CA = `-----BEGIN CERTIFICATE-----
MIIBIjCByKADAgECAgkA05+nxv85dhkwCgYIKoZIzj0EAwIwDDEKMAgGA1UEAwwB
eDAeFw0yNjEyMjkwMDI5MjBaFw0zNjEyMjYwMDI5MjBaMAwxCjAIBgNVBAMMAXgw
WTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARBL7/j2xotJ6GEWDpj79nCz0bjhJSk
iOE9yiBTd4HDXkTxWMabOskisqlNwdJ8R90rcYwYeEmgm2GKDEhAJGuUoxMwETAP
BgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0kAMEYCIQD/rHfTgxZp8y8A7mkc
hhJb5XVNBjyg0kkJl4pP3QBkGAIhAJ0QNTPa4C52LjRJcGjAdBrtLbt42HNG3kNV
lN1Tp4lo
-----END CERTIFICATE-----`;
const KUBECONFIG = `users:\n- user:\n    client-certificate-data: ${Buffer.from(LEAF).toString('base64')}\n`;

const AGENT = '/var/lib/rancher/k3s/agent';
const SERVER = '/var/lib/rancher/k3s/server/tls';
const listing = (...files) =>
  files.map(([file, ...pems]) => `FILE ${file}\n${pems.join('\n')}\n`).join('') + 'COMPLETE\n';

/** A cluster in memory. A node without `days` cannot be read. */
function fakeCluster(nodes, overrides = {}) {
  let clock = LEAF_EXPIRES - 364 * DAY;
  const state = new Map(nodes.map((n) => [n.name, { ready: true, isServer: false, ...n }]));
  const calls = [];
  const reports = [];
  const io = {
    calls,
    reports,
    kubeconfig: KUBECONFIG,
    report: (text) => reports.push(text),
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    listNodes: async () =>
      [...state.values()].map(({ name, ready, isServer }) => ({ name, ready, isServer })),
    leaseTime: async () => clock,
    readCertificates: async ({ name }) => {
      const { days } = state.get(name);
      if (days === undefined) throw new Error('ssh exited with 255');
      return [
        { file: `${AGENT}/serving-kubelet.crt`, expires: clock + 364 * DAY },
        { file: `${AGENT}/client-kubelet.crt`, expires: clock + days * DAY },
      ];
    },
    renewNode: async ({ name }) => {
      calls.push(name);
      Object.assign(state.get(name), { days: 365, ready: true });
      const restartedAt = clock;
      clock += 1000;
      return restartedAt;
    },
    ...overrides,
  };
  return io;
}

test('reads leaf certificates and ignores CA certificates', () => {
  const output = listing(
    [`${AGENT}/client-ca.crt`, CA],
    [`${AGENT}/client-kubelet.crt`, LEAF, CA],
    [`${SERVER}/client-admin.crt`, LEAF, CA],
  );
  assert.deepEqual(parseNodeCertificates(output, true), [
    { file: `${AGENT}/client-kubelet.crt`, expires: LEAF_EXPIRES },
    { file: `${SERVER}/client-admin.crt`, expires: LEAF_EXPIRES },
  ]);
});

test('refuses certificate output that does not prove a full read', () => {
  const kubelet = [`${AGENT}/client-kubelet.crt`, LEAF];
  const cases = [
    ['', false, /incomplete/],
    [listing(kubelet).replace('COMPLETE\n', ''), false, /incomplete/],
    [listing(), false, /client-kubelet\.crt is missing/],
    [listing([`${AGENT}/client-kube-proxy.crt`, LEAF]), false, /client-kubelet\.crt is missing/],
    [listing([`${AGENT}/client-kubelet.crt`]), false, /has no certificate/],
    [listing([...kubelet.slice(0, 1), LEAF.replace(/[A-Z]{4}/, '!!!!')]), false, /./],
    [listing(kubelet), true, /server certificates are missing/],
  ];
  for (const [output, isServer, error] of cases) {
    assert.throws(() => parseNodeCertificates(output, isServer), error);
  }
});

test('reads the client certificate of a kubeconfig, and refuses one without it', () => {
  assert.equal(parseKubeconfigCertificates(KUBECONFIG)[0].expires, LEAF_EXPIRES);
  assert.throws(() => parseKubeconfigCertificates('users: []'), /no client certificate/);
});

test('maps nodes, roles, readiness and addresses', () => {
  const item = (name, labels, status) => ({
    metadata: { name, labels },
    status: { conditions: [{ type: 'Ready', status }] },
  });
  const list = {
    items: [
      item('m1', { 'node-role.kubernetes.io/control-plane': 'true' }, 'True'),
      item('w1', {}, 'Unknown'),
    ],
  };
  assert.deepEqual(parseNodes(list, [{ name: 'm1', ip: '192.0.2.1' }]), [
    { name: 'm1', isServer: true, ready: true, ip: '192.0.2.1' },
    { name: 'w1', isServer: false, ready: false, ip: undefined },
  ]);
  assert.throws(() => parseNodes({ items: [] }, []), /no server node/);
});

test('a cluster is absent only without a kubeconfig and without servers', () => {
  assert.equal(clusterIsAbsent(' \n', []), true);
  assert.equal(clusterIsAbsent(KUBECONFIG, []), false);
  assert.throws(() => clusterIsAbsent('', [{ name: 'm1' }]), /KUBECONFIG secret is empty/);
});

test('check passes at 60 days and changes nothing', async () => {
  const io = fakeCluster([{ name: 'm1', isServer: true, days: 60 }]);
  assert.deepEqual(await check(io), []);
  assert.deepEqual(io.calls, []);
});

test('check fails below 60 days, on an expired certificate and on an unreadable node', async () => {
  const failures = await check(
    fakeCluster([
      { name: 'm1', isServer: true, days: 200 },
      { name: 'low', days: 59.9 },
      { name: 'expired', days: -3 },
      { name: 'silent' },
    ]),
  );
  assert.equal(failures.length, 3);
  assert.match(failures[0], /^low: client-kubelet\.crt has 59 days left/);
  assert.match(failures[1], /^expired: /);
  assert.match(failures[2], /^silent: cannot read the certificates: ssh exited with 255/);
});

test('check fails when the KUBECONFIG secret is close to expiry or cannot be read', async () => {
  const nodes = [{ name: 'm1', isServer: true, days: 200 }];
  const late = await check(fakeCluster(nodes, { now: () => LEAF_EXPIRES - 59 * DAY }));
  assert.ok(late.some((f) => f.startsWith('KUBECONFIG secret: ')));
  const unreadable = await check(fakeCluster(nodes, { kubeconfig: 'users: []' }));
  assert.match(unreadable[0], /^KUBECONFIG secret: cannot read/);
});

test('renew does servers first, then the agent that expires first, and skips a new node', async () => {
  const io = fakeCluster([
    { name: 'w-new', days: 364 },
    { name: 'w2', days: 290 },
    { name: 'w1', days: 10 },
    { name: 'm1', isServer: true, days: 299 },
  ]);
  assert.deepEqual(await renew(io), []);
  assert.deepEqual(io.calls, ['m1', 'w1', 'w2']);
});

test('renew restarts nothing when no certificate is due', async () => {
  const io = fakeCluster([{ name: 'm1', isServer: true, days: 300 }]);
  assert.deepEqual(await renew(io), []);
  assert.deepEqual(io.calls, []);
});

test('renew restarts nothing when a node is unreadable or NotReady', async () => {
  for (const bad of [{ name: 'w1' }, { name: 'w1', days: 200, ready: false }]) {
    const io = fakeCluster([{ name: 'm1', isServer: true, days: 100 }, bad]);
    const failures = await renew(io);
    assert.match(failures[0], /^w1: /);
    assert.deepEqual(io.calls, []);
  }
});

test('renew repairs a node that is NotReady because its certificate expired', async () => {
  const io = fakeCluster([
    { name: 'm1', isServer: true, days: 350 },
    { name: 'w1', days: -2, ready: false },
  ]);
  assert.deepEqual(await renew(io), []);
  assert.deepEqual(io.calls, ['w1']);
});

const TWO_DUE = [
  { name: 'm1', isServer: true, days: 100 },
  { name: 'w1', days: 100 },
];

test('renew stops at the first failed node', async () => {
  const broken = {
    'the restart fails': { renewNode: async () => Promise.reject(new Error('ssh exited with 1')) },
    'the lease stays old': { leaseTime: async () => 0 },
    'the certificates stay old': {},
  };
  for (const [name, overrides] of Object.entries(broken)) {
    const restarted = [];
    const io = fakeCluster(TWO_DUE, overrides);
    const renewNode = overrides.renewNode ?? (async () => io.now() - 1);
    io.renewNode = async (node) => {
      restarted.push(node.name);
      return renewNode(node);
    };
    const failures = await renew(io);
    assert.match(failures[0], /^m1: /, name);
    assert.deepEqual(restarted, ['m1'], name);
  }
});

test('renew waits through the API server restart of a single server', async () => {
  const io = fakeCluster(TWO_DUE);
  const { listNodes, renewNode } = io;
  let refusals = 0;
  io.renewNode = async (node) => {
    refusals = 3;
    return renewNode(node);
  };
  io.listNodes = async () => {
    if (refusals > 0) {
      refusals -= 1;
      throw new Error('connection refused');
    }
    return listNodes();
  };
  assert.deepEqual(await renew(io), []);
  assert.deepEqual(io.calls, ['m1', 'w1']);
});

const REQUEST = { mode: 'check', environment: 'prod', ref: 'main', requestId: '42-1' };

function fakeGitHub(runs, exists = true) {
  let clock = 0;
  const started = [];
  return {
    started,
    report: () => {},
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    workflowExists: async () => exists,
    startWorkflow: async (request) => started.push(request),
    listRuns: async () => (runs.length > 1 ? runs.shift() : runs[0]),
  };
}

const ghRun = (id, status, conclusion) => ({
  displayTitle: `K3s certificates check prod ${id}`,
  status,
  conclusion,
  url: `run-${id}`,
});

test('dispatch skips a branch without the workflow', async () => {
  const io = fakeGitHub([[]], false);
  assert.deepEqual(await dispatch(io, REQUEST), []);
  assert.deepEqual(io.started, []);
});

test('dispatch waits for its own run and returns its result', async () => {
  const other = ghRun('142-1', 'completed', 'failure');
  const passed = fakeGitHub([
    [other],
    [other, ghRun('42-1', 'in_progress', '')],
    [other, ghRun('42-1', 'completed', 'success')],
  ]);
  assert.deepEqual(await dispatch(passed, REQUEST), []);
  assert.deepEqual(passed.started, [REQUEST]);
  for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
    const failures = await dispatch(
      fakeGitHub([[ghRun('42-1', 'completed', conclusion)]]),
      REQUEST,
    );
    assert.deepEqual(failures, [`prod: ${conclusion} run-42-1`]);
  }
});

test('dispatch fails when its run never starts or never ends', async () => {
  assert.match((await dispatch(fakeGitHub([[]]), REQUEST))[0], /did not start/);
  const endless = fakeGitHub([[ghRun('42-1', 'in_progress', '')]]);
  assert.match((await dispatch(endless, REQUEST))[0], /did not finish: run-42-1/);
});

test('redact removes addresses, credentials and PEM blocks', () => {
  const key = ['PRIVATE', 'KEY'].join(' ');
  const text = redact(
    `connect to 203.0.113.7 or 2001:db8:1:2::5, token=abc123, Bearer xyz\n-----BEGIN ${key}-----\nMHcC\n-----END ${key}-----`,
  );
  for (const hidden of ['203.0.113.7', '2001:db8', 'abc123', 'xyz', 'MHcC']) {
    assert.ok(!text.includes(hidden), hidden);
  }
});

test('the renewal script starts k3s again on every path and is valid shell', (t) => {
  const script = renewScript('k3s-agent');
  const inner = script.match(/-c \\\n\s+'([^']+)'/)[1];
  assert.match(
    inner,
    /^trap "timeout 300 systemctl start k3s-agent" EXIT; systemctl stop k3s-agent && /,
  );
  // systemd expands `$` in the arguments of systemd-run.
  assert.ok(!inner.includes('$'));
  const parsed = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
  if (parsed.error) return t.skip('bash is not installed');
  assert.equal(parsed.status, 0, parsed.stderr);
});

test('the command fails on an unknown action', () => {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, 'k3s-certificates.js'), 'nope'],
    {
      encoding: 'utf8',
      env: { CLUSTER_ENV: 'dev' },
    },
  );
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::usage/);
});

test('the renewal cron line of the workflow matches the mode expression', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '../../.github/workflows/k3s-certificates.yml'),
    'utf8',
  );
  const cron = workflow.match(/- cron: "([^"]+)" # renew/)[1];
  assert.ok(workflow.includes(`github.event.schedule == '${cron}' && 'renew' || 'check'`));
});
