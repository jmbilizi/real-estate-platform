const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const rules = require('./review-level');
const { parseDiff } = require('./pr-diff');

const file = (filePath, status = 'M', extra = {}) => ({
  path: filePath,
  status,
  oldMode: status === 'A' ? '000000' : '100644',
  newMode: status === 'D' ? '000000' : '100644',
  lines: 5,
  ...extra,
});
const levelOf = (...files) => rules.classify(files).level;
const WEB = 'apps/clients/cribstop/next/src';
const PROPERTY = 'apps/services/property-service';

const TABLE = {
  low: [
    file('README.md'),
    file('docs/ci-cd.md'),
    file(`${PROPERTY}/README.md`),
    file(`${WEB}/components/Button.new.spec.tsx`, 'A'),
    file(`${PROPERTY}/tests/new.e2e.spec.ts`, 'A'),
    file('apps/services/account-service/Tests/Helpers/NewTests.cs', 'A'),
    file('apps/services/multi-model-inference/tests/test_new.py', 'A'),
  ],
  medium: [
    file(`${WEB}/components/ListingCard.tsx`),
    file(`${WEB}/app/(with-search)/search/page.tsx`),
    file(`${WEB}/components/PageScrollbar.tsx`),
    file(`${PROPERTY}/src/listings/repository.ts`),
    file(`${WEB}/components/Button.spec.tsx`),
    file(`${WEB}/components/Button.spec.tsx`, 'D'),
    file('docs/ci-cd.md', 'D'),
  ],
  high: [
    file('brand-new-file.txt', 'A'),
    file('apps/new-app/src/page.tsx', 'A'),
    file('apps/clients/cribstop/next/src/pages/route.spec.tsx', 'A'),
    file('package.json'),
    file('pnpm-lock.yaml'),
    file('PRD.md'),
    file('AGENTS.md'),
    file(`${PROPERTY}/AGENTS.md`),
    file('docs/agent-project-management.md'),
    file('docs/superpowers/plans/x.md'),
    file('.agents/README.md'),
    file('.agents/agents/principal-engineer.md'),
    file('.claude/agents/principal-engineer.md'),
    file('tools/nx/repair-nx.js'),
    file('libs/property-contracts/src/listing-card.ts'),
    file(`${PROPERTY}/migrations/1_x.js`, 'A'),
    file(`${PROPERTY}/migrations/1_x.test.js`, 'A'),
    file(`${PROPERTY}/src/listings/columns.ts`),
    file(`${PROPERTY}/src/openapi/openapi.ts`),
    file(`${PROPERTY}/src/listings/suppression.ts`),
    file(`${PROPERTY}/jest.config.ts`),
    file(`${WEB}/app/api/geocode/route.ts`),
    file(`${WEB}/content/legal/terms.json`),
    file(`${WEB}/components/Footer.tsx`),
    file(`${WEB}/components/listing/ListingAttribution.tsx`),
  ],
  critical: [
    file('.github/workflows/ci.yml'),
    file('.github/workflows/ci.yml', 'D'),
    file('.husky/pre-push'),
    file('.agents/hooks/lane-boundary.js'),
    file('.agents/hooks/new.test.js', 'A'),
    file('.agents/skills/review-pr/SKILL.md'),
    file('.claude/settings.json'),
    file('.mcp.json'),
    file('scripts/pre-push.js'),
    file('tools/github/lib/review-level.js'),
    file('tools/github/lib/new.test.js', 'A'),
    file('tools/infra/README.md'),
    file('infra/k8s/readme.md'),
    file('infra/deploy-control.yaml'),
    file('skaffold.yaml'),
    file('.env.example'),
    file(`${PROPERTY}/Dockerfile`),
    file('apps/clients/cribstop/next/next.config.js'),
    file(`${WEB}/middleware.ts`),
    file('apps/services/account-service/Models/Roles.cs'),
    file('apps/services/account-service/Tests/Helpers/OldTests.cs'),
    file('apps/api-gateway/Configuration/Routes/property-service-routes.json'),
    file(`${WEB}/app/admin/leads/page.tsx`),
    file(`${WEB}/app/api/_lib/session.ts`),
    file(`${WEB}/components/AuthForm.tsx`),
    file(`${WEB}/lib/store/store.ts`),
    file(`${PROPERTY}/src/inquiries/write.ts`),
    file(`${PROPERTY}/src/staff/roles.ts`),
    file(`${PROPERTY}/src/saved/homes.ts`),
    file(`${PROPERTY}/src/account-erasure/routes.ts`),
    file('libs/property-contracts/src/listing-inquiry.ts'),
  ],
};

for (const [level, files] of Object.entries(TABLE)) {
  test(`classify: ${level}`, () => {
    for (const entry of files) {
      assert.equal(levelOf(entry), level, `${entry.status} ${entry.path}`);
    }
  });
}

test('classify: each file that handles identity under a plain name exists and is critical', () => {
  for (const identity of rules.IDENTITY_FILES) {
    assert.ok(fs.existsSync(path.join(__dirname, '../../..', identity)), `${identity} moved`);
    assert.equal(levelOf(file(identity)), 'critical', identity);
  }
});

