'use strict';

/**
 * Renews and checks the k3s leaf certificates of every node in one Hetzner cluster (#1036).
 *
 * k3s v1.32.0 signs a leaf certificate for 365 days. On start, a server renews its own certificates
 * only when 90 days or less remain. An agent gets new kubelet certificates on each start, but it
 * copies the kube-proxy and k3s-controller certificates from the server. So `renew` runs
 * `k3s certificate rotate`, which renews at any age, and it does the servers first.
 *
 * Usage: node k3s-certificates.js check|renew
 *          Environment: CLUSTER_ENV, KUBECONFIG_DATA, HCLOUD_TOKEN, SSH_PRIVATE_KEY
 *          FORCE (renew, manual run only): `all` or one node name. Renews at any age.
 *        node k3s-certificates.js dispatch
 *          Environment: CLUSTER_ENV, TARGET_REF, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID
 *
 * Exit 1 on a certificate below the limit, a node that cannot be read, or any failed step.
 */

const { spawnSync } = require('node:child_process');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const DAY_MS = 24 * 60 * 60 * 1000;
const ALERT_BELOW_DAYS = 60;
// The renewal window of k3s v1.32.5 and later. A monthly run renews with 89 to 120 days left.
const RENEW_BELOW_DAYS = 120;
const NODE_TIMEOUT_MS = 10 * 60 * 1000;
const POLL_MS = 10 * 1000;
const DISPATCH_TIMEOUT_MS = 80 * 60 * 1000;
const WORKFLOW = 'k3s-certificates.yml';
const ENVIRONMENTS = ['dev', 'test', 'prod'];

const CERT_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const AGENT_CERT = '/agent/client-kubelet.crt';
// A node copies these from a server, so a restart does not give them a new expiry date.
const COPIED_CERTS = ['/agent/client-kube-proxy.crt', '/agent/client-k3s-controller.crt'];

// Sends certificate blocks only. The last line proves that the output is complete.
const READ_SCRIPT = `
base=/var/lib/rancher/k3s
for f in $base/agent/*.crt $base/server/tls/*.crt $base/server/tls/etcd/*.crt; do
  [ -f "$f" ] || continue
  echo "FILE $f"
  sed -n '/^-----BEGIN CERTIFICATE-----$/,/^-----END CERTIFICATE-----$/p' "$f"
done
echo COMPLETE
`;

// systemd-run keeps the work alive when the SSH session drops, and the trap starts k3s again when
// the rotation fails. The unit sets KillMode=process, so the containers of the node keep running.
// The printed time is the clock of the node, which also stamps the node lease.
function renewScript(unit) {
  return `
systemd-run --quiet --collect --wait --unit=k3s-cert-renew /bin/bash -c \\
  'trap "timeout 300 systemctl start ${unit}" EXIT; systemctl stop ${unit} && /usr/local/bin/k3s certificate rotate' \\
  || { journalctl -u k3s-cert-renew -n 20 --no-pager >&2; exit 1; }
echo "RESTARTED $(date -u +%s)"
`;
}

