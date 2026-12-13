# Known differences: 16-story-policy-pinned

No output line differs from GOLDENS.md scenario 16; nothing is tolerated.

## notes

The steps "as story-happy up to `waiting ready-approved`" are written from GOLDENS 1's paper lines. The runner adds
`.flaiwheel/policies/story.yaml` (a copy of the built-in story with GOLDENS 16's lines, through scenario.json's `copy`) uncommitted in the home's checkout. The second review's output,
which the paper leaves out, is marked `  | …`.

## facts

Asserted: "the tick after the edit changed nothing": still 29 entries. "no goal that held was made again": runs spec,
code, review, description, second-review; six `evidence`; two `action.requested`; one PR, open; one
`policy.migrated`. "ready-approved is still the one wait at D1": two `waiting` in all, `waiting.md` names
ready-approved only. "the second review's brief has no skill hint and an Outputs line for findings.json": a `path`
fact on `runs/issue-1-r5/brief.md`.
