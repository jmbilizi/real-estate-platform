# Review Rules

What a reviewer reports on a PR in this repo. These rules hold for every project. What is specific
to a project is in its `AGENTS.md` and in the documents that its `review.json` names.

## Report

| Severity       | Meaning                                                                              | Blocks |
| -------------- | ------------------------------------------------------------------------------------ | ------ |
| `important`    | This PR adds a bug, a security hole, a broken edge case, or breaks a rule of a guide | Yes    |
| `nit`          | A small improvement. Five at most                                                    | No     |
| `pre-existing` | A real bug in the code near the change that this PR did not cause                    | No     |

Each finding needs a file, a line, and a concrete failure: this input or state gives this wrong
result. For a guide or a doc, a failure is a statement that is false. For config, it is a value that
goes to the wrong place.

- Try to disprove each finding before you report it. Drop it if you cannot name the failure.
- Report a class of bug once, and list every place that has it.
- Check that the change does what its ticket asks. A missing acceptance criterion is `important`.
- A list of business objects in client code is `important`: the owner service holds it, and the
  client reads it. So is a page whose API does not exist. See
  `.agents/skills/build-feature/SKILL.md`.
- A departure from the product spec with no ruling in the ticket is `important`.
- If there is nothing to fix, say so.

## Do not report

- Style, format, types and lint. CI checks them.
- Generated files, lockfiles and snapshots. Report only a change that has no source.
- A test that you would like, when no named failure is untested.
- An idea for another design, when this one works.
