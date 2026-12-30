---
name: review-pr
description:
  Gets a PR reviewed and brings it to its end state. One reviewer agent, at most two reviews. Use
  right after you open a PR, after you push to an open PR, and for "review this PR", "what review
  level is this", "why did this PR not merge", "does this need a person".
---

# Review PR

`gh:pr:review` holds the rules and the state. This file is the loop for the author. The rules for
the reviewer are in `REVIEW.md` and `.agents/agents/pr-reviewer.md`. **Agents never merge.**

**Every PR gets the agent review, at every level.** The label only tells the human reviewer how much
attention the PR needs. The human reviewer is one person. That is the owner of the account that
opened the PR when nobody else is named. GitHub does not let that person approve their own PR, so
their merge is the approval.

| Label           | Typical change                                                          | Attention from the human reviewer               |
| --------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| `review:low`    | Docs, new tests, a small change in a path that the project lists as low | None. The agent review and CI are enough        |
| `review:medium` | Ordinary code, contracts, dependencies, guides                          | Read the description and the agent review       |
| `review:high`   | Auth, personal data, money, legal copy, migrations, CI, deploy          | Also read the diff of the files that set `high` |

## The loop

1. Open the PR. Then run:

   ```bash
   pnpm run gh:pr:review -- next --pr 42
   ```

2. Do what it prints. It gives one step:
   - **review**: dispatch one `pr-reviewer` agent with a fresh context, at the mid model tier. Give
     it the PR number and your own agent name and model. Give it nothing else: no conclusions, no
     doubts, no test results. Wait for it. It posts the review on the PR.
   - **fix**: fix every `important` finding in one push, and every other place with the same bug.
     Then answer each one with the command below. Fix a nit only when you already change that code.
     Put a pre-existing bug in its own ticket.
   - **person** or **done**: stop. Do not ask for another review.

3. Answer the findings on stdin. The command prints the next step:

   ```bash
   pnpm run gh:pr:review -- answer --pr 42 --file - <<'JSON'
   { "R1-1": { "action": "fixed", "note": "The query now binds the id." } }
   JSON
   ```

   Use `disputed` with your evidence when the finding is wrong. Then a person decides. Do not argue
   in a loop.

4. Watch CI until it ends: `gh pr checks 42 --watch`. Fix a failure in the same push as the findings
   when you can.

## The limit

Aim for one review and one fix. The script asks for a second review only when no person will read
the fix, or when the fix is larger than 100 lines. The second review reads only the fix. The script
refuses a third. After that, a person decides.

An approval holds for the exact change. An update from `dev` keeps it. After an approval, do not
push a nit: any new edit makes the approval stale.

## The level

The changed paths set the level. The reviewer or you can raise it. Nobody lowers it.

```bash
pnpm run gh:pr:review -- classify                 # Before you open the PR
pnpm run gh:pr:review -- raise --pr 42 --level medium --reason "Changes how prices round"
```

If one sensitive file raises a large PR, put that file in its own ticket. The label `do-not-merge`
stops the workflow at every level.

## A stacked PR

A PR that goes to a feature branch gets the same loop. The review reads only its own change. The PR
stays a draft until its parent merges. Then point it at `dev`. The approval stays valid. See
`AGENTS.md` → "Stacked PRs".

`next` prints the size of the code. Above 500 lines, split the PR before the review.

## Rules of a project

Shared files name no project. Each project has its own `review.json` beside its `AGENTS.md`. The
file is optional. Without it, the code is `medium`, sensitive names are `high`, and the reviewer
still reads the project `AGENTS.md`.

```json
{
  "docs": ["PRD.md"],
  "low": ["src/components/**"],
  "high": ["src/leads/**"],
  "checklists": [{ "paths": ["src/**"], "read": "path/to/checklist.md" }]
}
```

`docs` and `read` start at the repo root. The other paths start at the project. Every change to a
`review.json` is `high`.

## Why did a PR not merge

The run summary of the `PR Review Level` workflow gives the reason for each open PR. Start it with
`gh workflow run pr-review.yml`. For `branch is behind dev`, merge `origin/dev` into the branch.

All agents share one GitHub account, so CI cannot prove that the reviewer was independent. You must
keep that rule.

Automatic merging of `low` is off until the user sets a repository variable. Only the user does
that. Until then the run summary says `would merge`.

```bash
gh variable set REVIEW_AUTO_MERGE --body low
```
