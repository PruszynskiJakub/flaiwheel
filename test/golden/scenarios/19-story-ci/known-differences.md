# Known differences: 19-story-ci

No output line differs from GOLDENS.md scenario 19; nothing is tolerated.

## notes

The paper's first two steps are GOLDENS 15's: `policy copy story`, then the runner writes the copy with the two lines
changed (`ci` after `comments`, and `ready` requiring it). The steps "as story-happy up to `waiting ci for world`" are
GOLDENS 1's ticks 1 to 5 and the spec approval, written from its paper lines with `13 goals pinned`; story-happy's
`status` and `ready-approved` approval are not played there. The `world: ci …` blocks print no output (exit 0). The
review's and the PR body's writer's output in the rework round, which the paper leaves out, is marked `  | …`.

The coder's rework scripts write `e2e.txt` only when `$FLAIWHEEL_BRIEF` holds `CI e2e failed`, so a brief that didn't
name the failed run would leave nothing to commit and the transcript's `D2 T2` (and `D3 T3`) would fail. The second
`description` script writes a different `pr.md` (hash `H3`).

## facts

Asserted: `waiting.md` lists `ci · no CI yet at …` under the world and `ready-approved` before the first CI result; after the three ticks, seven
`run.planned` (one rework for the failed run); the rework brief has `- CI e2e failed at … (details in rework.md)` under
`## Rework` and its `inputs/rework.md` the section `## CI e2e failed on PR #1 at …` with `No log was read for it, and
the forge gave no URL.`; the reviewer's brief has `This diff is issue-1-r5's rework for:` then the CI line; after
`ready` is taken `waiting.md` lists `merged · PR #1` and no `ci`; at the end, runs spec, code, review, description, code,
review, description, code; two `action.finished` for ready (ready/1, undo-1); two `waiting` for ready-approved (D1,
D2); `issue-1-r8`'s brief and `rework.md` name the CI failure; one PR, open, and `forge/prs/1.json` has `"draft": true`.
