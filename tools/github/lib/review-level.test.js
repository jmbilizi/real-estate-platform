const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const rules = require('./review-level');
const { parseDiff } = require('./pr-diff');
const { loadProjects, parseProject } = require('./review-projects');

const ROOT = path.join(__dirname, '../../..');

const file = (filePath, status = 'M', extra = {}) => ({
  path: filePath,
  status,
  oldMode: status === 'A' ? '000000' : '100644',
  newMode: status === 'D' ? '000000' : '100644',
  lines: 5,
  ...extra,
});
/** A made-up project, so these tests hold for any project. The real files are tested below. */
const projects = [
  parseProject('apps/shop', {
    docs: ['docs/spec.md'],
    low: ['src/pages/**', 'src/ui/**'],
    high: ['**/*lead*', 'src/plain.ts'],
    checklists: [{ paths: ['src/pages/**'], read: 'copy.md' }],
  }),
  parseProject('apps/vault', { high: ['**'] }),
  parseProject('libs/shapes'),
];
const levelOf = (...files) => rules.classify(files, projects).level;

const TABLE = {
  low: [
    file('README.md'),
    file('docs/ci-cd.md'),
    file('apps/shop/README.md'),
    file('apps/shop/src/server/x.spec.ts', 'A'),
    file('apps/vault/Tests/Helpers/NewTests.cs', 'A'),
    file('apps/shop/tests/test_new.py', 'A'),
    file('apps/shop/src/ui/Card.tsx'),
    file('apps/shop/src/pages/(group)/[id]/page.tsx'),
    file('apps/shop/src/ui/Card.spec.tsx'),
  ],
  medium: [
    file('apps/shop/src/server/list.ts'),
    file('apps/shop/src/pages/api/geo/route.ts'),
    file('apps/shop/AGENTS.md'),
    file('apps/vault/AGENTS.md'),
    file('apps/shop/package.json'),
    file('libs/shapes/src/card.ts'),
    file('docs/ci-cd.md', 'D'),
    file('docs/agent-project-management.md'),
    file('package.json'),
    file('pnpm-lock.yaml'),
    file('PRD.md'),
    file('AGENTS.md'),
    file('.agents/README.md'),
    file('.agents/agents/principal-engineer.md'),
    file('tools/nx/repair-nx.js'),
  ],
  high: [
    file('brand-new-file.txt', 'A'),
    file('apps/new-app/src/page.tsx', 'A'),
    file('apps/new-app/src/page.spec.tsx', 'A'),
    file('apps/shop/migrations/1_x.js', 'A'),
    file('apps/shop/migrations/1_x.test.js', 'A'),
    file('apps/shop/src/plain.ts'),
    file('apps/shop/src/pages/leads/[id]/page.tsx'),
    file('apps/shop/src/ui/LeadCard.tsx'),
    file('apps/shop/src/ui/LoginForm.tsx'),
    file('apps/shop/src/billing/plan.ts'),
    file('apps/shop/src/middleware.ts'),
    file('apps/shop/Dockerfile'),
    file('apps/shop/next.config.js'),
    file('apps/shop/review.json'),
    file('apps/vault/Program.cs'),
    file('apps/vault/Tests/OldTests.cs'),
    file('.github/workflows/ci.yml', 'D'),
    file('.husky/pre-push'),
    file('.agents/hooks/new.test.js', 'A'),
    file('.agents/skills/review-pr/SKILL.md'),
    file('.agents/agents/pr-reviewer.md'),
    file('.claude/settings.json'),
    file('.mcp.json'),
    file('REVIEW.md'),
    file('scripts/pre-push.js'),
    file('tools/github/lib/new.test.js', 'A'),
    file('infra/k8s/readme.md'),
    file('skaffold.yaml'),
    file('.env.example'),
  ],
};

for (const [level, files] of Object.entries(TABLE)) {
  test(`classify: ${level}`, () => {
    for (const entry of files) {
      assert.equal(levelOf(entry), level, `${entry.status} ${entry.path}`);
    }
  });
}

