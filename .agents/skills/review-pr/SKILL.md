---
name: review-pr
description:
  Rates how much review a PR needs (low, medium, high, critical), raises the level, dispatches an
  independent reviewer, and records the result for the head commit. Use when a PR opens or gets a
  new push, and for "review this PR", "what review level is this", "raise the review level", "who
  reviews this", "why did this PR not merge".
---

# Review PR

`tools/github/lib/review-level.js` holds the rules. `.github/workflows/pr-review.yml` applies them:
it labels each PR to `dev` and merges the ones that need no person. **Agents never merge.**

| Label             | Typical change                                                                            | Before the merge                                  | Who merges                                 |
| ----------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------ |
| `review:low`      | README files, `docs/*.md`, new test files                                                 | Green CI                                          | The workflow                               |
| `review:medium`   | Page or service code in one project, changed tests                                        | Green CI and an agent review of the head commit   | The user. The workflow, if `medium` is set |
| `review:high`     | Contracts, migrations, two projects, dependencies, legal copy, agent guides, unknown path | Agent review and the user's approval              | The user                                   |
| `review:critical` | Auth, permissions, personal data, secrets, gateway, CI, deploy, infra, these rules        | Agent review and a careful line-by-line user read | The user                                   |

A diff over 600 lines or 25 files goes up one level.

## Set the level

1. Rate the branch before you open the PR: `pnpm run gh:pr:review -- classify`. The output names the
   files that set the level. If one small file raises a large PR, put that file in its own ticket.
2. Raise the level when you know a risk that the paths do not show. Examples: a change to money or
   dates, a slow query, a change you could not test.

   ```bash
   pnpm run gh:pr:review -- raise --pr 42 --level high --reason "Changes how sold prices round"
   ```

3. Never lower a level, and never remove a `review:` label that another agent or the user set. If
   the rule is wrong, open a ticket to change it.
4. The label `do-not-merge` stops the workflow at every level.

## Choose the reviewer

Levels medium, high and critical need a reviewer. Low does not.

- Start a new agent with a fresh context. Never use the author agent, a fork of it, or a lane that
  wrote part of the diff.
- Use a different model from the author's when one fits the work.
- For high and critical, use the same tier as the author or a higher one.
- Also run `cribstop-compliance-reviewer` for user-facing copy and `contract-sync-reviewer` for API
  shapes.

All agents share one GitHub account. CI checks that a record exists for the commit. **CI cannot
prove that the reviewer was independent. That is a process rule, and you must keep it.** This is why
automatic merging of medium starts switched off.

## Hand over

Give the reviewer the ticket number, the PR number, the head SHA, and the range from
`pnpm run dev:review-range`. Tell it to read `AGENTS.md` and the project guide. Do not give it your
conclusions, your doubts, or your test results. Ask it to return:

- a verdict: `approve` or `changes`
- each finding with its file, line, and failure scenario: the input, and the wrong result
- the tests and commands it ran, with their output
- what it could not check

The reviewer reads and runs. It does not edit.

## Record and fix

1. Record the result for the commit that was read. The script refuses any other commit.

   ```bash
   pnpm run gh:pr:review -- record --pr 42 --head <sha> --verdict approve \
     --reviewer "general-purpose, <model>" --author "principal-engineer, <model>" --body-file ./review.md
   ```

2. The author fixes the findings. The reviewer does not.
3. A push makes the record stale. Send the new commits to the same reviewer, or to a new one. Record
   again.
4. Stop after two rounds that end in `changes`. Put the open point on the PR and leave it for the
   user.

## Leave it for the user

Leave high and critical in `In Review` with the record on the PR. State what the user must decide.
Do not wait and do not ask again.

## When a PR does not merge

The run summary of the `PR Review Level` workflow gives the reason for each open PR. The usual ones:

- `branch is behind dev`: merge `origin/dev` into the branch and push. Two PRs that pass alone can
  fail together, so CI must see the current `dev`. A PR that holds only docs is exempt.
- A pending or failed check: fix it. The next CI run starts the workflow again.
- `no agent review for this commit`: record one.

Start the workflow by hand with `gh workflow run pr-review.yml`.

## The switch

The repository variable `REVIEW_AUTO_MERGE` controls automatic merging. Only the user changes it.

```bash
gh variable set REVIEW_AUTO_MERGE --body off      # Nothing merges by itself
gh variable set REVIEW_AUTO_MERGE --body low      # The default when the variable is not set
gh variable set REVIEW_AUTO_MERGE --body medium   # Low, and medium with an approve record
```

Any other value means `off`.
