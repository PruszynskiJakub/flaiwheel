# Known differences: 13-story-comments

No output line differs from GOLDENS.md scenario 13; nothing is tolerated.

## notes

The builder's rework starts in the tick that plans it and the judge on the next (SPEC §12 step 4, amended paper);
the PR body's writer on the one after (the new diff makes `description` stale); the step list's four ticks before
the resolve match the transcript. The three runs' output, which the paper leaves out, is marked `  | …`.

The `$ world: comment on PR 1` block isn't in the paper, which starts at the first tick after the comment. Its label
follows the paper's `$ world: resolve comment c1 on PR 1`.

## facts

All asserted and holding: exactly one builder rework (runs writer, builder, judge, writer/pr, builder, judge,
writer/pr; seven `run.planned`, though c1 stayed open for two more ticks); `waiting.md` names `comments` and
`ready-approved`; the last tick plans nothing (still seven `run.planned`; 51 entries, the last being issue-1:51); the
open PR's body is the rewritten pr.md, set by the second push.

"The rework brief quotes the comment as data": the builder's script touches `runs/issue-1-r5/brief-quotes-c1` only if
`$FLAIWHEEL_BRIEF` contains the comment's text, and the `path` fact asserts that marker. This failed at first (code
bug: the brief had only `- comments: 1 open: c1`); fixed in src/runtime/brief.ts, which now quotes each open
comment's text under the failure. See NOTES.md, Golden deviations.
