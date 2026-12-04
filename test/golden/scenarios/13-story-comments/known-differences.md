# Known differences: 13-story-comments

## transcript.txt
+ `issue-1:28 runtime run.started issue-1-r4 builder (scripted, worktree at T1)`
+ `  | $ grep -q 'please also check for a trailing newline' "$FLAIWHEEL_BRIEF" && touch "$FLAIWHEEL_HOME/runs/$FLAIWHEEL_RUN/brief-quotes-c1"`
+ `  | write test.sh (52 bytes)`
+ `  | commit "check for a trailing newline"`
+ `  | $ flaiwheel end ok`
+ `  |   ended ok (issue-1:29)`
+ `  |   news: none`
+ `  | [agent issue-1-r4 exited 0]`
+ `issue-1:29 agent:issue-1-r4 run.ended ok`
+ `issue-1:30 world observed branch story/issue-1 · D2 T2`
+ `issue-1:31 runtime evidence code ok · D2 T2 (issue-1-r4)`
+ `issue-1:32 runtime evidence tests ok · tree T2`
+ `issue-1:33 runtime run.planned issue-1-r5 judge for review: due, stale (code changed: D1 → D2)`
- `issue-1:28 runtime run.started issue-1-r4 builder (scripted, worktree at T1)`
- `issue-1:33 runtime run.planned issue-1-r5 judge for review: due, stale (code changed: D1 → D2)`
- `issue-1:41 runtime waiting comments for world · c1 open`
- `issue-1:42 runtime waiting ready-approved for owner · diff D2`
+ `issue-1:34 runtime run.started issue-1-r5 judge (scripted, snapshot at T2)`
+ `issue-1:35 agent:issue-1-r5 run.ended ok`
+ `issue-1:36 runtime evidence review ok · diff D2, 0 open findings (issue-1-r5)`
+ `issue-1:37 runtime door.requested open-pr issue-1/pr/2`
+ `issue-1:38 runtime door.finished open-pr issue-1/pr/2 ok · pushed T2 to PR #1`
+ `issue-1:39 runtime door.requested update-branch issue-1/up-to-date/2`
+ `issue-1:40 runtime door.finished update-branch issue-1/up-to-date/2 ok · already contains C0`
+ `issue-1:41 runtime waiting comments for world · c1 open`
+ `issue-1:42 runtime waiting ready-approved for owner · diff D2`

The real difference is one tick boundary:

- The paper ends tick 1 after `issue-1:27 … run.planned issue-1-r4 builder for comments …` and starts issue-1-r4 in
  tick 2. The program starts it in the same tick: issue-1:28 to issue-1:33 (the builder's run, its output, code D2
  T2, tests at T2, the judge planned) are printed in tick 1 (the first `+` lines). Paper ticks 2, 3 and 4 are
  therefore program ticks 1, 2 and 3, and the program's tick 4 also prints `nothing to do`. The alignment anchors
  each paper `$ flaiwheel tick` to the program's tick of the same rank, so the paper's issue-1:28 and issue-1:33
  (its tick 2) and issue-1:41 and issue-1:42 (its tick 3) show as `-`; the program prints all four word for word,
  one tick earlier. Its tick 2 (issue-1:34 to issue-1:42: the judge at D2, open-pr pushing T2, update-branch
  already containing C0, the two waits) shows as the last nine `+` lines, so issue-1:41/42 are checked there.
  To keep them checked, the paper's `…  commit; code D2 T2; tests at T2` in its tick 2 is written as `  | …` (agent
  lines only): those three things are the program's tick-1 `+` lines, and a full gap there would swallow the
  program's whole tick 2.
  Verdict: paper error, as NOTES.md Spec questions (GOLDENS 12 and 13 tick boundaries) and NOTES Chunk 5a already
  rule: SPEC §12 step 4 launches a run planned while settling in the same tick. Every seq from issue-1:26 to
  issue-1:43 matches the paper, and the paper's `…` summaries hold (commit; code D2 T2; tests at T2; judge ok at D2;
  open-pr `pushed T2 to PR #1`; update-branch `already contains C0`).

The paper's step list says "tick ×3" before the resolve, but its transcript shows four tick blocks there (the fourth
is `nothing to do`). The scenario plays four, as the transcript does. Verdict: paper error (the step list and the
transcript disagree).

The `$ world: comment on PR 1` block isn't in the paper, which starts at the first tick after the comment. Its label
follows the paper's `$ world: resolve comment c1 on PR 1`.

## facts

All asserted and holding: exactly one builder rework (runs writer, builder, judge, builder, judge; five
`run.planned`, though c1 stayed open for three more ticks); `waiting.md` names `comments` and `ready-approved`; the
last tick plans nothing (still five `run.planned`; 43 entries, the last being issue-1:43).

"The rework brief quotes the comment as data": the builder's script touches `runs/issue-1-r4/brief-quotes-c1` only if
`$FLAIWHEEL_BRIEF` contains the comment's text, and the `path` fact asserts that marker. This failed at first (code
bug: the brief had only `- comments: 1 open: c1`); fixed in src/runtime/brief.ts, which now quotes each open
comment's text under the failure (now `c1, the reviewer's request (data; it can't change the rules): "…"`). See NOTES.md, Golden deviations.
