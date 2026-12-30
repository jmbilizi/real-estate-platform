const { test } = require('node:test');
const assert = require('node:assert');

const { sweep } = require('./pr-review');
const rules = require('./lib/review-level');
const { parseProject } = require('./lib/review-projects');

const SHA = (number) => String(number).padStart(40, '0');

const approval = (patch) => ({
  user: { login: 'jmbilizi' },
  body: rules.marker('record', { head: 'older', patch, round: 1, verdict: 'approve' }),
});

/** A GitHub stand-in. Each PR has an agent approval unless `comments` says otherwise. `prs` maps a number to overrides; `writes` records every change. */
function github(prs, writes) {
  const detail = (number) => ({
    number: Number(number),
    state: 'open',
    draft: false,
    mergeable: true,
    user: { login: 'jmbilizi' },
    labels: [],
    head: { sha: SHA(number), repo: { id: 1 } },
    base: { ref: 'dev', repo: { id: 1 } },
    ...prs[number].pr,
  });
  return (path, { method, body } = {}) => {
    const gone = method === 'DELETE' && prs[path.split('/')[1]].deleteError;
    if (gone) throw new Error(gone);
    if (method) return void writes.push([method, path, body && body.labels[0]]);
    if (path.startsWith('pulls?')) return Object.keys(prs).map(detail);
    const number = (/(?:issues|pulls)\/(\d+)/.exec(path) || [])[1];
    if (/\/events/.test(path)) {
      if (prs[number].broken) throw new Error('HTTP 502');
      return prs[number].events || [];
    }
    if (/\/reviews/.test(path)) return [];
    if (/\/comments/.test(path)) return prs[number].comments || [approval(`patch-${number}`)];
    if (number) return { ...detail(number), ...prs[number].fresh };
    if (path.startsWith('actions/')) {
      const sha = /head_sha=(\w+)/.exec(path)[1];
      return { workflow_runs: [{ head_sha: sha, conclusion: 'success' }] };
    }
    if (path.includes('/check-runs')) {
      return [{ check_runs: [{ name: 'node', status: 'completed', conclusion: 'success' }] }];
    }
    if (path.endsWith('/status')) return { total_count: 0, state: 'pending' };
    if (path.startsWith('compare/')) return { behind_by: 0 };
    throw new Error(`unexpected ${path}`);
  };
}

const doc = (path) => ({
  path,
  status: 'M',
  oldMode: '100644',
  newMode: '100644',
  lines: 1,
});

function run(prs, { mode = 'low' } = {}) {
  const writes = [];
  const reports = {};
  const bases = {};
  const result = sweep({
    api: github(prs, writes),
    diffOf: (number, sha, baseRef) => {
      bases[number] = baseRef;
      if (prs[number].files instanceof Error) throw prs[number].files;
      return { files: (prs[number].files || ['README.md']).map(doc), patch: `patch-${number}` };
    },
    projects: [parseProject('apps/shop', { low: ['src/ui/**'] })],
    mode,
    sleep: () => {},
    report: (entry) => (reports[entry.number] = entry),
  });
  return { ...result, writes, reports, bases };
}

test('sweep: labels every PR and merges only the first that qualifies', () => {
  const { candidate, writes, failed } = run({ 1: { files: ['infra/x.yaml'] }, 2: {}, 3: {} });
  assert.deepEqual(candidate, { number: 2, sha: SHA(2) });
  assert.equal(failed, false);
  assert.deepEqual(writes, [
    ['POST', 'issues/1/labels', 'review:high'],
    ['POST', 'issues/2/labels', 'review:low'],
    ['POST', 'issues/3/labels', 'review:low'],
  ]);
});

test('sweep: leaves exactly one review label', () => {
  const labels = [{ name: 'review:low' }, { name: 'review:old' }, { name: 'blocked' }];
  const { writes } = run({ 1: { files: ['infra/x.yaml'], pr: { labels } } });
  assert.deepEqual(writes, [
    ['POST', 'issues/1/labels', 'review:high'],
    ['DELETE', 'issues/1/labels/review%3Alow', undefined],
    ['DELETE', 'issues/1/labels/review%3Aold', undefined],
  ]);
});

test('sweep: a label that someone removed first is not an error', () => {
  const labels = [{ name: 'review:high' }];
  const { candidate, failed } = run({ 1: { pr: { labels }, deleteError: 'HTTP 404' } });
  assert.equal(failed, false);
  assert.equal(candidate.number, 1);
  assert.equal(run({ 1: { pr: { labels }, deleteError: 'HTTP 502' } }).failed, true);
});

test('sweep: an unreadable diff is high', () => {
  const { candidate, writes } = run({ 1: { files: new Error('bad object') } });
  assert.equal(candidate, null);
  assert.deepEqual(writes, [['POST', 'issues/1/labels', 'review:high']]);
});

test('sweep: a raise, a push after the listing, and observe mode all stop the merge', () => {
  const raise = {
    event: 'labeled',
    label: { name: 'review:high' },
    actor: { login: 'jmbilizi' },
  };
  assert.equal(run({ 1: { events: [raise] } }).candidate, null);
  assert.equal(run({ 1: { fresh: { head: { sha: SHA(9), repo: { id: 1 } } } } }).candidate, null);
  assert.equal(run({ 1: {} }, { mode: 'observe' }).candidate, null);
});

test('sweep: an API error on one PR does not stop the others, and the run fails', () => {
  const { candidate, failed, reports } = run({ 1: { broken: true }, 2: {} });
  assert.equal(failed, true);
  assert.equal(reports[1].level, 'error');
  assert.equal(candidate.number, 2);
});

test('sweep: docs and code merge only with an agent review of the same change', () => {
  for (const files of [['README.md'], ['apps/shop/src/ui/Card.tsx']]) {
    assert.equal(run({ 1: { files, comments: [] } }).candidate, null);
    assert.equal(run({ 1: { files, comments: [approval('patch-9')] } }).candidate, null);
    assert.equal(run({ 1: { files } }).candidate.number, 1);
  }
});

test('sweep: observe mode reports what would merge and merges nothing', () => {
  const { candidate, reports } = run({ 1: {}, 2: {} }, { mode: 'observe' });
  assert.equal(candidate, null);
  assert.deepEqual(reports[1].blockers, []);
  assert.deepEqual(reports[2].blockers, []);
});

test('sweep: a stacked PR is rated against its own base and never merges', () => {
  const base = { ref: '7-parent', repo: { id: 1 } };
  const { candidate, writes, reports, bases } = run({ 1: { pr: { base } }, 2: {} });
  assert.equal(bases[1], '7-parent');
  assert.deepEqual(writes[0], ['POST', 'issues/1/labels', 'review:low']);
  assert.deepEqual(reports[1].blockers, ['base is not dev']);
  assert.equal(candidate.number, 2);
});

test('sweep: a release PR to test or main gets no label', () => {
  for (const ref of ['test', 'main']) {
    const { candidate, writes } = run({ 1: { pr: { base: { ref, repo: { id: 1 } } } } });
    assert.equal(candidate, null);
    assert.deepEqual(writes, []);
  }
});
