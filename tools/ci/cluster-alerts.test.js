'use strict';

const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const {
  evaluateNodes,
  evaluatePods,
  checkListings,
  reconcile,
  collectFailures,
  missingKubeconfigDecision,
  kubectl,
  redact,
  worstCaseMs,
  JOB_TIMEOUT_MINUTES,
} = require('./cluster-alerts');

const NOW = Date.parse('2026-12-29T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60 * 1000).toISOString();
const node = (name, status, min) => ({
  metadata: { name, creationTimestamp: ago(9999) },
  status: { conditions: [{ type: 'Ready', status, lastTransitionTime: ago(min) }] },
});
const pod = (name, status, min, extra = {}) => ({
  metadata: { name, creationTimestamp: ago(9999) },
  status: {
    phase: 'Running',
    conditions: [{ type: 'Ready', status, lastTransitionTime: ago(min) }],
    ...extra,
  },
});

test('#1037: a node NotReady for more than 5 minutes fails, one for less does not', () => {
  const list = {
    items: [
      node('a', 'False', 6),
      node('b', 'False', 4),
      node('c', 'True', 900),
      node('d', 'Unknown', 30),
    ],
  };
  assert.deepEqual(
    evaluateNodes(list, NOW).map((f) => f.key),
    ['node:a', 'node:d'],
  );
});

test('#1037: a pod not Ready for more than 10 minutes fails, a rolling pod does not', () => {
  const list = {
    items: [
      pod('old', 'False', 11, {
        containerStatuses: [{ state: { waiting: { reason: 'ImagePullBackOff' } } }],
      }),
      pod('rolling', 'False', 3),
      pod('ok', 'True', 999),
      pod('job', 'False', 999, { phase: 'Succeeded' }),
      { metadata: { name: 'pending', creationTimestamp: ago(20) }, status: { phase: 'Pending' } },
    ],
  };
  const failures = evaluatePods(list, NOW);
  assert.deepEqual(
    failures.map((f) => f.key),
    ['pod:old', 'pod:pending'],
  );
  assert.match(failures[0].detail, /ImagePullBackOff/);
});

test('#1037: a listings read retries before it fails and recovers on a later 200', async () => {
  const answers = [{ status: 502 }, { status: 0 }, { status: 200, body: '{"results":[]}' }];
  let sleeps = 0;
  const result = await checkListings({
    key: 'k',
    label: 'l',
    delayMs: 1,
    sleep: async () => {
      sleeps += 1;
    },
    read: async () => answers.shift(),
  });
  assert.equal(result, null);
  assert.equal(sleeps, 2);
});

test('#1037: a listings read that never returns 200 JSON fails after all attempts', async () => {
  const down = await checkListings({
    key: 'k',
    label: 'l',
    attempts: 3,
    sleep: async () => {},
    read: async () => ({ status: 503 }),
  });
  assert.match(down.detail, /returned 503 in 3 attempts/);
  const junk = await checkListings({
    key: 'k',
    label: 'l',
    attempts: 2,
    sleep: async () => {},
    read: async () => ({ status: 200, body: '<html>' }),
  });
  assert.match(junk.detail, /not JSON/);
  const thrown = await checkListings({
    key: 'k',
    label: 'l',
    attempts: 1,
    sleep: async () => {},
    read: async () => {
      throw new Error('x');
    },
  });
  assert.match(thrown.detail, /did not answer/);
});

test('#1037: an unreachable API server is a failure, never healthy', async () => {
  const failures = await collectFailures({
    env: 'dev',
    nowMs: NOW,
    sleep: async () => {},
    kubectl: async () => {
      throw new Error('connection refused to 10.0.0.1');
    },
    publicRead: null,
  });
  assert.deepEqual(
    failures.map((f) => f.key),
    ['cluster:api-unreachable'],
  );
  assert.doesNotMatch(failures[0].detail, /10\.0\.0\.1/);
});

test('#1037: a healthy cluster returns no failures; a dead service fails', async () => {
  const kube = (broken) => async (args) => {
    if (args[1] === 'nodes') return JSON.stringify({ items: [node('a', 'True', 99)] });
    if (args[1] === 'pods') return JSON.stringify({ items: [pod('p', 'True', 99)] });
    if (broken && args[2].includes('api-gateway-svc')) throw new Error('503');
    return '{"results":[]}';
  };
  const run = (broken) =>
    collectFailures({
      env: 'dev',
      nowMs: NOW,
      sleep: async () => {},
      kubectl: kube(broken),
      publicRead: null,
    });
  assert.deepEqual(await run(false), []);
  assert.deepEqual(
    (await run(true)).map((f) => f.key),
    ['listings:gateway'],
  );
});

test('#1037: kubectl retries and redacts its error', async () => {
  let calls = 0;
  await assert.rejects(
    kubectl(['get', 'nodes'], {
      sleep: async () => {},
      run: () => {
        calls += 1;
        return { status: 1, stderr: 'dial 10.1.2.3 refused' };
      },
    }),
    (e) => /\[IP\]/.test(e.message) && !/10\.1\.2\.3/.test(e.message),
  );
  assert.equal(calls, 2);
});

function fakeApi(initial = []) {
  const issues = [...initial];
  const log = [];
  let next = 100;
  return {
    issues,
    log,
    listOpen: async (m) =>
      issues.filter((i) => i.open && i.body.includes(m)).map((i) => ({ ...i })),
    create: async ({ body, labels }) => {
      const i = { number: next++, body, open: true, labels };
      issues.push(i);
      log.push('create');
      return i;
    },
    update: async (n, body) => {
      issues.find((i) => i.number === n).body = body;
      log.push('update');
    },
    comment: async (n) => {
      log.push(`comment ${n}`);
    },
    close: async (n) => {
      issues.find((i) => i.number === n).open = false;
      log.push(`close ${n}`);
    },
  };
}
const F = (...keys) => keys.map((key) => ({ key, detail: `${key} bad` }));
const base = { env: 'dev', runUrl: 'https://example.test/run/1' };

test('#1037: the first failure opens one labelled issue; the same failure opens no second', async () => {
  const api = fakeApi();
  await reconcile({ ...base, failures: F('node:a'), api });
  const again = await reconcile({ ...base, failures: F('node:a'), api });
  assert.equal(api.issues.length, 1);
  assert.deepEqual(api.issues[0].labels, ['type:bug', 'scope:infra']);
  assert.equal(again.action, 'unchanged');
  assert.deepEqual(api.log, ['create']);
});

test('#1037: a changed failure set comments once and updates the body', async () => {
  const api = fakeApi();
  await reconcile({ ...base, failures: F('node:a'), api });
  const res = await reconcile({ ...base, failures: F('node:a', 'pod:x'), api });
  assert.equal(res.action, 'updated');
  assert.deepEqual(api.log, ['create', 'update', 'comment 100']);
  assert.match(api.issues[0].body, /pod:x bad/);
});

test('#1037: a passing run closes the open issue and does nothing without one', async () => {
  const api = fakeApi();
  assert.equal((await reconcile({ ...base, failures: [], api })).action, 'none');
  await reconcile({ ...base, failures: F('node:a'), api });
  assert.equal((await reconcile({ ...base, failures: [], api })).action, 'closed');
  assert.equal(api.issues[0].open, false);
});

test('#1037: duplicate open issues collapse to the oldest; environments stay apart', async () => {
  const api = fakeApi();
  await reconcile({ ...base, failures: F('node:a'), api });
  api.issues.push({ number: 101, open: true, body: api.issues[0].body, labels: [] });
  await reconcile({ ...base, failures: F('node:a'), api });
  assert.equal(api.issues[1].open, false);
  assert.equal(api.issues[0].open, true);
  await reconcile({ ...base, env: 'test', failures: F('node:a'), api });
  assert.equal(api.issues.filter((i) => i.open).length, 2);
});

test('#1037: test and prod skip without a cluster; dev never skips', () => {
  assert.equal(missingKubeconfigDecision('test').skip, true);
  assert.equal(missingKubeconfigDecision('prod').skip, true);
  assert.equal(missingKubeconfigDecision('dev').skip, false);
});

test('#1037: redact removes IPs, URLs and credentials', () => {
  const text = redact('GET https://host.example/x 10.0.0.9 Basic abc123=');
  assert.doesNotMatch(text, /host\.example|10\.0\.0\.9|abc123/);
});

test('#1037: a listings read that always fails makes one kubectl call per attempt', async () => {
  const calls = [];
  const kube = async (args, opts) => {
    if (args[1] === 'nodes') return JSON.stringify({ items: [] });
    if (args[1] === 'pods') return JSON.stringify({ items: [] });
    calls.push(opts);
    throw new Error('hang');
  };
  const failures = await collectFailures({
    env: 'dev',
    nowMs: NOW,
    sleep: async () => {},
    kubectl: kube,
    publicRead: null,
  });
  assert.deepEqual(
    failures.map((f) => f.key),
    ['listings:web', 'listings:gateway'],
  );
  assert.equal(calls.length, 2 * 3);
  assert.ok(calls.every((o) => o.attempts === 1));
});

test('#1037: kubectl makes one call when asked for one attempt', async () => {
  let calls = 0;
  await assert.rejects(
    kubectl(['get', '--raw', '/x'], {
      attempts: 1,
      sleep: async () => {},
      run: () => {
        calls += 1;
        return { status: 1, stderr: 'x' };
      },
    }),
  );
  assert.equal(calls, 1);
});

test('#1037: the worst case of a run stays well under the job limit', () => {
  assert.ok(worstCaseMs() <= JOB_TIMEOUT_MINUTES * 60 * 1000 * 0.6, `${worstCaseMs()} ms`);
});

test('#1105: kubectl gets a process timeout and no --request-timeout, which would reach the app', async () => {
  let seen;
  await kubectl(['get', '--raw', '/x?a=1'], {
    timeoutSeconds: 15,
    run: (command, args, options) => {
      seen = { args, timeout: options.timeout };
      return { status: 0, stdout: '{}' };
    },
  });
  assert.deepEqual(seen, { args: ['get', '--raw', '/x?a=1'], timeout: 15000 });
});

test('#1105: an API server error is named; a timeout is reported as no answer', async () => {
  const detailsFor = async (message) => {
    const failures = await collectFailures({
      env: 'dev',
      nowMs: NOW,
      sleep: async () => {},
      kubectl: async (args) => {
        if (args[1] !== '--raw') return JSON.stringify({ items: [] });
        throw new Error(message);
      },
      publicRead: null,
    });
    return failures.map((f) => f.detail);
  };
  for (const d of await detailsFor('Error from server (BadRequest): rejected')) {
    assert.match(d, /returned the error BadRequest in 3 attempts/);
  }
  for (const d of await detailsFor('spawnSync kubectl ETIMEDOUT')) {
    assert.match(d, /did not answer in 3 attempts/);
  }
});

test('#1108: the prod-only schedule in each condition is one that the workflow has', () => {
  const file = path.join(__dirname, '../../.github/workflows/cluster-alerts.yml');
  const text = fs.readFileSync(file, 'utf8');
  const crons = [...text.matchAll(/- cron: "([^"]+)"/g)].map((match) => match[1]);
  const skipped = [...text.matchAll(/github\.event\.schedule != '([^']+)'/g)].map((m) => m[1]);
  assert.equal(crons.length, 2);
  assert.deepEqual(skipped, [crons[1], crons[1]]);
});
