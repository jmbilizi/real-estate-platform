/**
 * The JSON that the reviewer and the author write, and the PR comments made from it (#1088).
 * Pure. The verdict comes from the findings, so a review cannot approve and ask for a fix.
 */

const { LEVELS, marker } = require('./review-level');

const SEVERITIES = {
  important: '🔴 Important: fix before the merge',
  nit: '🟡 Nit: optional',
  'pre-existing': '🟣 Pre-existing: not caused by this PR',
};
const NIT_LIMIT = 5;
const ACTIONS = ['fixed', 'disputed'];

const isText = (value) => typeof value === 'string' && value.trim() !== '';

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`The input is not JSON: ${error.message}`);
  }
}

/**
 * Reviewer input:
 *   { "summary": "...", "notChecked": "...",
 *     "raise": { "level": "medium", "reason": "..." },
 *     "findings": [{ "severity": "important", "file": "a.ts", "line": 3, "problem": "", "fix": "" }] }
 */
function parseReview(text, round) {
  const input = parseJson(text);
  if (!isText(input.summary)) throw new Error('"summary" is required');
  if (!isText(input.notChecked)) throw new Error('"notChecked" is required. Write "Nothing" if so');
  if (!Array.isArray(input.findings)) throw new Error('"findings" must be a list');
  if (input.raise && !(LEVELS.includes(input.raise.level) && isText(input.raise.reason))) {
    throw new Error('"raise" needs a known level and a reason');
  }
  input.findings.forEach((finding, i) => {
    const at = `findings[${i}]`;
    if (!finding || !SEVERITIES[finding.severity]) {
      throw new Error(`${at}: severity must be ${Object.keys(SEVERITIES).join(' | ')}`);
    }
    if (!isText(finding.file) || !Number.isInteger(finding.line)) {
      throw new Error(`${at}: "file" and "line" are required evidence`);
    }
    if (!isText(finding.problem)) throw new Error(`${at}: "problem" is required`);
  });
  const of = (severity) => input.findings.filter((finding) => finding.severity === severity);
  const important = of('important').map((finding, i) => ({ ...finding, id: `R${round}-${i + 1}` }));
  return {
    summary: input.summary,
    notChecked: input.notChecked,
    raise: input.raise || null,
    important,
    nits: of('nit').slice(0, NIT_LIMIT),
    droppedNits: Math.max(0, of('nit').length - NIT_LIMIT),
    preExisting: of('pre-existing'),
    verdict: important.length ? 'changes' : 'approve',
  };
}

const bullet = ({ id, file, line, problem, fix }) =>
  `- ${id ? `**${id}** ` : ''}\`${file}:${line}\` ${problem}${isText(fix) ? ` **Fix:** ${fix}` : ''}`;

function renderReview(review, { head, patch, round, reviewer, author }) {
  const { important, nits, droppedNits, preExisting, verdict } = review;
  const data = { head, patch, round, verdict, reviewer, author, ids: important.map((f) => f.id) };
  const section = (severity, list) =>
    list.length ? [`**${SEVERITIES[severity]}**\n\n${list.map(bullet).join('\n')}`] : [];
  const count = `${important.length} important, ${nits.length} nits, ${preExisting.length} pre-existing`;
  return [
    marker('record', data),
    `### Agent review ${round}: ${important.length ? 'fix first' : 'nothing to fix'} (${count})`,
    review.summary,
    ...section('important', important),
    ...section('nit', nits),
    ...(droppedNits ? [`${droppedNits} more nits are not listed.`] : []),
    ...section('pre-existing', preExisting),
    `**Not checked:** ${review.notChecked}`,
    `Commit ${head}. Reviewer: ${reviewer}. Author: ${author}.`,
  ].join('\n\n');
}

/** Author input: { "R1-1": { "action": "fixed", "note": "..." } }. Every important finding needs one. */
function parseAnswer(text, record) {
  const input = parseJson(text);
  for (const id of Object.keys(input)) {
    if (!record.ids.includes(id)) throw new Error(`${id} is not a finding of this review`);
  }
  return record.ids.map((id) => {
    const { action, note } = input[id] || {};
    if (!ACTIONS.includes(action)) throw new Error(`${id}: action must be ${ACTIONS.join(' | ')}`);
    if (!isText(note)) throw new Error(`${id}: "note" is required`);
    return { id, action, note };
  });
}

function renderAnswer(answers, { head, round }) {
  const disputed = answers.filter((answer) => answer.action === 'disputed').length;
  return [
    marker('answer', { head, round, disputed }),
    `### Author answer to review ${round}`,
    answers.map(({ id, action, note }) => `- **${id}** ${action}: ${note}`).join('\n'),
  ].join('\n\n');
}

module.exports = { parseReview, renderReview, parseAnswer, renderAnswer };
