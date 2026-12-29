const { test } = require('node:test');
const assert = require('node:assert');

const { sweep } = require('./pr-review');

const SHA = (number) => String(number).padStart(40, '0');

/** A GitHub stand-in. `prs` maps a number to overrides; `writes` records every change. */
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
    if (/\/(comments|reviews)/.test(path)) return [];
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
  const result = sweep({
    api: github(prs, writes),
    filesOf: (number) => {
      if (prs[number].files instanceof Error) throw prs[number].files;
      return (prs[number].files || ['README.md']).map(doc);
    },
    mode,
    sleep: () => {},
    report: (entry) => (reports[entry.number] = entry),
  });
  return { ...result, writes, reports };
}

test('sweep: labels every PR and merges only the first that qualifies', () => {
  const { candidate, writes, failed } = run({ 1: { files: ['infra/x.yaml'] }, 2: {}, 3: {} });
  assert.deepEqual(candidate, { number: 2, sha: SHA(2) });
  assert.equal(failed, false);
  assert.deepEqual(writes, [
    ['POST', 'issues/1/labels', 'review:critical'],
    ['POST', 'issues/2/labels', 'review:low'],
    ['POST', 'issues/3/labels', 'review:low'],
  ]);
});

test('sweep: leaves exactly one review label', () => {
  const labels = [{ name: 'review:low' }, { name: 'review:high' }, { name: 'blocked' }];
  const { writes } = run({ 1: { files: ['infra/x.yaml'], pr: { labels } } });
  assert.deepEqual(writes, [
    ['POST', 'issues/1/labels', 'review:critical'],
    ['DELETE', 'issues/1/labels/review%3Alow', undefined],
    ['DELETE', 'issues/1/labels/review%3Ahigh', undefined],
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

test('sweep: a raise, a push after the listing, and off mode all stop the merge', () => {
  const raise = {
    event: 'labeled',
    label: { name: 'review:high' },
    actor: { login: 'jmbilizi' },
  };
  assert.equal(run({ 1: { events: [raise] } }).candidate, null);
  assert.equal(run({ 1: { fresh: { head: { sha: SHA(9), repo: { id: 1 } } } } }).candidate, null);
  assert.equal(run({ 1: {} }, { mode: 'off' }).candidate, null);
});

test('sweep: an API error on one PR does not stop the others, and the run fails', () => {
  const { candidate, failed, reports } = run({ 1: { broken: true }, 2: {} });
  assert.equal(failed, true);
  assert.equal(reports[1].level, 'error');
  assert.equal(candidate.number, 2);
});
