# Known differences: 14-story-spec-rejected

No output line differs from GOLDENS.md scenario 14; nothing is tolerated.

## notes

The paper's transcript starts at the reject; the first tick (the first step) is written from GOLDENS 1's first tick,
which it is (the reject is issue-1:9 at spec H1). The paper leaves the second writer's output out; the expected file
has `  | …` there. The trailing `…` stands for the rest of the last tick and the `status` block (also compared on
its own as `status.txt`).

The second `spec` script appends the empty-file case to `spec.md` only when `$FLAIWHEEL_BRIEF` holds the owner's
note, so a brief without it would keep hash `H1` and the transcript's `text H2` would fail.

## facts

Asserted: "status shows rework 0 of 2" (`status.txt`, `…rework 0 of 2…`); runs spec, spec, code; two `run.started`
after the rejection's tick; no `escalated`; the writer's brief has the note under `## Rework` and its
`inputs/rework.md` quotes it; both specs kept in `runs/issue-1-r1/out/` and `runs/issue-1-r2/out/`; the coder's
brief names the second and not the first.