/** A workflow log is visible to every repository reader. */
function redact(text) {
  return String(text)
    .replace(/-----BEGIN [^-]+-----[\s\S]*?(-----END [^-]+-----|$)/g, '[REDACTED]')
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, '$1 [REDACTED]')
    .replace(
      /((?:pass(?:word|wd)?|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)[^"',;\s]+/gi,
      '$1[REDACTED]',
    )
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[IP]')
    .replace(/(?:[0-9a-f]{1,4}:){3,}[0-9a-f:]*/gi, '[IP]');
}

/** Returns the leaf certificates in the output of READ_SCRIPT, or throws. */
function parseNodeCertificates(output, isServer) {
  if (!/^COMPLETE$/m.test(output)) throw new Error('the certificate list is incomplete');
  const certificates = [];
  for (const section of output.split(/^FILE /m).slice(1)) {
    const file = section.slice(0, section.indexOf('\n')).trim();
    const [pem] = section.match(CERT_PATTERN) ?? [];
    if (!pem) throw new Error(`${path.posix.basename(file)} has no certificate`);
    const cert = new X509Certificate(pem);
    if (!cert.ca) certificates.push({ file, expires: parseDate(cert.validTo) });
  }
  if (!certificates.some((c) => c.file.endsWith(AGENT_CERT))) {
    throw new Error('client-kubelet.crt is missing');
  }
  if (isServer && !certificates.some((c) => c.file.includes('/server/tls/'))) {
    throw new Error('the server certificates are missing');
  }
  return certificates;
}

/** Returns the client certificates in a kubeconfig, or throws. */
function parseKubeconfigCertificates(kubeconfig) {
  const certificates = [...kubeconfig.matchAll(/client-certificate-data:\s*"?([\w+/=]+)/g)].map(
    ([, data]) => ({
      file: 'KUBECONFIG secret',
      expires: parseDate(new X509Certificate(Buffer.from(data, 'base64')).validTo),
    }),
  );
  if (certificates.length === 0) throw new Error('the KUBECONFIG secret has no client certificate');
  return certificates;
}

function parseDate(value) {
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error('a certificate has no readable expiry date');
  return time;
}

/** Returns the certificate that expires first, with its remaining days. */
function firstToExpire(certificates, now) {
  const first = certificates.reduce((a, b) => (b.expires < a.expires ? b : a));
  return { ...first, days: (first.expires - now) / DAY_MS };
}

/** Maps `kubectl get nodes -o json` and the Hetzner server list to the fields used here. */
function parseNodes(nodeList, servers) {
  const nodes = (nodeList.items ?? []).map((item) => {
    const labels = item.metadata.labels ?? {};
    return {
      name: item.metadata.name,
      isServer:
        'node-role.kubernetes.io/control-plane' in labels ||
        'node-role.kubernetes.io/master' in labels,
      ready: (item.status?.conditions ?? []).some((c) => c.type === 'Ready' && c.status === 'True'),
      ip: servers.find((s) => s.name === item.metadata.name)?.ip,
    };
  });
  if (!nodes.some((n) => n.isServer)) throw new Error('the cluster reports no server node');
  return nodes;
}

/** Servers first, because an agent copies two certificates from a server. */
function renewalOrder(nodes, force) {
  return nodes
    .filter((n) => (force ? force === 'all' || force === n.name : n.first.days < RENEW_BELOW_DAYS))
    .sort((a, b) => Number(b.isServer) - Number(a.isServer) || a.first.days - b.first.days);
}

/** Reasons not to restart any node. An expired node is NotReady, and a restart is its cure. */
function renewalBlockers(nodes) {
  return nodes.flatMap((n) => {
    if (n.error) return [`${n.name}: cannot read the certificates: ${n.error}`];
    if (!n.ready && n.first.days > 0) return [`${n.name}: NotReady with valid certificates`];
    return [];
  });
}

function checkFailures(nodes) {
  return nodes.flatMap((n) => {
    if (n.error) return [`${n.name}: cannot read the certificates: ${n.error}`];
    if (n.first.days >= ALERT_BELOW_DAYS) return [];
    return [
      `${n.name}: ${path.posix.basename(n.first.file)} has ${Math.floor(n.first.days)} days left (limit ${ALERT_BELOW_DAYS})`,
    ];
  });
}

async function readNodes(io) {
  const nodes = await io.listNodes();
  const result = [];
  for (const node of nodes) {
    try {
      const certificates = await io.readCertificates(node);
      result.push({ ...node, certificates, first: firstToExpire(certificates, io.now()) });
    } catch (err) {
      result.push({ ...node, error: err.message });
    }
  }
  return result;
}

function table(rows) {
  return [
    '| Node | Role | Ready | First to expire | Days left | Expires |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => {
      const cells = r.error
        ? ['cannot read', '-', '-']
        : [
            path.posix.basename(r.first.file),
            Math.floor(r.first.days),
            new Date(r.first.expires).toISOString().slice(0, 10),
          ];
      return `| ${[r.name, r.role ?? (r.isServer ? 'server' : 'agent'), r.ready ?? '-', ...cells].join(' | ')} |`;
    }),
  ].join('\n');
}

