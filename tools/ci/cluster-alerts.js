'use strict';

/**
 * Cluster alerts (#1037). Checks one cluster and keeps one GitHub issue per environment in step
 * with the result.
 *
 * A check fails when:
 *  - a node is not Ready for more than 5 minutes
 *  - a pod in `default` is not Ready for more than 10 minutes
 *  - the listings read does not return 200 after retries (in cluster, and on the public host when
 *    PROBE_BASIC_AUTH and CRIBSTOP_DOMAIN are set)
 *  - the API server cannot be read
 *
 * Environment: CLUSTER_ENV, KUBECONFIG_DATA, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID,
 *   GITHUB_SERVER_URL, PROBE_BASIC_AUTH (`user:password`, optional), CRIBSTOP_DOMAIN (optional).
 * Exit 1 when any check fails, including a failed issue update.
 */

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MINUTE_MS = 60 * 1000;
const NODE_NOT_READY_MS = 5 * MINUTE_MS;
const POD_NOT_READY_MS = 10 * MINUTE_MS;
const LISTINGS_ATTEMPTS = 3;
const LISTINGS_DELAY_MS = 15 * 1000;
const REQUEST_TIMEOUT_MS = 10 * 1000;
// A listings read makes one kubectl call. `checkListings` owns the retries.
const KUBECTL_ATTEMPTS = 2;
const KUBECTL_DELAY_MS = 10 * 1000;
const KUBECTL_TIMEOUT_S = 20;
const LISTINGS_KUBECTL_TIMEOUT_S = 15;
const GITHUB_TIMEOUT_MS = 15 * 1000;
// listOpen reads up to 5 pages and runs twice when an issue is created. Plus create or update.
const GITHUB_CALLS_MAX = 12;
const JOB_TIMEOUT_MINUTES = 12;

/**
 * Longest run time when every probe hangs. `spawnSync` blocks, so the two kubectl listings reads
 * run one after the other. The sleeps between retries overlap with the other reads.
 */
function worstCaseMs() {
  const kubeRead =
    KUBECTL_ATTEMPTS * KUBECTL_TIMEOUT_S * 1000 + (KUBECTL_ATTEMPTS - 1) * KUBECTL_DELAY_MS;
  const nodesAndPods = 2 * kubeRead;
  const listings =
    2 * LISTINGS_ATTEMPTS * LISTINGS_KUBECTL_TIMEOUT_S * 1000 +
    (LISTINGS_ATTEMPTS - 1) * LISTINGS_DELAY_MS;
  const github = GITHUB_CALLS_MAX * GITHUB_TIMEOUT_MS;
  return nodesAndPods + listings + github;
}
const LISTINGS_QUERY = 'listingType=sale&sort=newly-listed&pageSize=15&skipTotal=true';
// These environments may have no cluster. Dev always has one.
const OPTIONAL_ENVIRONMENTS = ['test', 'prod'];
const LABELS = ['type:bug', 'scope:infra'];

const minutesSince = (iso, nowMs) => Math.floor((nowMs - Date.parse(iso)) / MINUTE_MS);

