const { test } = require('node:test');
const assert = require('node:assert');

const { parseReview, renderReview, parseAnswer, renderAnswer } = require('./review-findings');
const { readHistory } = require('./review-level');

const finding = (severity, extra = {}) => ({
  severity,
  file: 'a.ts',
  line: 3,
  problem: 'x gives y',
  ...extra,
});
const input = (findings, extra = {}) =>
  JSON.stringify({ summary: 'Adds a.', notChecked: 'Nothing', findings, ...extra });
const history = (body) => readHistory([{ user: { login: 'jmbilizi' }, body }]);
const meta = { head: 'h', patch: 'p', round: 1, reviewer: 'r', author: 'a' };

test('review: only an important finding asks for changes', () => {
  assert.equal(parseReview(input([]), 1).verdict, 'approve');
  assert.equal(parseReview(input([finding('nit'), finding('pre-existing')]), 1).verdict, 'approve');
  const review = parseReview(input([finding('nit'), finding('important')]), 2);
  assert.equal(review.verdict, 'changes');
  assert.equal(review.important[0].id, 'R2-1');
});

test('review: keeps five nits and counts the rest', () => {
  const review = parseReview(input(Array.from({ length: 7 }, () => finding('nit'))), 1);
  assert.equal(review.nits.length, 5);
  assert.match(renderReview(review, meta), /2 more nits/);
});

test('review: refuses a finding without evidence and an incomplete review', () => {
  for (const bad of [
    'text',
    input([finding('bug')]),
    input([finding('nit', { file: '' })]),
    input([finding('nit', { line: undefined })]),
    input([finding('nit', { problem: ' ' })]),
    input([], { summary: '' }),
    input([], { notChecked: undefined }),
    input([], { raise: { level: 'critical', reason: 'x' } }),
    input([], { raise: { level: 'high' } }),
    input('none'),
  ]) {
    assert.throws(() => parseReview(bad, 1), undefined, bad);
  }
});

test('comments: the next command reads back what the reviewer and the author posted', () => {
  const body = renderReview(parseReview(input([finding('important')]), 1), meta);
  const [record] = history(body);
  assert.deepEqual(record, { kind: 'record', ...meta, verdict: 'changes', ids: ['R1-1'] });

  const answers = parseAnswer('{"R1-1":{"action":"disputed","note":"y is right"}}', record);
  const [answer] = history(renderAnswer(answers, { head: 'h', round: 1 }));
  assert.deepEqual(answer, { kind: 'answer', head: 'h', round: 1, disputed: 1 });
});

test('answer: each important finding needs an action and a note', () => {
  const record = { ids: ['R1-1', 'R1-2'] };
  const fixed = { action: 'fixed', note: 'done' };
  assert.equal(parseAnswer(JSON.stringify({ 'R1-1': fixed, 'R1-2': fixed }), record).length, 2);
  for (const bad of [
    { 'R1-1': fixed },
    { 'R1-1': fixed, 'R1-2': { action: 'later', note: 'x' } },
    { 'R1-1': fixed, 'R1-2': { action: 'fixed' } },
    { 'R1-1': fixed, 'R1-2': fixed, 'R9-1': fixed },
  ]) {
    assert.throws(() => parseAnswer(JSON.stringify(bad), record));
  }
});