/** Read-only. Also covers the kubeconfig that every deploy uses and that nothing renews. */
async function check(io) {
  const kubeconfig = { name: 'KUBECONFIG secret', role: 'deploy access' };
  try {
    kubeconfig.first = firstToExpire(parseKubeconfigCertificates(io.kubeconfig), io.now());
  } catch (err) {
    kubeconfig.error = err.message;
  }
  io.report(table([kubeconfig]));
  const failures = checkFailures([kubeconfig]);
  try {
    const nodes = await readNodes(io);
    io.report(table(nodes));
    failures.push(...checkFailures(nodes));
  } catch (err) {
    failures.push(err.message);
  }
  return failures;
}

/** Renews the nodes that are due, then checks everything, also after a failed renewal. */
async function renew(io, force) {
  const failures = await renewNodes(io, force).catch((err) => [err.message]);
  return [...new Set([...failures, ...(await check(io))])];
}

/** Renews one node at a time and stops at the first failure. `force` ignores the age. */
async function renewNodes(io, force) {
  const nodes = await readNodes(io);
  io.report(table(nodes));
  const blockers = renewalBlockers(nodes);
  if (force && force !== 'all' && !nodes.some((n) => n.name === force)) {
    blockers.push(`${force}: no such node in the cluster`);
  }
  if (blockers.length > 0) return [...blockers, 'No node was restarted.'];

  const due = renewalOrder(nodes, force);
  if (due.length === 0) {
    io.report(
      `Every certificate has ${RENEW_BELOW_DAYS} days or more left. No node was restarted.`,
    );
  }
  for (const node of due) {
    io.report(`${node.name}: renewing certificates and restarting k3s`);
    try {
      const restartedAt = await io.renewNode(node);
      const first = await waitForRenewal(io, node, restartedAt);
      io.report(`${node.name}: Ready, ${Math.floor(first.days)} days left`);
    } catch (err) {
      return [`${node.name}: ${err.message}`, 'Stopped. No further node was restarted.'];
    }
  }
  return [];
}

/**
 * Names the certificates that do not expire later than before the restart. Copied certificates are
 * left out: a healthy agent gets the same copy again when its server was not renewed in between.
 */
function notRenewed(before, after) {
  return before
    .filter(({ file }) => !COPIED_CERTS.some((copied) => file.endsWith(copied)))
    .filter(({ file, expires }) => !(after.find((c) => c.file === file)?.expires > expires))
    .map(({ file }) => path.posix.basename(file));
}

/**
 * Waits for a Ready node, a lease newer than the restart, and renewed certificates. Ready alone can
 * be stale: the control plane keeps the old value for 40 seconds after the kubelet stops.
 */
async function waitForRenewal(io, node, restartedAt) {
  const deadline = io.now() + NODE_TIMEOUT_MS;
  let reason;
  do {
    try {
      const current = (await io.listNodes()).find((n) => n.name === node.name);
      const lease = await io.leaseTime(node.name);
      if (!current?.ready || !(lease > restartedAt)) {
        reason = 'the node is not Ready after the restart';
      } else {
        const certificates = await io.readCertificates(node);
        const old = notRenewed(node.certificates, certificates);
        if (old.length === 0) return firstToExpire(certificates, io.now());
        reason = `the restart did not renew ${old.join(', ')}`;
      }
    } catch (err) {
      // The API server of a single-server cluster is down during its own restart.
      reason = err.message;
    }
    await io.sleep(POLL_MS);
  } while (io.now() < deadline);
  throw new Error(`not renewed after ${NODE_TIMEOUT_MS / 60000} minutes: ${reason}`);
}

/**
 * The GitHub environments `test` and `prod` accept only their own branch, and a schedule runs only
 * on the default branch. So the scheduled run starts this workflow on that branch and waits for it.
 * GitHub sends no mail for a run that a bot starts, so a failure must fail the scheduled run.
 */