/** A workflow log and an issue are visible to every repository reader. */
function redact(text) {
  return String(text)
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(-----END [^-]+-----|$)/g, '[REDACTED]')
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, '$1 [REDACTED]')
    .replace(/\bhttps?:\/\/[^\s"')]+/gi, '[URL]')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP]');
}

/** Returns failures for nodes whose Ready condition is not True for over 5 minutes. */
function evaluateNodes(nodeList, nowMs) {
  const failures = [];
  for (const node of nodeList.items ?? []) {
    const ready = (node.status?.conditions ?? []).find((c) => c.type === 'Ready');
    if (ready?.status === 'True') continue;
    const since = ready?.lastTransitionTime ?? node.metadata.creationTimestamp;
    if (nowMs - Date.parse(since) <= NODE_NOT_READY_MS) continue;
    const state = !ready
      ? 'without a Ready condition'
      : ready.status === 'False'
        ? 'NotReady'
        : 'Unknown';
    failures.push({
      key: `node:${node.metadata.name}`,
      detail: `Node ${node.metadata.name} is ${state} for ${minutesSince(since, nowMs)} minutes.`,
    });
  }
  return failures;
}

/** Returns failures for pods that are not Ready for over 10 minutes. Completed pods are skipped. */
function evaluatePods(podList, nowMs) {
  const failures = [];
  for (const pod of podList.items ?? []) {
    if (pod.status?.phase === 'Succeeded') continue;
    const ready = (pod.status?.conditions ?? []).find((c) => c.type === 'Ready');
    if (ready?.status === 'True') continue;
    const since = ready?.lastTransitionTime ?? pod.metadata.creationTimestamp;
    if (nowMs - Date.parse(since) <= POD_NOT_READY_MS) continue;
    const waiting = (pod.status?.containerStatuses ?? [])
      .map((c) => c.state?.waiting?.reason)
      .find(Boolean);
    const reason = waiting ?? pod.status?.reason ?? pod.status?.phase ?? 'unknown';
    failures.push({
      key: `pod:${pod.metadata.name}`,
      detail: `Pod ${pod.metadata.name} is not Ready for ${minutesSince(since, nowMs)} minutes (${redact(reason)}).`,
    });
  }
  return failures;
}

/**
 * Reads one listings target until it answers 200 with JSON, up to `attempts` times.
 * `read()` returns `{ status, body, reason }`. Status 0 with no `reason` is a timeout or a network
 * error. `reason` is the error word of the API server, for example `BadRequest`.
 */
async function checkListings({
  key,
  label,
  read,
  sleep,
  attempts = LISTINGS_ATTEMPTS,
  delayMs = LISTINGS_DELAY_MS,
}) {
  let last = { status: 0 };
  for (let i = 0; i < attempts; i += 1) {
    try {
      last = await read();
    } catch {
      last = { status: 0 };
    }
    if (last.status === 200) {
      try {
        JSON.parse(last.body);
        return null;
      } catch {
        last = { status: 200, invalid: true };
      }
    }
    if (i < attempts - 1) await sleep(delayMs);
  }
  const what = last.invalid
    ? 'returned a body that is not JSON'
    : last.reason
      ? `returned the error ${last.reason}`
      : last.status === 0
        ? 'did not answer'
        : `returned ${last.status}`;
  return { key, detail: `Listings read (${label}) ${what} in ${attempts} attempts.` };
}

const signature = (failures) =>
  failures
    .map((f) => f.key)
    .sort()
    .join(',');

const markerOf = (env) => `<!-- cluster-alert:${env} -->`;

function readSignature(body) {
  const match = /<!-- cluster-alert-set:([^>]*?) -->/.exec(body ?? '');
  return match ? match[1] : null;
}

function renderBody(env, failures, runUrl) {
  return [
    markerOf(env),
    `<!-- cluster-alert-set:${signature(failures)} -->`,
    `The ${env} cluster check found these problems:`,
    '',
    ...failures.map((f) => `- ${f.detail}`),
    '',
    `Latest run: ${runUrl}`,
    '',
    'The workflow comments here when the set of problems changes. It closes this issue when a run passes.',
    'See "Cluster Alerts" in `infra/k8s/operations.md`.',
  ].join('\n');
}

/**
 * Brings the open issue of one environment in step with `failures`.
 * `api`: listOpen(marker), create({title, body, labels}), update(number, body),
 * comment(number, body), close(number).
 */
async function reconcile({ env, failures, api, runUrl }) {
  const marker = markerOf(env);
  const byNumber = (a, b) => a.number - b.number;
  const open = (await api.listOpen(marker)).sort(byNumber);
  if (failures.length === 0) {
    for (const issue of open) {
      await api.comment(issue.number, `The check passed again. Run: ${runUrl}`);
      await api.close(issue.number);
    }
    return { action: open.length ? 'closed' : 'none' };
  }
  const body = renderBody(env, failures, runUrl);
  if (open.length === 0) {
    const created = await api.create({
      title: `Alert: ${env} cluster check failed`,
      body,
      labels: LABELS,
    });
    // The workflow queues runs of one environment. This also catches a run from outside the queue.
    const again = (await api.listOpen(marker)).sort(byNumber);
    for (const duplicate of again.slice(1)) await api.close(duplicate.number);
    return { action: 'created', number: created.number };
  }
  const [keep, ...duplicates] = open;
  for (const duplicate of duplicates) await api.close(duplicate.number);
  if (readSignature(keep.body) === signature(failures)) {
    return { action: 'unchanged', number: keep.number };
  }
  await api.update(keep.number, body);
  await api.comment(
    keep.number,
    ['The set of problems changed:', '', ...failures.map((f) => `- ${f.detail}`), '', runUrl].join(
      '\n',
    ),
  );
  return { action: 'updated', number: keep.number };
}

/** Dev never skips. A missing KUBECONFIG of test or prod means the cluster does not exist yet. */
function missingKubeconfigDecision(env) {
  if (OPTIONAL_ENVIRONMENTS.includes(env)) {
    return {
      skip: true,
      message: `No KUBECONFIG secret for ${env}. The cluster does not exist, so the check is skipped.`,
    };
  }
  return { skip: false, message: `The KUBECONFIG secret of ${env} is empty.` };
}

function githubApi({ repository, token, fetchImpl = fetch }) {
  const base = `https://api.github.com/repos/${repository}`;
  async function call(method, url, payload) {
    const res = await fetchImpl(`${base}${url}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`GitHub API ${method} ${url} returned ${res.status}`);
    return res.json();
  }
  return {
    async listOpen(marker) {
      const found = [];
      // A page holds 100 issues. Reading several pages keeps an old alert findable.
      for (let page = 1; page <= 5; page += 1) {
        const items = await call(
          'GET',
          `/issues?state=open&labels=${encodeURIComponent(LABELS.join(','))}&per_page=100&page=${page}`,
        );
        found.push(...items.filter((i) => !i.pull_request && (i.body ?? '').includes(marker)));
        if (items.length < 100) break;
      }
      return found;
    },
    create: (issue) => call('POST', '/issues', issue),
    update: (number, body) => call('PATCH', `/issues/${number}`, { body }),
    comment: (number, body) => call('POST', `/issues/${number}/comments`, { body }),
    close: (number) =>
      call('PATCH', `/issues/${number}`, { state: 'closed', state_reason: 'completed' }),
  };
}

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs kubectl with retries. Returns stdout, or throws a redacted error. */
async function kubectl(
  args,
  {
    sleep = sleepMs,
    run = spawnSync,
    attempts = KUBECTL_ATTEMPTS,
    timeoutSeconds = KUBECTL_TIMEOUT_S,
  } = {},
) {
  let lastError = 'kubectl failed';
  for (let i = 0; i < attempts; i += 1) {
    // No --request-timeout: kubectl adds it to the URL as `timeout=`, and `--raw` through the
    // Service proxy sends it to the app, which answers 400 to an unknown parameter (#1105).
    const res = run('kubectl', args, {
      encoding: 'utf8',
      timeout: timeoutSeconds * 1000,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (res.status === 0) return res.stdout;
    lastError = redact(res.stderr || res.error?.message || 'kubectl failed').slice(0, 300);
    if (i < attempts - 1) await sleep(KUBECTL_DELAY_MS);
  }
  throw new Error(lastError);
}

/** Collects every failure of one cluster. A failed probe becomes a failure, never a throw. */
async function collectFailures({ env, nowMs, kubectl: kube, publicRead, sleep }) {
  const failures = [];
  const targets = [];
  try {
    failures.push(...evaluateNodes(JSON.parse(await kube(['get', 'nodes', '-o', 'json'])), nowMs));
    failures.push(
      ...evaluatePods(
        JSON.parse(await kube(['get', 'pods', '-n', 'default', '-o', 'json'])),
        nowMs,
      ),
    );
    // The API server proxy reaches a Service without the ingress credential.
    const proxy = (service, route) => async () => {
      try {
        const body = await kube(
          [
            'get',
            '--raw',
            `/api/v1/namespaces/default/services/http:${service}/proxy${route}?${LISTINGS_QUERY}`,
          ],
          { attempts: 1, timeoutSeconds: LISTINGS_KUBECTL_TIMEOUT_S },
        );
        return { status: 200, body };
      } catch (error) {
        // kubectl prints `Error from server (BadRequest): ...`. Keep only the reason word.
        const reason = /Error from server \((\w+)\)/.exec(error.message)?.[1];
        return { status: 0, reason };
      }
    };
    targets.push(
      {
        key: 'listings:web',
        label: 'web, in cluster',
        read: proxy('cribstop-web-svc:3000', '/api/listings'),
      },
      {
        key: 'listings:gateway',
        label: 'gateway, in cluster',
        read: proxy('api-gateway-svc:8080', '/property/listings'),
      },
    );
  } catch (error) {
    failures.push({
      key: 'cluster:api-unreachable',
      detail: `The ${env} API server gave no usable answer: ${redact(error.message)}`,
    });
  }
  if (publicRead) targets.push({ key: 'listings:public', label: 'public host', read: publicRead });
  const results = await Promise.all(targets.map((t) => checkListings({ ...t, sleep })));
  failures.push(...results.filter(Boolean));
  return failures;
}

function publicReader({ domain, credential, fetchImpl = fetch }) {
  const origin = /^https?:\/\//.test(domain) ? domain : `https://${domain}`;
  return async () => {
    try {
      const res = await fetchImpl(`${origin}/api/listings?${LISTINGS_QUERY}`, {
        headers: { authorization: `Basic ${Buffer.from(credential).toString('base64')}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      return { status: res.status, body: await res.text() };
    } catch {
      // An error message can carry the host name, so only status 0 is kept.
      return { status: 0 };
    }
  };
}

function summary(lines) {
  const text = `${lines.filter((l) => l !== undefined).join('\n')}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.stdout.write(text);
}

async function main(env = process.env) {
  const cluster = env.CLUSTER_ENV;
  if (!['dev', 'test', 'prod'].includes(cluster))
    throw new Error('CLUSTER_ENV must be dev, test or prod');
  if (!(env.KUBECONFIG_DATA ?? '').trim()) {
    const decision = missingKubeconfigDecision(cluster);
    if (!decision.skip) throw new Error(decision.message);
    console.info(`::notice title=Cluster alerts skipped (${cluster})::${decision.message}`);
    summary([`## Cluster alerts: ${cluster}`, '', `Skipped. ${decision.message}`]);
    return 0;
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cluster-alerts-')), 'config');
  fs.writeFileSync(file, env.KUBECONFIG_DATA, { mode: 0o600 });
  process.env.KUBECONFIG = file;

  const credential = env.PROBE_BASIC_AUTH ?? '';
  const publicRead =
    credential && env.CRIBSTOP_DOMAIN
      ? publicReader({ domain: env.CRIBSTOP_DOMAIN, credential })
      : null;
  const failures = await collectFailures({
    env: cluster,
    nowMs: Date.now(),
    kubectl,
    publicRead,
    sleep: sleepMs,
  });

  const runUrl = `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
  let issue;
  try {
    const api = githubApi({ repository: env.GITHUB_REPOSITORY, token: env.GH_TOKEN });
    issue = await reconcile({ env: cluster, failures, api, runUrl });
  } catch (error) {
    failures.push({
      key: 'alert:issue',
      detail: `The alert issue update failed: ${redact(error.message)}`,
    });
  }
  summary([
    `## Cluster alerts: ${cluster}`,
    '',
    failures.length ? 'Failed.' : 'Passed.',
    ...failures.map((f) => `- ${f.detail}`),
    publicRead ? undefined : 'The public host check is off: no PROBE_BASIC_AUTH secret.',
    issue ? `Issue: ${issue.action}${issue.number ? ` #${issue.number}` : ''}` : undefined,
  ]);
  // One mail per change, not one per run. An unchanged set is a warning and the issue stays open.
  const quiet = issue?.action === 'unchanged' && !failures.some((f) => f.key === 'alert:issue');
  if (quiet) {
    console.info(
      `::warning title=Cluster alert still open (${cluster})::${failures.length} problem(s) unchanged. See the open alert issue.`,
    );
    return 0;
  }
  return failures.length ? 1 : 0;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(redact(error.message));
      process.exit(1);
    },
  );
}

module.exports = {
  worstCaseMs,
  JOB_TIMEOUT_MINUTES,
  main,
  evaluateNodes,
  evaluatePods,
  checkListings,
  reconcile,
  collectFailures,
  missingKubeconfigDecision,
  kubectl,
  signature,
  readSignature,
  redact,
  githubApi,
  publicReader,
};
