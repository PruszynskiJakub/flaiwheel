# Known differences: 12-story-base-moves-conflict

## transcript.txt
- `issue-1:26 world observed base main C2`
+ `issue-1:26 world observed base main C1`
+ `issue-1:30 runtime run.started issue-1-r4 builder (scripted, worktree at T1)`
+ `  | $ git merge -q origin/main`
+ `  |   Auto-merging ok.txt`
+ `  |   CONFLICT (add/add): Merge conflict in ok.txt`
+ `  |   Automatic merge failed; fix conflicts and then commit the result.`
+ `  |   [exit 1]`
+ `  | write ok.txt (3 bytes)`
+ `  | commit "merge main"`
+ `  | $ flaiwheel end ok`
+ `  |   ended ok (issue-1:31)`
+ `  |   news: none`
+ `  | [agent issue-1-r4 exited 0]`
+ `issue-1:31 agent:issue-1-r4 run.ended ok`
+ `issue-1:32 world observed branch story/issue-1 · D2 T1`
+ `issue-1:33 runtime evidence code ok · D2 T1 (issue-1-r4)`
+ `issue-1:34 runtime run.planned issue-1-r5 judge for review: due, stale (code changed: D1 → D2)`
- `issue-1:30 runtime run.started issue-1-r4 builder (scripted, worktree at T1)`
- `  | git merge origin/main → conflict in ok.txt, resolved to "ok"`
- `  | commit "merge main"`
+ `issue-1:35 runtime run.started issue-1-r5 judge (scripted, snapshot at T1)`
- `issue-1:31 agent:issue-1-r4 run.ended ok`
- `issue-1:32 world observed branch story/issue-1 · D2 T3`
- `issue-1:33 runtime evidence code ok · D2 T3 (issue-1-r4)`
- `issue-1:34 runtime evidence tests ok · tree T3`
- `issue-1:35 runtime run.planned issue-1-r5 judge for review: due, stale (code changed: D1 → D2)`
+ `issue-1:36 agent:issue-1-r5 run.ended ok`
+ `issue-1:37 runtime evidence review ok · diff D2, 0 open findings (issue-1-r5)`
+ `issue-1:38 runtime door.requested update-branch issue-1/up-to-date/3`
+ `issue-1:39 runtime door.finished update-branch issue-1/up-to-date/3 ok · already contains C1`
+ `issue-1:40 runtime waiting ready-approved for owner · diff D2`
- `issue-1:36 runtime run.started issue-1-r5 judge (scripted, snapshot at T3)`
- `issue-1:37 agent:issue-1-r5 run.ended ok`
- `issue-1:38 runtime evidence review ok · diff D2, 0 open findings (issue-1-r5)`
- `issue-1:39 runtime door.requested open-pr issue-1/pr/2`
- `issue-1:40 runtime door.finished open-pr issue-1/pr/2 ok · pushed T3 to PR #1`
- `issue-1:41 runtime door.requested update-branch issue-1/up-to-date/3`
- `issue-1:42 runtime door.finished update-branch issue-1/up-to-date/3 ok · already contains C2`
- `issue-1:43 runtime waiting ready-approved for owner · diff D2`
+ `nothing to do`

The lines above pair up tick by tick (the alignment anchors every `$` line the paper shows). In the program's
numbering C1 is the pushed base commit (the paper calls it C2), and T1 is the merged branch tree. The differences:

1. `issue-1:26 world observed base main C2` against `… C1` (and `already contains C2` against `C1` later).
   Verdict: paper error (id numbering). The paper counts the builder's commit C1, which it never prints. SPEC §15
   numbers ids by first appearance. The same kind of difference as in 11.

2. Tick boundary. The paper starts issue-1-r4 in tick 2. The program plans it at issue-1:29 and starts it in the same
   tick (issue-1:30). Paper tick 3 (the judge) is program tick 2, and the program's tick 3 prints `nothing to do`.
   Verdict: paper error, as NOTES.md Spec questions (GOLDENS 12 and 13 tick boundaries) and NOTES Chunk 5a already
   rule: SPEC §12 step 4 launches a run planned while settling in the same tick. The seqs agree up to issue-1:31.

3. Agent output of issue-1-r4. The paper prints prose: `  | git merge origin/main → conflict in ok.txt, resolved to
   "ok"` and `  | commit "merge main"`, with nothing after. The program prints the script's real steps (`$ git
   merge -q origin/main`, git's conflict lines, `[exit 1]`, `write ok.txt (3 bytes)`, `commit "merge main"`, the
   reply to `end ok`, `[agent issue-1-r4 exited 0]`). Verdict: paper error (prose instead of output). The rest of
   issue-1-r4's output and all of issue-1-r5's are agent output the paper leaves out ("most of it is left out
   here"), marked `  | …` in the expected file (NOTES.md, Golden runner); they would not differ, but the tick
   boundary (2) puts the program's issue-1-r4 block one tick earlier, so its lines show as `+` anyway.

4. The merged tree is T1, not a new T3. The paper writes `D2 T3`, `tests ok · tree T3`, `snapshot at T3` and
   `pushed T3 to PR #1`. Git trees are content-addressed. Base C2 is T0 plus `ok.txt` = `ko`. The builder resolves
   `ok.txt` to `ok`, which gives T0 plus `ok.txt` = `ok`: exactly the tree T1 that the first builder made. D2 is
   right: the diff from merge-base C2 changes `ko` to `ok`, while D1 adds the file. Verdict: paper error (the
   scenario as written can't produce a new tree). Knock-on effects in the program, each following the SPEC from T1:
   - No `evidence tests ok · tree T3` (paper issue-1:34). The tests evidence at T1 (issue-1:12) is still at the
     current versions (SPEC §9, §7.1; versions keyed `{ code: <tree> }`, NOTES Chunk 3). So the judge is planned at
     issue-1:34 (the same text as the paper's issue-1:35), and every later seq is lower.
   - No `open-pr issue-1/pr/2` crossing (paper issue-1:39/40 `pushed T3 to PR #1`). `pr`'s only version is the
     implied branch tree (SPEC §5 "Implied versions"), still T1, so `pr` holds. The program goes on with
     `update-branch issue-1/up-to-date/3 ok · already contains C1` and `waiting ready-approved … diff D2` (paper
     41/42/43). Verdict: spec gap, see NOTES.md Spec questions (open-pr's implied version is the tree; a conflict
     resolution that gives a tree the branch had before is never pushed). The program's reading (SPEC §5 as
     written) is kept, so these lines are known differences. The effect: the merge commit is never pushed; the
     remote's `story/issue-1` stays at the first builder's commit, which doesn't contain the base, yet
     `up-to-date` holds and `ready-approved` is asked at D2.

5. The status block: the paper shows none (`…`). No verdict needed.

## facts

All asserted: three `waiting` entries (spec-approved, ready-approved at D1, ready-approved at D2), so `ready-approved`
is asked again; `waiting.md` names ready-approved; runs writer, builder, judge, builder, judge; one PR, open.
"The earlier wait at D1 is no longer in waiting.md" is asserted with the raw patch ids, because the `waiting-md`
fact isn't normalised. A patch id depends only on the diff's content, so D1 (add `ok.txt` = `ok`) and D2 (`ko` → `ok`)
are the same in every run. waiting.md contains `ready-approved · diff <D2>` and lacks D1.