async function dispatch(io, { environment, ref, requestId }) {
  if (!(await io.workflowExists(ref))) {
    io.report(`${environment}: branch ${ref} has no ${WORKFLOW}, so it has no cluster to check.`);
    return [];
  }
  await io.startWorkflow({ environment, ref, requestId });
  const deadline = io.now() + DISPATCH_TIMEOUT_MS;
  let run;
  let problem = 'the run did not start';
  while (io.now() < deadline) {
    await io.sleep(POLL_MS);
    try {
      run = (await io.listRuns(ref)).find((r) => r.displayTitle.endsWith(` ${requestId}`)) ?? run;
      if (run) problem = `the run did not finish: ${run.url}`;
    } catch (err) {
      problem = err.message;
    }
    if (run?.status === 'completed') {
      io.report(`${environment}: ${run.conclusion} ${run.url}`);
      return run.conclusion === 'success' ? [] : [`${environment}: ${run.conclusion} ${run.url}`];
    }
  }
  return [`${environment}: ${problem}`];
}

/** True only when the secret is empty and Hetzner lists no server of the cluster. */
function clusterIsAbsent(kubeconfig, servers) {
  if (kubeconfig.trim() !== '') return false;
  if (servers.length === 0) return true;
  throw new Error(`${servers.length} servers exist, but the KUBECONFIG secret is empty`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retry(action, attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await action();
    } catch (err) {
      if (attempt === attempts) throw err;
      await sleep(POLL_MS);
    }
  }
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60 * 1000,
    ...options,
  });
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `${command} exited with ${result.status ?? result.signal}: ${result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

async function hetznerServers(token, environment) {
  if (!token) throw new Error('the HETZNER_TOKEN secret is empty');
  const servers = [];
  for (let page = 1; page; ) {
    const response = await fetch(`https://api.hetzner.cloud/v1/servers?per_page=50&page=${page}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30 * 1000),
    });
    if (!response.ok) throw new Error(`the Hetzner API answered ${response.status}`);
    const body = await response.json();
    servers.push(...body.servers);
    page = body.meta?.pagination?.next_page;
  }
  return servers
    .filter((s) => s.name.startsWith(`hetzner-${environment}-cluster-`))
    .map((s) => ({ name: s.name, ip: s.public_net?.ipv4?.ip }));
}

function clusterIo({ kubeconfig, servers, environment, token, sshKey, directory, report }) {
  const kubeconfigFile = path.join(directory, 'kubeconfig');
  const keyFile = path.join(directory, 'ssh-key');
  fs.writeFileSync(kubeconfigFile, kubeconfig, { mode: 0o600 });
  fs.writeFileSync(keyFile, `${sshKey.trim()}\n`, { mode: 0o600 });

  const kubectl = (...args) =>
    JSON.parse(
      run('kubectl', [
        '--kubeconfig',
        kubeconfigFile,
        '--request-timeout=30s',
        ...args,
        '-o',
        'json',
      ]),
    );
  const ssh = (node, script, timeout) => {
    if (!net.isIPv4(node.ip ?? '')) throw new Error('no Hetzner server with a public IPv4');
    const options = [
      'BatchMode=yes',
      'ConnectTimeout=20',
      'IdentitiesOnly=yes',
      'LogLevel=ERROR',
      'ServerAliveInterval=15',
      'StrictHostKeyChecking=no',
      'UserKnownHostsFile=/dev/null',
    ].flatMap((o) => ['-o', o]);
    return run('ssh', ['-i', keyFile, ...options, `root@${node.ip}`, 'bash', '-s'], {
      input: script,
      timeout,
    });
  };

  return {
    kubeconfig,
    report,
    sleep,
    now: Date.now,
    listNodes: () =>
      retry(async () => {
        const list = kubectl('get', 'nodes');
        // The autoscaler can add a node after the first server list.
        if (list.items.some((i) => !servers.some((s) => s.name === i.metadata.name))) {
          servers = await hetznerServers(token, environment);
        }
        return parseNodes(list, servers);
      }),
    leaseTime: async (name) =>
      Date.parse(kubectl('get', 'lease', name, '-n', 'kube-node-lease').spec.renewTime),
    readCertificates: (node) =>
      retry(async () => parseNodeCertificates(ssh(node, READ_SCRIPT, 60 * 1000), node.isServer)),
    renewNode: async (node) => {
      const output = ssh(node, renewScript(node.isServer ? 'k3s' : 'k3s-agent'), NODE_TIMEOUT_MS);
      const [, seconds] = output.match(/^RESTARTED (\d+)$/m) ?? [];
      if (!seconds) throw new Error('the restart did not report its time');
      return Number(seconds) * 1000;
    },
  };
}

