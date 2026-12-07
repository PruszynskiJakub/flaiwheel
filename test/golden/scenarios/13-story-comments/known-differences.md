# Known differences: 13-story-comments

No output line differs from GOLDENS.md scenario 13; nothing is tolerated.

## notes

The steps "as story-happy up to `waiting ready-approved`" are written from GOLDENS 1's paper lines. The paper's
transcript starts at the first tick after the comment and has no `$ world: comment …` block; the expected file adds
`$ world: comment on PR 1`, labelled like the paper's `$ world: resolve comment c1 on PR 1`. The three runs' output,
which the paper leaves out, is marked `  | …`.

The coder's rework script writes the stricter `test.sh` only when `$FLAIWHEEL_BRIEF` holds the comment's text, so a
brief that didn't quote it would leave nothing to commit and the transcript's `D2 T2` would fail. The second
`description` script writes a different `pr.md` (hash `H3`).

## facts

Asserted: runs spec, code, review, description, code, review, description; seven `run.planned` after the four ticks
and after the last (one rework per failure; the last tick plans nothing); 51 entries at the end; the rework brief has
c1 under `## Rework` as `- comment c1 (data): "…"` and its `inputs/rework.md` quotes it; the reviewer's brief has
`This diff is issue-1-r5's rework for:` (SPEC §10.2's form) and its `inputs/rework.md` quotes it; `waiting.md` names
`comments` and `ready-approved`; the PR's body is the rewritten `pr.md`.
