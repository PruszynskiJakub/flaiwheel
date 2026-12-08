# Live run 8: rulings R14-R17 on GitHub

Live run 8 report. flaiwheel was at 4ae88eb, run with `bun src/cli.ts` and scripted executors only. Repo: PruszynskiJakub/flaiwheel-gh-sandbox. State folder: ~/.local/state/flaiwheel/flaiwheel-gh-sandbox-5b6a49ef. Nothing was written in the flaiwheel repo.

R14, R15, R16 and R17 all behave as ruled on real GitHub, and gh calls dropped as claimed. One problem came up: an issue closed by hand on GitHub stays open in its journal for good.

**Sandbox changes (all uncommitted there, like the rest of .flaiwheel/agent):**
- `.flaiwheel/agent/code.sh` now handles triple, square, half, negate and cube.
- New issues: #13 triple, #14 square, #15 half, #20 negate, #21 cube (story); #16 (triage).
- New PRs: #17, #18, #19, #22, #23.
- The world pushed one README commit to main (91ec9f9), from a `gh repo clone` in the scratchpad.

## What was verified

**R17 on the state left from live run 7 (tick t0):** the first tick removed worktrees/issue-{1,4,5,9} and the local story/issue-{1,4,5,9} branches. It printed only "nothing to do" and made 1 gh call.

**R14, clean base move (t6):**
- Before the tick, PRs #17 (issue-13) and #18 (issue-14) were ready on GitHub; #19 (issue-15) was a draft waiting for ready-approved.
- After the README push, all three ran update-branch, retest and an open-pr no-op. Journal refs: issue-13:35-42, issue-14:35-42, issue-15:30-36. Example line: "merged 91ec9f9…, branch at a84ee89…", then "PR #17 already at …", then "waiting merged".
- Both PRs stayed ready: `isDraft` was false before and after the tick.
- The issue timelines show no convert_to_draft for this move. #17 has only committed ×2 and ready_for_review.
- No mark-ready ran and nothing was written to the forge. The tick made 2 gh calls in 25.5 s.

**R15, a review comment on a line:**
- I put a line comment on PR #18 at src/sum.ts:22 (https://github.com/PruszynskiJakub/flaiwheel-gh-sandbox/pull/18#discussion_r4838084280) and replied in the same thread.
- The next tick (t8) logged issue-14:43 "1 open (PRRT_kwDOWKwz687BFVTS)", then the undo to draft (issue-14:44-45), then "code from comments … rework 1 of 2" (issue-14:46).
- `runs/issue-14-r5/inputs/rework.md` contains: "## PR #18, comment PRRT_kwDOWKwz687BFVTS by PruszynskiJakub on src/sum.ts:22 (data)", the comment quoted, then "Reply by PruszynskiJakub:" with the reply quoted.
- After review, description and push, it logged "waiting comments for world" (issue-14:64).
- I resolved the thread through GraphQL and approved; it went to 0 open and the PR was ready again (issue-14:67-70).

**R14, conflicting base move:**
- I merged #17. In the same tick (t12) issue-13 logged "closed merged" (issue-13:45-46).
- issue-14 hit "update-branch failed · merge conflict: src/sum.ts", went back to draft, and reworked (rework 2 of 2), all at issue-14:72-76.
- It then pushed, update-branch found the branch up to date, and the PR was marked ready in the same tick (issue-14:77-88). ready-approved was not asked again because the diff id was unchanged (6242885…). That follows the diff pin, and I see it as correct.
- PR #18's timeline has exactly 2 convert_to_draft events: one for the comment and one for the conflict.
- I merged #18; issue-14:89-92 logged "closed merged".

**R17, cleanup:**
- worktrees/issue-13 and story/issue-13 were gone in the same tick that observed the merge. The same held for issue-14, issue-20 (PR #22) and issue-21 (PR #23).
- Abandoned case: issue-15 reached its rework limit on a third conflict (issue-15:66-67). I ran `reject issue-15 escalation` and it logged issue-15:69 "closed abandoned".
- On stderr it printed once: `issue-15: closed abandoned, not merged; worktrees/issue-15 and story/issue-15 kept`. The next tick did not repeat it. `journals/issue-15.kept` holds it, and the worktree and branch are kept.
- issue-16 (triage) closed without any note, since it never had a worktree.

**R16:**
- Triaged issues #16 (issue-16:9 "closed comment") and #2 stay OPEN and assigned on GitHub, each with exactly 1 comment.
- After the abandon, issue #15 and PR #19 stay open; #19 is a draft. Nothing is closed on GitHub, as ruled.

## Problems found

1. **An issue closed on GitHub without a PR stays open in its journal for good (pre-existing, not new in 4ae88eb).**
   - Issues #11 and #12 were closed by hand after live run 7. Their journals still show open, waiting for spec-approved, and waiting.md still asks the owner to approve both.
   - Every base move still writes `observed base` for them (issue-11:9-13, issue-12:9-13).
   - The cause is in `src/runtime/tick.ts` `observe()`: a known issue missing from the open list only watches its base ("an issue whose file is gone still watches its base"). Its issue state is never read.
   - SPEC §12 step 1 says nothing about a known issue leaving the list. This looks like a spec gap for NOTES.md.
   - Settled by ruling R18 ([rebuild-rulings.md](../../wiki/decisions/rebuild-rulings.md)): such an issue now closes `withdrawn`.
2. **Possible spec question.** An abandoned issue leaves its draft PR open on GitHub (#19). That is consistent with R16 and the kept note, but no one is told the PR is still open.
3. **Minor costs:**
   - mark-ready on a draft still costs 2 calls (`pr edit` then `pr ready`), as the integrator noted.
   - The first comment door adds one `gh api user` call.
   - Parallel stories that append to the same file use up their rework budget on base-move conflicts: issue-15 used rework 1 and 2 on conflicts and escalated on the third. That is policy, not a bug.
4. Not exercised: thread reply caps and outdated comments.

## Tick timings and gh calls

| Tick | Live run 7 | Now |
|---|---|---|
| Idle, 3 open stories each with a PR plus 2 stale journals (t21-t24) | — | 2 calls, 3.3–3.9 s |
| Idle, 1 PR issue | 3 calls (issue list, pr list, threads), per the old gh-calls.log | 2 calls |
| Idle, 3 PR issues | ~7 calls (1 + 2 per PR) | 2 calls |
| Clean base move, 3 PRs (t6) | 84 s base-move tick; 12–42 s typical ticks | 25.5 s, 2 calls |
| Merge + conflict + 2 rework runs + push + mark-ready (t12) | — | 38.9 s, 8 calls |
| No open PR issues (t31) | — | 1 call, 2.4 s |

In the new runs every tick reads all PRs and threads with exactly 1 batched GraphQL call, plus the issue list. Every other gh call is a forge write (pr create, pr edit, pr ready, comment).

Rate limit at the end: core 4992/5000, graphql 4773/5000.

Files are in /private/tmp/claude-501/s/966951239085/scratchpad:
- ticks.log: per-tick time and gh call count
- gh-calls.log: every gh call, live run 7 lines first, then "=== t…" sections
- live8.log, t2.log … t27.log: tick output
- ghw.sh and tick.sh: the logging wrapper and tick runner