function dispatchIo({ repository, report }) {
  const gh = (...args) => run('gh', args);
  return {
    report,
    sleep,
    now: Date.now,
    workflowExists: (ref) =>
      retry(async () => {
        try {
          gh('api', `repos/${repository}/contents/.github/workflows/${WORKFLOW}?ref=${ref}`);
          return true;
        } catch (err) {
          if (err.message.includes('HTTP 404')) return false;
          throw err;
        }
      }),
    startWorkflow: async ({ environment, ref, requestId }) => {
      gh(
        ...['workflow', 'run', WORKFLOW, '--repo', repository, '--ref', ref],
        ...[
          '-f',
          'mode=renew',
          '-f',
          `environment=${environment}`,
          '-f',
          `request_id=${requestId}`,
        ],
      );
    },
    listRuns: async (ref) =>
      JSON.parse(
        gh(
          ...['run', 'list', '--repo', repository, '--workflow', WORKFLOW, '--branch', ref],
          ...['--event', 'workflow_dispatch', '--limit', '20'],
          ...['--json', 'displayTitle,status,conclusion,url'],
        ),
      ),
  };
}

/** Returns the validated FORCE value. Only a person can force a renewal. */
function parseForce(command, env) {
  const force = env.FORCE ?? '';
  if (force === '') return '';
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') throw new Error('force needs a manual run');
  if (command !== 'renew') throw new Error('force needs the mode renew');
  if (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(force)) {
    throw new Error('force must be empty, `all` or one node name');
  }
  return force;
}

async function main(command, env, report) {
  const environment = env.CLUSTER_ENV;
  if (!ENVIRONMENTS.includes(environment)) throw new Error('CLUSTER_ENV must be dev, test or prod');

  if (command === 'dispatch') {
    return dispatch(dispatchIo({ repository: env.GITHUB_REPOSITORY, report }), {
      environment,
      ref: env.TARGET_REF,
      requestId: `${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT ?? 1}`,
    });
  }

  const action = { check, renew }[command];
  if (!action) throw new Error('usage: k3s-certificates.js check|renew|dispatch');
  const force = parseForce(command, env);
  const kubeconfig = env.KUBECONFIG_DATA ?? '';
  const token = env.HCLOUD_TOKEN;
  const servers = await retry(() => hetznerServers(token, environment));
  if (clusterIsAbsent(kubeconfig, servers)) {
    report(`${environment}: no cluster exists. Nothing to do.`);
    return [];
  }
  if (!env.SSH_PRIVATE_KEY) throw new Error('the HETZNER_SSH_PRIVATE_KEY secret is empty');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'k3s-certificates-'));
  try {
    return await action(
      clusterIo({
        kubeconfig,
        servers,
        environment,
        token,
        sshKey: env.SSH_PRIVATE_KEY,
        directory,
        report,
      }),
      force,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const report = (text) => {
    const line = redact(text);
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
    }
  };
  main(process.argv[2], process.env, report)
    .catch((err) => [err.message])
    .then((failures) => {
      for (const failure of failures) {
        report(`FAILED: ${failure}`);
        console.log(`::error::${redact(failure).replace(/\s*\n\s*/g, ' | ')}`);
      }
      process.exitCode = failures.length > 0 ? 1 : 0;
    });
}

module.exports = {
  check,
  clusterIsAbsent,
  dispatch,
  parseForce,
  parseKubeconfigCertificates,
  parseNodeCertificates,
  parseNodes,
  redact,
  renew,
  renewScript,
};