test('classify: the highest file wins, and nothing readable is high', () => {
  assert.equal(levelOf(file('README.md'), file('.github/workflows/ci.yml')), 'critical');
  assert.equal(levelOf(), 'high');
  assert.equal(rules.classify(undefined).level, 'high');
});

test('classify: a rename rates the old path and the new path', () => {
  assert.equal(levelOf(file('infra/x.yaml', 'D'), file('docs/x.md', 'A')), 'critical');
  assert.equal(levelOf(file('docs/x.md', 'D'), file('unknown/x', 'A')), 'high');
});

test('classify: symlink, submodule, mode change and binary are high', () => {
  assert.equal(levelOf(file('README.md', 'A', { newMode: '120000' })), 'high');
  assert.equal(levelOf(file('docs/a.md', 'A', { newMode: '160000' })), 'high');
  assert.equal(levelOf(file('README.md', 'M', { newMode: '100755' })), 'high');
  assert.equal(levelOf(file('README.md', 'M', { oldMode: '100755' })), 'high');
  assert.equal(levelOf(file('README.md', 'T', { newMode: '120000' })), 'high');
  assert.equal(levelOf(file('README.md', 'M', { lines: NaN })), 'high');
});

test('classify: a large diff goes up one level, and two projects are high', () => {
  const card = `${WEB}/components/ListingCard.tsx`;
  assert.equal(levelOf(file('README.md', 'M', { lines: 601 })), 'medium');
  assert.equal(levelOf(file(card, 'M', { lines: 601 })), 'high');
  const many = Array.from({ length: 26 }, (_, i) => file(`docs/${i}.md`));
  assert.equal(levelOf(...many), 'medium');
  assert.equal(levelOf(file(card), file(`${PROPERTY}/src/listings/repository.ts`)), 'high');
  assert.equal(levelOf(file(card), file(`${PROPERTY}/README.md`)), 'medium');
});

test('the rules rate their own files and the workflow critical', () => {
  for (const own of ['tools/github/pr-review.js', '.github/workflows/pr-review.yml']) {
    assert.equal(levelOf(file(own)), 'critical');
  }
});

const event = (name, label, login) => ({ event: name, label: { name: label }, actor: { login } });
const BOT = 'github-actions[bot]';

test('raise: a level that a person set stays, and the bot level does not', () => {
  const raised = [event('labeled', 'review:low', BOT), event('labeled', 'review:high', 'jmbilizi')];
  assert.equal(rules.effectiveLevel('low', raised), 'high');
  assert.equal(rules.effectiveLevel('critical', raised), 'critical');
  assert.equal(rules.effectiveLevel('low', [event('labeled', 'review:high', BOT)]), 'low');
  // The bot replaced the label while the diff was critical. The raise still holds.
  assert.equal(
    rules.effectiveLevel('low', [...raised, event('unlabeled', 'review:high', BOT)]),
    'high',
  );
  assert.equal(
    rules.effectiveLevel('low', [...raised, event('unlabeled', 'review:high', 'jmbilizi')]),
    'low',
  );
  // A person cannot go below the computed level.
  assert.equal(rules.effectiveLevel('high', [event('labeled', 'review:low', 'jmbilizi')]), 'high');
});

test('mode: unset is low, unknown is off', () => {
  assert.equal(rules.autoMergeMode(undefined), 'low');
  assert.equal(rules.autoMergeMode(''), 'low');
  assert.equal(rules.autoMergeMode('medium'), 'medium');
  for (const value of ['off', 'high', 'LOW', 'true', ' low']) {
    assert.equal(rules.autoMergeMode(value), 'off');
  }
});

const SHA = 'a'.repeat(40);
const comment = (record, login = 'jmbilizi') => ({
  user: { login },
  body: `${rules.recordMarker(record)}\n\ntext`,
});
const check = (name, conclusion = 'success', extra = {}) => ({
  name,
  status: 'completed',
  conclusion,
  app: { slug: 'github-actions' },
  ...extra,
});
const facts = (overrides = {}, prOverrides = {}) => ({
  mode: 'low',
  level: 'low',
  docsOnly: false,
  behindBy: 0,
  ciRuns: [{ head_sha: SHA, conclusion: 'success' }],
  checks: [check('node'), check('python', 'skipped')],
  status: { total_count: 0, state: 'pending' },
  comments: [],
  reviews: [],
  ...overrides,
  pr: {
    state: 'open',
    draft: false,
    mergeable: true,
    user: { login: 'jmbilizi' },
    labels: [],
    head: { sha: SHA, repo: { id: 1 } },
    base: { ref: 'dev', repo: { id: 1 } },
    ...prOverrides,
  },
});

test('merge: a green low PR merges', () => {
  assert.deepEqual(rules.mergeBlockers(facts()), []);
  const own = check('pr-review', null, { status: 'in_progress' });
  assert.deepEqual(rules.mergeBlockers(facts({ checks: [check('node'), own] })), []);
  assert.deepEqual(rules.mergeBlockers(facts({ docsOnly: true, behindBy: 9 })), []);
});