test('each review.json is valid, and its files and exact paths exist', () => {
  const loaded = loadProjects(ROOT);
  assert.ok(loaded.length > 0);
  for (const { dir, docs, checklists } of loaded) {
    for (const target of [...docs, ...checklists.map((entry) => entry.read)]) {
      assert.ok(fs.existsSync(path.join(ROOT, target)), `${dir}: ${target}`);
    }
    const config = path.join(ROOT, dir, 'review.json');
    if (!fs.existsSync(config)) continue;
    const { low = [], high = [] } = JSON.parse(fs.readFileSync(config, 'utf-8'));
    for (const exact of [...low, ...high].filter((glob) => !glob.includes('*'))) {
      assert.ok(fs.existsSync(path.join(ROOT, dir, exact)), `${dir}: ${exact} moved`);
    }
  }
  assert.throws(() => parseProject('apps/x', { hihg: ['a'] }), /unknown key/);
  assert.throws(() => parseProject('apps/x', { high: 'a' }), /text list/);
  assert.throws(() => parseProject('apps/x', { checklists: [{ paths: ['a'] }] }), /needs/);
});

test('the shared review files name no project', () => {
  const names = loadProjects(ROOT).map(({ dir }) => dir.split('/').pop());
  const shared = [
    'REVIEW.md',
    '.agents/agents/pr-reviewer.md',
    '.agents/skills/review-pr/SKILL.md',
    'tools/github/pr-review.js',
    'tools/github/lib/review-level.js',
    'tools/github/lib/review-projects.js',
    'tools/github/lib/review-findings.js',
    ...fs
      .readdirSync(path.join(ROOT, '.agents/skills/review-pr/checklists'))
      .map((name) => `.agents/skills/review-pr/checklists/${name}`),
  ];
  for (const name of shared) {
    const text = fs.readFileSync(path.join(ROOT, name), 'utf-8');
    for (const project of names) assert.ok(!text.includes(project), `${name} names ${project}`);
  }
});

test('readingList: points at the guide and the documents of each touched project', () => {
  const list = rules.readingList(
    [file('apps/shop/src/pages/login/page.tsx'), file('libs/shapes/src/a.ts')],
    projects,
  );
  assert.deepEqual(list.guides, ['REVIEW.md', 'apps/shop/AGENTS.md', 'libs/shapes/AGENTS.md']);
  assert.deepEqual(list.docs, ['docs/spec.md']);
  const own = (name) => `.agents/skills/review-pr/checklists/${name}`;
  assert.deepEqual(list.checklists, [
    own('security.md'),
    own('ui.md'),
    'copy.md',
    own('api-contract.md'),
  ]);
  for (const read of list.checklists.filter((name) => name !== 'copy.md')) {
    assert.ok(fs.existsSync(path.join(ROOT, read)), read);
  }
});

test('classify: the highest file wins, and nothing readable is high', () => {
  assert.equal(levelOf(file('README.md'), file('.github/workflows/ci.yml')), 'high');
  assert.equal(levelOf(), 'high');
  assert.equal(rules.classify(undefined, projects).level, 'high');
});

