# Known differences: 05-story-crash-recovery

## transcript.txt
+ `issue-1:20 runtime run.started issue-1-r4 judge (scripted, snapshot at T1)`
+ `  | $ flaiwheel end ok`
+ `  |   ended ok (issue-1:21)`
+ `  |   news: none`
+ `  | [agent issue-1-r4 exited 0]`
+ `issue-1:21 agent:issue-1-r4 run.ended ok`
+ `issue-1:22 runtime evidence review ok · diff D1, 0 open findings (issue-1-r4)`
- `issue-1:23 runtime evidence review ok · diff D1, 0 open findings (issue-1-r4)`
- `issue-1:24 runtime door.requested open-pr issue-1/pr/1`
- `issue-1:25 runtime door.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1 (replayed)`
+ `issue-1:24 runtime door.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1 (replayed)`

1. The faulted tick (the seven `+` lines). Paper: `$ FLAIWHEEL_FAULT=open-pr.after_effect flaiwheel tick` followed
   at once by `[exit 137]`. Program: before dying it prints what it appended so far: the judge's `run.started`, its
   four output lines, `run.ended` and `evidence review`, then `[exit 137]`. The `door.requested` it appended at
   issue-1:23 is not printed: the process is killed right after open-pr's effect, before the tick prints that line.
   SPEC §12: a tick "prints one line per entry appended". Verdict: paper error (the paper shows none of the lines the
   tick appended before the fault, and marks no `…`).
2. Numbering from the judge's evidence on (the three `-` lines and the last `+` line). Paper: `issue-1:23`
   evidence review, `issue-1:24` door.requested, `issue-1:25` replayed door.finished. Program: `issue-1:22`,
   `issue-1:23`, `issue-1:24` (the program's `issue-1:22`/`issue-1:23` in the journal block fall under the paper's
   `…` there; its replayed `issue-1:24 … (replayed)` is the `+` line). The judge is
   planned at issue-1:19, so by GOLDENS 1 (run.started, run.ended, evidence, door.requested) these are 20-23 and the
   replay is 24. Verdict: paper error, NOTES.md Spec questions (GOLDENS 5 numbering). The replayed line's text,
   `(replayed)` included, matches.

3. Not a difference: the paper's `…  comments, up-to-date, waiting ready-approved · diff D1` after the replayed line
   is written out as the four lines it names, as story-happy (GOLDENS 1, issue-1:22 to issue-1:25) prints them,
   with `issue-1:…` for their seqs (the paper numbers them from 26, the program from 25: the same off-by-one as 2).
   A gap there would also swallow the program's replayed line, leaving it unchecked.

## facts

"Exactly one forge PR" is the `prs` fact. "The crash did not count as rework (rework 0 of 2 in status)": the paper's
steps have no `status`, so a `status issue-1` step was added after the paper's last step; its block is written as
`…rework 0 of 2` then `…`. Not a difference.