test('merge: each missing condition blocks', () => {
  const blocked = {
    off: facts({ mode: 'off' }),
    'bad mode': facts({ mode: undefined }),
    high: facts({ level: 'high' }),
    critical: facts({ level: 'critical', mode: 'medium' }),
    'medium in low mode': facts({ level: 'medium' }),
    closed: facts({}, { state: 'closed' }),
    draft: facts({}, { draft: true }),
    'draft unknown': facts({}, { draft: undefined }),
    base: facts({}, { base: { ref: 'main', repo: { id: 1 } } }),
    fork: facts({}, { head: { sha: SHA, repo: { id: 2 } } }),
    'deleted fork': facts({}, { head: { sha: SHA, repo: null } }),
    author: facts({}, { user: { login: 'someone' } }),
    stop: facts({}, { labels: [{ name: 'do-not-merge' }] }),
    conflict: facts({}, { mergeable: false }),
    'mergeable unknown': facts({}, { mergeable: null }),
    behind: facts({ behindBy: 1 }),
    'behind unknown': facts({ behindBy: undefined }),
    'no CI run': facts({ ciRuns: [] }),
    'CI for another commit': facts({ ciRuns: [{ head_sha: 'b', conclusion: 'success' }] }),
    'CI running': facts({ ciRuns: [{ head_sha: SHA, conclusion: null }] }),
    'no checks': facts({ checks: [] }),
    'only its own check': facts({ checks: [check('pr-review')] }),
    'the own name from another app': facts({
      checks: [check('node'), check('pr-review', 'failure', { app: { slug: 'other' } })],
    }),
    'failed check': facts({ checks: [check('node', 'failure')] }),
    'neutral check': facts({ checks: [check('node', 'neutral')] }),
    'pending check': facts({ checks: [check('node', null, { status: 'queued' })] }),
    'failed status': facts({ status: { total_count: 1, state: 'failure' } }),
    'pending status': facts({ status: { total_count: 1, state: 'pending' } }),
    'agent asks for changes': facts({ comments: [comment({ head: SHA, verdict: 'changes' })] }),
    'person asks for changes': facts({ reviews: [{ state: 'CHANGES_REQUESTED' }] }),
  };
  for (const [name, value] of Object.entries(blocked)) {
    assert.notEqual(rules.mergeBlockers(value).length, 0, name);
  }
});

test('merge: medium needs an approval for the head commit from an allowed author', () => {
  const medium = (comments) =>
    rules.mergeBlockers(facts({ level: 'medium', mode: 'medium', comments })).length;
  const approve = { head: SHA, verdict: 'approve', reviewer: 'a --> b' };
  assert.equal(medium([]), 1);
  assert.equal(medium([comment(approve)]), 0);
  assert.equal(medium([comment({ ...approve, head: 'b'.repeat(40) })]), 1);
  assert.equal(medium([comment(approve, 'stranger')]), 1);
  assert.equal(medium([comment(approve), comment({ ...approve, verdict: 'changes' })]), 1);
  assert.equal(medium([comment({ ...approve, verdict: 'changes' }), comment(approve)]), 0);
  const quoted = { user: { login: 'jmbilizi' }, body: `> ${comment(approve).body}` };
  assert.equal(medium([quoted]), 1);
});

test('record marker: a reviewer name cannot close the HTML comment', () => {
  const record = { head: SHA, verdict: 'approve', reviewer: 'x --> y' };
  assert.equal(rules.recordMarker(record).split('-->').length, 2);
  assert.deepEqual(rules.reviewFor([comment(record)], SHA), record);
});

test('parseDiff: reads modes, odd names and binary files, and refuses a mismatch', () => {
  const oid = '0123abcd';
  const raw =
    `:100644 100644 ${oid} ${oid} M\0a\tb\n.md\0` + `:000000 120000 ${oid} ${oid} A\0link\0`;
  assert.deepEqual(parseDiff(raw, '3\t1\ta\tb\n.md\0-\t-\tlink\0'), [
    { path: 'a\tb\n.md', status: 'M', oldMode: '100644', newMode: '100644', lines: 4 },
    { path: 'link', status: 'A', oldMode: '000000', newMode: '120000', lines: NaN },
  ]);
  assert.throws(() => parseDiff(raw, '3\t1\ta\tb\n.md\0'));
  assert.throws(() => parseDiff('garbage\0x\0', '1\t1\tx\0'));
  assert.throws(() => parseDiff('', '1\t1\tx\0'));
});

test('workflow: runs base code, and only the merge step holds the deploy token', () => {
  const workflow = fs.readFileSync(
    path.join(__dirname, '../../../.github/workflows/pr-review.yml'),
    'utf-8',
  );
  assert.match(workflow, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /^ {2}pr-review:$/m);
  assert.equal(workflow.split('secrets.').length, 2);
  assert.ok(workflow.indexOf('secrets.') > workflow.indexOf('- name: Merge'));
  assert.doesNotMatch(workflow, /github\.event\.(pull_request|workflow_run)|head_ref/);
  for (const block of workflow.split(/run: /).slice(1)) {
    assert.doesNotMatch(block.split(/\n {6}[-#]/)[0], /\$\{\{/);
  }
});