test('classify: a rename rates the old path and the new path', () => {
  assert.equal(levelOf(file('infra/x.yaml', 'D'), file('docs/x.md', 'A')), 'high');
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

test('classify: low holds only for a small change in one project', () => {
  const card = 'apps/shop/src/ui/Card.tsx';
  assert.equal(levelOf(file(card, 'M', { lines: 200 })), 'low');
  assert.equal(levelOf(file(card, 'M', { lines: 201 })), 'medium');
  assert.equal(levelOf(file('README.md', 'M', { lines: 600 })), 'low');
  assert.equal(levelOf(file('README.md', 'M', { lines: 601 })), 'medium');
  const many = Array.from({ length: 9 }, (_, i) => file(`apps/shop/src/ui/${i}.tsx`));
  assert.equal(levelOf(...many), 'medium');
  assert.equal(levelOf(file(card), file('apps/shop/README.md')), 'low');
  assert.equal(levelOf(file(card), file('apps/shop/src/server/list.ts')), 'medium');
  const tests = [file('apps/shop/a.spec.ts', 'A'), file('libs/shapes/a.spec.ts', 'A')];
  assert.equal(levelOf(...tests), 'medium');
});

test('the rules rate their own files and the workflow high', () => {
  for (const own of ['tools/github/pr-review.js', '.github/workflows/pr-review.yml']) {
    assert.equal(levelOf(file(own)), 'high');
  }
});

const event = (name, label, login) => ({ event: name, label: { name: label }, actor: { login } });
const BOT = 'github-actions[bot]';

test('raise: a level that a person set stays, and the bot level does not', () => {
  const raised = [event('labeled', 'review:low', BOT), event('labeled', 'review:high', 'jmbilizi')];
  assert.equal(rules.effectiveLevel('low', raised), 'high');
  assert.equal(rules.effectiveLevel('medium', raised), 'high');
  assert.equal(rules.effectiveLevel('low', [event('labeled', 'review:high', BOT)]), 'low');
  // The bot replaced the label. The raise still holds.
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

test('mode: only the exact value low merges', () => {
  assert.equal(rules.autoMergeMode('low'), 'low');
  for (const value of [undefined, null, '', 'off', 'medium', 'high', 'LOW', 'true', ' low']) {
    assert.equal(rules.autoMergeMode(value), 'observe');
  }
});

const SHA = 'a'.repeat(40);
const comment = (record, login = 'jmbilizi') => ({
  user: { login },
  body: `${rules.marker('record', record)}\n\ntext`,
});
const check = (name, conclusion = 'success', extra = {}) => ({
  name,
  status: 'completed',
  conclusion,
  app: { slug: 'github-actions' },
  ...extra,
});
const approve = { head: SHA, patch: 'p1', round: 1, verdict: 'approve' };
const facts = (overrides = {}, prOverrides = {}) => ({
  level: 'low',
  docsOnly: false,
  behindBy: 0,
  ciRuns: [{ head_sha: SHA, conclusion: 'success' }],
  checks: [check('node'), check('python', 'skipped')],
  status: { total_count: 0, state: 'pending' },
  patch: 'p1',
  comments: [comment(approve)],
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
    high: facts({ level: 'high' }),
    medium: facts({ level: 'medium' }),
    'no review': facts({ comments: [] }),
    'review by a stranger': facts({ comments: [comment(approve, 'stranger')] }),
    'review of another change': facts({
      comments: [comment({ ...approve, head: 'b', patch: 'p0' })],
    }),
    'quoted review': facts({
      comments: [{ user: { login: 'jmbilizi' }, body: `> ${comment(approve).body}` }],
    }),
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
    'agent asks for changes': facts({ comments: [comment({ ...approve, verdict: 'changes' })] }),
    'person asks for changes': facts({ reviews: [{ state: 'CHANGES_REQUESTED' }] }),
  };
  for (const [name, value] of Object.entries(blocked)) {
    assert.notEqual(rules.mergeBlockers(value).length, 0, name);
  }
});

test('merge: an update from the base branch keeps the approval, and docs need one too', () => {
  const updated = [comment({ ...approve, head: 'b'.repeat(40) })];
  assert.deepEqual(rules.mergeBlockers(facts({ comments: updated })), []);
  assert.notEqual(rules.mergeBlockers(facts({ comments: [], docsOnly: true })).length, 0);
  const unreadable = facts({ comments: [comment({ ...approve, head: 'b', patch: null })] });
  assert.notEqual(rules.mergeBlockers({ ...unreadable, patch: null }).length, 0);
});

test('nextStep: one review and one fix, and never a third review', () => {
  const review = (round, verdict, head = `h${round}`) => ({
    kind: 'record',
    round,
    verdict,
    head,
    patch: `p-${head}`,
  });
  const answer = (disputed = 0) => ({ kind: 'answer', disputed });
  const step = (level, head, history, changedLines = 5) => {
    const next = rules.nextStep({ level, head, patch: `p-${head}`, history, changedLines });
    return next.round ? `${next.step} ${next.round}` : next.step;
  };
  const first = [review(1, 'changes')];
  assert.equal(step('medium', 'h1', []), 'review 1');
  assert.equal(step('medium', 'h1', [review(1, 'approve')]), 'done');
  assert.equal(step('medium', 'h1', first), 'fix');
  assert.equal(step('medium', 'h2', first), 'fix');
  // The aim: a person reads a small fix, so no second review.
  assert.equal(step('high', 'h2', [...first, answer()]), 'person');
  assert.equal(step('high', 'h2', [review(1, 'approve')]), 'person');
  assert.equal(step('high', 'h2', [...first, answer()], 101), 'review 2');
  assert.equal(step('high', 'h2', [...first, answer()], null), 'review 2');
  // No person reads a low PR.
  assert.equal(step('low', 'h2', [...first, answer()]), 'review 2');
  assert.equal(step('low', 'h2', [review(1, 'approve')]), 'review 2');
  // A dispute, or an answer with no change, ends the loop.
  assert.equal(step('low', 'h2', [...first, answer(1)]), 'person');
  assert.equal(step('low', 'h1', [...first, answer()]), 'person');
  // The limit holds for each level, verdict and size.
  for (const level of rules.LEVELS) {
    for (const verdict of ['approve', 'changes']) {
      for (const lines of [1, 5000, null]) {
        const both = [...first, answer(), review(2, verdict)];
        assert.equal(step(level, 'h3', both, lines), 'person');
        assert.equal(step(level, 'h3', [...both, answer()], lines), 'person');
      }
    }
  }
  assert.equal(step('low', 'h2', [...first, answer(), review(2, 'approve')]), 'done');
  assert.equal(step('low', 'h2', [...first, answer(), review(2, 'changes')]), 'person');
});

test('marker: a reviewer name cannot close the HTML comment', () => {
  const record = { head: SHA, verdict: 'approve', reviewer: 'x --> y' };
  assert.equal(rules.marker('record', record).split('-->').length, 2);
  assert.deepEqual(rules.readHistory([comment(record)]), [{ ...record, kind: 'record' }]);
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
  // GitHub refuses to start a workflow with this trigger in a public repository.
  assert.doesNotMatch(workflow, /^ {2}pull_request_target:/m);
  // CI also runs after a merge. Without this line each merge starts a run that has no PR to judge.
  assert.match(workflow, /types: \[completed\]\n {4}branches-ignore: \[dev, test, main\]/);
  assert.match(workflow, /^ {2}pr-review:$/m);
  assert.equal(workflow.split('secrets.').length, 2);
  assert.ok(workflow.indexOf('secrets.') > workflow.indexOf('- name: Merge'));
  assert.doesNotMatch(workflow, /github\.event\.(pull_request|workflow_run)|head_ref/);
  for (const block of workflow.split(/run: /).slice(1)) {
    assert.doesNotMatch(block.split(/\n {6}[-#]/)[0], /\$\{\{/);
  }
});

test('codeLines: counts code only', () => {
  const lines = { lines: 100 };
  const code = [file('apps/shop/src/a.ts', 'A', lines), file('infra/x.yaml', 'M', lines)];
  const rest = [
    file('apps/shop/src/a.spec.ts', 'A', lines),
    file('apps/shop/AGENTS.md', 'M', lines),
    file('pnpm-lock.yaml', 'M', lines),
    file('tools/x/fixtures/render.yaml', 'M', lines),
    file('apps/shop/src/old.ts', 'D', lines),
    file('apps/shop/logo.png', 'A', { lines: NaN }),
  ];
  assert.equal(rules.codeLines([...code, ...rest]), 200);
});
