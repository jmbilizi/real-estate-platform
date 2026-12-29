#!/usr/bin/env node
/**
 * PostToolUse hook (Bash): after `gh pr create` prints the URL of a new PR, it tells the agent to
 * start the review (#1088). It only prints. Exit 2 shows stderr to the agent, and the command has
 * already run, so nothing is blocked. On any other input it exits 0.
 */

const CREATE = /(^|[\n;&|(]\s*)(\w+=\S+\s+)*gh\s+pr\s+create\b/;
const URL = /https:\/\/[^\s"\\]+\/pull\/(\d+)/;

/** The number of the PR that this tool call opened, or null. */
function openedPr(payload) {
  if (!CREATE.test(payload?.tool_input?.command ?? '')) return null;
  const response = payload.tool_response;
  const output = typeof response === 'string' ? response : (response?.stdout ?? '');
  const match = URL.exec(output);
  return match ? Number(match[1]) : null;
}

if (require.main === module) {
  let input = '';
  process.stdin.on('data', (chunk) => (input += chunk));
  process.stdin.on('end', () => {
    let number = null;
    try {
      number = openedPr(JSON.parse(input));
    } catch {
      // Not a payload that this hook knows.
    }
    if (number === null) process.exit(0);
    process.stderr.write(
      `PR #${number} is open. Start its review now: use the review-pr skill, or run ` +
        `"pnpm run gh:pr:review -- next --pr ${number}" and do the step that it prints.\n`,
    );
    process.exit(2);
  });
}

module.exports = { openedPr };
